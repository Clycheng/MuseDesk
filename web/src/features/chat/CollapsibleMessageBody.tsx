import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, Loader2 } from 'lucide-react';
import { MarkdownBody } from '@/components/MarkdownBody';
import { parseMessageDetails } from '@/features/chat/messageDetails';
import { useT } from '@/lib/i18n';

export interface CollapsibleMessageBodyProps {
  text: string;
  streaming?: boolean;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  agentNames?: string[];
  onOpenLocalImage?: (localPath: string) => void;
  onOpenLocalFile?: (localPath: string) => void;
}

export function CollapsibleMessageBody({
  text,
  streaming = false,
  defaultExpanded = false,
  expanded: controlledExpanded,
  onToggleExpanded,
  agentNames = [],
  onOpenLocalImage,
  onOpenLocalFile,
}: CollapsibleMessageBodyProps) {
  const { pick } = useT();
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const expanded = controlledExpanded ?? internalExpanded;

  const parsed = useMemo(() => parseMessageDetails(text, streaming), [text, streaming]);

  const featureTags: string[] = [];
  if (parsed.meta.hasTable) featureTags.push(pick('含表格', 'Table'));
  if (parsed.meta.hasCode) featureTags.push(pick('含代码', 'Code'));
  if (parsed.meta.hasFileLink) featureTags.push(pick('含文件', 'Files'));

  const detailMetaSummary = [
    ...featureTags,
    pick(`${parsed.meta.charCount} 字`, `${parsed.meta.charCount} chars`),
  ].join(' · ');

  const toggleLabel = parsed.isGeneratingDetails
    ? pick(
        `详情生成中（已 ${parsed.meta.charCount} 字）`,
        `Generating details (${parsed.meta.charCount} chars)`,
      )
    : expanded
      ? pick('收起详情', 'Hide details')
      : pick(`展开详情 · ${detailMetaSummary}`, `Show details · ${detailMetaSummary}`);

  const handleToggle = () => {
    if (onToggleExpanded) {
      onToggleExpanded();
    } else {
      setInternalExpanded((prev) => !prev);
    }
  };

  return (
    <div className="min-w-0">
      <MarkdownBody
        text={parsed.summary}
        agentNames={agentNames}
        onOpenLocalImage={onOpenLocalImage}
        onOpenLocalFile={onOpenLocalFile}
      />

      {parsed.collapsible && (
        <div className="mt-2.5">
          <button
            type="button"
            data-testid="message-details-toggle"
            aria-expanded={expanded}
            onClick={handleToggle}
            className="flex min-h-[40px] w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--sep)] bg-[var(--fill-2)]/85 px-3 py-1.5 text-left text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--fill)] hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              {parsed.isGeneratingDetails ? (
                <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" aria-hidden="true" />
              ) : (
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={`shrink-0 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
                />
              )}
              <span className="truncate">{toggleLabel}</span>
            </span>

            {parsed.hiddenRisks.length > 0 && (
              <span
                data-testid="message-details-risk-badge"
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#fee2e2] px-2 py-0.5 text-[11px] font-semibold text-[#991b1b] ring-1 ring-red-500/35 dark:bg-[#3a1618] dark:text-[#fca5a5]"
              >
                <AlertTriangle size={11.5} className="shrink-0" aria-hidden="true" />
                <span>
                  {pick(
                    `详情含风险：${parsed.hiddenRisks.join(' · ')}`,
                    `Risks in details: ${parsed.hiddenRisks.join(' · ')}`,
                  )}
                </span>
              </span>
            )}
          </button>

          {expanded && parsed.details && (
            <div
              data-testid="message-details-content"
              className="mt-2.5 border-t border-[var(--sep)]/70 pt-2.5"
            >
              <MarkdownBody
                text={parsed.details}
                agentNames={agentNames}
                onOpenLocalImage={onOpenLocalImage}
                onOpenLocalFile={onOpenLocalFile}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
