import type { MemoryItem, WsEnvelope } from '@/types/musedesk';

export const QUICK_WORKSPACE_RULE_TEMPLATES = [
  '先说结论，再给关键依据与细节，不写空话套话',
  '默认中文沟通；代码、注释与 Git commit message 使用规范英文',
  '修改线上配置、删除文件或执行破坏性操作前，必须先列明影响并确认',
  '严禁编造事实或未运行的测试结果，缺信息或遇阻塞直接说明原因',
] as const;

export const MAX_WORKSPACE_RULE_LENGTH = 300;

export type ValidateWorkspaceRuleResult =
  | { ok: true; content: string }
  | { ok: false; reason: 'empty' | 'too_long'; error?: string };

export function partitionWorkspaceRules(items: MemoryItem[]): {
  activeItems: MemoryItem[];
  archivedItems: MemoryItem[];
} {
  const activeItems: MemoryItem[] = [];
  const archivedItems: MemoryItem[] = [];
  for (const item of items) {
    if (item.status === 'archived') archivedItems.push(item);
    else activeItems.push(item);
  }
  return { activeItems, archivedItems };
}

export function validateWorkspaceRuleContent(
  content: string,
  pick: (zh: string, en: string) => string,
): ValidateWorkspaceRuleResult {
  const clean = content.trim();
  if (!clean) return { ok: false, reason: 'empty' };
  if (clean.length > MAX_WORKSPACE_RULE_LENGTH) {
    return { ok: false, reason: 'too_long', error: pick('单条规矩不能超过 300 字', 'Rule must be <= 300 characters') };
  }
  return { ok: true, content: clean };
}

export function isMatchingWorkspaceRulesEnvelope(
  env: Pick<WsEnvelope, 'type' | 'body'> | undefined,
  workspaceId: string,
): boolean {
  if (!env?.type || !env.type.startsWith('workspace.rules.')) return false;
  const body = (env.body || {}) as Record<string, unknown>;
  if (typeof body.workspaceId === 'string' && body.workspaceId !== workspaceId) return false;
  return true;
}

export function resolveNextRuleStatus(currentStatus: MemoryItem['status']): 'active' | 'archived' {
  return currentStatus === 'archived' ? 'active' : 'archived';
}
