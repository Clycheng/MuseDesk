import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLI_UPGRADE_CMD,
  HostDetailSummaryCard,
  resolveHostUpgradeViewState,
} from '@/features/settings/modals/HostDetailSummaryCard';
import { setSsrLocaleOverride } from '@/lib/i18n';
import type { UpgradeTarget } from '@/lib/nodeUpgrade';
import type { Host } from '@/types/musedesk';

const ONLINE_HOST: Host = {
  id: 'h_mac',
  name: 'Mac Studio',
  os: 'darwin',
  arch: 'arm64',
  kind: 'mac',
  status: 'online',
  nodeVersion: 'v0.6.100',
  engines: {},
  usage: {},
};

const UPGRADE_TARGET: UpgradeTarget = {
  targetVersion: '0.6.101',
  isLegacyUnknown: false,
};

describe('HostDetailSummaryCard pure helper & SSR rendering', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('resolves all 4 upgrade view states accurately', () => {
    expect(CLI_UPGRADE_CMD).toBe('musedesk-node upgrade');
    expect(resolveHostUpgradeViewState({
      upgradeState: { phase: 'restarting', targetVersion: '0.6.101', updatedAt: 10 },
      upgradeTarget: UPGRADE_TARGET,
      hasTriggerUpgrade: true,
    })).toBe('restarting');
    expect(resolveHostUpgradeViewState({
      upgradeState: { phase: 'downloading', targetVersion: '0.6.101', updatedAt: 10 },
      upgradeTarget: UPGRADE_TARGET,
      hasTriggerUpgrade: true,
    })).toBe('updating');
    expect(resolveHostUpgradeViewState({ upgradeTarget: UPGRADE_TARGET, hasTriggerUpgrade: true })).toBe('available');
    expect(resolveHostUpgradeViewState({ upgradeTarget: UPGRADE_TARGET, hasTriggerUpgrade: false })).toBe('up-to-date');
    expect(resolveHostUpgradeViewState({ upgradeTarget: null, hasTriggerUpgrade: true })).toBe('up-to-date');
  });

  it('renders geek upgrade button and CLI block while hiding CLI upgrade in simple mode', () => {
    const geekHtml = renderToStaticMarkup(
      <HostDetailSummaryCard
        host={ONLINE_HOST} isSimple={false} agentCount={4} enabledSkillCount={7}
        upgradeTarget={UPGRADE_TARGET} onTriggerUpgrade={() => {}}
        cliCopied={false} cliCopyFallback={false} cliCopyAnnouncement="" onCopyCliUpgrade={() => {}}
      />,
    );
    expect(geekHtml).toContain('data-testid="host-detail-node-version"');
    expect(geekHtml).toContain('v0.6.100 → v0.6.101');
    expect(geekHtml).toContain('data-testid="host-detail-upgrade-btn"');
    expect(geekHtml).toContain('data-testid="host-detail-cli-upgrade"');
    expect(geekHtml).toContain('musedesk-node upgrade');
    expect(geekHtml).toContain('4 个');
    expect(geekHtml).toContain('7 个');

    const simpleHtml = renderToStaticMarkup(
      <HostDetailSummaryCard
        host={ONLINE_HOST} isSimple={true} agentCount={4} enabledSkillCount={7}
        cliCopied={false} cliCopyFallback={false} cliCopyAnnouncement="" onCopyCliUpgrade={() => {}}
      />,
    );
    expect(simpleHtml).not.toContain('host-detail-cli-upgrade');
    expect(simpleHtml).toContain('本机助手与更新');
    expect(simpleHtml).toContain('已是最新版本');
    expect(simpleHtml).toContain('4 位');
  });

  it('renders cliCopyFallback hint, offline copy, and restarting indicator', () => {
    const html = renderToStaticMarkup(
      <HostDetailSummaryCard
        host={{ ...ONLINE_HOST, status: 'offline' }} isSimple={false} agentCount={2} enabledSkillCount={1}
        upgradeState={{ phase: 'restarting', targetVersion: '0.6.101', updatedAt: 20 }}
        cliCopied={false} cliCopyFallback={true} cliCopyAnnouncement="" onCopyCliUpgrade={() => {}}
      />,
    );
    expect(html).toContain('正在重启…');
    expect(html).toContain('主机当前离线');
    expect(html).toContain('当前浏览器限制自动复制，请手动选中上方命令复制。');
  });
});
