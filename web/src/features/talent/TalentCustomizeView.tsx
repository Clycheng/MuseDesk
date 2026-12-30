import { useRef } from 'react';
import { ArrowLeft, FileText, Paperclip, Shield, Sparkles, X } from 'lucide-react';
import { AgentAvatar } from '@/components/Avatar';
import { getCuratedEmployeeCopy, type CuratedEmployee } from '@/lib/curatedEmployees';
import { formatGenesisFileSize, GENESIS_ACCEPT_ATTR, type GenesisPendingFile } from '@/lib/genesisDraft';
import { useT } from '@/lib/i18n';

export interface TalentCustomizeViewProps {
  preset: CuratedEmployee;
  variant: 'embedded' | 'modal';
  prereqReady: boolean;
  prompt: string;
  files: GenesisPendingFile[];
  fileError: string;
  onChangePrompt: (val: string) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveFile: (fileId: string) => void;
  onBack: () => void;
  onCloseModal: () => void;
  onStartSpecialize: () => void;
}

export function TalentCustomizeView({
  preset,
  variant,
  prereqReady,
  prompt,
  files,
  fileError,
  onChangePrompt,
  onAddFiles,
  onRemoveFile,
  onBack,
  onCloseModal,
  onStartSpecialize,
}: TalentCustomizeViewProps) {
  const { pick, locale } = useT();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const copy = getCuratedEmployeeCopy(preset, locale);
  const canStart = prereqReady && (prompt.trim().length > 0 || files.length > 0);

  return (
    <div data-testid="specialize-setup" className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--fill-strong)]"
        >
          <ArrowLeft size={13} />
          <span>{pick('返回简历', 'Back to Profile')}</span>
        </button>
        {variant === 'modal' && (
          <button
            type="button"
            onClick={onCloseModal}
            aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8.5 w-8.5 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"
          >
            <X size={16} />
          </button>
        )}
      </div>

      <div className="flex items-center gap-3 rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/70 p-3.5">
        <AgentAvatar name={copy.name} grad={preset.grad} size={42} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-[var(--ink)]">
            {pick(`基于「${copy.name} · ${copy.role}」进行业务特训`, `Customizing "${copy.name} · ${copy.role}" for your work`)}
          </div>
          <div className="mt-0.5 truncate text-xs text-[var(--ink-2)]">
            {pick('将保留原有 3 条核心红线，并按你的行业规则锻造专属零脚本技能。', 'Keeps the 3 core rules and crafts an exclusive zero-script skill for your business.')}
          </div>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-xs font-semibold text-[var(--ink-2)]">
          {pick('补充你的行业、业务规则或重点关注项', 'Add your industry, business rules, or focus areas')}
        </label>
        <textarea
          value={prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          rows={4}
          placeholder={pick(
            `告诉${copy.name}你的行业、业务规则或重点关注项，例如：我们是 B2B SaaS，合同重点盯数据归属与 SLA 违约金`,
            `Tell ${copy.name} your industry, business rules, or priorities, e.g., B2B SaaS focusing on data ownership and SLA penalties`,
          )}
          className="w-full rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3.5 text-sm leading-relaxed text-[var(--ink)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
        />
      </div>

      <div className="rounded-2xl border border-[var(--sep)] bg-[var(--fill-2)]/50 p-3.5">
        <input
          ref={fileInputRef}
          type="file"
          accept={GENESIS_ACCEPT_ATTR}
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onAddFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-3.5 text-xs font-semibold text-[var(--ink)] ring-1 ring-black/6 hover:bg-[var(--fill)] dark:ring-white/10"
          >
            <Paperclip size={13} />
            <span>{pick('喂给 TA 资料', 'Add Files')}</span>
          </button>
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ink-2)]">
            <Shield size={12} className="text-emerald-600 dark:text-emerald-400" />
            <span>{pick('资料仅在你的电脑本地分析，不上传云端', 'Files stay on your computer and are never uploaded to the cloud')}</span>
          </span>
        </div>

        {files.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {files.map((f) => (
              <span
                key={f.id}
                data-testid="talent-file-chip"
                className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-xs ring-1 ring-black/6 dark:ring-white/10"
              >
                <FileText size={12} className="text-[var(--accent)] dark:text-[#60a5fa]" />
                <span className="max-w-[160px] truncate">{f.name}</span>
                <span className="text-[11px] text-[var(--ink-3)]">{formatGenesisFileSize(f.size)}</span>
                <button type="button" onClick={() => onRemoveFile(f.id)} className="text-[var(--ink-3)] hover:text-[var(--ink)]">
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {fileError && (
          <div data-testid="talent-file-error" className="mt-2 rounded-xl bg-[#fef3c7] px-3 py-2 text-xs font-medium text-[#92400e] dark:bg-[#2e2412] dark:text-[#fcd34d]">
            {fileError}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2.5 border-t border-[var(--sep)] pt-4">
        <button type="button" onClick={onBack} className="min-h-[44px] rounded-full bg-[var(--fill)] px-5 text-sm font-semibold text-[var(--ink)]">
          {pick('取消', 'Cancel')}
        </button>
        <button
          type="button"
          data-testid="specialize-start"
          disabled={!canStart}
          onClick={onStartSpecialize}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-[#0068d6]"
        >
          <Sparkles size={14} />
          <span>{pick('开始特训', 'Start Training')}</span>
        </button>
      </div>
    </div>
  );
}
