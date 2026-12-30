import { Loader2, RefreshCw } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { ChannelsSnapshot, ChannelStatusItem, FeishuMsg } from './channelsTypes';

export interface ChannelsFeishuPanelProps {
  snap: ChannelsSnapshot | null;
  fsStatus?: ChannelStatusItem;
  fsEnabled: boolean;
  fsAppId: string;
  fsAppSecret: string;
  fsDomain: 'feishu' | 'lark';
  fsSaving: boolean;
  fsMsg: FeishuMsg | null;
  onChangeEnabled: (enabled: boolean) => void;
  onChangeAppId: (appId: string) => void;
  onChangeAppSecret: (appSecret: string) => void;
  onChangeDomain: (domain: 'feishu' | 'lark') => void;
  onRefreshStatus: () => void;
  onSave: () => void;
}

export function ChannelsFeishuPanel({
  snap,
  fsStatus,
  fsEnabled,
  fsAppId,
  fsAppSecret,
  fsDomain,
  fsSaving,
  fsMsg,
  onChangeEnabled,
  onChangeAppId,
  onChangeAppSecret,
  onChangeDomain,
  onRefreshStatus,
  onSave,
}: ChannelsFeishuPanelProps) {
  const { pick } = useT();

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-2xl border border-[var(--sep)] p-4">
        <div className="text-sm font-bold">{pick('飞书自建应用 · 官方 WebSocket 长连接', 'Feishu / Lark Official WebSocket')}</div>
        <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-xs text-[var(--ink-2)]">
          <li>
            {pick(
              '在飞书开放平台创建企业自建应用，开启「机器人」能力并开通 im:message 权限。',
              'Create an app on Feishu/Lark Open Platform and enable Bot + im:message permissions.',
            )}
          </li>
          <li>
            {pick(
              '事件与回调选择「使用长连接接收事件」，订阅「接收消息 v2.0 (im.message.receive_v1)」。',
              'Choose WebSocket Long Connection and subscribe to im.message.receive_v1.',
            )}
          </li>
          <li>
            {pick(
              '在下方填入 App ID 与 App Secret，本机节点立刻建立加密长连接（支持流式 Markdown 卡片）。',
              'Enter App ID & App Secret below to start outbound WebSocket instantly.',
            )}
          </li>
        </ol>

        <div className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">App ID</label>
            <input
              type="text"
              value={fsAppId}
              onChange={(e) => onChangeAppId(e.target.value)}
              placeholder="cli_a1b2c3d4e5f6..."
              className="h-9.5 w-full rounded-xl bg-[var(--fill-2)] px-3 font-mono text-xs outline-none focus:bg-[var(--surface-solid)] focus:ring-2 focus:ring-[var(--accent)]"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[var(--ink-2)]">
              App Secret{' '}
              {snap?.feishu?.hasAppSecret && (
                <span className="font-normal text-emerald-500">({pick('本机已保存，留空则沿用', 'Saved locally')})</span>
              )}
            </label>
            <input
              type="password"
              value={fsAppSecret}
              onChange={(e) => onChangeAppSecret(e.target.value)}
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
                  onClick={() => onChangeDomain(d)}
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
                onChange={(e) => onChangeEnabled(e.target.checked)}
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
              onClick={onRefreshStatus}
              className="inline-flex h-9 items-center gap-1 rounded-full bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink-2)]"
            >
              <RefreshCw size={12} /> {pick('刷新状态', 'Refresh')}
            </button>
            <button
              type="button"
              disabled={fsSaving || !fsAppId.trim() || (!fsAppSecret.trim() && !snap?.feishu?.hasAppSecret)}
              onClick={onSave}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 text-xs font-semibold text-white shadow-sm disabled:opacity-45"
            >
              {fsSaving && <Loader2 size={13} className="animate-spin" />}
              {pick('保存并连接飞书', 'Save & Connect')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
