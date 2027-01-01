import { isLocalImageExt } from '@/lib/workspaceFiles';
import type { LocalFileViewerState } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';

export interface PreviewInitialState {
  viewMode: 'preview' | 'source';
  viewport: 'desktop' | 'mobile';
  expanded: boolean;
  tableQuery: string;
}

export function derivePreviewInitialState(params: {
  isHTML: boolean;
  isMarkdown: boolean;
  delimitedKind: 'csv' | 'tsv' | null;
}): PreviewInitialState {
  return {
    viewMode: params.isHTML || params.isMarkdown || Boolean(params.delimitedKind) ? 'preview' : 'source',
    viewport: 'desktop',
    expanded: params.isHTML,
    tableQuery: '',
  };
}

export function buildCitedLocalFile(
  viewer: Pick<LocalFileViewerState, 'path' | 'name' | 'size'>,
  extLower: string,
): ReferencedLocalFile | null {
  if (!viewer.path) return null;
  return {
    path: viewer.path,
    name: viewer.name,
    ext: extLower || undefined,
    size: viewer.size || undefined,
    isImage: isLocalImageExt(viewer.name),
  };
}

export function canExpandPreviewModal(params: { isHTML: boolean; isPDF: boolean; isText: boolean }): boolean {
  return params.isHTML || params.isPDF || params.isText;
}

export function resolveDelimitedSeparator(delimitedKind: 'csv' | 'tsv' | null): '\t' | ',' | null {
  if (!delimitedKind) return null;
  return delimitedKind === 'tsv' ? '\t' : ',';
}

export function shouldShowSandboxNotice(showRendered: boolean, isHTML: boolean): boolean {
  return showRendered && isHTML;
}
