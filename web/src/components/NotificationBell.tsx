import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellOff, Check, CheckCheck } from 'lucide-react';
import type { NotifyLevel } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import {
  getDesktopNotificationStatus,
  requestDesktopNotificationPermission,
  type DesktopNotificationStatus,
} from '@/lib/browserNotifications';

export interface NotificationBellProps {
  notifyLevel: NotifyLevel;
  onChangeLevel: (level: NotifyLevel) => void;
  unreadTotal: number;
  tier1Total: number;
  replyNeededCount?: number;
  onMarkAllRead: () => void;
}

export function NotificationBell({
  notifyLevel,
  onChangeLevel,
  unreadTotal,
  tier1Total,
  replyNeededCount = 0,
  onMarkAllRead,
}: NotificationBellProps) {
  const { pick } = useT();
  const [open, setOpen] = useState(false);
  const [desktopStatus, setDesktopStatus] = useState<DesktopNotificationStatus>(() =>
    getDesktopNotificationStatus(),
  );
  const [requesting, setRequesting] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 56,
    left: 12,
    width: 300,
  });

  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const width = Math.min(300, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12));
    const top = Math.min(rect.bottom + 8, window.innerHeight - 16);
    setPos({ top, left, width });
  }, []);

  useEffect(() => {
    if (!open) return;
    setDesktopStatus(getDesktopNotificationStatus());
    updatePosition();

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        (btnRef.current && target && btnRef.current.contains(target)) ||
        (popRef.current && target && popRef.current.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onResize = () => updatePosition();

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, updatePosition]);

  const handleEnableDesktop = async () => {
    if (requesting) return;
    setRequesting(true);
    try {
      const next = await requestDesktopNotificationPermission();
      setDesktopStatus(next);
    } finally {
      setRequesting(false);
    }
  };

  const isMuted = notifyLevel === 'mute';
  const bellDot: 'urgent' | 'reply' | null =
    notifyLevel === 'mute'
      ? null
      : tier1Total > 0
        ? 'urgent'
        : notifyLevel === 'important'
          ? replyNeededCount > 0
            ? 'reply'
            : null
          : replyNeededCount > 0 || unreadTotal > 0
            ? 'reply'
            : null;

  const levelOptions: Array<{
    value: NotifyLevel;
    testId: string;
    label: string;
    desc: string;
  }> = [
    {
      value: 'all',
      testId: 'notify-level-all',
      label: pick('全部提醒', 'All alerts'),
      desc: pick(
        '普通完成汇报和待你处理的消息都会提醒',
        'Alert on routine updates as well as items needing you',
      ),
    },
    {
      value: 'important',
      testId: 'notify-level-important',
      label: pick('仅待我处理', 'Needs me only'),
      desc: pick(
        '只提醒审批、拍板、协作暂停和明确向你提问的消息',
        'Only alert on approvals, sign-offs, pauses, and direct questions',
      ),
    },
    {
      value: 'mute',
      testId: 'notify-level-mute',
      label: pick('静音', 'Muted'),
      desc: pick(
        '关闭桌面通知和标签页红点，仅保留页内状态',
        'Pause desktop alerts and tab badges; keep in-app status',
      ),
    },
  ];

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-testid="notification-bell-btn"
        aria-label={pick('消息提醒设置', 'Notification Settings')}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={pick('消息提醒设置', 'Notification Settings')}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] transition hover:bg-[var(--fill-strong)] ${
          isMuted ? 'text-[var(--ink-3)]' : 'text-[var(--ink)]'
        }`}
      >
        {isMuted ? <BellOff size={15} /> : <Bell size={15} />}
        {bellDot && (
          <span
            aria-hidden="true"
            data-bell-dot={bellDot}
            className={`absolute top-1.5 right-1.5 h-[7px] w-[7px] rounded-full ring-2 ring-[var(--surface-solid)] ${
              bellDot === 'urgent'
                ? 'bg-[#d92d20] dark:bg-[#dc2626]'
                : 'bg-[var(--accent)] dark:bg-[#0068d6]'
            }`}
          />
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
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
              <div className="text-[13px] font-semibold text-[var(--ink)]">
                {pick('消息提醒设置', 'Notification Settings')}
              </div>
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
                      checked
                        ? 'bg-[var(--accent-soft)] text-[var(--ink)]'
                        : 'text-[var(--ink)] hover:bg-[var(--fill-2)]'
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
                      <span className="mt-0.5 block text-[11px] leading-snug text-[var(--ink-2)]">
                        {opt.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="border-t border-[var(--sep)] px-3.5 py-3">
              <div className="text-xs font-semibold text-[var(--ink)]">
                {pick('桌面通知', 'Desktop notifications')}
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-2)]">
                {pick(
                  '切到后台也能及时收到待处理提醒',
                  'Get notified when this tab is in the background',
                )}
              </p>

              <div className="mt-2.5">
                {desktopStatus === 'default' && (
                  <button
                    type="button"
                    data-testid="enable-desktop-notify-btn"
                    disabled={requesting}
                    onClick={() => void handleEnableDesktop()}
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
                    {pick(
                      '浏览器已关闭通知权限，可在地址栏左侧重新开启',
                      'Notifications are blocked in your browser; re-enable them from the address bar',
                    )}
                  </p>
                )}
                {desktopStatus === 'unsupported' && (
                  <p className="text-[11px] leading-snug text-[var(--ink-3)]">
                    {pick(
                      '当前浏览器不支持桌面通知',
                      "Desktop notifications aren't supported in this browser",
                    )}
                  </p>
                )}
              </div>
            </div>

            <div className="border-t border-[var(--sep)] px-3.5 py-2.5">
              <button
                type="button"
                data-testid="mark-all-read-btn"
                disabled={unreadTotal === 0}
                onClick={() => {
                  onMarkAllRead();
                  setOpen(false);
                }}
                className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <CheckCheck size={14} className="shrink-0" />
                <span>{pick('全部标为已读', 'Mark all as read')}</span>
              </button>
              <p className="mt-1.5 text-center text-[10.5px] leading-snug text-[var(--ink-3)]">
                {pick(
                  '仅清除未读计数和待回复标记，不清除待确认或拍板项',
                  'Clears unread counts and reply tags only; keeps pending approvals and sign-offs',
                )}
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
