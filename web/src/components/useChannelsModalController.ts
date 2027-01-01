import { useEffect, useRef, useState } from 'react';
import { renderQrImageSrc } from '@/lib/qrCode';
import { WeixinQrPollController } from '@/lib/weixinQrPoll';
import { hostWS } from '@/lib/ws';
import { extractFeishuFormSync, extractWeixinQrPayload, mapWeixinPollDecision, type PickTextFn } from './channelsModalLogic';
import type { ChannelsSnapshot, FeishuMsg, WeixinQrData, WeixinQrState } from './channelsTypes';

export function useChannelsModalController(open: boolean, pick: PickTextFn) {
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
      setQrBusy(false); setQrData(null); setQrRenderedSrc(null);
      setQrRenderError(''); setQrState('idle'); setQrMsg(''); setFsMsg(null);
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
        setLoading(false); setFsSaving(false);
        const s = b as unknown as ChannelsSnapshot;
        setSnap(s);
        const synced = extractFeishuFormSync(s);
        if (synced) { setFsEnabled(synced.enabled); if (synced.appId) setFsAppId(synced.appId); setFsDomain(synced.domain); }
        if (env.type === 'channels.feishu.result') {
          if (b.ok === false) setFsMsg({ kind: 'err', text: String(b.error || '保存失败') });
          else { setFsAppSecret(''); setFsMsg({ kind: 'ok', text: p('飞书长连接配置已保存到本机并启动连接！', 'Feishu WebSocket config saved locally and started!') }); }
        }
      } else if (env.type === 'channels.weixin.qr.result') {
        setQrBusy(false);
        const parsed = extractWeixinQrPayload(b);
        if (!parsed.ok) { setQrState('error'); setQrMsg(parsed.error); return; }
        const { qrcode, imgUrl, baseUrl } = parsed.data;
        setQrData(parsed.data); setQrRenderedSrc(null); setQrRenderError(''); setQrState('wait');
        setQrMsg(p('请使用手机微信右上角「+ → 扫一扫」扫描下方二维码', 'Open WeChat → tap "+" → Scan to scan the QR code below'));
        const renderSeq = ++qrRenderSeqRef.current;
        void renderQrImageSrc(imgUrl || qrcode)
          .then((src) => { if (qrRenderSeqRef.current === renderSeq) setQrRenderedSrc(src); })
          .catch(() => { if (qrRenderSeqRef.current === renderSeq) setQrRenderError(p('二维码绘制失败，请刷新重试或点下方链接打开。', 'Failed to render QR code. Please refresh or open link below.')); });
        pollCtrlRef.current?.stop();
        const ctrl = new WeixinQrPollController(
          (payload) => hostWS.send('channels.weixin.poll', '', '', { ...payload }), undefined,
          () => { setQrState('error'); setQrMsg(pickRef.current('主机连接已断开，请恢复在线后刷新二维码重试。', 'Host disconnected. Reconnect and refresh QR.')); },
        );
        pollCtrlRef.current = ctrl;
        ctrl.start(baseUrl, qrcode);
      } else if (env.type === 'channels.weixin.poll.result') {
        const update = mapWeixinPollDecision(pollCtrlRef.current?.handleResult(b) ?? { kind: 'ignore' as const }, p);
        if (!update) return;
        if (update.nextState) setQrState(update.nextState);
        setQrMsg(update.msg);
        if (update.applySnap) setSnap(b as unknown as ChannelsSnapshot);
      }
    };

    window.addEventListener('musedesk:ws-envelope', onEnv);
    return () => { stopPolling(); window.removeEventListener('musedesk:ws-envelope', onEnv); };
  }, [open]);

  const handleSaveFeishu = () => {
    setFsSaving(true); setFsMsg(null);
    hostWS.send('channels.feishu.save', '', '', { enabled: fsEnabled, appId: fsAppId.trim(), appSecret: fsAppSecret.trim(), domain: fsDomain });
  };

  return {
    tab, setTab, snap, loading, qrBusy, qrData, qrRenderedSrc, qrRenderError, qrState, qrMsg,
    fsEnabled, setFsEnabled, fsAppId, setFsAppId, fsAppSecret, setFsAppSecret, fsDomain, setFsDomain, fsSaving, fsMsg,
    wxStatus: snap?.channels?.find((c) => c.kind === 'weixin'),
    fsStatus: snap?.channels?.find((c) => c.kind === 'feishu'),
    requestWeixinQR, handleSaveFeishu,
  };
}
