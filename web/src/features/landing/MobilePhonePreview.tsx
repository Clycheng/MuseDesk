import { CheckCircle2, ClipboardCheck, type LucideIcon, MessageSquare, Mic, ShieldAlert, User, Users, XCircle } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { useT } from '@/lib/i18n';
import {
  MOBILE_NAV_TABS,
  type MobileNavTabId,
  type MobileVoicePreset,
  type PhoneDecision,
} from './mobileSecretaryHelpers';

const NAV_TAB_ICONS: Record<MobileNavTabId, LucideIcon> = {
  messages: MessageSquare,
  todo: ClipboardCheck,
  team: Users,
  me: User,
};

export interface MobilePhonePreviewProps {
  preset: MobileVoicePreset;
  decision: PhoneDecision;
  onDecisionChange: (next: PhoneDecision) => void;
}

export function MobilePhonePreview({ preset, decision, onDecisionChange }: MobilePhonePreviewProps) {
  const { pick } = useT();

  return (
    <div
      data-testid="mobile-secretary-stage"
      className="mx-auto w-full max-w-[360px] overflow-hidden rounded-[32px] border border-[var(--sep)] bg-[var(--surface-solid)] shadow-[0_24px_60px_-24px_rgba(15,23,42,0.22)]"
    >
      <div className="flex items-center justify-between border-b border-[var(--sep)] bg-[var(--surface-solid)] px-4 py-3">
        <div className="flex items-center gap-2">
          <AgentAvatar name={pick('秘书', 'Sec')} grad={2} rawId="sec-phone" size={28} status="idle" />
          <div>
            <div className="text-xs font-bold text-[var(--ink)]">{pick('平台秘书', 'Secretary')}</div>
            <div className="flex items-center gap-1 text-[10.5px] text-emerald-600 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>{pick('已加密连回本机', 'Encrypted link to host')}</span>
            </div>
          </div>
        </div>
        <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">Android</span>
      </div>

      <div className="space-y-3 bg-[var(--bg)]/65 p-3.5">
        <div className="flex flex-col items-end">
          <div className="inline-flex items-center gap-2 rounded-2xl rounded-br-md bg-[var(--accent)] px-3 py-2 text-xs font-medium text-white shadow-xs">
            <Mic size={13} />
            <span className="flex items-end gap-0.5" aria-hidden="true">
              <span className="h-2 w-0.5 rounded-full bg-white/85" />
              <span className="h-3.5 w-0.5 rounded-full bg-white" />
              <span className="h-2.5 w-0.5 rounded-full bg-white/80" />
              <span className="h-4 w-0.5 rounded-full bg-white" />
              <span className="h-2 w-0.5 rounded-full bg-white/85" />
            </span>
            <span className="tabular-nums">{preset.durationSec}&quot;</span>
          </div>
          <p className="mt-1 max-w-[88%] rounded-xl bg-[var(--surface-solid)] px-2.5 py-1.5 text-[11.5px] leading-snug text-[var(--ink)] ring-1 ring-black/5 dark:ring-white/8">
            {pick(preset.spoken.zh, preset.spoken.en)}
          </p>
        </div>

        <div className="flex items-start gap-2">
          <AgentAvatar name={pick('秘书', 'Sec')} grad={2} rawId="sec-phone" size={26} />
          <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-[var(--sep)] bg-[var(--surface-solid)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--ink)]">
            <p>{pick(preset.secretaryReply.zh, preset.secretaryReply.en)}</p>
            <div className="mt-1.5 inline-flex rounded-full bg-[var(--fill)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--ink-2)]">
              {pick(preset.assignedTo.zh, preset.assignedTo.en)}
            </div>
          </div>
        </div>

        <div data-testid="mobile-approval-card" className="rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-xs">
          <div className="flex items-start gap-2">
            <ShieldAlert size={14} className="mt-0.5 shrink-0 text-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">{pick('关键一步，等你拍板', 'Approval needed')}</div>
              <div className="mt-0.5 text-xs font-semibold text-[var(--ink)]">{pick(preset.approvalAction.zh, preset.approvalAction.en)}</div>
            </div>
          </div>

          {decision === 'pending' ? (
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button" data-testid="mobile-reject-btn" onClick={() => onDecisionChange('rejected')}
                className="h-8 rounded-xl bg-[var(--fill)] text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"
              >
                {pick('先拒绝', 'Reject')}
              </button>
              <button
                type="button" data-testid="mobile-approve-btn" onClick={() => onDecisionChange('approved')}
                className="h-8 rounded-xl bg-[var(--accent)] text-xs font-semibold text-white transition hover:brightness-110"
              >
                {pick('批准执行', 'Approve')}
              </button>
            </div>
          ) : (
            <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-[var(--fill)]/70 px-2.5 py-1.5 text-[11px] font-semibold">
              <span className="flex items-center gap-1.5">
                {decision === 'approved' ? (
                  <>
                    <CheckCircle2 size={13} className="text-emerald-500" />
                    <span className="text-emerald-700 dark:text-emerald-300">{pick(preset.approvedMsg.zh, preset.approvedMsg.en)}</span>
                  </>
                ) : (
                  <>
                    <XCircle size={13} className="text-amber-500" />
                    <span className="text-amber-700 dark:text-amber-300">{pick('已拦截，未执行该动作', 'Blocked safely')}</span>
                  </>
                )}
              </span>
              <button type="button" onClick={() => onDecisionChange('pending')} className="shrink-0 text-[10.5px] text-[var(--accent)] hover:underline">
                {pick('重置', 'Reset')}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--sep)] bg-[var(--surface-solid)] px-3.5 py-2.5">
        <div className="flex h-9 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold text-[var(--ink)]">
          <Mic size={13} className="text-[var(--accent)]" />
          <span>{pick('按住 说话', 'Hold to talk')}</span>
        </div>
      </div>

      <div data-testid="mobile-android-4tabs" className="grid grid-cols-4 border-t border-[var(--sep)] bg-[var(--surface-solid)] px-2 py-2">
        {MOBILE_NAV_TABS.map((t) => {
          const Icon = NAV_TAB_ICONS[t.id];
          return (
            <div key={t.id} className={`flex flex-col items-center gap-0.5 text-[10px] font-semibold ${t.active ? 'text-[var(--accent)]' : 'text-[var(--ink-3)]'}`}>
              <Icon size={15} />
              <span>{pick(t.zh, t.en)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
