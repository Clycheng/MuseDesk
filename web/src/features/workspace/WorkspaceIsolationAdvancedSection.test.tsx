import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WORKSPACE_ACCENT_PALETTE } from '@/components/WorkspaceIsolationBar';
import {
  parseWorkspaceAllowedRoots,
  resolveWorkspaceCreateName,
  WorkspaceIsolationAdvancedSection,
} from '@/features/workspace/WorkspaceIsolationAdvancedSection';
import type { WorkspaceInfo } from '@/types/musedesk';

const WS_ALPHA: WorkspaceInfo = {
  id: 'ws_alpha',
  name: 'Alpha 空间',
  rootPath: '/code/alpha',
  accentColor: WORKSPACE_ACCENT_PALETTE[0].id,
  sessionCount: 1,
  docCount: 0,
  lastActiveAt: 0,
};

const WS_BETA: WorkspaceInfo = {
  id: 'ws_beta',
  name: 'Beta 空间',
  rootPath: '/code/beta',
  accentColor: WORKSPACE_ACCENT_PALETTE[1].id,
  sessionCount: 0,
  docCount: 0,
  lastActiveAt: 0,
};

const BASE_PROPS = {
  rootPath: '/code/demo',
  onChangeRootPath: () => {},
  accentColor: WORKSPACE_ACCENT_PALETTE[0].id,
  onChangeAccentColor: () => {},
  allowedRootsText: '/data/shared',
  onChangeAllowedRootsText: () => {},
  defaultEngine: 'claude',
  onChangeDefaultEngine: () => {},
  engines: [{ id: 'claude', label: 'Claude Code' }],
  gitAuthorName: 'Clycheng',
  onChangeGitAuthorName: () => {},
  gitAuthorEmail: '30332511+Clycheng@users.noreply.github.com',
  onChangeGitAuthorEmail: () => {},
  activeWorkspace: WS_ALPHA,
  realWorkspaces: [WS_ALPHA, WS_BETA],
  copyStyleFrom: '',
  onChangeCopyStyleFrom: () => {},
  onCopyWorkspaceStyle: () => {},
};

describe('WorkspaceIsolationAdvancedSection pure helpers & SSR rendering', () => {
  it('parses newline/comma separated allowed roots and resolves create workspace name', () => {
    expect(parseWorkspaceAllowedRoots(' /a/b , /c/d \n\n /e/f , ')).toEqual(['/a/b', '/c/d', '/e/f']);
    expect(parseWorkspaceAllowedRoots('   \n , ')).toEqual([]);

    expect(resolveWorkspaceCreateName(' 增长项目 ', '/Users/dev/code/ignored')).toBe('增长项目');
    expect(resolveWorkspaceCreateName('', '/Users/dev/code/musedesk/')).toBe('musedesk');
    expect(resolveWorkspaceCreateName('   ', 'C:\\work\\alpha\\')).toBe('alpha');
    expect(resolveWorkspaceCreateName('', '   ')).toBe('新空间');
  });

  it('strictly hides local rootPath and allowedRoots inputs for isolated tenants', () => {
    const createTenantHtml = renderToStaticMarkup(
      <WorkspaceIsolationAdvancedSection {...BASE_PROPS} isCreate={true} isIsolatedTenant={true} />,
    );
    expect(createTenantHtml).toContain('data-testid="workspace-advanced-section"');
    expect(createTenantHtml).not.toContain('workspace-rootpath-input');
    expect(createTenantHtml).not.toContain('workspace-allowed-roots-input');
    expect(createTenantHtml).toContain('顶栏醒目空间色标');
    expect(createTenantHtml).toContain('单向复制沟通风格模板（一次性快照，零实时联动）');

    const editTenantHtml = renderToStaticMarkup(
      <WorkspaceIsolationAdvancedSection {...BASE_PROPS} isCreate={false} isIsolatedTenant={true} />,
    );
    expect(editTenantHtml).not.toContain('workspace-rootpath-input');
    expect(editTenantHtml).not.toContain('workspace-allowed-roots-input');
    expect(editTenantHtml).toContain('从「Beta 空间」单向复制');
  });

  it('renders custom rootPath, allowedRoots, accent palette, Git identity, and one-way style snapshot in non-tenant mode', () => {
    const createHtml = renderToStaticMarkup(
      <WorkspaceIsolationAdvancedSection {...BASE_PROPS} isCreate={true} isIsolatedTenant={false} />,
    );
    expect(createHtml).toContain('data-testid="workspace-rootpath-input"');
    expect(createHtml).toContain('data-testid="workspace-allowed-roots-input"');
    expect(createHtml).toContain('Git 作者名（防混提交）');
    expect(createHtml).toContain('Git 提交邮箱（透传到本空间所有提交与命令）');
    expect(createHtml).toContain('从「Alpha 空间」单向复制规则快照');

    const editHtml = renderToStaticMarkup(
      <WorkspaceIsolationAdvancedSection {...BASE_PROPS} isCreate={false} isIsolatedTenant={false} />,
    );
    expect(editHtml).not.toContain('workspace-rootpath-input');
    expect(editHtml).toContain('data-testid="workspace-allowed-roots-input"');
    expect(editHtml).toContain('复制快照');
  });
});
