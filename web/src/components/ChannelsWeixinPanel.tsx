import { CheckCircle2, Loader2, QrCode, RefreshCw, Unlink } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { sanitizeHttpUrl } from '@/lib/qrCode';
import type { ChannelsSnapshot, ChannelStatusItem, WeixinQrData, WeixinQrState } from './channelsTypes';

export interface ChannelsWeixinPanelProps {
  snap: ChannelsSnapshot | null;
  wxStatus?: ChannelStatusItem;
  qrBusy: boolean;
  qrData: WeixinQrData | null;
  qrRenderedSrc: string | null;
  qrRenderError: string;
  qrState: WeixinQrState;
  qrMsg: string;
  onRequestQR: () => void;
  onToggleWeixin: (enabled: boolean, logout: boolean) => void;
}

export function ChannelsWeixinPanel({
  snap,
  wxStatus,
  qrBusy,
  qrData,
  qrRenderedSrc,
  qrRenderError,
  qrState,
  qrMsg,
  onRequestQR,
  onToggleWeixin,
}: ChannelsWeixinPanelProps) {
  const { pick } = useT();
  const safeImgUrl = qrData ? sanitizeHttpUrl(qrData.imgUrl) : null;

  return (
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
                onClick={() => onToggleWeixin(!snap.weixin?.enabled, false)}
                className="h-9 rounded-full bg-[var(--fill)] px-4 text-xs font-semibold hover:bg-[var(--fill-strong)]"
              >
                {snap.weixin.enabled ? pick('暂停轮询', 'Pause') : pick('恢复连接', 'Resume')}
              </button>
              <button
                type="button"
                onClick={() => onToggleWeixin(false, true)}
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
                    onClick={onRequestQR}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-50"
                  >
                    <RefreshCw size={11} className={qrBusy ? 'animate-spin' : ''} />
                    {pick('刷新二维码', 'Refresh QR')}
                  </button>
                  {safeImgUrl && (
                    <a
                      href={safeImgUrl}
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
                  {qrMsg ||
                    pick(
                      '点击下方按钮生成专属绑定二维码，扫码后自动保存凭证到本机。',
                      'Generate a QR code to link your personal WeChat locally.',
                    )}
                </p>
                <button
                  type="button"
                  disabled={qrBusy}
                  onClick={onRequestQR}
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
  );
}
