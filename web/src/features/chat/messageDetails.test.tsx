import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentMessageRow } from '@/features/chat/AgentMessageRow';
import { CollapsibleMessageBody } from '@/features/chat/CollapsibleMessageBody';
import {
  DETAILS_MARKER,
  extractRulePinText,
  parseMessageDetails,
  scanHiddenDetailRisks,
} from '@/features/chat/messageDetails';
import type { Agent, ChatMessage, Host, Thread } from '@/types/musedesk';

const mockHost: Host = {
  id: 'h1',
  name: 'Mac Mini',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  engines: {},
  usage: {},
};

const mockAgent: Agent = {
  id: 'h1:a1',
  rawId: 'a1',
  hostId: 'h1',
  name: '顾言',
  role: '毒舌主编',
  engine: 'Codex',
  grad: 2,
  workspace: '/code/app',
  status: 'idle',
};

const mockGroup: Thread = {
  id: 'h1:g1',
  rawId: 'g1',
  hostId: 'h1',
  type: 'group',
  name: 'MuseDesk项目',
  agentId: '',
  members: [mockAgent.id],
  lead: mockAgent.id,
  workspace: '/code/app',
  workspaceId: 'ws_app',
  changes: 0,
  writer: null,
  typing: [],
  messages: [],
};

describe('US-03S1 Part A: messageDetails parser, streaming guard, risk scanner, and CollapsibleMessageBody', () => {
  it('AC-1: splits marker cleanly, collects metadata, ignores markers inside code fences, and buffers streaming prefix', () => {
    const longDetails = [
      '| 指标 | 数值 |',
      '| --- | --- |',
      '| 延迟 | 120ms |',
      '',
      '```ts',
      'const ok = true;',
      '```',
      '',
      '完整日志参见 [report.md](file:///tmp/report.md)，包含全链路性能采样与多轮对比说明，确保可追溯。',
    ].join('\n');
    const full = `结论：建议采用方案 A，预计节省 40% 成本。\n无需操作，已落盘验证。\n${DETAILS_MARKER}\n${longDetails}`;

    const parsed = parseMessageDetails(full, false);
    expect(parsed.hasMarker).toBe(true);
    expect(parsed.collapsible).toBe(true);
    expect(parsed.summary).toBe('结论：建议采用方案 A，预计节省 40% 成本。\n无需操作，已落盘验证。');
    expect(parsed.details).toBe(longDetails);
    expect(parsed.meta.hasTable).toBe(true);
    expect(parsed.meta.hasCode).toBe(true);
    expect(parsed.meta.hasFileLink).toBe(true);
    expect(parsed.meta.charCount).toBeGreaterThan(60);

    // Marker inside fenced code blocks (backticks or tildes) must NEVER split
    const fencedText = `说明如下：\n\`\`\`md\n${DETAILS_MARKER}\n\`\`\`\n~~~\n${DETAILS_MARKER}\n~~~\n结束。`;
    const fencedParsed = parseMessageDetails(fencedText, false);
    expect(fencedParsed.hasMarker).toBe(false);
    expect(fencedParsed.collapsible).toBe(false);
    expect(fencedParsed.summary).toContain(DETAILS_MARKER);

    // Streaming partial prefix at tail must be buffered cleanly without flashing raw HTML comment
    const partialStream = '结论：主链路已通，待你拍板。\n<!--MUSEDESK_';
    const streamParsed = parseMessageDetails(partialStream, true);
    expect(streamParsed.collapsible).toBe(false);
    expect(streamParsed.summary).toBe('结论：主链路已通，待你拍板。');
    expect(streamParsed.summary).not.toContain('<!--');

    // Once marker completes during streaming, collapsible activates with isGeneratingDetails=true
    const midStream = `结论：主链路已通。\n${DETAILS_MARKER}\n正在输出表格`;
    const midParsed = parseMessageDetails(midStream, true);
    expect(midParsed.collapsible).toBe(true);
    expect(midParsed.isGeneratingDetails).toBe(true);

    // Short message (total <= 180 and details <= 60) stays unfolded with marker stripped
    const shortMsg = `收到，已改为方案 A。\n${DETAILS_MARKER}\n补一句简短备注。`;
    const shortParsed = parseMessageDetails(shortMsg, false);
    expect(shortParsed.collapsible).toBe(false);
    expect(shortParsed.summary).toContain('收到，已改为方案 A。');
    expect(shortParsed.summary).toContain('补一句简短备注。');
    expect(shortParsed.summary).not.toContain(DETAILS_MARKER);
  });

  it('AC-1: scans hidden detail risks without false positives on code blocks or benign zero-error phrases', () => {
    const safeDetails = [
      '全部检查通过：0 errors、0 阻断、共0个报错、无风险、no errors，不阻断合并。',
      '```go',
      'if err != nil { return errors.New("BLOCKED FAIL P0") }',
      '```',
      '行内代码 `BLOCKED` 与 `P0` 仅作变量名说明。',
    ].join('\n');
    expect(scanHiddenDetailRisks('全部绿灯通过，可合并。', safeDetails)).toEqual([]);

    // "P0 阻断" and "10 个阻断" must NOT be stripped by the zero-error regex
    expect(scanHiddenDetailRisks('方案已完成。', '审查发现 1 项 P0 阻断问题，需立即修复。')).toEqual(['P0', '阻断']);
    expect(scanHiddenDetailRisks('压测完成。', '共检出 10 个阻断缺陷和 20 条报错。')).toEqual(['阻断', '报错']);

    const riskyDetails = '经财务核算本方案预计季度亏损 12 万，且技术评审给出 BLOCKED 反对意见，存在 P0 级阻断风险。';
    const hidden = scanHiddenDetailRisks('方案已经整理完毕，请查看。', riskyDetails);
    expect(hidden).toEqual(['BLOCKED', 'P0', '阻断']);

    expect(
      scanHiddenDetailRisks('结论：因存在亏损风险暂反对立项。', '详细账本显示本季度亏损 12 万，建议反对立项并规避风险。'),
    ).toEqual([]);

    const raw = `每篇周报先给结论，不超过 3 行。\n${DETAILS_MARKER}\n这里是冗长的历史背景与示例。`;
    expect(extractRulePinText(raw)).toBe('每篇周报先给结论，不超过 3 行。');
    expect(extractRulePinText(raw)).not.toContain(DETAILS_MARKER);
  });

  it('AC-2: renders collapsed by default, syncs expanded aria-expanded & details body, shows risk badge, and integrates cleanly in AgentMessageRow', () => {
    const rawWithRisk = [
      '方案已完成评审，待你拍板是否上线。',
      DETAILS_MARKER,
      '详细审稿指出 1 项 P0 级阻断与亏损风险，以及完整对比表格与多段逐条复盘，总长度超过一百字确保默认处于折叠态以便单手阅读。',
    ].join('\n');

    // Default collapsed renders summary + toggle (aria-expanded="false") + red risk badge, without details body
    const collapsedHtml = renderToStaticMarkup(<CollapsibleMessageBody text={rawWithRisk} />);
    expect(collapsedHtml).toContain('方案已完成评审，待你拍板是否上线。');
    expect(collapsedHtml).toContain('data-testid="message-details-toggle"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain('min-h-[40px]');
    expect(collapsedHtml).toContain('data-testid="message-details-risk-badge"');
    expect(collapsedHtml).not.toContain('data-testid="message-details-content"');
    expect(collapsedHtml).not.toContain(DETAILS_MARKER);

    // Expanded state syncs aria-expanded="true" and renders full details content
    const expandedHtml = renderToStaticMarkup(<CollapsibleMessageBody text={rawWithRisk} defaultExpanded />);
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('data-testid="message-details-content"');
    expect(expandedHtml).toContain('完整对比表格');

    // AgentMessageRow renders collapsible summary + pin button without leaking raw marker, and pins via extractRulePinText
    const msg: ChatMessage = { id: 'm1', from: mockAgent.id, text: rawWithRisk, streaming: false, ts: 100 };
    const rowHtml = renderToStaticMarkup(
      <AgentMessageRow
        message={msg}
        origIdx={0}
        cont={false}
        sender={mockAgent}
        activeHost={mockHost}
        activeThread={mockGroup}
        hostAgentNames={[mockAgent.name]}
        threads={[mockGroup]}
        uiMode="simple"
        isSimple
        isApprovalExpanded={false}
        attachmentCache={{}}
        attachmentTextCache={{}}
        attachmentLoading={{}}
        onToggleApprovalExpand={() => {}}
        onRequestAttachmentPreview={() => {}}
        onOpenLightbox={() => {}}
        onOpenInlineFilePreview={() => {}}
        onOpenLocalImage={() => {}}
        onOpenLocalFile={() => {}}
        onPinConstraint={() => {}}
        onJumpThread={() => {}}
        onJumpToAttentionThread={() => {}}
        onSwitchToGeek={() => {}}
        onAnswerPermission={() => {}}
      />,
    );
    expect(rowHtml).toContain('data-testid="message-details-toggle"');
    expect(rowHtml).toContain('data-testid="message-details-risk-badge"');
    expect(rowHtml).toContain('data-testid="save-message-memory-btn"');
    expect(rowHtml).not.toContain(DETAILS_MARKER);
    expect(AgentMessageRow.toString()).toContain('extractRulePinText');
    expect(extractRulePinText(msg.text)).toBe('方案已完成评审，待你拍板是否上线。');
  });
});
