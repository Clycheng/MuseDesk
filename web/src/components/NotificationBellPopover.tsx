import type { RefObject } from 'react';
import { Check, CheckCheck } from 'lucide-react';
import type { NotifyLevel } from '@musedesk/core';
import type { DesktopNotificationStatus } from '@/lib/browserNotifications';

export type PickFn = (zh: string, en: string) => string;

export function computeBellDot(
  notifyLevel: NotifyLevel,
  unreadTotal: number,
  tier1Total: number,
  replyNeededCount = 0,
): 'urgent' | 'reply' | null {
  if (notifyLevel === 'mute') return null;
  if (tier1Total > 0) return 'urgent';
  if (notifyLevel === 'important') return replyNeededCount > 0 ? 'reply' : null;
  return replyNeededCount > 0 || unreadTotal > 0 ? 'reply' : null;
}

export interface NotificationBellPopoverProps {
  popRef: RefObject<HTMLDivElement | null>;
  pos: { top: number; left: number; width: number };
  notifyLevel: NotifyLevel;
  unreadTotal: number;
  desktopStatus: DesktopNotificationStatus;
  requesting: boolean;
  pick: PickFn;
  onChangeLevel: (level: NotifyLevel) => void;
  onEnableDesktop: () => void;
  onMarkAllReadAndClose: () => void;
}

export function NotificationBellPopover({
  popRef,
  pos,
  notifyLevel,
  unreadTotal,
  desktopStatus,
  requesting,
  pick,
  onChangeLevel,
  onEnableDesktop,
  onMarkAllReadAndClose,
}: NotificationBellPopoverProps) {
  const levelOptions: Array<{ value: NotifyLevel; testId: string; label: string; desc: string }> = [
    {
      value: 'all',
      testId: 'notify-level-all',
      label: pick('全部提醒', 'All alerts'),
      desc: pick('普通完成汇报和待你处理的消息都会提醒', 'Alert on routine updates as well as items needing you'),
    },
    {
      value: 'important',
      testId: 'notify-level-important',
      label: pick('仅待我处理', 'Needs me only'),
      desc: pick('只提醒审批、拍板、协作暂停和明确向你提问的消息', 'Only alert on approvals, sign-offs, pauses, and direct questions'),
    },
    {
      value: 'mute',
      testId: 'notify-level-mute',
      label: pick('静音', 'Muted'),
      desc: pick('关闭桌面通知和标签页红点，仅保留页内状态', 'Pause desktop alerts and tab badges; keep in-app status'),
    },
  ];

  return (
    <div
      ref={popRef}
      role="dialog"
      aria-label={pick('消息提醒设置', 'Notification Settings')}
      data-testid="notification-bell-popover"
      onClick={(e) => e.stopPropagation()}
      style={{ top: pos.top, left: pos.left, width: pos.width }}
      className="fixed z-[80] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.34)] backdrop-blur-2xl"
    >
      <div className="border-b border-[var(--sep)] px-3.5 py-2.5">
        <div className="text-[13px] font-semibold text-[var(--ink)]">{pick('消息提醒设置', 'Notification Settings')}</div>
      </div>

      <div role="radiogroup" aria-label={pick('消息提醒设置', 'Notification Settings')} className="space-y-1 p-2">
        {levelOptions.map((opt) => {
          const checked = notifyLevel === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={checked}
              data-testid={opt.testId}
              onClick={() => onChangeLevel(opt.value)}
              className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                checked ? 'bg-[var(--accent-soft)] text-[var(--ink)]' : 'text-[var(--ink)] hover:bg-[var(--fill-2)]'
              }`}
            >
              <span
                className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ${
                  checked
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white dark:border-[#0068d6] dark:bg-[#0068d6]'
                    : 'border-[var(--sep)] bg-[var(--surface-solid)]'
                }`}
              >
                {checked && <Check size={10} strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold">{opt.label}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-[var(--ink-2)]">{opt.desc}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-[var(--sep)] px-3.5 py-3">
        <div className="text-xs font-semibold text-[var(--ink)]">{pick('桌面通知', 'Desktop notifications')}</div>
        <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-2)]">
          {pick('切到后台也能及时收到待处理提醒', 'Get notified when this tab is in the background')}
        </p>

        <div className="mt-2.5">
          {desktopStatus === 'default' && (
            <button
              type="button"
              data-testid="enable-desktop-notify-btn"
              disabled={requesting}
              onClick={onEnableDesktop}
              className="inline-flex h-8.5 w-full items-center justify-center rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-white transition hover:brightness-105 disabled:opacity-60 dark:bg-[#0068d6]"
            >
              {pick('开启桌面通知', 'Enable desktop notifications')}
            </button>
          )}
          {desktopStatus === 'granted' && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803d] dark:text-[#4ade80]">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#22c55e]" />
              <span>{pick('桌面通知已开启', 'Desktop notifications enabled')}</span>
            </div>
          )}
          {desktopStatus === 'denied' && (
            <p className="text-[11px] leading-snug text-[var(--ink-3)]">
              {pick('浏览器已关闭通知权限，可在地址栏左侧重新开启', 'Notifications are blocked in your browser; re-enable them from the address bar')}
            </p>
          )}
          {desktopStatus === 'unsupported' && (
            <p className="text-[11px] leading-snug text-[var(--ink-3)]">
              {pick('当前浏览器不支持桌面通知', "Desktop notifications aren't supported in this browser")}
            </p>
          )}
        </div>
      </div>

      <div className="border-t border-[var(--sep)] px-3.5 py-2.5">
        <button
          type="button"
          data-testid="mark-all-read-btn"
          disabled={unreadTotal === 0}
          onClick={onMarkAllReadAndClose}
          className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <CheckCheck size={14} className="shrink-0" />
          <span>{pick('全部标为已读', 'Mark all as read')}</span>
        </button>
        <p className="mt-1.5 text-center text-[10.5px] leading-snug text-[var(--ink-3)]">
          {pick('仅清除未读计数和待回复标记，不清除待确认或拍板项', 'Clears unread counts and reply tags only; keeps pending approvals and sign-offs')}
        </p>
      </div>
    </div>
  );
}
