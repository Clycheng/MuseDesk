import { FileCode2, FileSpreadsheet, FileText, Globe, Image as ImageIcon, Presentation } from 'lucide-react';
import { getFileVisualKind, isLocalImageExt } from '@/lib/workspaceFiles';
import type { ReferencedLocalFile } from '@/types/musedesk';

export {
  formatShortTime,
  isEmptyDmConversation,
  isHiddenCompletedApproval,
  isLegacyDefaultWelcomeText,
  readFileAsPendingAttachment,
  threadLastTs,
} from '@/features/chat/workspaceHelpers';

export function renderRefFileIcon(file: ReferencedLocalFile, size = 12) {
  if (file.isImage || isLocalImageExt(file.ext || file.name)) return <ImageIcon size={size} className="shrink-0" />;
  const kind = getFileVisualKind(file.ext || file.name);
  if (kind === 'spreadsheet') return <FileSpreadsheet size={size} className="shrink-0" />;
  if (kind === 'presentation') return <Presentation size={size} className="shrink-0" />;
  if (kind === 'html') return <Globe size={size} className="shrink-0" />;
  if (kind === 'code' || kind === 'other') return <FileCode2 size={size} className="shrink-0" />;
  return <FileText size={size} className="shrink-0" />;
}

export function renderHighlightedMentions(text: string, agentNames: string[]) {
  if (agentNames.length === 0) return text;
  const escaped = agentNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(@(?:${escaped.join('|')}))`, 'g'));
  return parts.map((part, idx) =>
    part.startsWith('@') && agentNames.includes(part.slice(1)) ? (
      <span key={idx} className="font-semibold underline decoration-current/40 underline-offset-2">
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    ),
  );
}
