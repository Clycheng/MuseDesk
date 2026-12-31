import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { PROFILE_LIMITS } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { useImeGuard } from '@/lib/imeGuard';

export const codePointLen = (s: string) => Array.from(s).length;
export const truncateCodePoints = (s: string, maxLen: number) => {
  const chars = Array.from(s);
  return chars.length <= maxLen ? s : chars.slice(0, maxLen).join('');
};

export function AgentProfilePromptsSection({
  strengths,
  examplePrompts,
  inputBg,
  chipBg,
  onChangeStrengths,
  onChangeExamplePrompts,
}: {
  strengths: string[];
  examplePrompts: string[];
  inputBg: string;
  chipBg: string;
  onChangeStrengths: (next: string[]) => void;
  onChangeExamplePrompts: (next: string[]) => void;
}) {
  const { pick } = useT();
  const ime = useImeGuard();
  const [tagDraft, setTagDraft] = useState('');
  const [dupHint, setDupHint] = useState(false);
  const dupTimerRef = useRef<number | null>(null);

  useEffect(() => () => { if (dupTimerRef.current !== null) window.clearTimeout(dupTimerRef.current); }, []);

  const showDupHint = () => {
    setDupHint(true);
    if (dupTimerRef.current !== null) window.clearTimeout(dupTimerRef.current);
    dupTimerRef.current = window.setTimeout(() => setDupHint(false), 2000);
  };

  const commitStrengths = (rawInput: string) => {
    const pieces = rawInput.split(/[,，]/).map((p) => truncateCodePoints(p.trim(), PROFILE_LIMITS.strengthMaxLength).trim()).filter(Boolean);
    if (pieces.length === 0) { setTagDraft(''); return; }
    const existingLower = new Set(strengths.map((s) => s.toLowerCase()));
    const next = [...strengths];
    let hitDup = false;
    for (const piece of pieces) {
      if (next.length >= PROFILE_LIMITS.strengthsMaxItems) break;
      const lower = piece.toLowerCase();
      if (existingLower.has(lower)) { hitDup = true; continue; }
      existingLower.add(lower);
      next.push(piece);
    }
    if (hitDup) showDupHint();
    if (next.length !== strengths.length) onChangeStrengths(next);
    setTagDraft('');
  };

  const atStrengthLimit = strengths.length >= PROFILE_LIMITS.strengthsMaxItems;
  const atPromptLimit = examplePrompts.length >= PROFILE_LIMITS.examplePromptsMaxItems;

  return (
    <>
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">{pick('擅长领域', 'Strengths')}</label>
          <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">{strengths.length}/{PROFILE_LIMITS.strengthsMaxItems}</span>
        </div>
        {strengths.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {strengths.map((tag, idx) => (
              <span key={`${tag}-${idx}`} className={`inline-flex max-w-full items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-xs font-medium text-[var(--ink)] ${chipBg}`}>
                <span className="truncate">{tag}</span>
                <button type="button" data-testid={`profile-strength-remove-${idx}`} onClick={() => onChangeStrengths(strengths.filter((_, i) => i !== idx))} aria-label={pick(`移除标签 ${tag}`, `Remove tag ${tag}`)} className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] transition hover:bg-black/10 hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:hover:bg-white/15">
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {!atStrengthLimit ? (
          <div className="flex items-center gap-1.5">
            <input
              data-testid="profile-strength-input"
              value={tagDraft}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw.includes(',') || raw.includes('，')) commitStrengths(raw);
                else setTagDraft(truncateCodePoints(raw, PROFILE_LIMITS.strengthMaxLength));
              }}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (ime.shouldSuppressConfirmKey(e)) return;
                  e.preventDefault();
                  commitStrengths(tagDraft);
                }
              }}
              placeholder={pick('输入标签后按回车，如：竞品对比', 'Type a strength and press Enter')}
              className={`h-9 min-w-0 flex-1 rounded-xl px-3 text-xs outline-none transition ${inputBg}`}
            />
            <button type="button" data-testid="profile-strength-add-btn" disabled={!tagDraft.trim()} onClick={() => commitStrengths(tagDraft)} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-40">
              <Plus size={12} /><span>{pick('添加', 'Add')}</span>
            </button>
          </div>
        ) : (
          <div className="text-[11px] text-[var(--ink-3)]">{pick('已达上限 (6/6)，可移除旧标签后添加。', 'Limit reached (6/6). Remove a tag to add another.')}</div>
        )}
        {dupHint && <div data-testid="profile-strength-dup-hint" className="mt-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">{pick('已有相同标签', 'Tag already added')}</div>}
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="text-[11.5px] font-semibold text-[var(--ink-2)]">{pick('示例指令', 'Starter Prompts')}</label>
          <span className="text-[11px] font-medium text-[var(--ink-3)] tabular-nums">{examplePrompts.length}/{PROFILE_LIMITS.examplePromptsMaxItems}</span>
        </div>
        <div className="space-y-2">
          {examplePrompts.map((prompt, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <span className="mt-2 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[10.5px] font-semibold text-[var(--ink-2)]">{idx + 1}</span>
              <div className="min-w-0 flex-1">
                <textarea
                  rows={2}
                  data-testid={`profile-prompt-input-${idx}`}
                  value={prompt}
                  onChange={(e) => {
                    const clamped = truncateCodePoints(e.target.value, PROFILE_LIMITS.examplePromptMaxLength);
                    onChangeExamplePrompts(examplePrompts.map((p, i) => (i === idx ? clamped : p)));
                  }}
                  placeholder={pick('写一句可直接点击发送的常用任务，例如：整理今天的会议纪要', "A ready-to-send prompt, e.g. Summarize today's meeting notes")}
                  className={`w-full resize-none rounded-xl px-3 py-2 text-xs leading-relaxed outline-none transition ${inputBg}`}
                />
                <div className="mt-0.5 text-right text-[10.5px] text-[var(--ink-3)] tabular-nums">{codePointLen(prompt)}/{PROFILE_LIMITS.examplePromptMaxLength}</div>
              </div>
              <button type="button" data-testid={`profile-prompt-remove-${idx}`} onClick={() => onChangeExamplePrompts(examplePrompts.filter((_, i) => i !== idx))} aria-label={pick(`删除第 ${idx + 1} 条示例指令`, `Remove starter prompt ${idx + 1}`)} className="mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[var(--ink-3)] transition hover:bg-red-500/10 hover:text-red-500 focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button type="button" data-testid="profile-prompt-add-btn" disabled={atPromptLimit} onClick={() => { if (!atPromptLimit) onChangeExamplePrompts([...examplePrompts, '']); }} className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--sep)] bg-[var(--fill-2)]/60 text-xs font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45">
            <Plus size={13} />
            <span>
              {atPromptLimit
                ? pick('已达上限 (4/4)', 'Limit reached (4/4)')
                : pick(`添加示例指令 (${examplePrompts.length}/${PROFILE_LIMITS.examplePromptsMaxItems})`, `Add starter prompt (${examplePrompts.length}/${PROFILE_LIMITS.examplePromptsMaxItems})`)}
            </span>
          </button>
        </div>
      </div>
    </>
  );
}
