import { useMemo, useState } from 'react';
import { AlertCircle, CornerDownLeft, FileText, Pencil, PenLine, SendHorizontal, Share2, Sparkles } from 'lucide-react';
import { isProfileEmpty } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import type { Agent, EngineInfo, Skill, SkillSource } from '@/types/musedesk';

export interface AgentProfileCardProps {
  agent: Agent;
  variant: 'welcome' | 'drawer';
  uiMode?: UIMode;
  engineInfo?: EngineInfo;
  skills?: Skill[];
  canDirectSend?: boolean;
  disabledReason?: 'offline' | 'busy' | null;
  onRunPrompt?: (prompt: string, mode: 'send' | 'fill') => void;
  onEditProfile?: () => void;
  onShareProfile?: () => void;
}

function friendlyFallbackSkillLabel(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function AgentProfileCard({
  agent,
  variant,
  uiMode = 'geek',
  engineInfo,
  skills = [],
  canDirectSend = true,
  disabledReason = null,
  onRunPrompt,
  onEditProfile,
  onShareProfile,
}: AgentProfileCardProps) {
  const { pick, locale } = useT();
  const isSimple = uiMode === 'simple';
  const isEn = locale !== 'zh-CN';
  const profile = agent.profile;
  const empty = isProfileEmpty(profile);
  const [instructionsExpanded, setInstructionsExpanded] = useState(false);

  const skillLookup = useMemo(() => {
    const byKey = new Map<string, Skill>();
    const byName = new Map<string, Skill>();
    for (const s of skills) {
      const src = s.source || 'private';
      byKey.set(`${src}:${s.name.toLowerCase()}`, s);
      if (!byName.has(s.name.toLowerCase()) || src === 'official') {
        byName.set(s.name.toLowerCase(), s);
      }
    }
    return { byKey, byName };
  }, [skills]);

  const summary = profile?.summary?.trim() || '';
  const instructions = profile?.instructions?.trim() || '';
  const strengths = profile?.strengths ?? [];
  const examplePrompts = profile?.examplePrompts ?? [];

  // Merge skillRefs (priority) + legacy boundSkills deduplicated by lowercase id
  const mergedSkills = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ id: string; source?: SkillSource }> = [];
    for (const ref of profile?.skillRefs ?? []) {
      const key = ref.id.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: ref.id, source: ref.source });
    }
    for (const name of profile?.boundSkills ?? []) {
      const key = name.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({ id: name });
    }
    return out;
  }, [profile?.skillRefs, profile?.boundSkills]);

  const sendHint = canDirectSend
    ? pick('点击直接发送', 'Click to send')
    : disabledReason === 'busy'
      ? isSimple
        ? pick('忙碌中 · 点击填入输入框', 'Busy · fills input')
        : pick('Agent 忙碌中 · 点击填入输入框', 'Agent busy · fills input')
      : isSimple
        ? pick('电脑离线 · 点击填入输入框', 'Computer offline · fills input')
        : pick('主机离线 · 点击填入输入框', 'Host offline · fills input');

  const isLongInstructions =
    instructions.length > 110 || instructions.split('\n').length > 3;

  const renderInstructionsBlock = () => {
    if (!instructions) return null;
    return (
      <div
        data-testid="profile-instructions-view"
        className={`${variant === 'welcome' ? 'mt-4' : 'mt-3'} w-full rounded-xl border border-[var(--sep)] p-3 text-left ${
          variant === 'drawer' ? 'bg-[var(--surface-solid)]/80' : 'bg-[var(--fill-2)]/70'
        }`}
      >
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
            <FileText size={12} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
            <span>
              {isSimple
                ? pick('工作规程与红线', 'Working Guidelines')
                : pick('核心工作规程', 'Core Instructions')}
            </span>
          </div>
          {isLongInstructions && (
            <button
              type="button"
              onClick={() => setInstructionsExpanded((v) => !v)}
              className="shrink-0 text-[11px] font-semibold text-[var(--accent)] transition hover:underline dark:text-[#60a5fa]"
            >
              {instructionsExpanded ? pick('收起', 'Collapse') : pick('展开全文', 'Show more')}
            </button>
          )}
        </div>
        <p
          className={`text-xs break-words whitespace-pre-wrap text-[var(--ink-2)] ${
            instructionsExpanded ? 'mt-2 leading-[1.65]' : 'leading-relaxed line-clamp-3'
          }`}
        >
          {instructions}
        </p>
      </div>
    );
  };

  const renderSkillChips = (centered: boolean) => {
    if (mergedSkills.length === 0) return null;
    const labelText = isSimple
      ? pick('专业技能', 'Skills')
      : pick('关联 Skill', 'Bound Skills');
    return (
      <div className={`${variant === 'welcome' ? 'mt-4' : 'mt-3'} w-full`}>
        {!centered && (
          <div className="mb-1.5 text-[11px] font-semibold text-[var(--ink-2)]">
            {labelText}
          </div>
        )}
        <div className={`flex flex-wrap items-center gap-1.5 ${centered ? 'justify-center' : ''}`}>
          {centered && (
            <span className="text-[11.5px] font-medium text-[var(--ink-3)]">
              {isSimple ? pick('专业技能：', 'Skills:') : pick('关联 Skill：', 'Bound Skills:')}
            </span>
          )}
          {mergedSkills.map(({ id, source }) => {
            const sk =
              (source ? skillLookup.byKey.get(`${source}:${id.toLowerCase()}`) : undefined) ||
              skillLookup.byName.get(id.toLowerCase());
            const displayLabel = isSimple
              ? sk
                ? isEn
                  ? sk.displayNameEn || sk.displayName || friendlyFallbackSkillLabel(sk.name)
                  : sk.displayName || friendlyFallbackSkillLabel(sk.name)
                : friendlyFallbackSkillLabel(id)
              : id;
            const chipDesc = isEn ? sk?.descriptionEn || sk?.description || displayLabel : sk?.description || displayLabel;

            if (!sk) {
              return (
                <span
                  key={`${source || 'any'}:${id}`}
                  title={isSimple ? pick('该技能尚未在本机就绪', 'Skill not ready on this computer') : pick('当前未在本机安装', 'Not installed on this host')}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-500/25 dark:bg-amber-500/15 dark:text-amber-300 dark:ring-amber-500/30"
                >
                  <AlertCircle size={11} className="shrink-0" />
                  <span className={`truncate ${isSimple ? '' : 'font-mono'}`}>{displayLabel}</span>
                  <span className="shrink-0 opacity-85">
                    · {isSimple ? pick('未就绪', 'Not ready') : pick('未安装', 'Not installed')}
                  </span>
                </span>
              );
            }
            if (!sk.enabled) {
              return (
                <span
                  key={`${source || 'any'}:${id}`}
                  title={chipDesc}
                  className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--ink-2)]"
                >
                  <Sparkles size={10.5} className="shrink-0 opacity-70" />
                  <span className={`truncate ${isSimple ? '' : 'font-mono'}`}>{displayLabel}</span>
                  <span className="shrink-0 opacity-75">· {pick('未启用', 'Disabled')}</span>
                </span>
              );
            }
            return (
              <span
                key={`${source || 'any'}:${id}`}
                title={chipDesc}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)] dark:text-[#60a5fa]"
              >
                <Sparkles size={10.5} className="shrink-0" />
                <span className={`truncate ${isSimple ? '' : 'font-mono'}`}>{displayLabel}</span>
              </span>
            );
          })}
        </div>
      </div>
    );
  };

  const renderPromptRows = (compact: boolean) => {
    if (examplePrompts.length === 0) return null;
    return (
      <div className={compact ? 'mt-3.5 border-t border-[var(--sep)] pt-3' : 'mt-5 border-t border-[var(--sep)] pt-4'}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[var(--ink-2)]">
            {compact ? pick('示例指令', 'Starter Prompts') : pick('试试这样开始', 'Try asking')}
          </span>
          <span
            className={`text-[11px] font-medium ${
              canDirectSend ? 'text-[var(--ink-3)]' : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {sendHint}
          </span>
        </div>
        <div className="space-y-2">
          {examplePrompts.map((prompt, idx) => (
            <div
              key={`${idx}-${prompt.slice(0, 16)}`}
              className="flex min-h-[44px] items-stretch overflow-hidden rounded-2xl bg-[var(--fill-2)] ring-1 ring-black/5 transition hover:ring-[var(--accent)]/25 dark:ring-white/8"
            >
              <button
                type="button"
                onClick={() => onRunPrompt?.(prompt, 'send')}
                className="group flex min-w-0 flex-1 items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition hover:bg-[var(--fill)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-inset"
              >
                <span className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug text-[var(--ink)]">
                  {prompt}
                </span>
                {canDirectSend ? (
                  <SendHorizontal
                    size={14}
                    className="shrink-0 text-[var(--accent)] transition group-hover:translate-x-0.5 dark:text-[#60a5fa]"
                  />
                ) : (
                  <CornerDownLeft size={14} className="shrink-0 text-[var(--ink-3)]" />
                )}
              </button>
              <div className="my-2 w-px shrink-0 bg-[var(--sep)]" />
              <button
                type="button"
                onClick={() => onRunPrompt?.(prompt, 'fill')}
                title={pick('仅填入输入框，修改后再发送', 'Fill into input without sending')}
                aria-label={pick('仅填入输入框', 'Fill into input without sending')}
                className={`inline-flex shrink-0 items-center justify-center gap-1 text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-inset ${
                  compact ? 'px-2.5' : 'w-10 sm:w-auto sm:px-3'
                }`}
              >
                <PenLine size={13.5} className="shrink-0" />
                <span className={compact ? 'inline' : 'hidden sm:inline'}>{pick('填入', 'Fill')}</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Drawer variant
  if (variant === 'drawer') {
    if (empty) {
      return (
        <div className="rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 p-4 text-center">
          <div className="text-sm font-semibold text-[var(--ink)]">
            {isSimple ? pick('还没有填写员工简历', 'No employee profile yet') : pick('还没有能力名片', 'No ability profile yet')}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
            {isSimple
              ? pick(
                  '补充简介、工作规程、擅长领域和示例指令，方便团队分工并随时一键派活。',
                  'Add a summary, working guidelines, strengths, and starter prompts to clarify duties.',
                )
              : pick(
                  '补充一句话简介、擅长领域和示例指令，在列表和空对话里一眼分辨分工。',
                  "Add a summary, strengths, and starter prompts so it's easy to tell who handles what.",
                )}
          </p>
          {onEditProfile && (
            <button
              type="button"
              onClick={onEditProfile}
              className="mt-3 inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:text-[#60a5fa]"
            >
              <Pencil size={12} />
              <span>{isSimple ? pick('补充员工简历', 'Add Profile') : pick('补充能力名片', 'Add Ability Profile')}</span>
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="rounded-2xl bg-[var(--fill-2)] p-3.5 text-left">
        {summary && <p className="text-[13px] leading-relaxed text-[var(--ink)]">{summary}</p>}
        {strengths.length > 0 && (
          <div className={`${summary ? 'mt-2.5' : ''} flex flex-wrap gap-1.5`}>
            {strengths.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-[var(--surface-solid)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
        {renderInstructionsBlock()}
        {renderSkillChips(false)}
        {renderPromptRows(true)}
      </div>
    );
  }

  // Welcome (empty DM) variant
  return (
    <div className="mx-auto my-auto flex w-full max-w-[600px] flex-col py-4 sm:py-8">
      <div className="relative w-full rounded-[24px] bg-[var(--surface-solid)] p-4 shadow-[0_12px_36px_-18px_rgba(0,0,0,0.16)] ring-1 ring-black/6 sm:rounded-[28px] sm:p-7 dark:ring-white/10">
        {(onEditProfile || onShareProfile) && (
          <div className="flex justify-end gap-1.5">
            {onShareProfile && (
              <button
                type="button"
                data-testid="welcome-share-employee-btn"
                onClick={onShareProfile}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Share2 size={12} />
                <span className="sm:hidden">{pick('分享', 'Share')}</span>
                <span className="hidden sm:inline">{pick('分享名片', 'Share Card')}</span>
              </button>
            )}
            {onEditProfile && (
              <button
                type="button"
                onClick={onEditProfile}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill-2)] px-3 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Pencil size={12} />
                <span className="sm:hidden">{pick('编辑', 'Edit')}</span>
                <span className="hidden sm:inline">
                  {isSimple ? pick('编辑简历', 'Edit Profile') : pick('编辑名片', 'Edit Profile')}
                </span>
              </button>
            )}
          </div>
        )}

        <div className="mt-1 flex flex-col items-center text-center">
          <AgentAvatar name={agent.name} grad={agent.grad} size={68} status={agent.status} />
          <h2 className="mt-3 flex items-center justify-center gap-1.5 text-[20px] font-bold tracking-tight text-[var(--ink)] sm:text-[22px]">
            <span>{agent.name}</span>
            {isSimple && <AIBadge />}
          </h2>
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--ink-2)]">
            <span>{agent.role}</span>
            {!isSimple && (
              <>
                <span>·</span>
                <EnginePill engine={agent.engine} info={engineInfo} />
              </>
            )}
          </div>

          {summary && (
            <p className="mt-3 max-w-[480px] text-[13.5px] leading-relaxed text-[var(--ink-2)] sm:text-[14px]">
              {summary}
            </p>
          )}

          {strengths.length > 0 && (
            <div className="mt-3.5 flex flex-wrap justify-center gap-1.5">
              {strengths.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-medium text-[var(--ink)]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {renderInstructionsBlock()}
          {renderSkillChips(true)}
        </div>

        {examplePrompts.length > 0 ? (
          renderPromptRows(false)
        ) : (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/50 px-4 py-3 text-center text-xs text-[var(--ink-2)]">
            <span>
              {isSimple
                ? pick(
                    '在下方直接派活开聊，或补充员工简历添加常用示例指令',
                    'Start messaging below, or add starter prompts to this profile',
                  )
                : pick(
                    '在下方直接开始对话，或补充能力名片添加常用示例指令',
                    'Start chatting below, or add starter prompts to this profile',
                  )}
            </span>
            {onEditProfile && (
              <button
                type="button"
                onClick={onEditProfile}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent)] transition hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:text-[#60a5fa]"
              >
                <Pencil size={11} />
                <span>
                  {empty
                    ? isSimple
                      ? pick('补充员工简历', 'Add Profile')
                      : pick('补充能力名片', 'Add Ability Profile')
                    : isSimple
                      ? pick('编辑简历', 'Edit Profile')
                      : pick('编辑名片', 'Edit Profile')}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
