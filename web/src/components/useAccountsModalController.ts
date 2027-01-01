import { useEffect, useMemo, useRef, useState } from 'react';
import { UI_TO_ENG } from '@/lib/constants';
import { hostWS } from '@/lib/ws';
import type { EngineKey } from '@/types/musedesk';
import {
  type AccountFeedback, type AccountPoolItem, type AccountPoolSnapshot,
  COPY_FEEDBACK_MS, countAccountsForEngine, filterAccountsByEngine,
  mapAccountActionResult, PROBE_TIMEOUT_MS, type PickText, validateNewAccountName,
} from './accountsModalLogic';

interface UseAccountsModalControllerArgs {
  open: boolean;
  initialEngine: EngineKey;
  snapshot: AccountPoolSnapshot | null;
  onClose: () => void;
  pick: PickText;
}

export function useAccountsModalController({ open, initialEngine, snapshot, onClose, pick }: UseAccountsModalControllerArgs) {
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [tab, setTab] = useState<EngineKey>(initialEngine);
  const [probing, setProbing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [feedback, setFeedback] = useState<AccountFeedback | null>(null);
  const [confirmDeleteAcct, setConfirmDeleteAcct] = useState<AccountPoolItem | null>(null);
  const probeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const clearTimer = (ref: { current: number | null }) => {
    if (ref.current !== null) { window.clearTimeout(ref.current); ref.current = null; }
  };
  const clearAllTimers = () => { clearTimer(probeTimerRef); clearTimer(copyTimerRef); };

  useEffect(() => () => clearAllTimers(), []);

  useEffect(() => {
    if (open) {
      setTab(initialEngine); setAdding(false); setNewName(''); setFeedback(null); setConfirmDeleteAcct(null);
      hostWS.send('accounts.list', '', '', {});
    } else {
      clearAllTimers(); setProbing(false); setCopiedId('');
    }
  }, [open, initialEngine]);

  useEffect(() => {
    if (!open) return;
    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent<{ type?: string; body?: Record<string, unknown> }>).detail;
      if (!env?.type) return;
      if (env.type === 'accounts.state') {
        clearTimer(probeTimerRef);
        setProbing(false);
      } else if (env.type === 'accounts.action.result') {
        const mapped = mapAccountActionResult(env.body, pickRef.current);
        if (mapped.ok) { setAdding(false); setNewName(''); setConfirmDeleteAcct(null); }
        setFeedback(mapped.feedback);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('musedesk:ws-envelope', onEnv);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('musedesk:ws-envelope', onEnv);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const rawEngine = UI_TO_ENG[tab];
  const engineAccounts = useMemo(() => filterAccountsByEngine(snapshot, tab), [snapshot, tab]);
  const countFor = (engine: EngineKey) => countAccountsForEngine(snapshot, engine);
  const selectTab = (engine: EngineKey) => { setTab(engine); setAdding(false); setFeedback(null); };

  const triggerProbe = (accountId = '') => {
    setProbing(true); setFeedback(null); clearTimer(probeTimerRef);
    hostWS.send('accounts.probe', '', '', { engine: rawEngine, accountId });
    probeTimerRef.current = window.setTimeout(() => { probeTimerRef.current = null; setProbing(false); }, PROBE_TIMEOUT_MS);
  };

  const handleCreate = () => {
    const check = validateNewAccountName(newName, pick);
    if (!check.ok) { setFeedback(check.feedback); return; }
    setFeedback(null);
    hostWS.send('accounts.add', '', '', { engine: rawEngine, name: check.name });
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id); clearTimer(copyTimerRef);
    copyTimerRef.current = window.setTimeout(() => { copyTimerRef.current = null; setCopiedId(''); }, COPY_FEEDBACK_MS);
  };

  const setActiveAccount = (accountId: string) => hostWS.send('accounts.setActive', '', '', { engine: rawEngine, accountId });
  const toggleAutoRotate = () => hostWS.send('accounts.setAutoRotate', '', '', { enabled: !(snapshot?.autoRotate ?? true) });
  const confirmDelete = () => {
    if (confirmDeleteAcct) hostWS.send('accounts.delete', '', '', { accountId: confirmDeleteAcct.id });
    setConfirmDeleteAcct(null);
  };

  return {
    tab, probing, adding, newName, copiedId, feedback, confirmDeleteAcct, engineAccounts,
    setNewName, setConfirmDeleteAcct, selectTab, countFor, triggerProbe, handleCreate, copyText,
    startAdd: () => { setAdding(true); setFeedback(null); },
    cancelAdd: () => setAdding(false),
    setActiveAccount, toggleAutoRotate, confirmDelete,
  };
}
