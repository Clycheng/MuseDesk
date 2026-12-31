import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Host } from '@/types/musedesk';

vi.mock('@/lib/i18n', () => ({
  useT: () => ({ locale: 'zh-CN', pick: (zh: string) => zh }),
}));

import { AgentEditForm, type AgentEditFormProps } from './AgentEditForm';
import { renderAgentEditEngineSection } from './AgentEditFormSections';

const noop = () => {};
const pickZh = (zh: string) => zh;

function collectTestIds(node: ReactNode, out: string[] = []): string[] {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const child of node) collectTestIds(child, out);
    return out;
  }
  if (isValidElement(node)) {
    const p = (node as ReactElement<{ 'data-testid'?: string; children?: ReactNode }>).props;
    if (p['data-testid']) out.push(p['data-testid']);
    collectTestIds(p.children, out);
  }
  return out;
}

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node === 'boolean') return '';
  if (Array.isArray(node)) return node.map(collectText).join('');
  return isValidElement(node) ? collectText((node as ReactElement<{ children?: ReactNode }>).props.children) : '';
}

const MIXED_CATALOG: Host['engineCatalog'] = [
  { engine: 'claude', displayName: 'Claude', loggedIn: true, installed: true, kind: 'builtin_cli' },
  { engine: 'plugin-aider', displayName: 'Aider', loggedIn: true, installed: true, kind: 'plugin_cli', enabled: true },
  { engine: 'api-deepseek', displayName: 'DeepSeek', loggedIn: true, installed: true, kind: 'api_openai', enabled: true },
];

function makeHost(overrides: Partial<Host> = {}): Host {
  return {
    id: 'h1',
    name: 'Dev Mac',
    kind: 'mac',
    os: 'darwin',
    arch: 'arm64',
    status: 'online',
    accessRole: 'owner',
    engines: {
      Claude: { installed: true, logged: true, account: 'u1' },
      'api-deepseek': { installed: true, logged: true, account: '', kind: 'api_openai', displayName: 'DeepSeek', enabled: true },
    },
    engineCatalog: MIXED_CATALOG,
    usage: {},
    ...overrides,
  };
}

function baseProps(overrides: Partial<AgentEditFormProps> = {}): AgentEditFormProps {
  return {
    host: makeHost(), agents: [], skills: [], uiMode: 'geek', isSimple: false,
    nameInput: '调研员', setNameInput: noop, roleInput: '研发', setRoleInput: noop,
    engineInput: 'api-deepseek', setEngineInput: noop, permInput: 'ask', setPermInput: noop,
    wsInput: '__general__', setWsInput: noop,
    profileDraft: { summary: '', instructions: '', strengths: [], examplePrompts: [], boundSkills: [], skillRefs: [] },
    setProfileDraft: noop, trustedDraft: [], setTrustedDraft: noop, partnerSearch: '', setPartnerSearch: noop,
    normalizedDraftTrusted: [], hostPartnerCandidates: [], realWorkspaces: [], currentPerm: 'ask',
    canSetPermission: true, canSetWorkspace: true,
    profileEditorAnchorRef: { current: null }, trustedPartnersAnchorRef: { current: null },
    ...overrides,
  };
}

describe('AgentEditFormSections shallow-tree & isolated_tenant guards (pure Node)', () => {
  it('preserves shallow-tree testids for isolated_tenant, owner, and permission visibility toggle', () => {
    const isoHost = makeHost({ accessMode: 'isolated_tenant', accessRole: 'member', tenantId: 't1' });
    const isoIds = collectTestIds(AgentEditForm(baseProps({ host: isoHost })));
    expect(isoIds).toContain('agent-edit-engine-list');
    expect(isoIds).toContain('agent-edit-engine-api-deepseek');
    expect(isoIds).not.toContain('agent-edit-engine-claude');
    expect(isoIds).not.toContain('agent-edit-engine-plugin-aider');
    expect(isoIds).not.toContain('agent-edit-ws-path-input');

    const isoEmpty = makeHost({ accessMode: 'isolated_tenant', accessRole: 'member', tenantId: 't1', engineCatalog: [MIXED_CATALOG![0]] });
    const emptyIds = collectTestIds(AgentEditForm(baseProps({ host: isoEmpty })));
    expect(emptyIds).toContain('agent-edit-no-api-engine-notice');
    expect(emptyIds).not.toContain('agent-edit-engine-list');

    const ownerTree = AgentEditForm(baseProps({ host: makeHost(), canSetPermission: true }));
    expect(collectTestIds(ownerTree)).toEqual(expect.arrayContaining(['agent-edit-engine-claude', 'agent-edit-engine-api-deepseek', 'agent-edit-ws-path-input']));
    expect(collectText(ownerTree)).toContain('执行权限');
    expect(collectText(AgentEditForm(baseProps({ host: makeHost(), canSetPermission: false })))).not.toContain('执行权限');
  });

  it('renderAgentEditEngineSection never exposes non-api_proxy engines to isolated_tenant hosts', () => {
    const isoHost = makeHost({ accessMode: 'isolated_tenant', accessRole: 'member', tenantId: 't1' });
    const ids = collectTestIds(renderAgentEditEngineSection({ host: isoHost, engineInput: 'api-deepseek', setEngineInput: noop, pick: pickZh }));
    expect(ids.filter((id) => id.startsWith('agent-edit-engine-') && id !== 'agent-edit-engine-list')).toEqual(['agent-edit-engine-api-deepseek']);
  });
});
