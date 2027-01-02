export type MermaidViewState = 'streaming' | 'code' | 'error' | 'loading' | 'diagram';

export function buildMermaidCacheKey(trimmedCode: string, isDark: boolean): string {
  return `${isDark ? 'dark' : 'light'}::${trimmedCode}`;
}

export function formatMermaidError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || 'Mermaid syntax error');
  return msg.split('\n')[0] || 'Mermaid syntax error';
}

export function resolveMermaidViewState(params: {
  streaming: boolean;
  mode: 'diagram' | 'code';
  error: string | null;
  rendering: boolean;
  hasDiagram: boolean;
}): MermaidViewState {
  if (params.streaming) return 'streaming';
  if (params.mode === 'code') return 'code';
  if (params.error) return 'error';
  if (params.rendering || !params.hasDiagram) return 'loading';
  return 'diagram';
}

export function canShowMermaidDiagramActions(params: {
  streaming: boolean;
  mode: 'diagram' | 'code';
  error: string | null;
  hasDiagram: boolean;
}): boolean {
  return params.mode === 'diagram' && !params.streaming && !params.error && params.hasDiagram;
}
