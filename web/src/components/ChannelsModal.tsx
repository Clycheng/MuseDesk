import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, MessageCircle, Send, ShieldCheck, Smartphone, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AppleSelect } from '@/components/AppleSelect';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { renderQrImageSrc } from '@/lib/qrCode';
import { WeixinQrPollController } from '@/lib/weixinQrPoll';
import { hostWS } from '@/lib/ws';
import type { Agent, Thread } from '@/types/musedesk';
import { ChannelsFeishuPanel } from './ChannelsFeishuPanel';
import { ChannelsWeixinPanel } from './ChannelsWeixinPanel';
import type { ChannelsSnapshot, ChannelStatusItem, FeishuMsg, WeixinQrData, WeixinQrState } from './channelsTypes';

const QUICK_SLASH_COMMANDS = ['/agents', '/switch 1', '/use codex', '/use claude', '/use antigravity', '/quota', '/stop', '允许 / 拒绝'];

function ChannelStatusPill({ st, pick }: { st?: ChannelStatusItem; pick: (zh: string, en: string) => string }) {
  if (!st || st.state === 'disabled' || !st.configured) {
    return <span className="rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)]">{pick('未接入', 'Not Linked')}</span>;
  }
  if (st.state === 'connected') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />{pick('已连通', 'Connected')}</span>;
  }
  if (st.state === 'connecting') {
    return <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400"><Loader2 size={11} className="animate-spin" />{pick('连接中', 'Connecting')}</span>;
  }
  return <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">{st.state === 'error' ? pick('异常', 'Error') : pick('已暂停', 'Paused')}</span>;
}

export function ChannelsModal({ open, onClose, threads, agents }: { open: boolean; onClose: () => void; threads: Thread[]; agents: Agent[] }) {
  const { pick } = useT();
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const [tab, setTab] = useState<'weixin' | 'feishu'>('weixin');
  const [snap, setSnap] = useState<ChannelsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  const [qrBusy, setQrBusy] = useState(false);
  const [qrData, setQrData] = useState<WeixinQrData | null>(null);
  const [qrRenderedSrc, setQrRenderedSrc] = useState<string | null>(null);
  const [qrRenderError, setQrRenderError] = useState('');
  const [qrState, setQrState] = useState<WeixinQrState>('idle');
  const [qrMsg, setQrMsg] = useState('');
  const pollCtrlRef = useRef<WeixinQrPollController | null>(null);
  const qrRenderSeqRef = useRef(0);

  const [fsEnabled, setFsEnabled] = useState(true);
  const [fsAppId, setFsAppId] = useState('');
  const [fsAppSecret, setFsAppSecret] = useState('');
  const [fsDomain, setFsDomain] = useState<'feishu' | 'lark'>('feishu');
  const [fsSaving, setFsSaving] = useState(false);
  const [fsMsg, setFsMsg] = useState<FeishuMsg | null>(null);

  const stopPolling = () => pollCtrlRef.current?.stop();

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
      if (!env?.type) return;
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
          if (b.ok === false) setFsMsg({ kind: 'err', text: String(b.error || '保存失败') });
          else {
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
        setQrData({ qrcode, imgUrl, baseUrl });
        setQrRenderedSrc(null);
        setQrRenderError('');
        setQrState('wait');
        setQrMsg(p('请使用手机微信右上角「+ → 扫一扫」扫描下方二维码', 'Open WeChat → tap "+" → Scan to scan the QR code below'));
        const renderSeq = ++qrRenderSeqRef.current;
        void renderQrImageSrc(imgUrl || qrcode)
          .then((src) => { if (qrRenderSeqRef.current === renderSeq) setQrRenderedSrc(src); })
          .catch(() => {
            if (qrRenderSeqRef.current === renderSeq) setQrRenderError(p('二维码绘制失败，请刷新重试或点下方链接打开。', 'Failed to render QR code. Please refresh or open link below.'));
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
        } else if (decision.kind === 'scaned') {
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
    return () => { stopPolling(); window.removeEventListener('musedesk:ws-envelope', onEnv); };
  }, [open]);

  const wxStatus = snap?.channels?.find((c) => c.kind === 'weixin');
  const fsStatus = snap?.channels?.find((c) => c.kind === 'feishu');
  const threadLabel = (th: Thread) => {
    if (th.type === 'group') return `${th.name || '群聊'} (群)`;
    const ag = agents.find((a) => a.id === th.agentId);
    return ag ? `${ag.name} · ${ag.engine}` : th.name || th.rawId;
  };
  const handleSaveFeishu = () => {
    setFsSaving(true);
    setFsMsg(null);
    hostWS.send('channels.feishu.save', '', '', { enabled: fsEnabled, appId: fsAppId.trim(), appSecret: fsAppSecret.trim(), domain: fsDomain });
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/35 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="max-h-[90vh] w-full max-w-[580px] overflow-y-auto rounded-[28px] bg-[var(--surface-solid)] p-6 shadow-[0_32px_80px_-18px_rgba(0,0,0,0.38)] ring-1 ring-black/8 dark:ring-white/10"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-sky-500 text-white shadow-sm"><Smartphone size={20} /></span>
                <div>
                  <h2 className="text-[19px] font-bold tracking-tight">{pick('手机 IM 通道（微信 & 飞书）', 'Mobile IM Channels (WeChat & Feishu)')}</h2>
                  <p className="text-xs text-[var(--ink-2)]">{pick('本机节点直接外连，无需公网 IP；在微信或飞书里发消息，与网页端共享同一会话。', 'Connects outbound directly from your machine — zero public IP, synced with your workbench.')}</p>
                </div>
              </div>
              <button type="button" onClick={onClose} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"><X size={15} /></button>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2 rounded-2xl bg-[var(--fill-2)] p-1.5">
              <button type="button" onClick={() => setTab('weixin')} className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${tab === 'weixin' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                <span className="inline-flex items-center gap-2"><MessageCircle size={15} className="text-emerald-500" />{pick('微信 ClawBot', 'WeChat ClawBot')}</span>
                <ChannelStatusPill st={wxStatus} pick={pick} />
              </button>
              <button type="button" onClick={() => setTab('feishu')} className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${tab === 'feishu' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                <span className="inline-flex items-center gap-2"><Send size={15} className="text-sky-500" />{pick('飞书长连接', 'Feishu / Lark WS')}</span>
                <ChannelStatusPill st={fsStatus} pick={pick} />
              </button>
            </div>

            {threads.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--fill-2)]/70 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-[var(--ink-2)]">{pick('默认接单 Agent / 群聊', 'Default Bound Thread')}</span>
                <div className="w-56">
                  <AppleSelect
                    value={snap?.defaultThreadId || ''}
                    onChange={(val) => hostWS.send('channels.setDefaultThread', '', '', { threadId: val })}
                    options={[{ value: '', label: pick('自动选择首个对话', 'Auto (first thread)') }, ...threads.map((th) => ({ value: th.rawId, label: threadLabel(th) }))]}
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
              <ChannelsWeixinPanel
                snap={snap} wxStatus={wxStatus} qrBusy={qrBusy} qrData={qrData}
                qrRenderedSrc={qrRenderedSrc} qrRenderError={qrRenderError} qrState={qrState} qrMsg={qrMsg}
                onRequestQR={requestWeixinQR}
                onToggleWeixin={(enabled, logout) => hostWS.send('channels.weixin.toggle', '', '', { enabled, logout })}
              />
            ) : (
              <ChannelsFeishuPanel
                snap={snap} fsStatus={fsStatus} fsEnabled={fsEnabled} fsAppId={fsAppId} fsAppSecret={fsAppSecret}
                fsDomain={fsDomain} fsSaving={fsSaving} fsMsg={fsMsg}
                onChangeEnabled={setFsEnabled} onChangeAppId={setFsAppId} onChangeAppSecret={setFsAppSecret} onChangeDomain={setFsDomain}
                onRefreshStatus={() => hostWS.send('channels.status', '', '', {})}
                onSave={handleSaveFeishu}
              />
            )}

            <div className="mt-4 rounded-2xl bg-[var(--fill-2)]/65 p-3.5 text-[11.5px] text-[var(--ink-2)]">
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <Sparkles size={13} className="text-[var(--accent)]" />
                {pick('在微信 / 飞书里可直接使用的快捷指令', 'Slash Commands Available in WeChat & Feishu')}
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                {QUICK_SLASH_COMMANDS.map((cmd) => (
                  <span key={cmd} className="rounded-lg bg-[var(--surface-solid)] px-2 py-0.5 text-[var(--ink)] ring-1 ring-black/5 dark:ring-white/8">{cmd}</span>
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
