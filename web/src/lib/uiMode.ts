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

export type WorkLogStageKey = 'read' | 'edit' | 'automate' | 'web' | 'skill' | 'general';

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
  skill: { key: 'skill', labelZh: '调用专业技能与上下文', labelEn: 'Using skills & context' },
  web: { key: 'web', labelZh: '检索在线信息', labelEn: 'Searching online' },
  automate: { key: 'automate', labelZh: '执行自动化处理', labelEn: 'Running automated steps' },
  edit: { key: 'edit', labelZh: '整理并更新内容', labelEn: 'Updating files & content' },
  read: { key: 'read', labelZh: '查阅资料与文件', labelEn: 'Reading files & references' },
  general: { key: 'general', labelZh: '处理任务步骤', labelEn: 'Working on task' },
};

// Exact tool-name map runs first so filenames in summaries (e.g. "fs_read · run_notes.txt"
// or "fs_read · skill_doc.md") never hijack the stage classification.
const EXACT_TOOL_STAGES: Record<string, Exclude<WorkLogStageKey, 'general'>> = {
  fs_list: 'read',
  fs_read: 'read',
  fs_search: 'read',
  fs_write: 'edit',
  run_command: 'automate',
  skill_read: 'skill',
  memory_search: 'skill',
};

// Strict delimiter-bounded matching prevents substring false positives (e.g. details->ls, target->rg, category->cat).
// Priority order: skill > web > automate > edit > read > general.
const STAGE_RULES: Array<{ key: Exclude<WorkLogStageKey, 'general'>; pattern: RegExp }> = [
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
  const normName = (entry.name || '').trim().toLowerCase();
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
