import { Keyboard, X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { useT } from '@/lib/i18n';
import {
  detectIsApplePlatform,
  formatShortcutKeyToken,
  KEYBOARD_SHORTCUT_GROUPS,
  KEYBOARD_SHORTCUT_ITEMS,
  type ShortcutItem,
} from '@/lib/keyboardShortcuts';

export interface KeyboardShortcutsContentProps {
  isApple?: boolean;
  onClose?: () => void;
}

export interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

function ShortcutChordList({ item, isApple, pick }: { item: ShortcutItem; isApple: boolean; pick: (zh: string, en: string) => string }) {
  const sepText = item.sep === 'or' ? pick('或', 'or') : (item.sep ?? '');

  return (
    <span className="inline-flex shrink-0 flex-wrap items-center justify-end gap-1">
      {item.chords.map((chord, cIdx) => (
        <span key={`${item.id}-c-${cIdx}`} className="inline-flex items-center gap-1">
          {cIdx > 0 && sepText && <span className="px-0.5 text-[11px] text-[var(--ink-3)]">{sepText}</span>}
          <span className="inline-flex items-center gap-0.5">
            {chord.map((token, kIdx) => (
              <kbd
                key={`${item.id}-k-${cIdx}-${kIdx}`}
                className="inline-flex min-w-[22px] items-center justify-center rounded-md border border-[var(--sep)] bg-[var(--fill-2)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[var(--ink)] shadow-[0_1px_0_rgba(0,0,0,0.06)]"
              >
                {formatShortcutKeyToken(token, isApple)}
              </kbd>
            ))}
          </span>
        </span>
      ))}
    </span>
  );
}

export function KeyboardShortcutsContent({ isApple, onClose }: KeyboardShortcutsContentProps) {
  const { pick } = useT();
  const resolvedIsApple = isApple ?? detectIsApplePlatform();
  const modKey = formatShortcutKeyToken('Mod', resolvedIsApple);

  return (
    <div data-testid="keyboard-shortcuts-content" className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Keyboard size={16} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[16px] font-semibold tracking-tight text-[var(--ink)]">
              {pick('快捷键指南', 'Keyboard shortcuts')}
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--ink-3)]">
              {pick('仅列出当前版本已生效的键盘操作', 'Only shortcuts active in this version are listed')}
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={pick('关闭面板', 'Close panel')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
          >
            <X size={15} />
          </button>
        )}
      </div>

      <div className="space-y-3.5">
        {KEYBOARD_SHORTCUT_GROUPS.map((group) => {
          const groupItems = KEYBOARD_SHORTCUT_ITEMS.filter((item) => item.group === group.id);
          return (
            <section key={group.id} data-shortcut-group={group.id} className="space-y-1.5">
              <h3 className="text-[11px] font-semibold tracking-wide text-[var(--ink-3)] uppercase">
                {pick(group.zh, group.en)}
              </h3>
              <div className="divide-y divide-[var(--sep)]/70 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/35">
                {groupItems.map((item) => (
                  <div
                    key={item.id}
                    data-shortcut-id={item.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 text-[13px]"
                  >
                    <span className="min-w-0 text-[var(--ink)]">{pick(item.zh, item.en)}</span>
                    <ShortcutChordList item={item} isApple={resolvedIsApple} pick={pick} />
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[var(--sep)] pt-3">
        <span className="text-[12px] text-[var(--ink-3)]">
          {pick(`按 Esc 或 ${modKey} / 关闭`, `Press Esc or ${modKey} / to close`)}
        </span>
        {onClose && (
          <button
            type="button"
            data-testid="keyboard-shortcuts-close-btn"
            onClick={onClose}
            className="rounded-xl bg-[var(--fill)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink)] transition hover:bg-[var(--fill-2)]"
          >
            {pick('关闭面板', 'Close panel')}
          </button>
        )}
      </div>
    </div>
  );
}

export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  return (
    <ModalShell open={open} onClose={onClose} wide>
      <KeyboardShortcutsContent onClose={onClose} />
    </ModalShell>
  );
}
