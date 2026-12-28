import type { Dispatch, RefObject, SetStateAction } from 'react';
import { Check, Forward, Info, Search } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import type { Agent, Thread } from '@/types/musedesk';

export function TrustedPartnersEditor({
  agents,
  isSimple,
  currentPerm,
  hostPartnerCandidates,
  trustedDraft,
  setTrustedDraft,
  partnerSearch,
  setPartnerSearch,
  normalizedDraftTrusted,
  anchorRef,
}: {
  agents: Agent[];
  isSimple: boolean;
  currentPerm: 'auto' | 'ask' | 'readonly';
  hostPartnerCandidates: Thread[];
  trustedDraft: string[];
  setTrustedDraft: Dispatch<SetStateAction<string[]>>;
  partnerSearch: string;
  setPartnerSearch: (v: string) => void;
  normalizedDraftTrusted: string[];
  anchorRef: RefObject<HTMLDivElement | null>;
}) {
  const { pick } = useT();

  return (
    <div ref={anchorRef} data-testid="trusted-partners-editor" className="border-t border-[var(--sep)] pt-3.5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Forward size={13} className="text-indigo-600 dark:text-indigo-300" />
          <span className="text-xs font-semibold text-[var(--ink)]">
            {pick(
              `常用搭档（已选 ${normalizedDraftTrusted.length} 项）`,
              `Trusted partners (${normalizedDraftTrusted.length} selected)`,
            )}
          </span>
        </div>
      </div>
      <p className="mb-2 text-[11px] leading-relaxed text-[var(--ink-3)]">
        {pick(
          '勾选后，向这些搭档正式转交任务时将跳过确认弹窗直接发送。',
          'Selected partners receive formal task handoffs without a confirmation prompt.',
        )}
      </p>
      {currentPerm === 'readonly' && (
        <div className="mb-2 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          <Info size={12.5} className="mt-0.5 shrink-0" />
          <span>
            {isSimple
              ? pick(
                  '当前成员受限于只读权限，正式转交前仍会先请你确认。',
                  'This member is in read-only mode, so task handoffs still ask for your confirmation.',
                )
              : pick(
                  '当前处于只读模式：即使设置了常用搭档，发起正式转交（handoff）仍需每次手动确认。',
                  'Read-only mode is active: formal handoffs still ask for confirmation even for trusted partners.',
                )}
          </span>
        </div>
      )}
      {hostPartnerCandidates.length === 0 ? (
        <div className="rounded-xl bg-[var(--surface-solid)] px-3 py-2.5 text-xs text-[var(--ink-3)]">
          {isSimple
            ? pick('当前电脑还没有其他可协作的成员或群聊。', 'No other team members or groups on this computer yet.')
            : pick('当前主机还没有其他可协作的助手或群聊。', 'No other assistants or groups on this host yet.')}
        </div>
      ) : (
        <>
          {hostPartnerCandidates.length > 6 && (
            <div className="relative mb-2">
              <Search
                size={13}
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--ink-3)]"
              />
              <input
                value={partnerSearch}
                onChange={(e) => setPartnerSearch(e.target.value)}
                placeholder={
                  isSimple
                    ? pick('搜索成员或群聊名称…', 'Search members or groups…')
                    : pick('搜索助手或群聊名称…', 'Search assistants or groups…')
                }
                className="h-8.5 w-full rounded-xl bg-[var(--surface-solid)] pr-3 pl-8 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            </div>
          )}
          <div className="max-h-52 space-y-1 overflow-y-auto rounded-xl bg-[var(--surface-solid)] p-1.5">
            {hostPartnerCandidates
              .filter((cand) => {
                const q = partnerSearch.trim().toLowerCase();
                if (!q) return true;
                const candAgent = cand.type === 'dm' ? agents.find((a) => a.id === cand.agentId) : undefined;
                const label = `${cand.name} ${candAgent?.name ?? ''} ${candAgent?.role ?? ''}`.toLowerCase();
                return label.includes(q);
              })
              .map((cand) => {
                const checked = trustedDraft.includes(cand.id);
                const candAgent = cand.type === 'dm' ? agents.find((a) => a.id === cand.agentId) : undefined;
                const displayName = cand.type === 'dm' ? candAgent?.name || cand.name : cand.name;
                const subLabel =
                  cand.type === 'group'
                    ? pick(`${cand.members.length} 位成员 · 群聊`, `${cand.members.length} members · Group`)
                    : candAgent?.role || (isSimple ? pick('团队成员', 'Team Member') : pick('助手', 'Assistant'));
                return (
                  <button
                    key={cand.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    data-testid="trusted-partner-option"
                    onClick={() =>
                      setTrustedDraft((prev) =>
                        prev.includes(cand.id) ? prev.filter((id) => id !== cand.id) : [...prev, cand.id],
                      )
                    }
                    className={`flex min-h-[42px] w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition ${
                      checked ? 'bg-[var(--accent-soft)]/70' : 'hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    {cand.type === 'group' ? (
                      <GroupAvatar
                        threadId={cand.rawId || cand.id}
                        members={cand.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
                        fallbackName={displayName}
                        size={26}
                      />
                    ) : (
                      <AgentAvatar name={displayName} grad={candAgent?.grad ?? 0} size={26} />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-[var(--ink)]">{displayName}</div>
                      <div className="truncate text-[11px] text-[var(--ink-3)]">{subLabel}</div>
                    </div>
                    <span
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition ${
                        checked ? 'bg-[var(--accent)] text-white' : 'border border-[var(--sep)] bg-transparent'
                      }`}
                    >
                      {checked && <Check size={11} strokeWidth={3} />}
                    </span>
                  </button>
                );
              })}
          </div>
        </>
      )}
    </div>
  );
}
