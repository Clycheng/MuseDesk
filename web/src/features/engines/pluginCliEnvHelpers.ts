import { makeRowUid, type EngineFormDraft, type EnvDraftRow } from '@/features/engines/engineFormHelpers';
import { isPluginCliEngine } from '@/lib/constants';
import type { PublicCustomEngineConfig } from '@/types/musedesk';

export function getSavedPluginCliEnvKeys(editingEngine: PublicCustomEngineConfig | null): string[] {
  return editingEngine && isPluginCliEngine(editingEngine) ? editingEngine.envKeys ?? [] : [];
}

export function countActivePluginCliEnvVars(
  savedEnvKeys: string[],
  draft: Pick<EngineFormDraft, 'clearEnv' | 'removeEnvKeys' | 'envRows'>,
): number {
  const keptSaved = draft.clearEnv ? 0 : savedEnvKeys.filter((k) => !draft.removeEnvKeys.includes(k)).length;
  const newRows = draft.envRows.filter((r) => r.key.trim() && !savedEnvKeys.includes(r.key.trim())).length;
  return keptSaved + newRows;
}

export function isSavedEnvKeyMarkedRemoved(
  key: string,
  draft: Pick<EngineFormDraft, 'clearEnv' | 'removeEnvKeys'>,
): boolean {
  return draft.clearEnv || draft.removeEnvKeys.includes(key);
}

export function toggleSavedEnvKeyRemoval(removeEnvKeys: string[], key: string): string[] {
  return removeEnvKeys.includes(key) ? removeEnvKeys.filter((x) => x !== key) : [...removeEnvKeys, key];
}

export function upsertPluginCliEnvRowForKey(
  envRows: EnvDraftRow[],
  key: string,
  createUid: () => string = makeRowUid,
): { rows: EnvDraftRow[]; focusUid: string; created: boolean } {
  const existingRow = envRows.find((r) => r.key.trim() === key);
  if (existingRow) return { rows: envRows, focusUid: existingRow.uid, created: false };
  const uid = createUid();
  return {
    rows: [...envRows, { uid, key, value: '', showValue: false }],
    focusUid: uid,
    created: true,
  };
}

export function updatePluginCliEnvRow(
  envRows: EnvDraftRow[],
  uid: string,
  patch: Partial<Omit<EnvDraftRow, 'uid'>>,
): EnvDraftRow[] {
  return envRows.map((r) => (r.uid === uid ? { ...r, ...patch } : r));
}

export function removePluginCliEnvRow(envRows: EnvDraftRow[], uid: string): EnvDraftRow[] {
  return envRows.filter((r) => r.uid !== uid);
}
