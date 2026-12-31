import { Folder, FolderGit2 } from 'lucide-react';
import type { ROLE_PRESETS } from '@/lib/constants';
import type { WorkspaceInfo } from '@/types/musedesk';

type RolePreset = (typeof ROLE_PRESETS)[number];

export interface CreateAgentRoleAndWorkspaceSectionProps {
  langKey: 'zh' | 'en';
  isSimple: boolean;
  isIsolatedTenant: boolean;
  presetKey: string;
  officePresets: RolePreset[];
  engineeringPresets: RolePreset[];
  realWorkspaces: WorkspaceInfo[];
  workspacePath: string;
  onSelectPreset: (nextKey: string) => void;
  onChangeWorkspacePath: (nextPath: string) => void;
  pick: (zh: string, en: string) => string;
}

export function CreateAgentRoleAndWorkspaceSection({
  langKey,
  isSimple,
  isIsolatedTenant,
  presetKey,
  officePresets,
  engineeringPresets,
  realWorkspaces,
  workspacePath,
  onSelectPreset,
  onChangeWorkspacePath,
  pick,
}: CreateAgentRoleAndWorkspaceSectionProps) {
  return (
    <>
      <div className="space-y-2.5">
        <div className="text-xs font-semibold text-[var(--ink-2)]">{pick('角色预设', 'Role Preset')}</div>
        {[
          { label: pick('泛办公', 'Office & General'), list: officePresets },
          { label: pick('研发与自定义', 'Engineering & Custom'), list: engineeringPresets },
        ].map((group) => (
          <div key={group.label}>
            <div className="mb-1.5 text-[11px] font-medium text-[var(--ink-3)]">{group.label}</div>
            <div className="flex flex-wrap gap-1.5">
              {group.list.map((p) => {
                const selected = presetKey === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => onSelectPreset(p.key)}
                    className={`h-9 rounded-full px-3.5 text-[13px] font-medium transition focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                      selected
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                        : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                    }`}
                  >
                    {langKey === 'en' ? p.labelEn : p.labelZh}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {((!isSimple && !isIsolatedTenant) || realWorkspaces.length > 0) && (
        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
            <span className="inline-flex items-center gap-1">
              {isSimple ? <Folder size={12} /> : <FolderGit2 size={12} />}
              {isSimple || isIsolatedTenant
                ? pick('关联工作空间（可选）', 'Workspace (optional)')
                : pick('项目工作目录（可选）', 'Workspace Folder (optional)')}
            </span>
            <span className="font-normal text-[var(--ink-3)]">{pick('纯聊/写方案可不绑定', 'Optional for general chat')}</span>
          </div>
          <div className="mb-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onChangeWorkspacePath('__general__')}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                workspacePath === '__general__' || !workspacePath
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
              }`}
            >
              {pick('不绑定项目（通用）', 'General (Unbound)')}
            </button>
            {realWorkspaces.slice(0, 6).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => onChangeWorkspacePath(w.rootPath)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  workspacePath === w.rootPath
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)] dark:text-[#60a5fa]'
                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                }`}
              >
                {w.name}
              </button>
            ))}
          </div>
          {!isSimple && !isIsolatedTenant && (
            <input
              value={workspacePath === '__general__' ? '' : workspacePath}
              onChange={(e) => onChangeWorkspacePath(e.target.value)}
              placeholder={pick(
                '留空则使用干净通用目录（~/.musedesk/general），或填写任意本机项目路径',
                'Leave blank for general folder (~/.musedesk/general), or enter any local path',
              )}
              className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          )}
        </div>
      )}
    </>
  );
}
