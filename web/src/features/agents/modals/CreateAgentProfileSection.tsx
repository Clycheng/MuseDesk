import { ChevronDown, Sparkles } from 'lucide-react';
import { isProfileEmpty, normalizeAgentProfile } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AgentProfileEditor } from '@/components/AgentProfileEditor';
import type { AgentProfile, Skill } from '@/types/musedesk';

export function CreateAgentProfileSection({
  profile,
  profileTouched,
  profileExpanded,
  setProfileExpanded,
  onChangeProfile,
  onResetPreset,
  activeRoleLabel,
  canResetPreset,
  skills,
  uiMode,
}: {
  profile: AgentProfile;
  profileTouched: boolean;
  profileExpanded: boolean;
  setProfileExpanded: (fn: (v: boolean) => boolean) => void;
  onChangeProfile: (next: AgentProfile) => void;
  onResetPreset: () => void;
  activeRoleLabel: string;
  canResetPreset: boolean;
  skills: Skill[];
  uiMode: UIMode;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const normalizedPreview = normalizeAgentProfile(profile);
  const profileIsEmpty = isProfileEmpty(profile);
  const previewStrengths = normalizedPreview?.strengths ?? [];
  const previewPromptCount = normalizedPreview?.examplePrompts?.length ?? 0;
  const previewSkillCount = Math.max(
    normalizedPreview?.skillRefs?.length ?? 0,
    normalizedPreview?.boundSkills?.length ?? 0,
  );

  return (
    <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/55 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Sparkles size={13.5} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
          <span className="text-xs font-semibold text-[var(--ink)]">
            {isSimple ? pick('员工简历与工作规程', 'Profile & Guidelines') : pick('能力名片', 'Ability Profile')}
          </span>
          {!profileIsEmpty && (
            <span className="truncate rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--ink-2)] ring-1 ring-black/6 dark:ring-white/10">
              {profileTouched ? pick('已自定义', 'Customized') : pick('已按角色预填', 'Preset filled')}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setProfileExpanded((v) => !v)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--surface-solid)] px-2.5 text-[11.5px] font-semibold text-[var(--accent)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:text-[#60a5fa] dark:ring-white/10"
        >
          <span>
            {profileExpanded
              ? pick('收起', 'Collapse')
              : profileIsEmpty
                ? pick('填写名片', 'Add profile')
                : pick('展开编辑', 'Customize')}
          </span>
          <ChevronDown size={13} className={`transition-transform ${profileExpanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {!profileExpanded ? (
        profileIsEmpty ? (
          <p className="mt-2 text-xs leading-relaxed text-[var(--ink-3)]">
            {pick(
              '选填：补充简介、擅长标签与示例指令，方便区分职责并一键开聊。',
              'Optional: add a summary, strengths, and starter prompts to clarify responsibilities.',
            )}
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {normalizedPreview?.summary && (
              <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-2)]">{normalizedPreview.summary}</p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-3)]">
              {previewStrengths.slice(0, 3).map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
                >
                  {tag}
                </span>
              ))}
              {previewStrengths.length > 3 && (
                <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-2)]">
                  +{previewStrengths.length - 3}
                </span>
              )}
              {previewPromptCount > 0 && (
                <span>· {pick(`${previewPromptCount} 条示例指令`, `${previewPromptCount} starter prompts`)}</span>
              )}
              {previewSkillCount > 0 && (
                <span>
                  ·{' '}
                  {isSimple
                    ? pick(`${previewSkillCount} 项专业技能`, `${previewSkillCount} skills`)
                    : pick(`${previewSkillCount} 个 Skill`, `${previewSkillCount} skills`)}
                </span>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="mt-3 border-t border-[var(--sep)] pt-3">
          <AgentProfileEditor
            value={profile}
            onChange={onChangeProfile}
            skills={skills}
            uiMode={uiMode}
            surfaceTone="modal"
            onResetPreset={canResetPreset ? onResetPreset : undefined}
            resetPresetLabel={
              canResetPreset ? pick(`按「${activeRoleLabel}」恢复默认`, `Reset to "${activeRoleLabel}" preset`) : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
