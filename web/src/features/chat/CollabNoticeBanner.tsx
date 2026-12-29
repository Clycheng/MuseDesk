import { AlertTriangle, Users } from 'lucide-react';

export type CollabNotice =
  | {
      kind: 'write_conflict';
      filePath: string;
      previousAgent: string;
      currentAgent: string;
      suggestion: string;
      rawText: string;
    }
  | {
      kind: 'multi_mention';
      targets: string[];
      summary: string;
      rawText: string;
    };

const WRITE_CONFLICT_PREFIX = '[协作写冲突提醒]';
const MULTI_MENTION_PREFIX = '[多成员协同]';

const WRITE_CONFLICT_RE =
  /^文件\s+(\S+)\s+刚被「([^」]+)」修改，当前「([^」]+)」正在写入同一文件(?:[；;]\s*(.+))?$/;

const MULTI_MENTION_TARGETS_RE = /[（(]([^）)]+)[）)]/;

export function parseCollabSystemNotice(text: string): CollabNotice | null {
  const raw = (text || '').trim();
  if (!raw) return null;

  if (raw.startsWith(WRITE_CONFLICT_PREFIX)) {
    const body = raw.slice(WRITE_CONFLICT_PREFIX.length).trim();
    const match = body.match(WRITE_CONFLICT_RE);
    if (match) {
      return {
        kind: 'write_conflict',
        filePath: match[1].trim(),
        previousAgent: match[2].trim(),
        currentAgent: match[3].trim(),
        suggestion: (match[4] || '').trim(),
        rawText: raw,
      };
    }
    return {
      kind: 'write_conflict',
      filePath: '',
      previousAgent: '',
      currentAgent: '',
      suggestion: body,
      rawText: raw,
    };
  }

  if (raw.startsWith(MULTI_MENTION_PREFIX)) {
    const body = raw.slice(MULTI_MENTION_PREFIX.length).trim();
    const targetMatch = body.match(MULTI_MENTION_TARGETS_RE);
    const targets = targetMatch
      ? targetMatch[1]
          .split(/[、,，]/)
          .map((item) => item.trim().replace(/^@+/, ''))
          .filter(Boolean)
      : [];
    return {
      kind: 'multi_mention',
      targets,
      summary: body,
      rawText: raw,
    };
  }

  return null;
}

export interface CollabNoticeBannerProps {
  notice: CollabNotice;
}

export function CollabNoticeBanner({ notice }: CollabNoticeBannerProps) {
  if (notice.kind === 'write_conflict') {
    const hasStructuredAgents = Boolean(notice.previousAgent && notice.currentAgent);
    return (
      <div
        data-testid="collab-write-conflict-banner"
        className="mx-auto flex w-full max-w-[min(560px,94%)] items-start gap-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.08] px-3.5 py-2.5 text-left text-xs leading-relaxed text-amber-900 dark:border-amber-400/25 dark:bg-amber-500/12 dark:text-amber-100"
      >
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-amber-800 dark:text-amber-200">协作写冲突提醒</span>
            {notice.filePath && (
              <code
                data-testid="collab-conflict-filepath"
                className="max-w-full truncate rounded-md bg-amber-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-950 dark:bg-amber-400/15 dark:text-amber-100"
              >
                {notice.filePath}
              </code>
            )}
          </div>
          {hasStructuredAgents ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-800/90 dark:text-amber-200/90">
              <span
                data-testid="collab-conflict-prev-agent"
                className="rounded-full bg-amber-500/15 px-2 py-0.5 font-medium"
              >
                {notice.previousAgent}
              </span>
              <span aria-hidden="true">→</span>
              <span
                data-testid="collab-conflict-curr-agent"
                className="rounded-full bg-amber-500/20 px-2 py-0.5 font-medium"
              >
                {notice.currentAgent}
              </span>
              {notice.suggestion && <span className="text-amber-900/85 dark:text-amber-100/85">{notice.suggestion}</span>}
            </div>
          ) : (
            <p className="text-amber-900/90 dark:text-amber-100/90">{notice.suggestion || notice.rawText}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="collab-multi-mention-pill"
      className="mx-auto inline-flex max-w-[min(560px,94%)] flex-wrap items-center justify-center gap-1.5 rounded-full border border-indigo-500/20 bg-indigo-500/[0.08] px-3 py-1 text-xs text-indigo-800 dark:border-indigo-400/25 dark:bg-indigo-500/12 dark:text-indigo-200"
    >
      <Users size={13} className="shrink-0 text-indigo-600 dark:text-indigo-300" />
      <span className="font-medium">多成员协同</span>
      {notice.targets.length > 0 ? (
        <span className="inline-flex flex-wrap items-center gap-1">
          {notice.targets.map((target) => (
            <span
              key={target}
              data-testid="collab-multi-mention-target"
              className="rounded-full bg-indigo-500/14 px-2 py-0.5 text-[11px] font-medium text-indigo-900 dark:bg-indigo-400/18 dark:text-indigo-100"
            >
              @{target}
            </span>
          ))}
        </span>
      ) : (
        <span>{notice.summary || notice.rawText}</span>
      )}
    </div>
  );
}
