export const CLAUDE_INSTALL_OFFICIAL_CMD = 'npm install -g @anthropic-ai/claude-code';
export const CLAUDE_INSTALL_MIRROR_CMD =
  'npm install -g @anthropic-ai/claude-code --registry=https://registry.npmmirror.com';

export function buildClaudeInstallCommand(useMirror: boolean): string {
  return useMirror ? CLAUDE_INSTALL_MIRROR_CMD : CLAUDE_INSTALL_OFFICIAL_CMD;
}
