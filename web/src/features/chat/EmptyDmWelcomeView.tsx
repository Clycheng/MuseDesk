import { getEngineInfo } from '@/lib/constants';
import type { UIMode } from '@/lib/uiMode';
import { AgentAvatar } from '@/components/Avatar';
import { AgentProfileCard } from '@/components/AgentProfileCard';
import { HandoffDividerCard, isHandoffDividerMessage } from '@/components/ContextHealthPill';
import { isLegacyDefaultWelcomeText } from '@/features/chat/chatHelpers';
import type { Agent, Host, Skill, Thread } from '@/types/musedesk';

export function EmptyDmWelcomeView({
  activeHost,
  activeThread,
  activeDmAgent,
  skills,
  uiMode,
  canDirectSendExample,
  exampleDisabledReason,
  onOpenMemory,
  onRunPrompt,
  onEditProfile,
  onShareProfile,
}: {
  activeHost: Host;
  activeThread: Thread;
  activeDmAgent: Agent;
  skills: Skill[];
  uiMode: UIMode;
  canDirectSendExample: boolean;
  exampleDisabledReason: 'offline' | 'busy' | null;
  onOpenMemory: () => void;
  onRunPrompt: (prompt: string, mode: 'send' | 'fill') => void;
  onEditProfile: () => void;
  onShareProfile: () => void;
}) {
  const firstNonSystem = activeThread.messages.find((m) => m.from !== 'system');
  const showGreeting = Boolean(firstNonSystem && !isLegacyDefaultWelcomeText(firstNonSystem.text));

  return (
    <>
      {activeThread.messages
        .filter((m) => m.from === 'system')
        .map((m) =>
          isHandoffDividerMessage(m.text) ? (
            <HandoffDividerCard key={m.id} text={m.text} uiMode={uiMode} onOpenMemory={onOpenMemory} />
          ) : (
            <div key={m.id} className="self-center rounded-full bg-[var(--fill-2)] px-3 py-1 text-xs text-[var(--ink-2)]">
              {m.text}
            </div>
          ),
        )}
      <AgentProfileCard
        agent={activeDmAgent}
        variant="welcome"
        uiMode={uiMode}
        engineInfo={getEngineInfo(activeHost, activeDmAgent.engine)}
        skills={skills}
        canDirectSend={canDirectSendExample}
        disabledReason={exampleDisabledReason}
        onRunPrompt={onRunPrompt}
        onEditProfile={onEditProfile}
        onShareProfile={onShareProfile}
      />
      {showGreeting && firstNonSystem && (
        <div data-testid="employee-onboarding-greeting" className="flex items-start gap-2.5 self-start pt-1">
          <span className="mt-0.5 shrink-0">
            <AgentAvatar name={activeDmAgent.name} grad={activeDmAgent.grad} size={32} />
          </span>
          <div className="max-w-[min(560px,84%)] rounded-[20px] rounded-tl-[6px] border border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3 text-[14px] leading-relaxed text-[var(--ink)] shadow-xs">
            {firstNonSystem.text}
          </div>
        </div>
      )}
    </>
  );
}
