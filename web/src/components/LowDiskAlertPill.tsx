import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { formatStorageBytes, isLowDiskAlertDismissed } from '@/components/HostMaintenanceSection';
import { isNonOwnerHost } from '@/features/team/teamApi';
import { useT } from '@/lib/i18n';
import type { WsConnectionStatus } from '@/lib/ws';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Host, HostMaintenanceState } from '@/types/musedesk';

export function LowDiskAlertPill({
  host,
  wsStatus,
  maintenanceState,
  onRequestStatus,
  onOpenHostMaintenance,
}: {
  host: Host | null;
  wsStatus?: WsConnectionStatus;
  maintenanceState?: HostMaintenanceState;
  onRequestStatus?: (hostId: string) => void;
  onOpenHostMaintenance?: () => void;
}) {
  const { pick } = useT();
  const storeMaintenanceState = useWorkspaceStore((s) => (host ? s.hostMaintenanceByHostId[host.id] : undefined));
  const storeRequestStatus = useWorkspaceStore((s) => s.requestMaintenanceStatus);
  const effectiveState = maintenanceState ?? storeMaintenanceState;
  const effectiveRequestStatus = onRequestStatus ?? storeRequestStatus;

  const isNonOwner = !host || isNonOwnerHost(host);
  const isOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const [dismissedByHost, setDismissedByHost] = useState<Record<string, boolean>>({});
  const requestedHostRef = useRef<string>('');

  useEffect(() => {
    if (isNonOwner || !host || !isOnline) return;
    if (effectiveState && effectiveState.status !== 'idle') {
      requestedHostRef.current = host.id;
      return;
    }
    if (requestedHostRef.current === host.id) return;
    requestedHostRef.current = host.id;
    effectiveRequestStatus(host.id);
  }, [isNonOwner, host, isOnline, effectiveState, effectiveRequestStatus]);

  if (isNonOwner || !host) return null;
  const disk = effectiveState?.report?.disk;
  if (!disk?.lowDiskAlert) return null;
  if (dismissedByHost[host.id] || isLowDiskAlertDismissed(host.id)) return null;

  const freeLabel = formatStorageBytes(disk.freeBytes);

  return (
    <div
      data-testid="low-disk-alert-pill"
      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 pr-1 pl-2.5 text-xs font-semibold text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/18 dark:text-amber-300"
    >
      <button
        type="button"
        data-testid="low-disk-alert-pill-open"
        onClick={() => onOpenHostMaintenance?.()}
        title={pick(
          `主机磁盘剩余空间偏低（可用 ${freeLabel}，${disk.freePercent.toFixed(1)}%），点击打开存储与自维护管家`,
          `Low host disk space (${freeLabel} free, ${disk.freePercent.toFixed(1)}%). Click to open Storage & Self-Maintenance.`,
        )}
        className="inline-flex items-center gap-1.5 whitespace-nowrap transition hover:opacity-80"
      >
        <AlertTriangle size={13} className="shrink-0" aria-hidden="true" />
        <span>{pick(`磁盘偏低 · 余 ${freeLabel}`, `Low disk · ${freeLabel}`)}</span>
      </button>
      <button
        type="button"
        data-testid="low-disk-alert-pill-dismiss"
        aria-label={pick('本次会话关闭低磁盘提醒', 'Dismiss low disk alert for this session')}
        onClick={(e) => {
          e.stopPropagation();
          setDismissedByHost((prev) => ({ ...prev, [host.id]: true }));
        }}
        className="inline-flex h-5.5 w-5.5 items-center justify-center rounded-full text-amber-800/80 transition hover:bg-amber-900/12 dark:text-amber-200/80 dark:hover:bg-amber-300/20"
      >
        <X size={11} aria-hidden="true" />
      </button>
    </div>
  );
}
