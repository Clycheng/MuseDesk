import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronRight, Copy, FolderGit2, Layers, Loader2, Server, Trash2, Users } from 'lucide-react';
import { getMuseDeskPlugins } from '@musedesk/core';
import { api } from '@/lib/api';
import { APPLE_SPRING, ENGINE_FULL, ENGINES, fmtCountdown, ROLES } from '@/lib/constants';
import { BillingSlot } from '@/plugins/edition';
import type { WsConnectionStatus } from '@/lib/ws';
import { AgentAvatar, EngineLogo, HostIcon } from '@/components/Avatar';
import type { Agent, EngineKey, Host, PairCodeResponse, Skill, User, WorkspaceInfo } from '@/types/musedesk';

function ModalShell({ open, onClose, wide, children }: { open: boolean; onClose: () => void; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-5 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.96 }}
            transition={APPLE_SPRING}
            className={`max-h-[calc(100vh-40px)] w-full overflow-y-auto rounded-[28px] bg-[var(--surface-solid)] p-6 shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 dark:ring-white/10 ${
              wide ? 'max-w-[540px]' : 'max-w-[450px]'
            }`}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function CreateAgentModal({
  open,
  onClose,
  host,
  existingCount,
  workspaces = [],
  defaultWorkspacePath = '',
  wsStatus = 'connected',
  probingEngines = false,
  creating = false,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  existingCount: number;
  workspaces?: WorkspaceInfo[];
  defaultWorkspacePath?: string;
  wsStatus?: WsConnectionStatus;
  probingEngines?: boolean;
  creating?: boolean;
  onCreate: (name: string, role: string, engine: EngineKey, workspacePath?: string) => boolean | void;
}) {
  const preferred = (host && ENGINES.find((e) => host.engines[e]?.logged)) || 'Antigravity';
  const [name, setName] = useState('');
  const [role, setRole] = useState('前端工程师');
  const [engine, setEngine] = useState<EngineKey>(preferred);
  const [workspacePath, setWorkspacePath] = useState(defaultWorkspacePath);
  const [submitted, setSubmitted] = useState(false);

  const realWorkspaces = workspaces.filter(
    (w) => w.id !== 'ws_shared' && w.rootPath && w.name !== 'Codex 任务区' && w.name !== 'Claude 临时工作区',
  );

  useEffect(() => {
    if (open) {
      setName('');
      setRole('前端工程师');
      setEngine((host && ENGINES.find((e) => host.engines[e]?.logged)) || 'Antigravity');
      setWorkspacePath(defaultWorkspacePath || '__general__');
      setSubmitted(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (submitted && !creating && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, open, onClose]);

  const logged = host ? Boolean(host.engines[engine]?.logged) : false;
  const isConnecting = wsStatus === 'connecting' || wsStatus === 'reconnecting';
  const hostOnline = Boolean(host && host.status === 'online' && wsStatus === 'connected');
  const canCreate = hostOnline && !probingEngines && logged && !creating;

  const buttonLabel = creating
    ? '创建中…'
    : isConnecting
      ? '连接主机中…'
      : probingEngines
        ? '检测终端中…'
        : !hostOnline
          ? '主机未在线'
          : !logged
            ? '该引擎未登录'
            : '创建';

  return (
    <ModalShell open={open} onClose={creating ? () => {} : onClose}>
      <div className="flex flex-col items-center text-center">
        <AgentAvatar name={name.trim() || '?'} grad={existingCount} size={72} />
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">创建 Agent</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">一个 Agent 就是一个长期对话，之后随时可以拉它进群或切换引擎。</p>
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">名字</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：前端助手"
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <div>
          <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">擅长</div>
          <div className="flex flex-wrap gap-2">
            {ROLES.map((r) => (
              <button
                key={r.name}
                type="button"
                onClick={() => {
                  setRole(r.name);
                  if (!name.trim() && r.def) setName(r.def);
                }}
                className={`h-8.5 rounded-full px-3.5 text-[13px] font-medium transition ${
                  role === r.name
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                }`}
              >
                {r.name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
            <span className="inline-flex items-center gap-1">
              <FolderGit2 size={12} /> 项目工作目录（可选）
            </span>
            <span className="font-normal text-[var(--ink-3)]">纯聊/写方案可不绑定</span>
          </div>
          <div className="mb-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setWorkspacePath('__general__')}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                workspacePath === '__general__' || !workspacePath
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                  : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
              }`}
            >
              不绑定项目（通用）
            </button>
            {realWorkspaces.slice(0, 6).map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWorkspacePath(w.rootPath)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                  workspacePath === w.rootPath
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]'
                    : 'bg-[var(--fill-2)] text-[var(--ink-2)] hover:bg-[var(--fill)]'
                }`}
              >
                {w.name}
              </button>
            ))}
          </div>
          <input
            value={workspacePath === '__general__' ? '' : workspacePath}
            onChange={(e) => setWorkspacePath(e.target.value)}
            placeholder="留空则使用干净通用目录（~/.musedesk/general），或填写任意本机项目路径"
            className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
            <span>驱动它的 AI</span>
            {(isConnecting || probingEngines) && (
              <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
                <Loader2 size={12} className="animate-spin" />
                {isConnecting ? '正在连接主机…' : '正在检测三个终端…'}
              </span>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--fill)] p-1">
            {ENGINES.map((e) => {
              const eLogged = Boolean(host?.engines[e]?.logged);
              return (
                <button
                  key={e}
                  type="button"
                  onClick={() => setEngine(e)}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition ${
                    engine === e ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${eLogged ? 'bg-[#34c759]' : 'bg-[var(--ink-3)]'}`} />
                  {e}
                </button>
              );
            })}
          </div>
          <p className={`mt-2 text-xs leading-relaxed ${isConnecting || probingEngines || logged ? 'text-[var(--ink-2)]' : 'text-red-500'}`}>
            {!host
              ? '请先接入主机。'
              : isConnecting
                ? `正在建立与 ${host.name} 的加密通道，请稍候…`
                : probingEngines
                  ? `正在实时检测 ${host.name} 上三个终端的登录状态…`
                  : !hostOnline
                    ? `${host.name} 当前离线，请先在本机启动 musedesk-node start。`
                    : logged
                      ? `运行在 ${host.name}，使用本机已登录的 ${ENGINE_FULL[engine]}。`
                      : `${ENGINE_FULL[engine]} 在 ${host.name} 上尚未登录。请切换绿点已登录引擎，或在本机终端执行 ${
                          engine === 'Claude' ? 'claude auth login' : engine === 'Codex' ? 'codex login' : 'agy auth login'
                        }。`}
          </p>
        </div>
      </div>

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          disabled={creating}
          onClick={onClose}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
        >
          取消
        </button>
        <button
          type="button"
          disabled={!canCreate}
          onClick={() => {
            const ok = onCreate(name.trim() || `${role}${existingCount + 1}`, role, engine, workspacePath.trim() || undefined);
            if (ok === true) {
              setSubmitted(true);
            } else if (ok === undefined) {
              onClose();
            }
          }}
          className="inline-flex h-10.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white shadow-[0_8px_18px_-8px_var(--accent)] transition disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
        >
          {(creating || isConnecting || probingEngines) && <Loader2 size={15} className="animate-spin" />}
          {buttonLabel}
        </button>
      </div>
    </ModalShell>
  );
}

export function CreateGroupModal({
  open,
  onClose,
  agents,
  wsStatus = 'connected',
  creating = false,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  agents: Agent[];
  wsStatus?: WsConnectionStatus;
  creating?: boolean;
  onCreate: (name: string, memberRawIds: string[], leadRawId: string) => boolean | void;
}) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setPicked([]);
      setErr('');
      setSubmitted(false);
    }
  }, [open]);

  useEffect(() => {
    if (submitted && !creating && open) {
      setSubmitted(false);
      onClose();
    }
  }, [submitted, creating, open, onClose]);

  const toggle = (rawId: string) => {
    setErr('');
    setPicked((prev) => (prev.includes(rawId) ? prev.filter((x) => x !== rawId) : [...prev, rawId]));
  };

  const canCreate = picked.length >= 2 && wsStatus === 'connected' && !creating;

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Users size={26} />
        </span>
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">发起群聊</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">全群共用一份代码和上下文账本，成员之间接力干活。</p>
      </div>

      <div className="mt-5 space-y-4">
        <div>
          <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">群名</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：核心功能协同群"
            className="h-11 w-full rounded-xl bg-[var(--fill-2)] px-3.5 text-[15px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
          />
        </div>

        <div>
          <div className="mb-1.5 text-xs font-semibold text-[var(--ink-2)]">选择成员</div>
          <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
            {agents.length === 0 ? (
              <div className="p-4 text-sm text-[var(--ink-3)]">当前主机还没有 Agent，请先创建至少 2 个 Agent。</div>
            ) : (
              agents.map((a) => {
                const idx = picked.indexOf(a.rawId);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggle(a.rawId)}
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-[var(--fill)]"
                  >
                    <AgentAvatar name={a.name} grad={a.grad} size={34} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-sm font-semibold">
                        <span className="truncate">{a.name}</span>
                        {idx === 0 && (
                          <span className="rounded-full bg-[var(--fill-strong)] px-2 py-0.5 text-[10.5px] font-semibold">
                            组长
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--ink-2)]">
                        {a.role} · {a.engine}
                      </div>
                    </div>
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full border transition ${
                        idx >= 0
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                          : 'border-[var(--ink-3)]'
                      }`}
                    >
                      {idx >= 0 && <Check size={14} strokeWidth={3} />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          <p className={`mt-2 text-xs ${err ? 'text-red-500' : 'text-[var(--ink-2)]'}`}>
            {err || '第一个选中的成员担任组长，负责拆解任务并分配给其他人。'}
          </p>
        </div>
      </div>

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          disabled={creating}
          onClick={onClose}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold disabled:opacity-45"
        >
          取消
        </button>
        <button
          type="button"
          disabled={!canCreate}
          onClick={() => {
            if (picked.length < 2) {
              setErr('至少选 2 个 Agent 才能拉群');
              return;
            }
            const ok = onCreate(name.trim(), picked, picked[0]);
            if (ok === true) setSubmitted(true);
            else if (ok === undefined) onClose();
          }}
          className="inline-flex h-10.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] text-sm font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-45"
        >
          {creating && <Loader2 size={15} className="animate-spin" />}
          {creating ? '创建中…' : wsStatus !== 'connected' ? '连接主机中…' : picked.length < 2 ? '至少选 2 位成员' : '创建群聊'}
        </button>
      </div>
    </ModalShell>
  );
}

export function SkillsModal({
  open,
  onClose,
  skills,
  onInstall,
  onToggle,
  onDelete,
}: {
  open: boolean;
  onClose: () => void;
  skills: Skill[];
  onInstall: (source: string) => Promise<boolean>;
  onToggle: (name: string, enabled: boolean) => Promise<void>;
  onDelete?: (name: string) => Promise<void>;
}) {
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);

  const handleInstall = async () => {
    if (!source.trim() || busy) return;
    setBusy(true);
    const ok = await onInstall(source.trim());
    setBusy(false);
    if (ok) setSource('');
  };

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <Layers size={26} />
        </span>
        <h2 className="mt-3 text-[21px] font-bold tracking-tight">全局技能中心</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          你只管安装一次，自动同步到 Claude Code、Codex 与Antigravity，并通过本地 MCP 自动按需触发——无需手动输入斜杠命令。
        </p>
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
          <Check size={13} strokeWidth={2.6} />
          Agent 智能自动调用已开启
        </div>
      </div>

      <div className="mt-5 flex gap-2">
        <input
          value={source}
          onChange={(e) => setSource(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleInstall();
          }}
          placeholder="GitHub 仓库，例如 obra/superpowers"
          className="h-11 flex-1 rounded-xl bg-[var(--fill-2)] px-3.5 font-mono text-[13px] outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleInstall()}
          className="h-11 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy ? '安装中…' : '安装'}
        </button>
      </div>

      <div className="mt-5">
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">已安装</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {skills.length === 0 ? (
            <div className="p-4 text-sm text-[var(--ink-3)]">
              还没有安装全局技能。在上方输入 GitHub 仓库地址即可安装并自动同步。
            </div>
          ) : (
            skills.map((s) => (
              <div key={s.name} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-[13.5px] font-semibold">{s.name}</div>
                  <div className="truncate text-xs text-[var(--ink-2)]">{s.description}</div>
                </div>
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => void onDelete(s.name)}
                    className="rounded-lg p-1.5 text-[var(--ink-3)] hover:bg-red-500/10 hover:text-red-500"
                    title="移除技能"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={s.enabled}
                  onClick={() => void onToggle(s.name, !s.enabled)}
                  className={`relative h-7.5 w-12.5 shrink-0 rounded-full transition-colors ${
                    s.enabled ? 'bg-[#34c759]' : 'bg-[var(--fill-strong)]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 h-6.5 w-6.5 rounded-full bg-white shadow transition-transform ${
                      s.enabled ? 'translate-x-5' : ''
                    }`}
                  />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="mt-6">
        <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
          完成
        </button>
      </div>
    </ModalShell>
  );
}

export function AddHostWizardModal({
  open,
  onClose,
  existingHostIds,
  onPaired,
  onCreateAgent,
}: {
  open: boolean;
  onClose: () => void;
  existingHostIds: string[];
  onPaired: (hostId: string) => Promise<void>;
  onCreateAgent: () => void;
}) {
  const [pair, setPair] = useState<PairCodeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState('10:00');
  const [pairedName, setPairedName] = useState('');

  const loadCode = useCallback(async () => {
    setLoading(true);
    setError('');
    setPairedName('');
    const r = await api.createPairCode();
    setLoading(false);
    if (!r.ok || !r.data.code) {
      setError(r.data.message || '获取配对码失败');
      return;
    }
    setPair(r.data);
    setCountdown(fmtCountdown(r.data.expiresAt));
  }, []);

  useEffect(() => {
    if (open) void loadCode();
    else setPair(null);
  }, [open, loadCode]);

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

  return (
    <ModalShell open={open} onClose={onClose} wide>
      {pairedName ? (
        <div className="flex flex-col items-center py-3 text-center">
          <span className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-[#34c759] text-white shadow-lg">
            <Check size={32} strokeWidth={3} />
          </span>
          <h2 className="mt-4 text-[22px] font-bold">主机已接入</h2>
          <p className="mt-1 text-sm text-[var(--ink-2)]">{pairedName} 已成功连入，现在可以创建你的第一个 Agent。</p>
          <div className="mt-6 flex w-full gap-2.5">
            <button type="button" onClick={onClose} className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold">
              稍后
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateAgent();
              }}
              className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white"
            >
              创建 Agent
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col items-center text-center">
            <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Server size={26} />
            </span>
            <h2 className="mt-3 text-[21px] font-bold tracking-tight">在你的电脑终端运行</h2>
            <p className="mt-1 text-sm text-[var(--ink-2)]">支持 macOS 与 Linux；运行后自动下载 6MB 单文件并加密配对。</p>
          </div>

          <div className="mt-5">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-[var(--ink-2)]">
                <Loader2 size={16} className="animate-spin" /> 正在生成配对码…
              </div>
            ) : error ? (
              <div className="rounded-2xl bg-red-500/10 p-4 text-center text-sm text-red-500">
                {error}
                <button type="button" onClick={loadCode} className="ml-3 underline">
                  重试
                </button>
              </div>
            ) : (
              pair && (
                <>
                  <div className="flex items-start gap-3 rounded-2xl bg-[#14161f] p-3.5 font-mono text-[12.5px] leading-relaxed text-zinc-100 shadow-md">
                    <code className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                      <span className="text-zinc-500">$ </span>
                      {pair.command}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(pair.command).catch(() => {});
                        setCopied(true);
                        window.setTimeout(() => setCopied(false), 1600);
                      }}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 font-sans text-xs font-semibold ${
                        copied ? 'bg-[#30d158] text-black' : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      {copied ? '已复制' : '复制'}
                    </button>
                  </div>

                  <div className="mt-6 flex flex-col items-center gap-1.5 text-center">
                    <div className="relative mb-2 h-16 w-16">
                      <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                      <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                      <span className="radar-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" />
                      <span className="absolute inset-5 rounded-full bg-[var(--accent)] shadow-[0_0_0_6px_var(--accent-soft)]" />
                    </div>
                    <div className="text-[15px] font-semibold">等待主机上线</div>
                    <div className="font-mono text-xs text-[var(--ink-2)]">
                      配对码 <b>{pair.code}</b> · {countdown} 后失效
                    </div>
                  </div>
                </>
              )
            )}
          </div>

          <div className="mt-6">
            <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
              关闭
            </button>
          </div>
        </>
      )}
    </ModalShell>
  );
}

export function HostDetailModal({
  open,
  onClose,
  host,
  agentCount,
  enabledSkillCount,
  onAddHost,
  onRemoveHost,
}: {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agentCount: number;
  enabledSkillCount: number;
  onAddHost: () => void;
  onRemoveHost: (hostId: string) => Promise<boolean>;
}) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!open) setArmed(false);
  }, [open]);

  if (!host) return null;

  return (
    <ModalShell open={open} onClose={onClose} wide>
      <div className="flex flex-col items-center text-center">
        <HostIcon kind={host.kind} size={62} />
        <h2 className="mt-3 text-[21px] font-bold">{host.name}</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          {host.os} {host.arch} · {host.status === 'online' ? '在线' : '离线'}
        </p>
      </div>

      <div className="mt-5">
        <div className="mb-2 text-xs font-semibold text-[var(--ink-2)]">三个 AI 终端</div>
        <div className="divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)]">
          {ENGINES.map((e) => {
            const en = host.engines[e];
            const hint =
              e === 'Claude'
                ? '在本机终端执行 claude auth login 登录'
                : e === 'Codex'
                  ? '在本机终端执行 codex login 登录'
                  : '在 Antigravity 应用中登录账号';
            return (
              <div key={e} className="flex items-center gap-3 px-4 py-3">
                <EngineLogo engine={e} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{ENGINE_FULL[e]}</div>
                  <div className="truncate text-xs text-[var(--ink-2)]">{en?.logged ? en.account || '已登录' : hint}</div>
                </div>
                {en?.logged ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34c759]">
                    <Check size={14} strokeWidth={2.8} /> 已登录
                  </span>
                ) : (
                  <span className="text-xs text-[var(--ink-3)]">未登录</span>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--ink-2)]">登录态与源码仅保存在本机，服务端拿不到你的任何账号凭证。</p>
      </div>

      <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
        <div className="flex items-center justify-between px-4 py-3">
          <span>Agent</span>
          <span className="text-[var(--ink-2)]">{agentCount} 个</span>
        </div>
        <div className="flex items-center justify-between px-4 py-3">
          <span>已启用全局技能</span>
          <span className="text-[var(--ink-2)]">{enabledSkillCount} 个</span>
        </div>
      </div>

      <button
        type="button"
        onClick={async () => {
          if (!armed) {
            setArmed(true);
            return;
          }
          const ok = await onRemoveHost(host.id);
          if (ok) onClose();
        }}
        className="mt-4 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left transition hover:bg-red-500/10"
      >
        <div className="text-sm font-semibold text-red-500">{armed ? '再点一次，确认解绑这台主机' : '解绑这台主机'}</div>
        <div className="text-xs text-[var(--ink-2)]">断开远程通道，你的本机代码和 AI 登录状态不受影响</div>
      </button>

      <div className="mt-6 flex gap-2.5">
        <button
          type="button"
          onClick={() => {
            onClose();
            onAddHost();
          }}
          className="h-10.5 flex-1 rounded-full bg-[var(--fill)] text-sm font-semibold"
        >
          接入新主机
        </button>
        <button type="button" onClick={onClose} className="h-10.5 flex-1 rounded-full bg-[var(--accent)] text-sm font-semibold text-white">
          完成
        </button>
      </div>
    </ModalShell>
  );
}

export function AccountModal({
  open,
  onClose,
  user,
  hostCount,
  agentCount,
  skillCount,
  activeHost,
  onOpenHost,
  onOpenSkills,
  onLogout,
}: {
  open: boolean;
  onClose: () => void;
  user: User | null;
  hostCount: number;
  agentCount: number;
  skillCount: number;
  activeHost: Host | null;
  onOpenHost: () => void;
  onOpenSkills: () => void;
  onLogout: () => Promise<void>;
}) {
  if (!user) return null;
  const initial = (user.displayName || user.email || 'U').slice(0, 1).toUpperCase();

  const billing = getMuseDeskPlugins().billing;

  return (
    <ModalShell open={open} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <span className="inline-flex h-18 w-18 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-blue-600 text-3xl font-bold text-white shadow-md">
          {initial}
        </span>
        <h2 className="mt-3 text-[21px] font-bold">{user.displayName || user.email}</h2>
        <p className="text-sm text-[var(--ink-2)]">{user.email}</p>
      </div>

      <div className="mt-5 rounded-[22px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#bf5af2] p-5 text-white shadow-[0_18px_36px_-18px_rgba(10,132,255,0.8)]">
        <div className="text-lg font-bold">{billing.planTitle(user)}</div>
        <div className="text-xs opacity-85">{billing.planSubtitle(user)}</div>
        <div className="mt-4 flex gap-6">
          <div>
            <div className="text-xl font-bold tabular-nums">{hostCount}</div>
            <div className="text-xs opacity-80">台主机</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{agentCount}</div>
            <div className="text-xs opacity-80">个 Agent</div>
          </div>
          <div>
            <div className="text-xl font-bold tabular-nums">{skillCount}</div>
            <div className="text-xs opacity-80">个技能</div>
          </div>
        </div>
        <BillingSlot identity={user} />
      </div>

      <div className="mt-4 divide-y divide-[var(--sep)] overflow-hidden rounded-2xl bg-[var(--fill-2)] text-sm">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenHost();
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div>
            <div className="font-medium">{activeHost ? '主机和终端' : '接入第一台主机'}</div>
            <div className="text-xs text-[var(--ink-2)]">
              {activeHost ? `${activeHost.name} · ${activeHost.status === 'online' ? '在线' : '离线'}` : '生成配对码连接你的电脑'}
            </div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </button>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSkills();
          }}
          className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-[var(--fill)]"
        >
          <div>
            <div className="font-medium">全局技能</div>
            <div className="text-xs text-[var(--ink-2)]">装一次，所有在线主机自动同步</div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </button>

        <Link to="/" onClick={onClose} className="flex w-full items-center justify-between px-4 py-3 hover:bg-[var(--fill)]">
          <div>
            <div className="font-medium">官网与开源架构</div>
            <div className="text-xs text-[var(--ink-2)]">返回 MuseDesk 首页</div>
          </div>
          <ChevronRight size={16} className="text-[var(--ink-3)]" />
        </Link>
      </div>

      <button
        type="button"
        onClick={async () => {
          onClose();
          await onLogout();
        }}
        className="mt-3 w-full rounded-2xl bg-[var(--fill-2)] px-4 py-3 text-left text-sm font-semibold text-red-500 hover:bg-red-500/10"
      >
        退出登录
      </button>

      <div className="mt-5">
        <button type="button" onClick={onClose} className="h-10.5 w-full rounded-full bg-[var(--fill)] text-sm font-semibold">
          完成
        </button>
      </div>
    </ModalShell>
  );
}
