import { describe, expect, it } from 'vitest';
import {
  maskCodeSpansPreservingOffsets,
  matchBroadcastAllAt,
} from '@/features/chat/mentionCodeMask';

describe('mentionCodeMask UTF-16 offset preservation & broadcast matching', () => {
  it('masks fenced ``` and ~~~ blocks while keeping exact UTF-16 length and newlines', () => {
    const rawBacktick = '前缀 @产品经理\n```ts\nconst x = "@All";\n```\n后缀 @前端';
    const maskedBacktick = maskCodeSpansPreservingOffsets(rawBacktick);
    expect(maskedBacktick.length).toBe(rawBacktick.length);
    expect(maskedBacktick.indexOf('@产品经理')).toBe(rawBacktick.indexOf('@产品经理'));
    expect(maskedBacktick.indexOf('@前端')).toBe(rawBacktick.indexOf('@前端'));
    expect(maskedBacktick).not.toContain('@All');
    expect(maskedBacktick.split('\n').length).toBe(rawBacktick.split('\n').length);

    const rawTilde = '前\n~~~\n@全体成员\n~~~\n后 @测试';
    const maskedTilde = maskCodeSpansPreservingOffsets(rawTilde);
    expect(maskedTilde.length).toBe(rawTilde.length);
    expect(maskedTilde.indexOf('@测试')).toBe(rawTilde.indexOf('@测试'));
    expect(maskedTilde).not.toContain('@全体成员');
  });

  it('masks single/double inline backticks, preserves unclosed backticks, and aligns surrogate pairs', () => {
    const mixed = '🚀 `@Alice` 和 ``@Bob `inner` `` 然后 @产品经理';
    const masked = maskCodeSpansPreservingOffsets(mixed);
    expect(masked.length).toBe(mixed.length);
    expect(masked).not.toContain('@Alice');
    expect(masked).not.toContain('@Bob');
    expect(masked.indexOf('@产品经理')).toBe(mixed.indexOf('@产品经理'));

    const unclosed = '未闭合 `code 后面 @前端';
    const maskedUnclosed = maskCodeSpansPreservingOffsets(unclosed);
    expect(maskedUnclosed.length).toBe(unclosed.length);
    expect(maskedUnclosed.indexOf('@前端')).toBe(unclosed.indexOf('@前端'));
  });

  it('matches @全体成员, @所有人, and word-bounded @All while rejecting word/email collisions', () => {
    expect(matchBroadcastAllAt('@全体成员 集合', 0)).toBe(5);
    expect(matchBroadcastAllAt('请 @所有人 评审', 2)).toBe(4);
    expect(matchBroadcastAllAt('hi @All!', 3)).toBe(4);
    expect(matchBroadcastAllAt('@all', 0)).toBe(4);

    expect(matchBroadcastAllAt('@alligator', 0)).toBe(0);
    expect(matchBroadcastAllAt('@all_team', 0)).toBe(0);
    expect(matchBroadcastAllAt('@all.dev', 0)).toBe(0);
    expect(matchBroadcastAllAt('foo@all', 3)).toBe(0);
    expect(matchBroadcastAllAt('plain text', 0)).toBe(0);
  });
});
