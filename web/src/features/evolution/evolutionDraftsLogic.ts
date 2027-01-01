export type EvolutionDraftSourceKind = 'workflow_reject' | 'owner_correction' | 'recurring_fault';
export type EvolutionDraftStatus = 'pending' | 'approved' | 'dismissed' | 'rolled_back';
export type EvolutionDraftTargetKind = 'skill' | 'agents_rule';
export type EvolutionDraftTargetScope = 'workspace' | 'global';
export type EvolutionDraftTargetPreset = 'workspace_skill' | 'workspace_agents_rule' | 'global_skill';

export interface EvolutionDraftItem {
  id: string; workspaceId: string; fingerprint: string; sourceKind: EvolutionDraftSourceKind;
  hitCount: number; status: EvolutionDraftStatus; title: string; slug: string;
  targetKind: EvolutionDraftTargetKind; targetScope: EvolutionDraftTargetScope;
  triggerCond: string; rootCause: string; correctAction: string; verifyCmd: string;
  appliedPath: string; appliedAt: number; createdAt: number; updatedAt: number;
}

export interface EvolutionDraftsState {
  workspaceId: string; pendingCount: number; maxPending: number; drafts: EvolutionDraftItem[];
}

export interface EvolutionDraftActionResult {
  ok: boolean; action: string; workspaceId: string;
  hitCount?: number; thresholdReached?: boolean; draft?: EvolutionDraftItem; error?: string;
}

const asRec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const asStr = (v: unknown, fb = ''): string => (typeof v === 'string' ? v : fb);
const asNum = (v: unknown, fb = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const asSource = (v: unknown): EvolutionDraftSourceKind => (v === 'workflow_reject' || v === 'recurring_fault' ? v : 'owner_correction');
const asStatus = (v: unknown): EvolutionDraftStatus => (v === 'approved' || v === 'dismissed' || v === 'rolled_back' ? v : 'pending');

const PATH_RE = /(\/Users\/|\/home\/|[A-Za-z]:\\|(?:\s|^)~\/)/;
const SECRET_RE = /(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|-----BEGIN|token\s*=|api_key\s*=|password\s*=)/i;
const INTERNAL_RE = /(\.local\b|\.internal\b|\b127\.0\.0\.1\b|\b192\.168\.\d+\.\d+\b|\b10\.\d+\.\d+\.\d+\b|\bfe5\b)/i;

function parseDraftRow(raw: unknown): EvolutionDraftItem | null {
  const r = asRec(raw);
  const id = r ? asStr(r.id).trim() : '';
  if (!r || !id) return null;
  return {
    id, workspaceId: asStr(r.workspaceId, 'ws_general'), fingerprint: asStr(r.fingerprint),
    sourceKind: asSource(r.sourceKind), hitCount: asNum(r.hitCount, 2), status: asStatus(r.status),
    title: asStr(r.title, id), slug: asStr(r.slug),
    targetKind: r.targetKind === 'agents_rule' ? 'agents_rule' : 'skill',
    targetScope: r.targetScope === 'global' ? 'global' : 'workspace',
    triggerCond: asStr(r.triggerCond), rootCause: asStr(r.rootCause),
    correctAction: asStr(r.correctAction), verifyCmd: asStr(r.verifyCmd),
    appliedPath: asStr(r.appliedPath), appliedAt: asNum(r.appliedAt),
    createdAt: asNum(r.createdAt), updatedAt: asNum(r.updatedAt),
  };
}

export function parseEvolutionDraftsPayload(raw: unknown): EvolutionDraftsState | null {
  const b = asRec(raw);
  const workspaceId = b ? asStr(b.workspaceId).trim() : '';
  if (!b || !workspaceId) return null;
  const drafts = (Array.isArray(b.drafts) ? b.drafts : []).map(parseDraftRow).filter((d): d is EvolutionDraftItem => d !== null);
  return {
    workspaceId,
    pendingCount: asNum(b.pendingCount, drafts.filter((d) => d.status === 'pending').length),
    maxPending: asNum(b.maxPending, 5),
    drafts,
  };
}

export function parseEvolutionDraftActionResult(raw: unknown): EvolutionDraftActionResult | null {
  const b = asRec(raw);
  const workspaceId = b ? asStr(b.workspaceId).trim() : '';
  const action = b ? asStr(b.action).trim() : '';
  if (!b || !workspaceId || !action) return null;
  const draft = parseDraftRow(b.draft) ?? undefined;
  return {
    ok: Boolean(b.ok), action, workspaceId,
    hitCount: typeof b.hitCount === 'number' ? b.hitCount : undefined,
    thresholdReached: typeof b.thresholdReached === 'boolean' ? b.thresholdReached : undefined,
    draft, error: asStr(b.error) || undefined,
  };
}

export function isDraftsStateForWorkspace(payload: { workspaceId: string } | null, activeWorkspaceId: string): boolean {
  return Boolean(payload && payload.workspaceId.trim() === (activeWorkspaceId.trim() || 'ws_general'));
}

export function clientGlobalSanitizePreviewWarnings(
  draft: Pick<EvolutionDraftItem, 'title' | 'triggerCond' | 'rootCause' | 'correctAction' | 'verifyCmd'>,
  workspaceName: string,
): string[] {
  const combined = [draft.title, draft.triggerCond, draft.rootCause, draft.correctAction, draft.verifyCmd].join('\n');
  const warnings: string[] = [];
  if (PATH_RE.test(combined)) warnings.push('疑似包含本机绝对路径或 ~/ 路径');
  if (SECRET_RE.test(combined)) warnings.push('疑似包含密钥、Token 或私钥片段');
  if (INTERNAL_RE.test(combined)) warnings.push('疑似包含内网域名、私网 IP 或内部主机标识');
  const ws = workspaceName.trim();
  const lowWs = ws.toLowerCase();
  if (ws.length >= 2 && !['general', 'default', '默认工作区', '通用空间'].includes(lowWs) && combined.toLowerCase().includes(lowWs)) {
    warnings.push(`疑似包含当前工作区专有名称（${ws}）`);
  }
  return warnings;
}

export function resolveDraftStatusBadge(status: EvolutionDraftStatus): { label: string; toneClass: string } {
  if (status === 'approved') return { label: '已转正', toneClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300' };
  if (status === 'rolled_back') return { label: '已回滚', toneClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' };
  if (status === 'dismissed') return { label: '已忽略', toneClass: 'bg-[var(--fill)] text-[var(--ink-3)]' };
  return { label: '待确认', toneClass: 'bg-[var(--accent-soft)] text-[var(--accent)]' };
}

export function resolveDraftSourceLabel(sourceKind: EvolutionDraftSourceKind): string {
  if (sourceKind === 'workflow_reject') return 'CR/QA 打回';
  if (sourceKind === 'recurring_fault') return '反复故障';
  return 'Owner 纠偏';
}

export function partitionEvolutionDrafts(drafts: readonly EvolutionDraftItem[]): { pending: EvolutionDraftItem[]; history: EvolutionDraftItem[] } {
  const pending: EvolutionDraftItem[] = [];
  const history: EvolutionDraftItem[] = [];
  for (const d of drafts) (d.status === 'pending' ? pending : history).push(d);
  return { pending, history };
}

export function buildApproveDraftPayload(args: {
  workspaceId: string; draftId: string; preset: EvolutionDraftTargetPreset; slug?: string; confirmGlobalSanitized: boolean;
}): Record<string, unknown> {
  const isGlobal = args.preset === 'global_skill';
  return {
    workspaceId: args.workspaceId,
    draftId: args.draftId,
    targetKind: args.preset === 'workspace_agents_rule' ? 'agents_rule' : 'skill',
    targetScope: isGlobal ? 'global' : 'workspace',
    ...(args.slug?.trim() ? { slug: args.slug.trim() } : {}),
    confirmGlobalSanitized: isGlobal && args.confirmGlobalSanitized,
  };
}
