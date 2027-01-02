import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Plug, Plus, Terminal, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ApiEngineFormSection } from '@/features/engines/ApiEngineFormSection';
import { EngineFormFooter, EngineFormStatusBanners } from '@/features/engines/EngineFormFooter';
import { EnginesListView } from '@/features/engines/EnginesListView';
import { PluginCliAdvancedSection } from '@/features/engines/PluginCliAdvancedSection';
import { PluginCliFormSection } from '@/features/engines/PluginCliFormSection';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { hostWS, type WsConnectionStatus } from '@/lib/ws';
import type { Agent, Host } from '@/types/musedesk';
import { useEnginesModalController } from './useEnginesModalController';

export interface EnginesModalProps {
  open: boolean;
  onClose: () => void;
  host: Host | null;
  agents: Agent[];
  wsStatus?: WsConnectionStatus;
  onFlash?: (text: string) => void;
}

export function EnginesModal({ open, onClose, host, agents, wsStatus = 'connected', onFlash }: EnginesModalProps) {
  const { pick, locale } = useT();
  const isEn = locale !== 'zh-CN';
  const ctrl = useEnginesModalController({ open, onClose, host, agents, wsStatus, onFlash, pick, isEn });

  if (typeof document === 'undefined') return null;

  return createPortal(
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onMouseDown={(e) => { if (e.target === e.currentTarget && !ctrl.saving && !ctrl.deleting) onClose(); }}
            className="fixed inset-0 z-[72] flex items-center justify-center bg-black/30 p-3 backdrop-blur-md sm:p-5"
          >
            <motion.div
              data-testid="engines-modal" initial={{ opacity: 0, y: 20, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.97 }} transition={APPLE_SPRING}
              className="flex max-h-[84dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-[28px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.34)] ring-1 ring-black/8 dark:ring-white/10"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-4 py-3.5 sm:px-5 sm:py-4">
                {ctrl.view === 'list' ? (
                  <>
                    <div className="min-w-0">
                      <h2 className="truncate text-[17px] font-bold tracking-tight sm:text-[18px]">{pick('模型与引擎管理', 'Models & Engines')}</h2>
                      {host && <p className="truncate text-xs text-[var(--ink-2)]">{host.name} · {ctrl.hostOnline ? pick('在线', 'Online') : pick('离线', 'Offline')}</p>}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                      <button type="button" data-testid="engines-add-btn" disabled={!ctrl.hostOnline} onClick={() => ctrl.openAddApiForm()} className="inline-flex h-8.5 items-center gap-1 rounded-full bg-[#0071e3] px-3 text-xs font-semibold whitespace-nowrap text-white shadow-[0_6px_14px_-6px_rgba(0,113,227,0.55)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0066cc] sm:px-3.5">
                        <Plus size={14} strokeWidth={2.6} /><span className="sm:hidden">{pick('添加', 'Add')}</span><span className="hidden sm:inline">{pick('添加引擎', 'Add Engine')}</span>
                      </button>
                      <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"><X size={16} /></button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex min-w-0 items-center gap-2">
                      <button type="button" onClick={ctrl.backToList} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]">
                        <ArrowLeft size={13} /><span>{pick('返回', 'Back')}</span>
                      </button>
                      <h2 className="truncate text-[16px] font-bold tracking-tight sm:text-[17px]">
                        {ctrl.editingEngine ? pick(`编辑 ${ctrl.editingEngine.displayName}`, `Edit ${ctrl.editingEngine.displayName}`) : pick('添加引擎', 'Add Engine')}
                      </h2>
                      {ctrl.editingEngine && (
                        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${ctrl.draft.category === 'plugin_cli' ? 'bg-teal-500/14 text-[#0f766e] dark:bg-teal-500/20 dark:text-[#5eead4]' : 'bg-[var(--fill)] text-[var(--ink-2)]'}`}>
                          {ctrl.draft.category === 'plugin_cli' && <Terminal size={10} />}
                          <span>{ctrl.draft.category === 'plugin_cli' ? pick('本机 CLI', 'Plugin CLI') : ctrl.draft.apiKind === 'api_anthropic' ? 'Anthropic API' : 'OpenAI API'}</span>
                        </span>
                      )}
                    </div>
                    <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)]"><X size={16} /></button>
                  </>
                )}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                {ctrl.view === 'list' ? (
                  <EnginesListView
                    host={host} hostOnline={ctrl.hostOnline} hostAgents={ctrl.hostAgents} loading={ctrl.loading} listError={ctrl.listError}
                    customEngines={ctrl.customEngines} claudeCompatList={ctrl.claudeCompatList} apiEngineList={ctrl.apiEngineList}
                    pluginCliList={ctrl.pluginCliList} togglingId={ctrl.togglingId} switchingModelId={ctrl.switchingModelId} itemTestState={ctrl.itemTestState}
                    onOpenAddApi={ctrl.openAddApiForm} onOpenAddPluginCli={ctrl.openAddPluginCliForm} onOpenEdit={ctrl.openEditForm}
                    onToggleEnabled={ctrl.handleToggleEnabled} onQuickSwitchModel={ctrl.handleQuickSwitchModel} onTestItem={ctrl.handleTestItem} onRequestDelete={ctrl.setDeleteTarget}
                    onRefreshStatus={() => { ctrl.fetchList(); hostWS.send('quota.refresh', '', '', {}); }} onFlash={onFlash}
                  />
                ) : (
                  <div className="space-y-4">
                    {!ctrl.editingEngine && (
                      <div role="tablist" data-testid="engine-category-switch" className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill)] p-1">
                        <button type="button" role="tab" data-testid="engine-category-api" aria-selected={ctrl.draft.category === 'api'} onClick={() => ctrl.switchAddCategory('api')} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${ctrl.draft.category === 'api' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                          <Plug size={13} /><span>{pick('兼容 API', 'Compatible API')}</span>
                        </button>
                        <button type="button" role="tab" data-testid="engine-category-plugin-cli" aria-selected={ctrl.draft.category === 'plugin_cli'} onClick={() => ctrl.switchAddCategory('plugin_cli')} className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${ctrl.draft.category === 'plugin_cli' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                          <Terminal size={13} /><span>{pick('本机插件 CLI', 'Local Plugin CLI')}</span>
                        </button>
                      </div>
                    )}
                    {ctrl.draft.category === 'api' ? (
                      <ApiEngineFormSection
                        draft={ctrl.draft} editingEngine={ctrl.editingEngine} slugTrimmed={ctrl.slugTrimmed} slugValid={ctrl.slugValid}
                        slugConflict={ctrl.slugConflict} advancedOpen={ctrl.advancedOpen} advancedSectionRef={ctrl.advancedSectionRef}
                        hostOnline={ctrl.hostOnline} testedModels={ctrl.formTestState.models}
                        onUpdateDraft={ctrl.updateDraft} onApplyPreset={ctrl.applyApiPreset} onToggleAdvanced={() => ctrl.setAdvancedOpen((v) => !v)}
                      />
                    ) : (
                      <>
                        <PluginCliFormSection draft={ctrl.draft} editingEngine={ctrl.editingEngine} focusedArgIdxRef={ctrl.focusedArgIdxRef} onUpdateDraft={ctrl.updateDraft} onApplyPreset={ctrl.applyPluginCliPreset} />
                        <PluginCliAdvancedSection
                          draft={ctrl.draft} editingEngine={ctrl.editingEngine} slugValid={ctrl.slugValid} slugConflict={ctrl.slugConflict}
                          advancedOpen={ctrl.advancedOpen} advancedSectionRef={ctrl.advancedSectionRef}
                          onUpdateDraft={ctrl.updateDraft} onToggleAdvanced={() => ctrl.setAdvancedOpen((v) => !v)}
                        />
                      </>
                    )}
                    <EngineFormStatusBanners category={ctrl.draft.category} formError={ctrl.formError} formTestState={ctrl.formTestState} />
                  </div>
                )}
              </div>

              {ctrl.view === 'form' && (
                <EngineFormFooter
                  category={ctrl.draft.category} editing={Boolean(ctrl.editingEngine)} hostOnline={ctrl.hostOnline}
                  saving={ctrl.saving} testStatus={ctrl.formTestState.status} onTest={ctrl.handleTestForm}
                  onCancel={ctrl.backToList} onSave={ctrl.handleSaveForm}
                />
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmDialog
        open={Boolean(ctrl.deleteTarget)}
        onCancel={() => !ctrl.deleting && ctrl.setDeleteTarget(null)}
        onConfirm={ctrl.handleConfirmDelete}
        tone="danger"
        title={ctrl.deleteTarget ? pick(`确认删除「${ctrl.deleteTarget.displayName}」？`, `Delete "${ctrl.deleteTarget.displayName}"?`) : ''}
        description={
          ctrl.deleteTarget && ctrl.deleteMeta
            ? ctrl.deleteMeta.affected.length === 0
              ? pick('将从本机配置移除该引擎，不影响其他引擎与已有对话记录。', 'This removes the engine from your local config. Other engines and chat history stay intact.')
              : ctrl.deleteMeta.fallbackName
                ? pick(`以下 ${ctrl.deleteMeta.affected.length} 位 Agent 正在使用该引擎：${ctrl.deleteMeta.listedNames}。删除后它们将自动切换为「${ctrl.deleteMeta.fallbackName}」，历史对话与记忆不受影响。`, `${ctrl.deleteMeta.affected.length} agent(s) currently use this engine: ${ctrl.deleteMeta.listedNames}. They will automatically switch to "${ctrl.deleteMeta.fallbackName}" with chat history and memory preserved.`)
                : pick(`以下 ${ctrl.deleteMeta.affected.length} 位 Agent 正在使用该引擎：${ctrl.deleteMeta.listedNames}。删除后当前没有其他可用引擎，它们将暂停回复，直到你重新登录终端或添加新引擎。`, `${ctrl.deleteMeta.affected.length} agent(s) currently use this engine: ${ctrl.deleteMeta.listedNames}. No other engine is ready, so they will pause until you sign in to a CLI or add a new engine.`)
            : ''
        }
        confirmLabel={ctrl.deleting ? pick('删除中…', 'Deleting…') : pick('确认删除', 'Delete Engine')}
      />
    </>,
    document.body,
  );
}
