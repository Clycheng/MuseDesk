import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NODE_UPGRADE_CLI_CMD } from '@/components/NodeUpgradeBanner';
import {
  NodeUpgradeBannerActions,
  NodeUpgradeBannerMessage,
  resolveUpgradeBannerVisualState,
} from '@/components/NodeUpgradeBannerContent';

const pickZh = (zh: string) => zh;

describe('NodeUpgradeBannerContent pure helper & SSR rendering', () => {
  it('resolves all 6 visual states and returns null when dismissed or without target', () => {
    expect(resolveUpgradeBannerVisualState({ phase: 'checking', hasTarget: false, dismissed: false })).toBe('downloading');
    expect(resolveUpgradeBannerVisualState({ phase: 'downloading', hasTarget: false, dismissed: false })).toBe('downloading');
    expect(resolveUpgradeBannerVisualState({ phase: 'verifying', hasTarget: false, dismissed: false })).toBe('downloading');
    expect(resolveUpgradeBannerVisualState({ phase: 'restarting', hasTarget: false, dismissed: false })).toBe('restarting');
    expect(resolveUpgradeBannerVisualState({ phase: 'completed', hasTarget: false, dismissed: false })).toBe('completed');
    expect(resolveUpgradeBannerVisualState({ phase: 'busy', hasTarget: false, dismissed: false })).toBe('busy');
    expect(resolveUpgradeBannerVisualState({ phase: 'error', hasTarget: false, dismissed: false })).toBe('error');
    expect(resolveUpgradeBannerVisualState({ phase: 'idle', hasTarget: true, dismissed: false })).toBe('available');
    expect(resolveUpgradeBannerVisualState({ phase: 'idle', hasTarget: true, dismissed: true })).toBeNull();
    expect(resolveUpgradeBannerVisualState({ phase: 'idle', hasTarget: false, dismissed: false })).toBeNull();
  });

  it('renders unsupported and cloud_sandbox_disabled error copy cleanly', () => {
    const unsupportedHtml = renderToStaticMarkup(
      <NodeUpgradeBannerMessage
        visualState="error" isSimple={false} currentVer="v0.6.40" targetVer="v0.6.103"
        activeTurns={1} isUnsupported={true} isCloudSandbox={false} pick={pickZh}
      />,
    );
    expect(unsupportedHtml).toContain('当前本机助手版本较旧（v0.6.40 → v0.6.103），请使用更新命令升级。');

    const sandboxHtml = renderToStaticMarkup(
      <NodeUpgradeBannerMessage
        visualState="error" isSimple={false} currentVer="v0.6.40" targetVer="v0.6.103"
        activeTurns={1} isUnsupported={false} isCloudSandbox={true} pick={pickZh}
      />,
    );
    expect(sandboxHtml).toContain('当前节点运行在云端托管沙箱，暂不支持在线自升级');
  });

  it('renders copy-cli, trigger, and dismiss actions across available and error states', () => {
    const availHtml = renderToStaticMarkup(
      <NodeUpgradeBannerActions
        visualState="available" showAvailableCopyCli={true} copiedCli={false} cliCmd={NODE_UPGRADE_CLI_CMD}
        onCopyCli={() => {}} onTriggerUpgrade={() => {}} onDismiss={() => {}} onOpenManualUpdate={() => {}}
        onClearState={() => {}} pick={pickZh}
      />,
    );
    expect(availHtml).toContain('data-testid="node-upgrade-copy-cli"');
    expect(availHtml).toContain('data-testid="node-upgrade-trigger"');
    expect(availHtml).toContain('data-testid="node-upgrade-dismiss"');
    expect(availHtml).toContain('一键升级');

    const errHtml = renderToStaticMarkup(
      <NodeUpgradeBannerActions
        visualState="error" showAvailableCopyCli={false} copiedCli={true} cliCmd={NODE_UPGRADE_CLI_CMD}
        onCopyCli={() => {}} onTriggerUpgrade={() => {}} onDismiss={() => {}} onOpenManualUpdate={() => {}}
        onClearState={() => {}} pick={pickZh}
      />,
    );
    expect(errHtml).toContain('data-testid="node-upgrade-copy-cli"');
    expect(errHtml).toContain('已复制命令');
    expect(errHtml).toContain('查看手动更新');
    expect(errHtml).toContain('重试');
  });
});
