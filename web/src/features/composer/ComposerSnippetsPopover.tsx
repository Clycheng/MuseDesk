import { Plus, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import {
  addCustomPromptSnippet, deleteCustomPromptSnippet, filterPromptSnippets,
  getBuiltinPromptSnippets, MAX_SNIPPET_CONTENT_CHARS, MAX_SNIPPET_TITLE_CHARS,
  type PromptSnippet, suggestSnippetTitle, useCustomPromptSnippets,
} from '@/lib/promptSnippets';

export interface ComposerSnippetsPopoverProps {
  open: boolean;
  currentInput: string;
  onSelectSnippet: (content: string) => void;
  onClose: () => void;
  initialQuery?: string;
  initialCreateOpen?: boolean;
  customSnippetsOverride?: readonly PromptSnippet[];
}

export function ComposerSnippetsPopover({
  open, currentInput, onSelectSnippet, onClose,
  initialQuery = '', initialCreateOpen = false, customSnippetsOverride,
}: ComposerSnippetsPopoverProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const rootRef = useRef<HTMLDivElement>(null);
  const storeCustom = useCustomPromptSnippets();
  const customSnippets = customSnippetsOverride ?? storeCustom;
  const builtinSnippets = useMemo(() => getBuiltinPromptSnippets(isZh), [isZh]);

  const [query, setQuery] = useState(initialQuery);
  const [createOpen, setCreateOpen] = useState(initialCreateOpen);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [formError, setFormError] = useState<'empty_content' | 'limit_reached' | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (rootRef.current?.contains(target) || target?.closest?.('[data-testid="composer-snippets-btn"]')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, onClose]);

  if (!open) return null;

  const filteredCustom = filterPromptSnippets(customSnippets, query);
  const filteredBuiltin = filterPromptSnippets(builtinSnippets, query);
  const hasMatches = filteredCustom.length > 0 || filteredBuiltin.length > 0;

  const openSaveFromInput = () => {
    setDraftTitle(suggestSnippetTitle(currentInput));
    setDraftContent(currentInput.trim());
    setFormError(null);
    setCreateOpen(true);
  };

  const handleSave = () => {
    const res = addCustomPromptSnippet(draftTitle, draftContent);
    if (!res.ok) { setFormError(res.error); return; }
    setDraftTitle(''); setDraftContent(''); setFormError(null); setCreateOpen(false);
  };

  const renderSection = (label: string, items: PromptSnippet[], deletable: boolean) => (
    <div className="space-y-1">
      <div className="px-2 pt-1 text-[10.5px] font-semibold text-[var(--ink-3)]">{label}</div>
      {items.map((item) => (
        <div key={item.id} className="group flex items-start gap-1 rounded-xl px-1.5 py-1 hover:bg-[var(--fill-2)]">
          <button type="button" data-testid={`snippet-item-${item.id}`} onClick={() => onSelectSnippet(item.content)} className="min-w-0 flex-1 text-left">
            <div className="truncate text-xs font-semibold text-[var(--ink)]">{item.title}</div>
            <div className="line-clamp-2 text-[11px] text-[var(--ink-3)]">{item.content}</div>
          </button>
          {deletable && (
            <button
              type="button" data-testid={`snippet-delete-${item.id}`}
              aria-label={pick('删除模板', 'Delete snippet')} title={pick('删除模板', 'Delete snippet')}
              onClick={() => deleteCustomPromptSnippet(item.id)}
              className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[var(--ink-3)] transition hover:bg-red-500/12 hover:text-red-500"
            >
              <Trash2 size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
    </div>
  );

  return (
    <div ref={rootRef} data-testid="composer-snippets-popover" className="mb-2 rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] p-2.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative flex min-w-[140px] flex-1 items-center">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-[var(--ink-3)]" aria-hidden="true" />
          <input
            type="search" data-testid="snippets-search-input" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={pick('搜索模板标题或正文…', 'Search snippet title or content...')}
            aria-label={pick('搜索指令模板', 'Search prompt snippets')}
            className="h-7.5 w-full rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] pr-2.5 pl-7.5 text-xs text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus:border-[var(--accent)]"
          />
        </div>
        <button
          type="button" data-testid="snippets-create-toggle" onClick={() => { setFormError(null); setCreateOpen((v) => !v); }}
          className="inline-flex h-7.5 items-center gap-1 rounded-xl bg-[var(--fill)] px-2.5 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]"
        >
          <Plus size={12} aria-hidden="true" /><span>{pick('新建模板', 'New snippet')}</span>
        </button>
        <button
          type="button" data-testid="snippets-close-btn" onClick={onClose}
          aria-label={pick('关闭模板库', 'Close snippets')} title={pick('关闭模板库', 'Close snippets')}
          className="inline-flex h-7.5 w-7.5 items-center justify-center rounded-xl bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
        >
          <X size={13} aria-hidden="true" />
        </button>
      </div>

      {currentInput.trim().length > 0 && !createOpen && (
        <button
          type="button" data-testid="snippets-save-draft-btn" onClick={openSaveFromInput}
          className="mt-1.5 inline-flex w-full items-center justify-center rounded-xl border border-dashed border-[var(--accent)]/40 bg-[var(--accent-soft)]/50 px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
        >
          {pick('存当前输入为模板', 'Save input as snippet')}
        </button>
      )}

      {createOpen && (
        <div data-testid="snippets-create-form" className="mt-2 space-y-1.5 rounded-xl border border-[var(--sep)] bg-[var(--surface-solid)] p-2">
          <input
            type="text" data-testid="snippets-title-input" value={draftTitle} maxLength={MAX_SNIPPET_TITLE_CHARS}
            onChange={(e) => setDraftTitle(e.target.value)} placeholder={pick('模板标题（留空自动取正文前 24 字）', 'Snippet title (auto-filled if blank)')}
            className="h-7.5 w-full rounded-lg border border-[var(--sep)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
          <textarea
            rows={3} data-testid="snippets-content-input" value={draftContent} maxLength={MAX_SNIPPET_CONTENT_CHARS}
            onChange={(e) => { setDraftContent(e.target.value); setFormError(null); }}
            placeholder={pick('输入常用指令正文…', 'Enter prompt snippet text...')}
            className="w-full resize-none rounded-lg border border-[var(--sep)] bg-[var(--surface)] p-2 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
          />
          {formError && (
            <div data-testid="snippets-form-error" className="text-[11px] font-medium text-red-500">
              {formError === 'limit_reached'
                ? pick('自定义模板已达 40 条上限，请先删除旧模板再新建。', 'Custom snippet limit (40) reached. Delete an older snippet first.')
                : pick('模板正文不能为空，请输入指令内容后再保存。', 'Snippet content cannot be empty. Enter prompt text before saving.')}
            </div>
          )}
          <div className="flex items-center justify-end gap-1.5">
            <button type="button" onClick={() => { setCreateOpen(false); setFormError(null); }} className="rounded-lg bg-[var(--fill)] px-2.5 py-1 text-xs font-medium text-[var(--ink-2)] hover:bg-[var(--fill-strong)]">
              {pick('取消', 'Cancel')}
            </button>
            <button type="button" data-testid="snippets-save-submit" onClick={handleSave} className="rounded-lg bg-[var(--accent)] px-2.5 py-1 text-xs font-semibold text-white hover:brightness-110">
              {pick('保存模板', 'Save snippet')}
            </button>
          </div>
        </div>
      )}

      <div className="mt-2 max-h-60 space-y-1.5 overflow-y-auto">
        {filteredCustom.length > 0 && renderSection(pick('我的模板', 'My Snippets'), filteredCustom, true)}
        {filteredBuiltin.length > 0 && renderSection(pick('内置模板', 'Built-in'), filteredBuiltin, false)}
        {!hasMatches && (
          <div data-testid="snippets-empty" className="px-2 py-3 text-center text-xs text-[var(--ink-3)]">
            {pick('未找到匹配的指令模板，可更换关键词或点击「新建模板」。', 'No matching snippets. Try another keyword or click New snippet.')}
          </div>
        )}
      </div>
    </div>
  );
}
