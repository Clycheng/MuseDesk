import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { type Locale, useI18nStore } from '@/lib/i18n';
import type { ApprovalRequest } from '@/types/musedesk';
import { RelayHandoffApprovalCard } from './RelayHandoffApprovalCard';

const INITIAL_LOCALE: Locale = useI18nStore.getState().locale;
const noop = () => {};

function makeRelayApproval(overrides: Partial<NonNullable<ApprovalRequest['relayPreview']>> = {}): ApprovalRequest {
  return {
    cmd: 'relay_handoff',
    done: false,
    kind: 'relay_handoff',
    relayPreview: {
      targetThreadId: 'g_dev',
      targetName: '研发负责人',
      targetType: 'group',
      summary: '简短摘要',
      fullContent: '简短摘要\n\n完整详细转交正文内容',
      artifactCount: 2,
      crossWorkspace: false,
      senderReadonly: false,
      ...overrides,
    },
  };
}

afterEach(() => {
  useI18nStore.setState({ locale: INITIAL_LOCALE });
});

describe('RelayHandoffApprovalCard (pure Node renderToStaticMarkup)', () => {
  it('renders thumb-bottom primary order and trust button for normal handoff', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const html = renderToStaticMarkup(
      <RelayHandoffApprovalCard approval={makeRelayApproval()} isSimple={false} isOpen={false} onToggleExpand={noop} onAnswer={noop} />,
    );
    expect(html).toContain('data-testid="approval-card-relay"');
    expect(html).toContain('flex-col-reverse');
    expect(html).toContain('min-h-[44px]');
    expect(html).toContain('data-testid="relay-approve-once"');
    expect(html).toContain('data-testid="relay-approve-trust"');
    expect(html).toContain('data-testid="relay-approve-decline"');
    expect(html.indexOf('relay-approve-once')).toBeLessThan(html.indexOf('relay-approve-decline'));
    expect(html).toContain('附带 2 个参考文件');
    expect(html).toContain('查看完整转交内容');
  });

  it('hides relay-approve-trust strictly when senderReadonly=true and renders crossWorkspace + expanded copy', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const readonlyHtml = renderToStaticMarkup(
      <RelayHandoffApprovalCard
        approval={makeRelayApproval({ senderReadonly: true, crossWorkspace: true, targetWorkspaceName: '后端仓库' })}
        isSimple={false}
        isOpen={true}
        onToggleExpand={noop}
        onAnswer={noop}
      />,
    );
    expect(readonlyHtml).toContain('只读助手发起正式转交');
    expect(readonlyHtml).toContain('为防止绕过只读限制');
    expect(readonlyHtml).not.toContain('data-testid="relay-approve-trust"');
    expect(readonlyHtml).toContain('跨工作区 → 后端仓库');
    expect(readonlyHtml).toContain('完整详细转交正文内容');
    expect(readonlyHtml).toContain('收起内容');

    const simpleHtml = renderToStaticMarkup(
      <RelayHandoffApprovalCard
        approval={makeRelayApproval({ senderReadonly: true, crossWorkspace: true })}
        isSimple={true}
        isOpen={false}
        onToggleExpand={noop}
        onAnswer={noop}
      />,
    );
    expect(simpleHtml).toContain('只读成员发起正式转交');
    expect(simpleHtml).toContain('跨项目协作');
    expect(simpleHtml).not.toContain('data-testid="relay-approve-trust"');
  });
});
