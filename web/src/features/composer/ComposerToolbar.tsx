import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react';
import { motion } from 'framer-motion';
import { ArrowUp, Hash, ImagePlus, Lock, Shield, Square, Zap } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { ComposerEngineSwitcher } from '@/features/composer/ComposerEngineSwitcher';
import { WalkieTalkieToolbarButton } from '@/features/voice/WalkieTalkieButton';
import type { Agent, EngineKey, Host, Thread } from '@/types/musedesk';

export interface ComposerToolbarProps {
  activeHost: Host;
  activeThread: Thread;
  dmAgent: Agent | undefined;
  isSimple: boolean;
  isBusy: boolean;
  hasPayload: boolean;
  citeOpen: boolean;
  setCiteOpen: Dispatch<SetStateAction<boolean>>;
  citedCount: number;
  mentionOpen: boolean;
  setMentionOpen: Dispatch<SetStateAction<boolean>>;
  setMentionQuery: (v: string) => void;
  setMentionIndex: Dispatch<SetStateAction<number>>;
  fileInputRef: RefObject<HTMLInputElement | null>;
  composerEngineMenuRef: RefObject<HTMLDivElement | null>;
  composerEngineMenuOpen: boolean;
  setComposerEngineMenuOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  onSetAgentPermission: (agentId: string, mode: 'auto' | 'ask' | 'readonly') => void;
  onSwitchAgentEngine: (threadId: string, agentId: string, engine: EngineKey) => void;
  onOpenEnginesModal: () => void;
  onInterrupt: () => void;
  onSend: () => void;
  walkieModeActive?: boolean;
  walkieRecording?: boolean;
  ttsSpeaking?: boolean;
  onToggleWalkieMode?: () => void;
  snippetsSlot?: ReactNode;
}

export function ComposerToolbar({
  activeHost,
  activeThread,
  dmAgent,
  isSimple,
  isBusy,
  hasPayload,
  citeOpen,
  setCiteOpen,
  citedCount,
  mentionOpen,
  setMentionOpen,
  setMentionQuery,
  setMentionIndex,
  fileInputRef,
  composerEngineMenuRef,
  composerEngineMenuOpen,
  setComposerEngineMenuOpen,
  onSetAgentPermission,
  onSwitchAgentEngine,
  onOpenEnginesModal,
  onInterrupt,
  onSend,
  walkieModeActive = false,
  walkieRecording = false,
  ttsSpeaking = false,
  onToggleWalkieMode,
  snippetsSlot,
}: ComposerToolbarProps) {
  const { t, pick } = useT();

  return (
    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sep)]/70 pt-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="composer-attach-btn"
          onClick={() => fileInputRef.current?.click()}
          title="上传截图或文件（也支持直接 Cmd+V 粘贴或拖入）"
          className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-xs font-medium text-[var(--ink-2)] hover:bg-[var(--fill-strong)] sm:min-h-[34px] sm:min-w-0"
        >
          <ImagePlus size={14} />
          <span className="hidden sm:inline">{t('wb.attach')}</span>
        </button>

        {onToggleWalkieMode && (
          <WalkieTalkieToolbarButton
            active={walkieModeActive}
            recording={walkieRecording}
            speaking={ttsSpeaking}
            onToggle={onToggleWalkieMode}
          />
        )}
        {snippetsSlot}

        {!isSimple && (
          <button
            type="button"
            onClick={() => {
              setCiteOpen((v) => !v);
              setMentionOpen(false);
            }}
            title="引用跨端历史会话"
            className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition ${
              citeOpen || citedCount > 0
                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
            }`}
          >
            <Hash size={13} />
            <span className="hidden sm:inline">{t('wb.cite')}</span>
          </button>
        )}

        {activeThread.type === 'group' ? (
          <button
            type="button"
            data-testid="composer-mention-btn"
            onClick={() => {
              setMentionOpen((v) => {
                if (!v) {
                  setMentionQuery('');
                  setMentionIndex(0);
                }
                return !v;
              });
              setCiteOpen(false);
            }}
            className={`inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-xs font-semibold transition sm:min-h-[34px] sm:px-2.5 ${
              mentionOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]'
            }`}
          >
            @ {pick('成员', 'Member')}
          </button>
        ) : !isSimple && dmAgent ? (
          (() => {
            const permMode = dmAgent.permissionMode ?? 'auto';
            const nextPerm: 'auto' | 'ask' | 'readonly' =
              permMode === 'auto' ? 'ask' : permMode === 'ask' ? 'readonly' : 'auto';
            const permTitle =
              permMode === 'auto'
                ? pick('当前：自动执行（免审批），点击切为手动审批', 'Current: Auto Execute — click to switch to Ask Approval')
                : permMode === 'ask'
                  ? pick('当前：手动审批，点击切为只读模式', 'Current: Ask Approval — click to switch to Read-only')
                  : pick('当前：只读（禁止改文件与跑命令），点击切为自动执行', 'Current: Read-only (blocks writes & commands) — click to switch to Auto Execute');
            return (
              <>
                <button
                  type="button"
                  data-testid="composer-permission-pill"
                  onClick={() => onSetAgentPermission(dmAgent.id, nextPerm)}
                  title={permTitle}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                    permMode === 'auto'
                      ? 'bg-amber-500/14 text-amber-800 hover:bg-amber-500/22 dark:bg-amber-500/18 dark:text-amber-300'
                      : permMode === 'readonly'
                        ? 'bg-emerald-500/12 text-[#065f46] hover:bg-emerald-500/20 dark:bg-emerald-500/18 dark:text-[#6ee7b7]'
                        : 'bg-[var(--accent-soft)] text-[var(--accent)] hover:brightness-95 dark:text-[#60a5fa]'
                  }`}
                >
                  {permMode === 'auto' ? <Zap size={13} /> : permMode === 'readonly' ? <Lock size={13} /> : <Shield size={13} />}
                  <span>
                    {permMode === 'auto' ? pick('自动', 'Auto') : permMode === 'readonly' ? pick('只读', 'Read-only') : pick('审批', 'Ask')}
                  </span>
                </button>

                <ComposerEngineSwitcher
                  activeHost={activeHost}
                  agent={dmAgent}
                  threadId={activeThread.id}
                  menuOpen={composerEngineMenuOpen}
                  menuRef={composerEngineMenuRef}
                  onToggleMenu={() => setComposerEngineMenuOpen((v) => !v)}
                  onCloseMenu={() => setComposerEngineMenuOpen(false)}
                  onSwitchEngine={onSwitchAgentEngine}
                  onOpenEnginesModal={onOpenEnginesModal}
                />
              </>
            );
          })()
        ) : null}
      </div>

      <div className="flex items-center gap-1.5">
        {isBusy && (
          <motion.button
            data-testid="composer-stop-btn"
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.92 }}
            transition={APPLE_SPRING}
            type="button"
            onClick={onInterrupt}
            title={pick('中断当前执行', 'Stop current turn')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-red-500/12 px-3.5 text-xs font-semibold text-red-500 transition hover:bg-red-500/20 sm:min-h-[34px] sm:px-3"
          >
            <Square size={11} className="fill-current" />
            <span>{t('wb.stop')}</span>
          </motion.button>
        )}

        <motion.button
          data-testid="composer-send-btn"
          whileHover={{ scale: hasPayload ? 1.04 : 1 }}
          whileTap={{ scale: 0.92 }}
          transition={APPLE_SPRING}
          type="button"
          onClick={onSend}
          disabled={!hasPayload}
          aria-label={t('wb.send')}
          className={`inline-flex min-h-[40px] items-center gap-1 rounded-full px-4 text-xs font-semibold transition sm:min-h-[34px] sm:px-3.5 ${
            hasPayload ? 'bg-[var(--accent)] text-white shadow-sm hover:brightness-110' : 'bg-[var(--fill)] text-[var(--ink-3)]'
          }`}
        >
          <span>{t('wb.send')}</span>
          <ArrowUp size={14} strokeWidth={2.6} />
        </motion.button>
      </div>
    </div>
  );
}
