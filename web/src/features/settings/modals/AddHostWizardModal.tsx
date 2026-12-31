import { useCallback, useEffect, useRef, useState } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { api } from '@/lib/api';
import { fmtCountdown } from '@/lib/constants';
import { copyTextWithFallback } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import {
  detectDefaultInstallPlatform,
  resolveInstallCommand,
  type InstallPlatform,
} from '@/lib/installPlatform';
import type { UIMode } from '@/lib/uiMode';
import type { PairCodeResponse } from '@/types/musedesk';
import { AddHostWizardBody, resolveWizardOrigin } from './AddHostWizardBody';

export function AddHostWizardModal({
  open,
  onClose,
  existingHostIds,
  uiMode = 'geek',
  onPaired,
  onCreateAgent,
}: {
  open: boolean;
  onClose: () => void;
  existingHostIds: string[];
  uiMode?: UIMode;
  onPaired: (hostId: string) => Promise<void>;
  onCreateAgent: () => void;
}) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [pair, setPair] = useState<PairCodeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [platform, setPlatform] = useState<InstallPlatform>(() => detectDefaultInstallPlatform());
  const [copied, setCopied] = useState(false);
  const [copyFallback, setCopyFallback] = useState(false);
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const [countdown, setCountdown] = useState('10:00');
  const [pairedName, setPairedName] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  const resetCopyState = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopied(false);
    setCopyFallback(false);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadCode = useCallback(async () => {
    setLoading(true);
    setError('');
    setPairedName('');
    resetCopyState();
    const r = await api.createPairCode();
    setLoading(false);
    if (!r.ok || !r.data.code) {
      setError(r.data.message || pickRef.current('获取配对码失败', 'Failed to generate pair code'));
      return;
    }
    setPair(r.data);
    setCountdown(fmtCountdown(r.data.expiresAt));
  }, [resetCopyState]);

  useEffect(() => {
    if (open) {
      setPlatform(detectDefaultInstallPlatform());
      resetCopyState();
      setCopyAnnouncement('');
      void loadCode();
    } else {
      setPair(null);
      resetCopyState();
    }
  }, [open, loadCode, resetCopyState]);

  useEffect(() => {
    if (!open || !pair || pairedName) return;
    const before = new Set(existingHostIds);
    let sec = 0;
    let busy = false;
    const id = window.setInterval(async () => {
      sec += 1;
      setCountdown(fmtCountdown(pair.expiresAt));
      if (sec % 2 === 0 && !busy) {
        busy = true;
        try {
          const hs = await api.listHosts();
          const added = hs.ok ? hs.data.hosts?.find((h) => !before.has(h.id)) : undefined;
          if (added) {
            window.clearInterval(id);
            setPairedName(added.name);
            await onPaired(added.id);
          }
        } finally {
          busy = false;
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, pair, pairedName, existingHostIds, onPaired]);

  const origin = resolveWizardOrigin(typeof window !== 'undefined' ? window.location.origin : undefined);
  const activeCommand = pair
    ? resolveInstallCommand(platform, pair.command, pair.windowsCommand, origin, pair.code)
    : '';

  const handlePlatformChange = (next: InstallPlatform) => {
    setPlatform(next);
    resetCopyState();
  };

  const handleCopy = async () => {
    if (!activeCommand) return;
    const ok = await copyTextWithFallback(activeCommand);
    if (!ok) {
      setCopyFallback(true);
      return;
    }
    setCopyFallback(false);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    setCopied(true);
    setCopyAnnouncement(pick('已复制安装命令', 'Install command copied'));
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <AddHostWizardBody
        isSimple={isSimple}
        pairedName={pairedName}
        loading={loading}
        error={error}
        pair={pair}
        platform={platform}
        activeCommand={activeCommand}
        copied={copied}
        copyFallback={copyFallback}
        copyAnnouncement={copyAnnouncement}
        countdown={countdown}
        onPlatformChange={handlePlatformChange}
        onCopy={() => void handleCopy()}
        onRetry={() => void loadCode()}
        onClose={onClose}
        onCreateAgent={onCreateAgent}
      />
    </ModalShell>
  );
}
