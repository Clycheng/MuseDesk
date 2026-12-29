import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CollabNoticeBanner, parseCollabSystemNotice } from '@/features/chat/CollabNoticeBanner';

describe('US-03C3 CollabNoticeBanner & parseCollabSystemNotice', () => {
  it('parses structured write conflict notices cleanly', () => {
    const raw =
      '[协作写冲突提醒] 文件 src/shared.ts 刚被「前端」修改，当前「后端」正在写入同一文件；建议先查看最新 diff 或同步修改后再覆盖。';
    const parsed = parseCollabSystemNotice(raw);
    expect(parsed).toEqual({
      kind: 'write_conflict',
      filePath: 'src/shared.ts',
      previousAgent: '前端',
      currentAgent: '后端',
      suggestion: '建议先查看最新 diff 或同步修改后再覆盖。',
      rawText: raw,
    });
  });

  it('falls back gracefully for unformatted write conflict notices', () => {
    const raw = '[协作写冲突提醒] README.md 存在并发修改，请先同步';
    const parsed = parseCollabSystemNotice(raw);
    expect(parsed).toEqual({
      kind: 'write_conflict',
      filePath: '',
      previousAgent: '',
      currentAgent: '',
      suggestion: 'README.md 存在并发修改，请先同步',
      rawText: raw,
    });
  });

  it('parses multi-mention coordination notices with target badges', () => {
    const raw = '[多成员协同] 本轮已同时分配给 3 位成员（@前端、@后端、@测试），将按各自职责接力协作。';
    const parsed = parseCollabSystemNotice(raw);
    expect(parsed).toEqual({
      kind: 'multi_mention',
      targets: ['前端', '后端', '测试'],
      summary: '本轮已同时分配给 3 位成员（@前端、@后端、@测试），将按各自职责接力协作。',
      rawText: raw,
    });
  });

  it('returns null for ordinary or empty system messages', () => {
    expect(parseCollabSystemNotice('')).toBeNull();
    expect(parseCollabSystemNotice('原工作目录不存在，已自动切换至默认工作区继续执行。')).toBeNull();
    expect(parseCollabSystemNotice('本轮已连续接力 8 轮，已自动暂停')).toBeNull();
  });

  it('renders amber write conflict banner with file path and both agent names', () => {
    const notice = parseCollabSystemNotice(
      '[协作写冲突提醒] 文件 README.md 刚被「前端」修改，当前「后端」正在写入同一文件；建议先查看最新 diff 或同步修改后再覆盖。',
    );
    expect(notice).not.toBeNull();
    const html = renderToStaticMarkup(<CollabNoticeBanner notice={notice!} />);
    expect(html).toContain('data-testid="collab-write-conflict-banner"');
    expect(html).toContain('协作写冲突提醒');
    expect(html).toContain('README.md');
    expect(html).toContain('前端');
    expect(html).toContain('后端');
    expect(html).toContain('amber-500');
  });

  it('renders soft indigo multi-mention coordination pill with member tags', () => {
    const notice = parseCollabSystemNotice(
      '[多成员协同] 本轮已同时分配给 2 位成员（@前端、@后端），将按各自职责接力协作。',
    );
    expect(notice).not.toBeNull();
    const html = renderToStaticMarkup(<CollabNoticeBanner notice={notice!} />);
    expect(html).toContain('data-testid="collab-multi-mention-pill"');
    expect(html).toContain('多成员协同');
    expect(html).toContain('@前端');
    expect(html).toContain('@后端');
    expect(html).toContain('indigo-500');
  });
});
