import { Plus } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';

const NAME_PRESETS = [
  { zh: '备用号', en: 'Backup' },
  { zh: '公司号', en: 'Work' },
  { zh: '个人号', en: 'Personal' },
];

export interface AccountAddInlineFormProps {
  engineFullName: string;
  adding: boolean;
  newName: string;
  onStartAdd: () => void;
  onChangeName: (name: string) => void;
  onCancel: () => void;
  onCreate: () => void;
}

export function AccountAddInlineForm({
  engineFullName,
  adding,
  newName,
  onStartAdd,
  onChangeName,
  onCancel,
  onCreate,
}: AccountAddInlineFormProps) {
  const { pick } = useT();
  const ime = useImeGuard();

  if (!adding) {
    return (
      <button
        type="button"
        onClick={onStartAdd}
        className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[var(--sep)] py-3 text-xs font-semibold text-[var(--accent)] transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]/30"
      >
        <Plus size={14} />
        <span>{pick(`添加另一个 ${engineFullName} 账号`, `Add another ${engineFullName} account`)}</span>
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--accent)]/35 bg-[var(--fill-2)] p-4">
      <div className="text-xs font-bold text-[var(--ink)]">
        {pick(`添加新的 ${engineFullName} 独立账号`, `Add another ${engineFullName} account`)}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {NAME_PRESETS.map((p) => (
          <button
            key={p.en}
            type="button"
            onClick={() => onChangeName(pick(p.zh, p.en))}
            className="rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink-2)] ring-1 ring-black/5 hover:text-[var(--ink)] dark:ring-white/8"
          >
            {pick(p.zh, p.en)}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          autoFocus
          value={newName}
          onChange={(e) => onChangeName(e.target.value)}
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (ime.shouldSuppressConfirmKey(e)) return;
              onCreate();
            }
          }}
          placeholder={pick('输入账号别名（如：公司 Plus 号、备用号 2）', 'Nickname (e.g. Work Pro, Backup #2)')}
          className="h-9.5 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 text-sm outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10"
        />
        <button
          type="button"
          onClick={onCancel}
          className="h-9.5 rounded-xl bg-[var(--fill)] px-3.5 text-xs font-semibold text-[var(--ink-2)]"
        >
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          onClick={onCreate}
          className="h-9.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:brightness-110"
        >
          {pick('创建槽位', 'Create')}
        </button>
      </div>
    </div>
  );
}
