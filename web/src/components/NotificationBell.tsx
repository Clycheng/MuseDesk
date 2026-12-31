import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellOff } from 'lucide-react';
import type { NotifyLevel } from '@musedesk/core';
import { useT } from '@/lib/i18n';
import {
  getDesktopNotificationStatus,
  requestDesktopNotificationPermission,
  type DesktopNotificationStatus,
} from '@/lib/browserNotifications';
import { computeBellDot, NotificationBellPopover } from './NotificationBellPopover';

export { computeBellDot } from './NotificationBellPopover';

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
  const [desktopStatus, setDesktopStatus] = useState<DesktopNotificationStatus>(() => getDesktopNotificationStatus());
  const [requesting, setRequesting] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({ top: 56, left: 12, width: 300 });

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
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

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
  const bellDot = computeBellDot(notifyLevel, unreadTotal, tier1Total, replyNeededCount);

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
              bellDot === 'urgent' ? 'bg-[#d92d20] dark:bg-[#dc2626]' : 'bg-[var(--accent)] dark:bg-[#0068d6]'
            }`}
          />
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <NotificationBellPopover
            popRef={popRef}
            pos={pos}
            notifyLevel={notifyLevel}
            unreadTotal={unreadTotal}
            desktopStatus={desktopStatus}
            requesting={requesting}
            pick={pick}
            onChangeLevel={onChangeLevel}
            onEnableDesktop={() => void handleEnableDesktop()}
            onMarkAllReadAndClose={() => {
              onMarkAllRead();
              setOpen(false);
            }}
          />,
          document.body,
        )}
    </>
  );
}
