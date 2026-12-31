import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { PairCodeResponse } from '@/types/musedesk';
import { AddHostWizardBody, getInstallPromptPrefix, resolveWizardOrigin } from './AddHostWizardBody';

const PAIR: PairCodeResponse = {
  code: 'PAIR-8W99',
  expiresAt: Date.now() + 600_000,
  command: 'curl -fsSL https://musedesk.cc/install.sh | sh -s -- --pair PAIR-8W99',
  windowsCommand: 'irm https://musedesk.cc/install.ps1 | iex',
};

describe('AddHostWizardBody & pure helpers (pure Node SSR)', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('normalizes wizard origin and platform prompt prefix', () => {
    expect(resolveWizardOrigin(undefined)).toBe('https://musedesk.cc');
    expect(resolveWizardOrigin('file:///index.html')).toBe('https://musedesk.cc');
    expect(resolveWizardOrigin('https://selfhosted.example.com')).toBe('https://selfhosted.example.com');
    expect(getInstallPromptPrefix('windows')).toBe('PS> ');
    expect(getInstallPromptPrefix('unix')).toBe('$ ');
  });

  it('renders Windows prompt/hint, Geek macOS upgrade notice, copyFallback, and paired success view', () => {
    const base = {
      isSimple: false,
      pairedName: '',
      loading: false,
      error: '',
      pair: PAIR,
      copied: false,
      copyFallback: false,
      copyAnnouncement: '',
      countdown: '09:58',
      onPlatformChange: vi.fn(),
      onCopy: vi.fn(),
      onRetry: vi.fn(),
      onClose: vi.fn(),
      onCreateAgent: vi.fn(),
    };

    const winHtml = renderToStaticMarkup(
      <AddHostWizardBody {...base} platform="windows" activeCommand={PAIR.windowsCommand || ''} />,
    );
    expect(winHtml).toContain('data-testid="add-host-modal"');
    expect(winHtml).toContain('data-platform="windows"');
    expect(winHtml).toContain('data-testid="install-command-prompt"');
    expect(winHtml).toContain('PS&gt; ');
    expect(winHtml).toContain('data-testid="install-windows-hint"');

    const macHtml = renderToStaticMarkup(
      <AddHostWizardBody {...base} platform="unix" activeCommand={PAIR.command} copyFallback />,
    );
    expect(macHtml).toContain('data-platform="unix"');
    expect(macHtml).toContain('$ </span>');
    expect(macHtml).toContain('data-testid="add-host-upgrade-notice"');
    expect(macHtml).toContain('musedesk-node upgrade');
    expect(macHtml).toContain('当前浏览器限制自动复制，请手动选中上方命令复制。');

    const pairedHtml = renderToStaticMarkup(
      <AddHostWizardBody {...base} platform="unix" activeCommand={PAIR.command} pairedName="Mac Studio" />,
    );
    expect(pairedHtml).toContain('主机已接入');
    expect(pairedHtml).toContain('Mac Studio');
    expect(pairedHtml).not.toContain('data-testid="install-command-code"');
  });
});
