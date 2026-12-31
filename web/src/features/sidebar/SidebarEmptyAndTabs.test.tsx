import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setSsrLocaleOverride } from '@/lib/i18n';
import { SidebarDisconnectedState, SimpleSidebarModeTabs } from './SidebarEmptyAndTabs';

describe('SidebarEmptyAndTabs SSR rendering', () => {
  beforeEach(() => setSsrLocaleOverride('zh-CN'));
  afterEach(() => setSsrLocaleOverride(null));

  it('renders SimpleSidebarModeTabs with aria-selected states and chats badge level', () => {
    const html = renderToStaticMarkup(
      <SimpleSidebarModeTabs
        simpleTab="chats"
        aggregateBadgeCount={12}
        hostBadgeLevel="urgent"
        aggregateBadgeToneClass="bg-red-500 text-white"
        onSetSimpleTab={() => {}}
      />,
    );

    expect(html).toContain('data-testid="simple-sidebar-tabs"');
    expect(html).toContain('aria-selected="true" data-simple-tab="chats"');
    expect(html).toContain('aria-selected="false" data-simple-tab="team"');
    expect(html).toContain('data-testid="simple-chats-tab-badge"');
    expect(html).toContain('data-badge-level="urgent"');
    expect(html).toContain('>12<');

    const teamHtml = renderToStaticMarkup(
      <SimpleSidebarModeTabs
        simpleTab="team"
        aggregateBadgeCount={0}
        hostBadgeLevel="none"
        aggregateBadgeToneClass=""
        onSetSimpleTab={() => {}}
      />,
    );
    expect(teamHtml).toContain('aria-selected="true" data-simple-tab="team"');
    expect(teamHtml).not.toContain('simple-chats-tab-badge');
  });

  it('renders unauthenticated and no-host onboarding states for simple and geek modes', () => {
    const unauthSimple = renderToStaticMarkup(
      <SidebarDisconnectedState hasUser={false} isSimple={true} onOpenWizard={() => {}} />,
    );
    expect(unauthSimple).toContain('登录后即可查看消息、团队与群聊。');

    const unauthGeek = renderToStaticMarkup(
      <SidebarDisconnectedState hasUser={false} isSimple={false} onOpenWizard={() => {}} />,
    );
    expect(unauthGeek).toContain('登录后这里会显示你的主机、Agent 与群聊。');

    const noHostSimple = renderToStaticMarkup(
      <SidebarDisconnectedState hasUser={true} isSimple={true} onOpenWizard={() => {}} />,
    );
    expect(noHostSimple).toContain('还没有接入电脑');
    expect(noHostSimple).toContain('接入我的电脑');

    const noHostGeek = renderToStaticMarkup(
      <SidebarDisconnectedState hasUser={true} isSimple={false} onOpenWizard={() => {}} />,
    );
    expect(noHostGeek).toContain('还没有接入主机');
    expect(noHostGeek).toContain('接入我的电脑');
  });
});
