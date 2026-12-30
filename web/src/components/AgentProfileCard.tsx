import { useMemo, useState } from 'react';
import { Pencil, Share2 } from 'lucide-react';
import { isProfileEmpty } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import type { Agent, EngineInfo, Skill } from '@/types/musedesk';
import {
  buildSkillLookup,
  mergeProfileSkills,
  ProfileInstructionsBlock,
  ProfileSkillChips,
} from './AgentProfileCardSections';
import { AgentProfileDrawerCard, ProfilePromptRows } from './AgentProfileCardViews';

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

  const skillLookup = useMemo(() => buildSkillLookup(skills), [skills]);
  const mergedSkills = useMemo(() => mergeProfileSkills(profile), [profile?.skillRefs, profile?.boundSkills]);

  const summary = profile?.summary?.trim() || '';
  const instructions = profile?.instructions?.trim() || '';
  const strengths = profile?.strengths ?? [];
  const examplePrompts = profile?.examplePrompts ?? [];

  const sendHint = canDirectSend
    ? pick('点击直接发送', 'Click to send')
    : disabledReason === 'busy'
      ? isSimple
        ? pick('忙碌中 · 点击填入输入框', 'Busy · fills input')
        : pick('Agent 忙碌中 · 点击填入输入框', 'Agent busy · fills input')
      : isSimple
        ? pick('电脑离线 · 点击填入输入框', 'Computer offline · fills input')
        : pick('主机离线 · 点击填入输入框', 'Host offline · fills input');

  const isLongInstructions = instructions.length > 110 || instructions.split('\n').length > 3;

  const instructionsNode = (
    <ProfileInstructionsBlock
      instructions={instructions}
      variant={variant}
      isSimple={isSimple}
      isLong={isLongInstructions}
      expanded={instructionsExpanded}
      pick={pick}
      onToggleExpand={() => setInstructionsExpanded((v) => !v)}
    />
  );

  if (variant === 'drawer') {
    return (
      <AgentProfileDrawerCard
        empty={empty}
        isSimple={isSimple}
        summary={summary}
        strengths={strengths}
        pick={pick}
        onEditProfile={onEditProfile}
        instructionsNode={instructionsNode}
        skillsNode={
          <ProfileSkillChips
            mergedSkills={mergedSkills}
            skillLookup={skillLookup}
            variant="drawer"
            centered={false}
            isSimple={isSimple}
            isEn={isEn}
            pick={pick}
          />
        }
        promptsNode={
          <ProfilePromptRows
            prompts={examplePrompts}
            compact={true}
            canDirectSend={canDirectSend}
            sendHint={sendHint}
            pick={pick}
            onRunPrompt={onRunPrompt}
          />
        }
      />
    );
  }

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
            <p className="mt-3 max-w-[480px] text-[13.5px] leading-relaxed text-[var(--ink-2)] sm:text-[14px]">{summary}</p>
          )}
          {strengths.length > 0 && (
            <div className="mt-3.5 flex flex-wrap justify-center gap-1.5">
              {strengths.map((tag) => (
                <span key={tag} className="rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs font-medium text-[var(--ink)]">
                  {tag}
                </span>
              ))}
            </div>
          )}
          {instructionsNode}
          <ProfileSkillChips
            mergedSkills={mergedSkills}
            skillLookup={skillLookup}
            variant="welcome"
            centered={true}
            isSimple={isSimple}
            isEn={isEn}
            pick={pick}
          />
        </div>

        {examplePrompts.length > 0 ? (
          <ProfilePromptRows
            prompts={examplePrompts}
            compact={false}
            canDirectSend={canDirectSend}
            sendHint={sendHint}
            pick={pick}
            onRunPrompt={onRunPrompt}
          />
        ) : (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/50 px-4 py-3 text-center text-xs text-[var(--ink-2)]">
            <span>
              {isSimple
                ? pick('在下方直接派活开聊，或补充员工简历添加常用示例指令', 'Start messaging below, or add starter prompts to this profile')
                : pick('在下方直接开始对话，或补充能力名片添加常用示例指令', 'Start chatting below, or add starter prompts to this profile')}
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
