import { useRef } from 'react';
import { Plus, Trash2 } from 'lucide-react';

export interface ArgsArrayEditorProps {
  label: string;
  items: string[];
  onChange: (next: string[]) => void;
  maxItems: number;
  placeholder: string;
  listTestId: string;
  inputTestIdPrefix?: string;
  removeTestIdPrefix?: string;
  addTestId?: string;
  onFocusIndex?: (idx: number) => void;
  addLabel: string;
  limitLabel: string;
  removeAriaLabel: (idx: number) => string;
}

export function ArgsArrayEditor({
  label,
  items,
  onChange,
  maxItems,
  placeholder,
  listTestId,
  inputTestIdPrefix,
  removeTestIdPrefix,
  addTestId,
  onFocusIndex,
  addLabel,
  limitLabel,
  removeAriaLabel,
}: ArgsArrayEditorProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const atLimit = items.length >= maxItems;

  const handleAdd = () => {
    if (atLimit) return;
    const nextIdx = items.length;
    onChange([...items, '']);
    requestAnimationFrame(() => {
      inputRefs.current[nextIdx]?.focus();
    });
  };

  return (
    <div data-testid={listTestId}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-[var(--ink-2)]">{label}</label>
        <button
          type="button"
          data-testid={addTestId}
          disabled={atLimit}
          onClick={handleAdd}
          title={atLimit ? limitLabel : addLabel}
          className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Plus size={12} />
          <span>{atLimit ? limitLabel : addLabel}</span>
        </button>
      </div>
      {items.length > 0 && (
        <div className="space-y-1.5 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/60 p-2">
          {items.map((val, idx) => (
            <div key={idx} className="grid grid-cols-[20px_minmax(0,1fr)_32px] items-center gap-1.5">
              <span className="text-right font-mono text-[11px] text-[var(--ink-2)] tabular-nums">{idx + 1}</span>
              <input
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                data-testid={inputTestIdPrefix ? `${inputTestIdPrefix}-${idx}` : undefined}
                value={val}
                maxLength={1024}
                onFocus={() => onFocusIndex?.(idx)}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\u0000/g, '');
                  const next = [...items];
                  next[idx] = clean;
                  onChange(next);
                }}
                placeholder={placeholder}
                className="h-9 min-w-0 w-full rounded-xl bg-[var(--surface-solid)] px-2.5 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
              />
              <button
                type="button"
                data-testid={removeTestIdPrefix ? `${removeTestIdPrefix}-${idx}` : undefined}
                aria-label={removeAriaLabel(idx)}
                onClick={() => onChange(items.filter((_, i) => i !== idx))}
                className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[var(--ink-2)] transition hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
