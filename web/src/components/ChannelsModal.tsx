import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, MessageCircle, Send, ShieldCheck, Smartphone, Sparkles, X } from 'lucide-react';
import { AppleSelect } from '@/components/AppleSelect';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS } from '@/lib/ws';
import type { Agent, Thread } from '@/types/musedesk';
import { ChannelsFeishuPanel } from './ChannelsFeishuPanel';
import { ChannelsWeixinPanel } from './ChannelsWeixinPanel';
import {
  buildDefaultThreadOptions,
  type PickTextFn,
  QUICK_SLASH_COMMANDS,
  resolveChannelStatusPill,
} from './channelsModalLogic';
import type { ChannelStatusItem } from './channelsTypes';
import { useChannelsModalController } from './useChannelsModalController';

function ChannelStatusPill({ st, pick }: { st?: ChannelStatusItem; pick: PickTextFn }) {
  const pill = resolveChannelStatusPill(st, pick);
  return (
    <span className={pill.className}>
      {pill.showDot && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
      {pill.showSpinner && <Loader2 size={11} className="animate-spin" />}
      {pill.label}
    </span>
  );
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
  const ctrl = useChannelsModalController(open, pick);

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
              <button type="button" onClick={() => ctrl.setTab('weixin')} className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${ctrl.tab === 'weixin' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                <span className="inline-flex items-center gap-2"><MessageCircle size={15} className="text-emerald-500" />{pick('微信 ClawBot', 'WeChat ClawBot')}</span>
                <ChannelStatusPill st={ctrl.wxStatus} pick={pick} />
              </button>
              <button type="button" onClick={() => ctrl.setTab('feishu')} className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-xs font-semibold transition ${ctrl.tab === 'feishu' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                <span className="inline-flex items-center gap-2"><Send size={15} className="text-sky-500" />{pick('飞书长连接', 'Feishu / Lark WS')}</span>
                <ChannelStatusPill st={ctrl.fsStatus} pick={pick} />
              </button>
            </div>

            {threads.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--fill-2)]/70 px-3.5 py-2.5 text-xs">
                <span className="font-semibold text-[var(--ink-2)]">{pick('默认接单 Agent / 群聊', 'Default Bound Thread')}</span>
                <div className="w-56">
                  <AppleSelect
                    value={ctrl.snap?.defaultThreadId || ''}
                    onChange={(val) => hostWS.send('channels.setDefaultThread', '', '', { threadId: val })}
                    options={buildDefaultThreadOptions(threads, agents, pick)}
                  />
                </div>
              </div>
            )}

            {ctrl.loading && !ctrl.snap ? (
              <div className="flex items-center justify-center py-12 text-xs text-[var(--ink-2)]">
                <Loader2 size={18} className="mr-2 animate-spin text-[var(--accent)]" />
                {pick('正在读取本机通道状态…', 'Loading local channel status…')}
              </div>
            ) : ctrl.tab === 'weixin' ? (
              <ChannelsWeixinPanel
                snap={ctrl.snap} wxStatus={ctrl.wxStatus} qrBusy={ctrl.qrBusy} qrData={ctrl.qrData}
                qrRenderedSrc={ctrl.qrRenderedSrc} qrRenderError={ctrl.qrRenderError} qrState={ctrl.qrState} qrMsg={ctrl.qrMsg}
                onRequestQR={ctrl.requestWeixinQR}
                onToggleWeixin={(enabled, logout) => hostWS.send('channels.weixin.toggle', '', '', { enabled, logout })}
              />
            ) : (
              <ChannelsFeishuPanel
                snap={ctrl.snap} fsStatus={ctrl.fsStatus} fsEnabled={ctrl.fsEnabled} fsAppId={ctrl.fsAppId} fsAppSecret={ctrl.fsAppSecret}
                fsDomain={ctrl.fsDomain} fsSaving={ctrl.fsSaving} fsMsg={ctrl.fsMsg}
                onChangeEnabled={ctrl.setFsEnabled} onChangeAppId={ctrl.setFsAppId} onChangeAppSecret={ctrl.setFsAppSecret} onChangeDomain={ctrl.setFsDomain}
                onRefreshStatus={() => hostWS.send('channels.status', '', '', {})}
                onSave={ctrl.handleSaveFeishu}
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
