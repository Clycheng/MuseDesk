import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CheckCircle2,
  Loader2,
  MessageCircle,
  QrCode,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Unlink,
  X,
} from 'lucide-react';
import { hostWS } from '@/lib/ws';
import { APPLE_SPRING } from '@/lib/constants';
import { renderQrImageSrc, sanitizeHttpUrl } from '@/lib/qrCode';
import { WeixinQrPollController } from '@/lib/weixinQrPoll';
import { AppleSelect } from '@/components/AppleSelect';
import { useT } from '@/lib/i18n';
import type { Agent, Thread } from '@/types/musedesk';

interface ChannelStatusItem {
  kind: 'weixin' | 'feishu';
  enabled: boolean;
  configured: boolean;
  state: 'disabled' | 'disconnected' | 'connecting' | 'connected' | 'error';
  accountLabel?: string;
  detail?: string;
  lastError?: string;
}

interface ChannelsSnapshot {
  defaultThreadId?: string;
  channels?: ChannelStatusItem[];
  feishu?: {
    enabled: boolean;
    appId: string;
    hasAppSecret: boolean;
    domain: string;
  };
  weixin?: {
    enabled: boolean;
    loggedIn: boolean;
    botId?: string;
    userId?: string;
    baseUrl?: string;
  };
}

export function ChannelsModal({
  open,
  onClose,
  threads,
  agents,
}: {
  open: boolean;
  onClose: () => void;
  threads: Thread[];
  agents: Agent[];
}) {
  const { pick } = useT();
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [tab, setTab] = useState<'weixin' | 'feishu'>('weixin');
  const [snap, setSnap] = useState<ChannelsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  // WeChat ClawBot QR state
  const [qrBusy, setQrBusy] = useState(false);
  const [qrData, setQrData] = useState<{ qrcode: string; imgUrl: string; baseUrl: string } | null>(null);
  const [qrRenderedSrc, setQrRenderedSrc] = useState<string | null>(null);
  const [qrRenderError, setQrRenderError] = useState('');
  const [qrState, setQrState] = useState<'idle' | 'wait' | 'scaned' | 'confirmed' | 'expired' | 'error'>('idle');
  const [qrMsg, setQrMsg] = useState('');
  const pollCtrlRef = useRef<WeixinQrPollController | null>(null);
  const qrRenderSeqRef = useRef(0);

  // Feishu form state
  const [fsEnabled, setFsEnabled] = useState(true);
  const [fsAppId, setFsAppId] = useState('');
  const [fsAppSecret, setFsAppSecret] = useState('');
  const [fsDomain, setFsDomain] = useState<'feishu' | 'lark'>('feishu');
  const [fsSaving, setFsSaving] = useState(false);
  const [fsMsg, setFsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const stopPolling = () => {
    pollCtrlRef.current?.stop();
  };

  const requestWeixinQR = () => {
    stopPolling();
    setQrBusy(true);
    setQrRenderError('');
    setQrMsg('');
    if (!hostWS.send('channels.weixin.qr', '', '', {})) {
      setQrBusy(false);
      setQrState('error');
      setQrMsg(pick('主机当前离线，无法获取微信二维码，请检查本机连接后重试。', 'Host is offline. Check local connection and try again.'));
    }
  };

  useEffect(() => {
    if (!open) {
      stopPolling();
      qrRenderSeqRef.current += 1;
      setQrBusy(false);
      setQrData(null);
      setQrRenderedSrc(null);
      setQrRenderError('');
      setQrState('idle');
      setQrMsg('');
      setFsMsg(null);
      return;
    }
    setLoading(true);
    if (!hostWS.send('channels.status', '', '', {})) setLoading(false);

    const onEnv = (ev: Event) => {
      const env = (ev as CustomEvent<{ type?: string; body?: Record<string, unknown> }>).detail;
      if (!env || !env.type) return;
      const b = env.body || {};
      const p = pickRef.current;

      if (env.type === 'channels.status.result' || env.type === 'channels.feishu.result') {
        setLoading(false);
        setFsSaving(false);
        const s = b as unknown as ChannelsSnapshot;
        setSnap(s);
        if (s.feishu) {
          setFsEnabled(Boolean(s.feishu.enabled || !s.feishu.appId));
          if (s.feishu.appId) setFsAppId(s.feishu.appId);
          setFsDomain(s.feishu.domain === 'lark' ? 'lark' : 'feishu');
        }
        if (env.type === 'channels.feishu.result') {
          if (b.ok === false) {
            setFsMsg({ kind: 'err', text: String(b.error || '保存失败') });
          } else {
            setFsAppSecret('');
            setFsMsg({ kind: 'ok', text: p('飞书长连接配置已保存到本机并启动连接！', 'Feishu WebSocket config saved locally and started!') });
          }
        }
      } else if (env.type === 'channels.weixin.qr.result') {
        setQrBusy(false);
        if (!b.ok) {
          setQrState('error');
          setQrMsg(String(b.error || '获取微信二维码失败'));
          return;
        }
        const qrcode = String(b.qrcode || '');
        const imgUrl = String(b.qrcodeImgUrl || '');
        const baseUrl = String(b.baseUrl || '');
        const qrPayload = imgUrl || qrcode;
        setQrData({ qrcode, imgUrl, baseUrl });
        setQrRenderedSrc(null);
        setQrRenderError('');
        setQrState('wait');
        setQrMsg(p('请使用手机微信右上角「+ → 扫一扫」扫描下方二维码', 'Open WeChat → tap "+" → Scan to scan the QR code below'));
        const renderSeq = ++qrRenderSeqRef.current;
        void renderQrImageSrc(qrPayload)
          .then((src) => {
            if (qrRenderSeqRef.current === renderSeq) setQrRenderedSrc(src);
          })
          .catch(() => {
            if (qrRenderSeqRef.current === renderSeq) {
              setQrRenderError(p('二维码绘制失败，请刷新重试或点下方链接打开。', 'Failed to render QR code. Please refresh or open link below.'));
            }
          });
        pollCtrlRef.current?.stop();
        const ctrl = new WeixinQrPollController(
          (payload) => hostWS.send('channels.weixin.poll', '', '', { ...payload }),
          undefined,
          () => {
            setQrState('error');
            setQrMsg(pickRef.current('主机连接已断开，请恢复在线后刷新二维码重试。', 'Host disconnected. Reconnect and refresh QR.'));
          },
        );
        pollCtrlRef.current = ctrl;
        ctrl.start(baseUrl, qrcode);
      } else if (env.type === 'channels.weixin.poll.result') {
        const decision = pollCtrlRef.current?.handleResult(b) ?? { kind: 'ignore' as const };
        if (decision.kind === 'ignore') return;
        if (decision.kind === 'error') {
          if (!decision.retrying) setQrState('error');
          setQrMsg(decision.retrying ? p(`扫码状态检查暂遇波动（${decision.error}），正在自动重试…`, `Poll error (${decision.error}), retrying…`) : decision.error);
          return;
        }
        if (decision.kind === 'scaned') {
          setQrState('scaned');
          setQrMsg(p('已扫码，请在手机微信上点击「确认登录」…', 'Scanned! Please tap Confirm in WeChat…'));
        } else if (decision.kind === 'confirmed') {
          setQrState('confirmed');
          setQrMsg(p('✅ 微信 ClawBot 绑定成功！现在直接在微信发消息即可指挥本机 AI。', '✅ WeChat ClawBot linked! Message your bot in WeChat anytime.'));
          setSnap(b as unknown as ChannelsSnapshot);
        } else if (decision.kind === 'expired') {
          setQrState('expired');
          setQrMsg(p('二维码已过期，请点击重新生成。', 'QR expired, click to regenerate.'));
        }
      }
    };

    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => {
      stopPolling();
      window.removeEventListener('musedesk:ws-envelope', onEnv);
    };
  }, [open]);

  const wxStatus = snap?.channels?.find((c) => c.kind === 'weixin');
  const fsStatus = snap?.channels?.find((c) => c.kind === 'feishu');

  const statusPill = (st?: ChannelStatusItem) => {
    if (!st || st.state === 'disabled' || !st.configured) {
      return <span className="rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">{pick('未接入', 'Not Linked')}</span>;
    }
    if (st.state === 'connected') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          {pick('已连通', 'Connected')}
        </span>
      );
    }
    if (st.state === 'connecting') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400">
          <Loader2 size={11} className="animate-spin" />
          {pick('连接中', 'Connecting')}
        </span>
      );
    }
    return <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">{st.state === 'error' ? pick('异常', 'Error') : pick('已暂停', 'Paused')}</span>;
  };

  const threadLabel = (th: Thread) => {
    if (th.type === 'group') return `${th.name || '群聊'} (群)`;
    const ag = agents.find((a) => a.id === th.agentId);
    return ag ? `${ag.name} · ${ag.engine}` : th.name || th.rawId;
  };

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
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/35 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="max-h-[90vh] w-full max-w-[580px] overflow-y-auto rounded-[28px] bg-[var(--surface-solid)] p-6 shadow-[0_32px_80px_-18px_rgba(0,0,0,0.38)] ring-1 ring-black/8 dark:ring-white/10"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-sky-500 text-white shadow-sm">
                  <Smartphone size={20} />
                </span>
                <div>
                  <h2 className="text-[19px] font-bold tracking-tight">
                    {pick('手机 IM 通道（微信 & 飞书）', 'Mobile IM Channels (WeChat & Feishu)')}
                  </h2>
                  <p className="text-xs text-[var(--ink-2)]">
                    {pick(
                      '本机节点直接外连，无需公网 IP；在微信或飞书里发消息，与网页端共享同一会话。',
                      'Connects outbound directly from your machine — zero public IP, synced with your workbench.',
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
              >
                <X size={15} />
              </button>
            </div>

            {/* Channel Tabs */}
            <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl bg-[var(--fill-2)] p-1.5">
              <button
                type="button"
                onClick={() => setTab('weixin')}
                className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${
                  tab === 'weixin'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <MessageCircle size={15} className="text-emerald-500" />
                  {pick('微信 ClawBot', 'WeChat ClawBot')}
                </span>
                {statusPill(wxStatus)}
              </button>
              <button
                type="button"
                onClick={() => setTab('feishu')}
                className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${
                  tab === 'feishu'
                    ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs'
                    : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Send size={15} className="text-sky-500" />
                  {pick('飞书长连接', 'Feishu / Lark WS')}
                </span>
                {statusPill(fsStatus)}
              </button>
            </div>

            {/* Default Agent Binding */}
            {threads.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--fill-2)]/70 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-[var(--ink-2)]">
                  {pick('默认接单 Agent / 群聊', 'Default Bound Thread')}
                </span>
                <div className="w-56">
                  <AppleSelect
                    value={snap?.defaultThreadId || ''}
                    onChange={(val) => hostWS.send('channels.setDefaultThread', '', '', { threadId: val })}
                    options={[
                      { value: '', label: pick('自动选择首个对话', 'Auto (first thread)') },
                      ...threads.map((th) => ({ value: th.rawId, label: threadLabel(th) })),
                    ]}
                  />
                </div>
              </div>
            )}

            {loading && !snap ? (
              <div className="flex items-center justify-center py-12 text-xs text-[var(--ink-2)]">
                <Loader2 size={18} className="mr-2 animate-spin text-[var(--accent)]" />
                {pick('正在读取本机通道状态…', 'Loading local channel status…')}
              </div>
            ) : tab === 'weixin' ? (
              <div className="mt-4 space-y-4">
                <div className="rounded-2xl border border-[var(--sep)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                        <span>{pick('腾讯官方 iLink · 个人微信扫码直连', 'Official Tencent iLink · WeChat QR Link')}</span>
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-300">
                          {pick('实验通道', 'Experimental')}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[var(--ink-2)]">
                        {pick(
                          '手机微信 8.0.70+ 开启 ClawBot 插件即可扫码绑定。个人微信通道随微信侧接口策略存在波动风险，重要审批建议同时配合手机网页或飞书使用。',
                          'Scan from WeChat 8.0.70+ → Settings → Plugins → ClawBot. Experimental channel subject to WeChat API changes; keep mobile web or Feishu as backup.',
                        )}
                      </p>
                    </div>
                  </div>

                  {snap?.weixin?.loggedIn && qrState !== 'wait' && qrState !== 'scaned' ? (
                    <div className="mt-4 space-y-3">
                      <div className="flex items-center justify-between rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <CheckCircle2 size={15} />
                          {pick('已绑定微信账号：', 'Linked WeChat: ')}
                          <code className="font-mono">{snap.weixin.userId || snap.weixin.botId || 'ClawBot'}</code>
                        </span>
                      </div>
                      {wxStatus?.lastError && (
                        <div className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-300">
                          {wxStatus.lastError}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => hostWS.send('channels.weixin.toggle', '', '', { enabled: !snap.weixin?.enabled, logout: false })}
                          className="h-9 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold hover:bg-[var(--fill-strong)]"
                        >
                          {snap.weixin.enabled ? pick('暂停轮询', 'Pause') : pick('恢复连接', 'Resume')}
                        </button>
                        <button
                          type="button"
                          onClick={() => hostWS.send('channels.weixin.toggle', '', '', { enabled: false, logout: true })}
                          className="inline-flex h-9 items-center gap-1 rounded-full bg-red-500/12 px-4 text-xs font-semibold text-red-500 hover:bg-red-500/20"
                        >
                          <Unlink size={13} />
                          {pick('解绑微信', 'Unlink')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 flex flex-col items-center rounded-2xl bg-[var(--fill-2)]/70 p-4 text-center">
                      {(qrData?.imgUrl || qrData?.qrcode) && (qrState === 'wait' || qrState === 'scaned') ? (
                        <>
                          {qrRenderedSrc ? (
                            <img
                              src={qrRenderedSrc}
                              alt="WeChat ClawBot QR"
                              className="h-48 w-48 rounded-2xl bg-white p-2 shadow-sm"
                            />
                          ) : qrRenderError ? (
                            <div className="flex h-48 w-48 items-center justify-center rounded-2xl bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                              {qrRenderError}
                            </div>
                          ) : (
                            <div className="flex h-48 w-48 items-center justify-center rounded-2xl bg-white shadow-sm">
                              <Loader2 size={22} className="animate-spin text-emerald-500" />
                            </div>
                          )}
                          <p className="mt-3 text-xs font-medium text-[var(--ink)]">{qrMsg}</p>
                          <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
                            <button
                              type="button"
                              disabled={qrBusy}
                              onClick={requestWeixinQR}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-50"
                            >
                              <RefreshCw size={11} className={qrBusy ? 'animate-spin' : ''} />
                              {pick('刷新二维码', 'Refresh QR')}
                            </button>
                            {sanitizeHttpUrl(qrData.imgUrl) && (
                              <a
                                href={sanitizeHttpUrl(qrData.imgUrl) || undefined}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[11px] font-semibold text-[var(--accent)] underline"
                              >
                                {pick('新窗口打开授权页', 'Open auth link')}
                              </a>
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <QrCode size={34} className="text-emerald-500 opacity-85" />
                          <p className="mt-2 text-xs text-[var(--ink-2)]">
                            {qrMsg || pick('点击下方按钮生成专属绑定二维码，扫码后自动保存凭证到本机。', 'Generate a QR code to link your personal WeChat locally.')}
                          </p>
                          <button
                            type="button"
                            disabled={qrBusy}
                            onClick={requestWeixinQR}
                            className="mt-3 inline-flex h-9.5 items-center gap-1.5 rounded-full bg-emerald-500 px-5 text-xs font-semibold text-white shadow-sm transition hover:brightness-105 disabled:opacity-50"
                          >
                            {qrBusy ? <Loader2 size={14} className="animate-spin" /> : <QrCode size={14} />}
                            {qrBusy ? pick('正在请求腾讯 iLink…', 'Requesting iLink QR…') : pick('生成微信扫码二维码', 'Generate WeChat QR Code')}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="rounded-2xl border border-[var(--sep)] p-4">
                  <div className="text-sm font-bold">{pick('飞书自建应用 · 官方 WebSocket 长连接', 'Feishu / Lark Official WebSocket')}</div>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-xs text-[var(--ink-2)]">
                    <li>{pick('在飞书开放平台创建企业自建应用，开启「机器人」能力并开通 im:message 权限。', 'Create an app on Feishu/Lark Open Platform and enable Bot + im:message permissions.')}</li>
                    <li>{pick('事件与回调选择「使用长连接接收事件」，订阅「接收消息 v2.0 (im.message.receive_v1)」。', 'Choose WebSocket Long Connection and subscribe to im.message.receive_v1.')}</li>
                    <li>{pick('在下方填入 App ID 与 App Secret，本机节点立刻建立加密长连接（支持流式 Markdown 卡片）。', 'Enter App ID & App Secret below to start outbound WebSocket instantly.')}</li>
                  </ol>

                  <div className="mt-4 space-y-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">App ID</label>
                      <input
                        type="text"
                        value={fsAppId}
                        onChange={(e) => setFsAppId(e.target.value)}
                        placeholder="cli_a1b2c3d4e5f6..."
                        className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
                        App Secret {snap?.feishu?.hasAppSecret && <span className="font-normal text-emerald-500">({pick('本机已保存，留空则沿用', 'Saved locally')})</span>}
                      </label>
                      <input
                        type="password"
                        value={fsAppSecret}
                        onChange={(e) => setFsAppSecret(e.target.value)}
                        placeholder={snap?.feishu?.hasAppSecret ? '••••••••••••' : '输入飞书应用 App Secret'}
                        className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-xl bg-[var(--fill-2)] p-1 text-xs">
                        {(['feishu', 'lark'] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setFsDomain(d)}
                            className={`rounded-lg px-3 py-1 font-semibold transition ${
                              fsDomain === d ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)]'
                            }`}
                          >
                            {d === 'feishu' ? '飞书 (中国)' : 'Lark (Global)'}
                          </button>
                        ))}
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={fsEnabled}
                          onChange={(e) => setFsEnabled(e.target.checked)}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        {pick('启用长连接', 'Enable WS')}
                      </label>
                    </div>

                    {fsStatus?.lastError && (
                      <div className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-300">
                        {fsStatus.lastError}
                      </div>
                    )}
                    {fsMsg && (
                      <div
                        className={`rounded-xl px-3 py-2 text-xs font-medium ${
                          fsMsg.kind === 'ok'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-500/12 text-red-600 dark:text-red-400'
                        }`}
                      >
                        {fsMsg.text}
                      </div>
                    )}

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => hostWS.send('channels.status', '', '', {})}
                        className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink-2)]"
                      >
                        <RefreshCw size={12} /> {pick('刷新状态', 'Refresh')}
                      </button>
                      <button
                        type="button"
                        disabled={fsSaving || !fsAppId.trim() || (!fsAppSecret.trim() && !snap?.feishu?.hasAppSecret)}
                        onClick={() => {
                          setFsSaving(true);
                          setFsMsg(null);
                          hostWS.send('channels.feishu.save', '', '', {
                            enabled: fsEnabled,
                            appId: fsAppId.trim(),
                            appSecret: fsAppSecret.trim(),
                            domain: fsDomain,
                          });
                        }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-sm disabled:opacity-45"
                      >
                        {fsSaving && <Loader2 size={13} className="animate-spin" />}
                        {pick('保存并连接飞书', 'Save & Connect')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Quick Slash Commands Reference */}
            <div className="mt-4 rounded-2xl bg-[var(--fill-2)]/65 p-3.5 text-[11.5px] text-[var(--ink-2)]">
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <Sparkles size={13} className="text-[var(--accent)]" />
                {pick('在微信 / 飞书里可直接使用的快捷指令', 'Slash Commands Available in WeChat & Feishu')}
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                {['/agents', '/switch 1', '/use codex', '/use claude', '/use antigravity', '/quota', '/stop', '允许 / 拒绝'].map((cmd) => (
                  <span key={cmd} className="rounded-lg bg-[var(--surface-solid)] px-2 py-0.5 text-[var(--ink)] ring-1 ring-black/5 dark:ring-white/8">
                    {cmd}
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="text-emerald-500" />
              {pick('所有微信 Token 与飞书密钥仅保存在你的电脑 ~/.musedesk/channels.json，绝不上传云端。', 'All WeChat tokens & Feishu secrets stay 100% locally in ~/.musedesk/channels.json.')}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
