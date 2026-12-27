import type { User, WorkLogEntry } from '@/types/musedesk';

export type UIMode = 'simple' | 'geek';

export const UI_MODE_STORAGE_KEY = 'musedesk.uiMode';

export type UIModeUserLike =
  | (Partial<Pick<User, 'mode' | 'plan'>> & {
      accountType?: 'personal_managed' | 'org_member' | 'personal_byoh' | 'self_hosted' | string;
      orgRole?: string;
    })
  | null
  | undefined;

export function isValidUIMode(v: unknown): v is UIMode {
  return v === 'simple' || v === 'geek';
}

/**
 * Resolve default UI mode when no explicit localStorage preference exists.
 * - M1: self-hosted / personal BYOH users default to 'geek' (zero surprise upgrade).
 * - M2 extension point: managed personal users or organization members default to 'simple'.
 */
export function resolveDefaultUIMode(user?: UIModeUserLike): UIMode {
  if (!user) return 'geek';
  const accountType = user.accountType;
  const planTier = user.plan?.tier;
  if (
    accountType === 'personal_managed' ||
    accountType === 'org_member' ||
    user.orgRole === 'member' ||
    planTier === 'personal_managed' ||
    planTier === 'org_member'
  ) {
    return 'simple';
  }
  return 'geek';
}

export function loadStoredUIMode(): UIMode | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
    return isValidUIMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function loadInitialUIMode(user?: UIModeUserLike): UIMode {
  return loadStoredUIMode() ?? resolveDefaultUIMode(user);
}

export function saveUIMode(mode: UIMode): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export type WorkLogStageKey =
  | 'read'
  | 'edit'
  | 'automate'
  | 'web'
  | 'skill'
  | 'relay'
  | 'admin_read'
  | 'admin_plan'
  | 'general';

export interface WorkLogSimpleStage {
  key: WorkLogStageKey;
  labelZh: string;
  labelEn: string;
}

export interface AggregatedWorkLogStage {
  id: string;
  stage: WorkLogSimpleStage;
  status: WorkLogEntry['status'];
  count: number;
}

const STAGES: Record<WorkLogStageKey, WorkLogSimpleStage> = {
  admin_read: { key: 'admin_read', labelZh: '查看当前团队与能力配置', labelEn: 'Checking team and available skills' },
  admin_plan: { key: 'admin_plan', labelZh: '准备团队组建方案', labelEn: 'Preparing team setup plan' },
  relay: { key: 'relay', labelZh: '与其他同事同步协作', labelEn: 'Coordinating with teammates' },
  skill: { key: 'skill', labelZh: '调用专业技能与上下文', labelEn: 'Using skills & context' },
  web: { key: 'web', labelZh: '检索在线信息', labelEn: 'Searching online' },
  automate: { key: 'automate', labelZh: '执行自动化处理', labelEn: 'Running automated steps' },
  edit: { key: 'edit', labelZh: '整理并更新内容', labelEn: 'Updating files & content' },
  read: { key: 'read', labelZh: '查阅资料与文件', labelEn: 'Reading files & references' },
  general: { key: 'general', labelZh: '处理任务步骤', labelEn: 'Working on task' },
};

// Normalize MCP/namespace prefixes (e.g. "mcp__musedesk__musedesk_send_message",
// "musedesk:musedesk_list_targets", "default_api:musedesk_send_message") before exact lookup.
export function normalizeToolNameForStage(name: string): string {
  const trimmed = (name || '').trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('mcp__')) {
    const idx = trimmed.lastIndexOf('__');
    if (idx >= 5 && idx + 2 < trimmed.length) {
      return trimmed.slice(idx + 2);
    }
  }
  const colonIdx = trimmed.lastIndexOf(':');
  if (colonIdx >= 0 && colonIdx + 1 < trimmed.length) {
    return trimmed.slice(colonIdx + 1);
  }
  const slashIdx = trimmed.lastIndexOf('/');
  if (slashIdx >= 0 && slashIdx + 1 < trimmed.length) {
    return trimmed.slice(slashIdx + 1);
  }
  return trimmed;
}

// Exact tool-name map runs first so filenames in summaries (e.g. "fs_read · run_notes.txt"
// or "fs_read · skill_doc.md") and MCP prefixes never hijack the stage classification.
const EXACT_TOOL_STAGES: Record<string, Exclude<WorkLogStageKey, 'general'>> = {
  fs_list: 'read',
  fs_read: 'read',
  fs_search: 'read',
  fs_write: 'edit',
  run_command: 'automate',
  skill_read: 'skill',
  memory_search: 'skill',
  musedesk_list_targets: 'relay',
  musedesk_send_message: 'relay',
  musedesk_admin_list_resources: 'admin_read',
  musedesk_admin_apply_plan: 'admin_plan',
};

// Strict delimiter-bounded matching prevents substring false positives (e.g. details->ls, target->rg, category->cat).
// Priority order: admin > relay > skill > web > automate > edit > read > general.
const STAGE_RULES: Array<{ key: Exclude<WorkLogStageKey, 'general'>; pattern: RegExp }> = [
  {
    key: 'admin_read',
    pattern: /(?:^|[^a-z0-9])(musedesk_admin_list_resources)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'admin_plan',
    pattern: /(?:^|[^a-z0-9])(musedesk_admin_apply_plan)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'relay',
    pattern: /(?:^|[^a-z0-9])(musedesk_list_targets|musedesk_send_message)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'skill',
    pattern: /(?:^|[^a-z0-9])(skill|memory|session|mcp|agent|subagent)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'web',
    pattern: /(?:^|[^a-z0-9])(search_web|web|http|https|fetch|curl|browser|url)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'automate',
    pattern: /(?:^|[^a-z0-9])(bash|shell|exec|run|cmd|terminal|npm|pnpm|yarn|go|python|python3|git|test|build|vite|tsc)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'edit',
    pattern: /(?:^|[^a-z0-9])(write|edit|patch|replace|update|create|save|delete|mv)(?:[^a-z0-9]|$)/i,
  },
  {
    key: 'read',
    pattern: /(?:^|[^a-z0-9])(fs_search|fs_list|fs_read|search_file|read|view|cat|ls|list|find|grep|rg|glob|dir)(?:[^a-z0-9]|$)/i,
  },
];

export function translateWorkLogStep(entry: Pick<WorkLogEntry, 'name' | 'summary'>): WorkLogSimpleStage {
  const normName = normalizeToolNameForStage(entry.name || '');
  if (normName && EXACT_TOOL_STAGES[normName]) {
    return STAGES[EXACT_TOOL_STAGES[normName]];
  }
  const raw = `${entry.name || ''} ${entry.summary || ''}`.toLowerCase();
  for (const rule of STAGE_RULES) {
    if (rule.pattern.test(raw)) {
      return STAGES[rule.key];
    }
  }
  return STAGES.general;
}

export function aggregateSimpleWorkLogStages(entries: WorkLogEntry[]): AggregatedWorkLogStage[] {
  const result: AggregatedWorkLogStage[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const stage = translateWorkLogStep(entry);
    const prev = result[result.length - 1];
    if (
      prev &&
      prev.stage.key === stage.key &&
      prev.status === 'done' &&
      entry.status === 'done'
    ) {
      prev.count += 1;
    } else {
      result.push({
        id: `${entry.id || 'step'}-${i}`,
        stage,
        status: entry.status,
        count: 1,
      });
    }
  }
  return result;
}
