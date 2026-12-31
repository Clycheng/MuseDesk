import { useRef, useState } from 'react';
import { AlertCircle, FileText, KeyRound, Paperclip, Shield, Sparkles, X } from 'lucide-react';
import { formatGenesisFileSize, GENESIS_ACCEPT_ATTR, GENESIS_MAX_FILES, type GenesisPendingFile } from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';
import { INSPIRATION_CHIPS } from './talentStudioTypes';

export interface TalentGenesisBoxProps {
  prereqReady: boolean;
  prompt: string;
  restoredHint: boolean;
  files: GenesisPendingFile[];
  fileError: string;
  onChangePrompt: (val: string) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveFile: (fileId: string) => void;
  onClearGenesisInput: () => void;
  onStartCreateGenesis: () => void;
  onOpenImportCode: () => void;
}

export function TalentGenesisBox({
  prereqReady, prompt, restoredHint, files, fileError,
  onChangePrompt, onAddFiles, onRemoveFile, onClearGenesisInput, onStartCreateGenesis, onOpenImportCode,
}: TalentGenesisBoxProps) {
  const { pick, locale } = useT();
  const isZh = locale === 'zh-CN';
  const [dragHover, setDragHover] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const isFocusingGenesis = prompt.trim().length > 0 || files.length > 0;
  const promptCharCount = Array.from(prompt).length;

  return (
    <div>
      <div
        data-testid="talent-genesis-box"
        onDragEnter={(e) => { e.preventDefault(); setDragHover(true); }}
        onDragOver={(e) => { e.preventDefault(); setDragHover(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragHover(false); }}
        onDrop={(e) => {
          e.preventDefault();
          setDragHover(false);
          if (e.dataTransfer.files?.length) onAddFiles(e.dataTransfer.files);
        }}
        className={`relative rounded-[22px] border p-4 shadow-xs transition ${
          dragHover
            ? 'border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/35'
            : 'border-[var(--sep)] bg-[var(--surface-solid)] focus-within:border-[var(--accent)]/60 focus-within:ring-2 focus-within:ring-[var(--accent)]/20'
        }`}
      >
        {dragHover && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[22px] bg-[var(--surface-solid)]/85 px-4 text-center text-sm font-semibold text-[var(--accent)] backdrop-blur-xs dark:text-[#60a5fa]">
            {pick('松开即可喂给 TA 研读（最多 5 份，单份 ≤ 10 MB，总计 ≤ 25 MB）', 'Drop files to study locally (up to 5 files, 10 MB each, 25 MB total)')}
          </div>
        )}

        <textarea
          ref={promptRef}
          data-testid="talent-genesis-input"
          value={prompt}
          onChange={(e) => { if (Array.from(e.target.value).length <= 1000) onChangePrompt(e.target.value); }}
          rows={2}
          placeholder={pick('描述你想雇的 AI 员工，例如：帮我盯紧跨境投放数据、敢说真话的增长分析师', 'Describe the AI employee you want, e.g., a candid growth analyst who watches ad ROI closely')}
          className="min-h-[68px] max-h-[160px] w-full resize-none bg-transparent text-[14.5px] leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)]"
        />

        {promptCharCount > 850 && (
          <div className="mt-1 text-right text-[11px] tabular-nums text-[var(--ink-3)]">{promptCharCount}/1000</div>
        )}

        {files.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {files.map((f) => (
              <span key={f.id} data-testid="talent-file-chip" className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--sep)] bg-[var(--fill-2)] px-2.5 py-1 text-xs text-[var(--ink)]">
                <FileText size={12} className="shrink-0 text-[var(--accent)] dark:text-[#60a5fa]" />
                <span className="max-w-[160px] truncate font-medium">{f.name}</span>
                <span className="shrink-0 text-[11px] text-[var(--ink-3)]">{formatGenesisFileSize(f.size)}</span>
                <button type="button" aria-label={pick(`移除 ${f.name}`, `Remove ${f.name}`)} onClick={() => onRemoveFile(f.id)} className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--ink-3)] hover:bg-[var(--fill)] hover:text-[var(--ink)]">
                  <X size={11} />
                </button>
              </span>
            ))}
            <span className="ml-1 text-[11px] font-medium tabular-nums text-[var(--ink-3)]">{files.length}/{GENESIS_MAX_FILES}</span>
          </div>
        )}

        {fileError && (
          <div data-testid="talent-file-error" role="alert" className="mt-2.5 flex items-center gap-1.5 rounded-xl bg-[#fef3c7] px-3 py-2 text-xs font-medium text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
            <AlertCircle size={13} className="shrink-0" />
            <span>{fileError}</span>
          </div>
        )}

        {restoredHint && (
          <div className="mt-2 text-xs font-medium text-[var(--accent)] dark:text-[#60a5fa]">
            {pick('已恢复你刚才写的员工描述', 'Restored your previous description')}
          </div>
        )}

        <input
          ref={fileInputRef}
          data-testid="talent-file-input"
          type="file"
          accept={GENESIS_ACCEPT_ATTR}
          multiple
          className="hidden"
          onChange={(e) => { if (e.target.files?.length) onAddFiles(e.target.files); e.target.value = ''; }}
        />

        <div className="mt-3 flex flex-col gap-2.5 border-t border-[var(--sep)]/70 pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => fileInputRef.current?.click()} className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]">
                <Paperclip size={13} />
                <span>{pick('喂给 TA 资料', 'Add Files')}</span>
              </button>
              <button type="button" data-testid="talent-open-import-btn" onClick={onOpenImportCode} className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold text-[var(--ink)] transition hover:bg-[var(--fill-strong)]">
                <KeyRound size={13} />
                <span>{pick('粘贴口令导入', 'Import Share Code')}</span>
              </button>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)]">
              <Shield size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{pick('资料仅在你的电脑本地分析，不上传云端', 'Files stay on your computer and are never uploaded to the cloud')}</span>
            </span>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2">
            {isFocusingGenesis && (
              <button type="button" onClick={onClearGenesisInput} className="h-9 rounded-full px-3 text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)]">
                {pick('清空', 'Clear')}
              </button>
            )}
            <button
              type="button"
              data-testid="talent-start-genesis"
              disabled={!prereqReady || (!prompt.trim() && files.length === 0)}
              onClick={onStartCreateGenesis}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
            >
              <Sparkles size={13} />
              <span>{pick('开始创生', 'Start Creating')}</span>
            </button>
          </div>
        </div>
      </div>

      {!isFocusingGenesis && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11.5px] font-medium text-[var(--ink-3)]">{pick('灵感试试：', 'Try:')}</span>
          {INSPIRATION_CHIPS.map((chip, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => { onChangePrompt(isZh ? chip.zh : chip.en); requestAnimationFrame(() => promptRef.current?.focus()); }}
              className="rounded-full bg-[var(--fill-2)] px-3 py-1 text-[11.5px] font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)]"
            >
              {isZh ? chip.zh : chip.en}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
