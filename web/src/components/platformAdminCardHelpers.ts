export const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

export const pl = (n: number, s: string, p: string) => `${n} ${n === 1 ? s : p}`;

export function formatPermissionModeLabel(mode: string | undefined, pick: (zh: string, en: string) => string): string {
  if (mode === 'ask') return pick('手动审批', 'Ask');
  if (mode === 'readonly') return pick('只读', 'Read-only');
  return pick('自动执行', 'Auto');
}

export function formatWorkspaceLabel(
  workspaceName: string | undefined,
  isGeneral: boolean | undefined,
  pick: (zh: string, en: string) => string,
): string {
  const clean = (workspaceName || '').trim();
  return isGeneral || !clean || clean === '通用空间' || clean === '__general__' ? pick('通用空间', 'General') : clean;
}

export function buildPlanCountPills(
  c: { aCount: number; uaCount: number; gCount: number; uCount: number; daCount: number; dgCount: number },
  pick: (zh: string, en: string) => string,
): string {
  const zh: string[] = [];
  const en: string[] = [];
  if (c.aCount > 0 && c.gCount > 0) {
    zh.push(`新建 ${c.aCount} 位员工 · ${c.gCount} 个群`);
    en.push(`${pl(c.aCount, 'employee', 'employees')} · ${pl(c.gCount, 'group', 'groups')}`);
  } else if (c.aCount > 0) {
    zh.push(`新建 ${c.aCount} 位员工`);
    en.push(pl(c.aCount, 'employee', 'employees'));
  } else if (c.gCount > 0) {
    zh.push(`新建 ${c.gCount} 个群`);
    en.push(pl(c.gCount, 'group', 'groups'));
  }
  if (c.uaCount > 0) {
    zh.push(`更新 ${c.uaCount} 位员工`);
    en.push(`update ${pl(c.uaCount, 'employee', 'employees')}`);
  }
  if (c.uCount > 0) {
    zh.push(`调整 ${c.uCount} 个群`);
    en.push(`update ${pl(c.uCount, 'group', 'groups')}`);
  }
  if (c.daCount > 0) {
    zh.push(`删除 ${c.daCount} 位员工`);
    en.push(`delete ${pl(c.daCount, 'employee', 'employees')}`);
  }
  if (c.dgCount > 0) {
    zh.push(`删除 ${c.dgCount} 个群`);
    en.push(`delete ${pl(c.dgCount, 'group', 'groups')}`);
  }
  return pick(zh.join(' · '), en.join(' · '));
}
