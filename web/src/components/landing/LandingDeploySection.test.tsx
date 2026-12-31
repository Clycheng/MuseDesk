import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore, type Locale } from '@/lib/i18n';
import { LANDING_CHANGELOG_RELEASES } from './LandingChangelogAndWaitlist';
import {
  LandingDeploySection,
  OssWaitlistFallbackModal,
  type LandingDeploySectionProps,
} from './LandingDeploySection';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const NOOP = () => {};

function renderDeploy(overrides: Partial<LandingDeploySectionProps> = {}): string {
  const props: LandingDeploySectionProps = {
    installTab: 'host',
    onSelectInstallTab: NOOP,
    deployHighlight: false,
    onOpenWaitlist: NOOP,
    ...overrides,
  };
  return renderToStaticMarkup(
    <MemoryRouter>
      <LandingDeploySection {...props} />
    </MemoryRouter>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('Wave 8E: LandingDeploySection decomposition & pure-Node regression', () => {
  it('renders host Unix install command, test anchors, and all 3 changelog releases', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: 'Macintosh' });

    const html = renderDeploy({ installTab: 'host', deployHighlight: true });

    expect(html).toContain('data-testid="landing-deploy-card"');
    expect(html).toContain('data-testid="install-command-code"');
    expect(html).toContain('data-platform="unix"');
    expect(html).toContain('data-testid="install-command-prompt"');
    expect(html).toContain('$ ');
    expect(html).toContain('install.sh');
    expect(html).toContain('data-testid="install-command-copy"');
    expect(html).not.toContain('data-testid="install-windows-hint"');
    expect(LANDING_CHANGELOG_RELEASES).toHaveLength(3);
    for (const rel of LANDING_CHANGELOG_RELEASES) {
      expect(html).toContain(rel.ver);
    }
  });

  it('renders Windows PowerShell prompt, PS> command, and Windows hint when navigator is Windows', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Windows NT 10.0' });

    const html = renderDeploy({ installTab: 'host' });

    expect(html).toContain('data-platform="windows"');
    expect(html).toContain('PS&gt; ');
    expect(html).toContain('install.ps1');
    expect(html).toContain('data-testid="install-windows-hint"');
    expect(html).toContain('PowerShell');
  });

  it('renders selfhost Docker Compose command and hides Windows hint even on Windows', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    vi.stubGlobal('navigator', { platform: 'Win32', userAgent: 'Windows NT 10.0' });

    const html = renderDeploy({ installTab: 'selfhost' });

    expect(html).toContain('data-platform="unix"');
    expect(html).toContain('docker compose up -d');
    expect(html).toContain('Docker Compose');
    expect(html).not.toContain('data-testid="install-windows-hint"');
  });

  it('re-exports OssWaitlistFallbackModal and toggles dialog markup based on open prop', () => {
    useI18nStore.setState({ locale: 'zh-CN' });

    const closedHtml = renderToStaticMarkup(<OssWaitlistFallbackModal open={false} onClose={NOOP} />);
    expect(closedHtml).toBe('');

    const openHtml = renderToStaticMarkup(<OssWaitlistFallbackModal open onClose={NOOP} />);
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain('免装云端版与企业部署登记');
    expect(openHtml).toContain('复制邮箱');
  });
});
