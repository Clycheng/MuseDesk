import { useState } from 'react';
import { Send, Users } from 'lucide-react';
import { AgentAvatar, EnginePill, GroupAvatar } from '@/components/Avatar';
import { MarkdownBody } from '@/components/MarkdownBody';
import { useT } from '@/lib/i18n';
import { HeroApprovalCard } from './HeroApprovalCard';
import { HERO_ENGINE_INFO, HERO_WORKSPACES } from './landingStageData';
import {
  getHeroDecision, getHeroLeadAvatarStatus, type HeroApprovalDecision, resolveHeroWorkspace, setHeroDecision,
} from './realWorkspaceHeroHelpers';

export function RealWorkspaceHeroStage() {
  const { pick } = useT();
  const [activeWsId, setActiveWsId] = useState(HERO_WORKSPACES[0].id);
  const [decisions, setDecisions] = useState<Record<string, HeroApprovalDecision>>({});

  const ws = resolveHeroWorkspace(HERO_WORKSPACES, activeWsId);
  const decision = getHeroDecision(decisions, ws.id);
  const handleDecisionChange = (next: HeroApprovalDecision) => setDecisions((prev) => setHeroDecision(prev, ws.id, next));

  return (
    <div
      data-testid="real-workspace-hero-stage"
      className="mx-auto mt-8 w-full max-w-[960px] overflow-hidden rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] text-left shadow-[0_24px_64px_-24px_rgba(15,23,42,0.18)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] bg-[var(--sidebar)] px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--ink)]">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ws.color }} />
            {pick(ws.name.zh, ws.name.en)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            data-testid="hero-stage-team-pill"
            className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 text-[11.5px] font-semibold text-[var(--ink)]"
          >
            <Users size={12} className="text-emerald-500" />
            <span>{pick('团队管理', 'Team')}</span>
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500/15 px-1 text-[10px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-300">
              {ws.memberCount}
            </span>
          </span>
          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
            {pick('演示画面 · 0 Token', 'Interactive Demo · 0 Token')}
          </span>
        </div>
      </div>

      <div className="grid md:grid-cols-[232px_1fr]">
        <aside className="border-b border-[var(--sep)] bg-[var(--sidebar)] p-3 md:border-r md:border-b-0">
          <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-3)]">
            {pick('隔离空间', 'Workspaces')}
          </div>
          <div className="flex gap-1.5 md:flex-col">
            {HERO_WORKSPACES.map((item) => {
              const active = item.id === ws.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`hero-ws-switch-${item.id}`}
                  aria-pressed={active}
                  onClick={() => setActiveWsId(item.id)}
                  className={`flex flex-1 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold transition md:w-full ${
                    active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--ink-2)] hover:bg-[var(--fill)]'
                  }`}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="truncate">{pick(item.name.zh, item.name.en)}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-3.5 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-3)]">
            {pick('当前群聊与 AI 员工', 'Group & AI Agents')}
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2 rounded-xl bg-[var(--fill)] px-2.5 py-2">
              <GroupAvatar fallbackName={pick(ws.groupName.zh, ws.groupName.en)} threadId={ws.id} size={28} />
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-[var(--ink)]">{pick(ws.groupName.zh, ws.groupName.en)}</div>
                <div className="text-[10.5px] text-[var(--ink-2)]">
                  {pick(`${ws.agents.length} 位 AI 员工协作中`, `${ws.agents.length} AI agents active`)}
                </div>
              </div>
            </div>

            {ws.agents.map((ag) => (
              <div key={ag.rawId} className="hidden items-center gap-2 rounded-xl px-2.5 py-1.5 md:flex">
                <AgentAvatar name={pick(ag.name.zh, ag.name.en)} grad={ag.grad} rawId={ag.rawId} size={26} status={ag.status} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-[var(--ink)]">{pick(ag.name.zh, ag.name.en)}</div>
                  <div className="truncate text-[10.5px] text-[var(--ink-3)]">{pick(ag.role.zh, ag.role.en)}</div>
                </div>
              </div>
            ))}
          </div>
        </aside>

        <div className="flex flex-col justify-between bg-[var(--bg)]/55 p-4">
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] pb-2.5">
              <div className="flex items-center gap-2">
                <GroupAvatar fallbackName={pick(ws.groupName.zh, ws.groupName.en)} threadId={ws.id} size={28} />
                <div>
                  <div className="text-xs font-bold text-[var(--ink)]">{pick(ws.groupName.zh, ws.groupName.en)}</div>
                  <div className="text-[11px] text-[var(--ink-2)]">
                    {pick('文件仅留在当前本机空间', 'Files stay in this local workspace')}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {ws.agents.slice(0, 2).map((ag) => (
                  <EnginePill key={ag.rawId} engine={ag.engine} info={HERO_ENGINE_INFO[ag.engine]} />
                ))}
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <AgentAvatar
                name={pick(ws.agents[0].name.zh, ws.agents[0].name.en)}
                grad={ws.agents[0].grad}
                rawId={ws.agents[0].rawId}
                size={30}
                status={getHeroLeadAvatarStatus(decision)}
              />
              <div className="min-w-0 flex-1 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--ink)] shadow-xs">
                <div className="mb-1 flex items-center gap-2">
                  <span className="text-xs font-semibold text-[var(--ink)]">
                    {pick(ws.agents[0].name.zh, ws.agents[0].name.en)}
                  </span>
                  <EnginePill engine={ws.agents[0].engine} info={HERO_ENGINE_INFO[ws.agents[0].engine]} />
                </div>
                <MarkdownBody text={pick(ws.summaryMd.zh, ws.summaryMd.en)} variant="chat" />
              </div>
            </div>

            <HeroApprovalCard ws={ws} decision={decision} onDecisionChange={handleDecisionChange} pick={pick} />
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 rounded-full border border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 py-2 text-xs text-[var(--ink-3)]">
            <span className="truncate">
              {pick(`@${ws.agents[0].name.zh} 继续补充下一步行动清单…`, `@${ws.agents[0].name.en} add next action checklist…`)}
            </span>
            <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white">
              <Send size={11} />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
