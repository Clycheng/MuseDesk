import { useT } from '@/lib/i18n';
import { type ReadingDensity, type ReadingFontSize, setReadingPrefs, useReadingPrefs } from '@/lib/readingPrefs';

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

function SegmentedControl<T extends string>({
  ariaLabel, value, options, attrName, onSelect,
}: {
  ariaLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  attrName: 'data-reading-font' | 'data-reading-density';
  onSelect: (next: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-grid shrink-0 grid-cols-3 gap-0.5 rounded-lg bg-[var(--fill)] p-0.5">
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            {...{ [attrName]: opt.value }}
            onClick={() => { if (!active) onSelect(opt.value); }}
            className={`inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2.5 text-[11.5px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              active
                ? 'bg-[var(--surface-solid)] font-semibold text-[var(--ink)] shadow-xs ring-1 ring-black/5 dark:ring-white/10'
                : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function ReadingPrefsSection() {
  const { pick } = useT();
  const prefs = useReadingPrefs();

  const fontOptions: SegmentedOption<ReadingFontSize>[] = [
    { value: 'default', label: pick('标准', 'Default') },
    { value: 'large', label: pick('偏大', 'Large') },
    { value: 'xlarge', label: pick('大号', 'XL') },
  ];
  const densityOptions: SegmentedOption<ReadingDensity>[] = [
    { value: 'compact', label: pick('紧凑', 'Compact') },
    { value: 'comfortable', label: pick('标准', 'Default') },
    { value: 'relaxed', label: pick('宽松', 'Relaxed') },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{pick('消息字号', 'Message font size')}</div>
          <div className="text-xs text-[var(--ink-2)]">
            {pick('仅调整会话消息正文大小，本机保存', 'Adjusts chat message text size on this device')}
          </div>
        </div>
        <SegmentedControl
          ariaLabel={pick('选择消息字号', 'Select message font size')}
          value={prefs.fontSize}
          options={fontOptions}
          attrName="data-reading-font"
          onSelect={(fontSize) => setReadingPrefs({ fontSize })}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{pick('消息间距', 'Message spacing')}</div>
          <div className="text-xs text-[var(--ink-2)]">
            {pick('控制对话列表的紧凑程度，即时生效', 'Controls chat message spacing immediately')}
          </div>
        </div>
        <SegmentedControl
          ariaLabel={pick('选择消息间距', 'Select message spacing')}
          value={prefs.density}
          options={densityOptions}
          attrName="data-reading-density"
          onSelect={(density) => setReadingPrefs({ density })}
        />
      </div>
    </>
  );
}
