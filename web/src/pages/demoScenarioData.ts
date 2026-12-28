import type { Agent, Host, Skill, Thread } from '@/types/musedesk';
import { SHOWCASE_SCENARIOS, type ShowcaseTabId } from '@/components/landing/showcaseData';

export interface DemoDiffData {
  branch: string;
  changedFiles: string[];
  diffText: string;
}

export interface DemoScenarioSeed {
  host: Host;
  agents: Agent[];
  threads: Thread[];
  skills: Skill[];
  diff: DemoDiffData;
  approvalMeta: {
    title: string;
    approveLabel: string;
    rejectLabel: string;
    approvedSteps: string;
    approvedText: string;
    rejectedText: string;
  };
}

function makeDm(agentId: string, workspace: string, messages: Thread['messages']): Thread {
  return {
    id: `dm-${agentId}`,
    rawId: `dm-${agentId}`,
    hostId: 'demo-h1',
    type: 'dm',
    name: '',
    agentId,
    members: [],
    lead: '',
    workspace,
    changes: 0,
    writer: null,
    typing: [],
    messages,
  };
}

export function getDemoScenarioSeed(scenario: ShowcaseTabId, isZh: boolean): DemoScenarioSeed {
  const host: Host = {
    id: 'demo-h1',
    name: isZh ? '我的 Mac mini（本机演示）' : 'My Mac mini (Demo Host)',
    kind: 'mac',
    os: 'macOS 15',
    arch: 'arm64',
    status: 'online',
    engines: {
      Claude: { logged: true, account: 'demo@musedesk.cc' },
      Codex: { logged: true, account: 'demo@musedesk.cc' },
      Antigravity: { logged: true, account: 'demo@gmail.com' },
    },
    usage: {
      Claude: { plan: isZh ? '已就绪' : 'Ready', used: 38, reset: isZh ? '2 小时后重置' : 'Resets in 2h', today: 64 },
      Codex: { plan: isZh ? '已就绪' : 'Ready', used: 52, reset: isZh ? '47 分钟后重置' : 'Resets in 47m', today: 91 },
      Antigravity: { plan: isZh ? '已就绪' : 'Ready', used: 19, reset: isZh ? '明天 08:00 重置' : 'Resets tomorrow 08:00', today: 28 },
    },
  };

  if (scenario === 'business') {
    const biz = SHOWCASE_SCENARIOS.business;
    const ws = '~/workspaces/growth-content';
    const agents: Agent[] = isZh
      ? [
          { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '商业调研员', role: '竞品与定价分析', engine: 'Claude', grad: 0, workspace: ws, status: 'idle' },
          { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '毒舌主编', role: '审稿与去空话改写', engine: 'Antigravity', grad: 1, workspace: ws, status: 'waiting' },
          { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '运营交付助手', role: '排版与分发整理', engine: 'Codex', grad: 2, workspace: ws, status: 'idle' },
        ]
      : [
          { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Market Researcher', role: 'Pricing & Competitors', engine: 'Claude', grad: 0, workspace: ws, status: 'idle' },
          { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Sharp Editor', role: 'Copy Critique & Rewrite', engine: 'Antigravity', grad: 1, workspace: ws, status: 'waiting' },
          { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'Launch Ops', role: 'Distribution & Packaging', engine: 'Codex', grad: 2, workspace: ws, status: 'idle' },
        ];

    const threads: Thread[] = [
      {
        id: 'g1',
        rawId: 'g1',
        hostId: 'demo-h1',
        type: 'group',
        name: isZh ? '商业决策与内容交付组' : 'Business & Content Team',
        agentId: '',
        members: ['a1', 'a2', 'a3'],
        lead: 'a1',
        workspace: ws,
        changes: 3,
        writer: 'a2',
        typing: [],
        messages: [
          { id: 'm1', from: 'user', text: biz.messages[0].text },
          { id: 'm2', from: 'a1', steps: isZh ? '已核完 5 家同类服务并整理价格带' : 'Reviewed 5 comparable offers', text: biz.messages[1].text },
          { id: 'm3', from: 'system', text: isZh ? '毒舌主编 接手审稿，其余成员同步当前定稿上下文' : 'Sharp Editor took over copy review' },
          { id: 'm4', from: 'a2', steps: isZh ? '已调用审稿技能并标注 2 处空话' : 'Applied editorial critique', text: biz.messages[2].text, approval: { cmd: biz.approval.summary, done: false } },
        ],
      },
      makeDm('a1', ws, [
        { id: 'd1', from: 'user', text: '帮我把这 5 家同行的交付清单压成一页对比表，方便我拍板。' },
        { id: 'd2', from: 'a1', steps: '用了技能 market-research', text: '已按客单价、交付物、复购钩子三列整理完毕，重点标出了转化率最高的两项差异点。' },
      ]),
      makeDm('a2', ws, [
        { id: 'd3', from: 'user', text: '把产品介绍页里的假大空词汇全部清掉，改成客户一眼能看懂的人话。' },
        { id: 'd4', from: 'a2', steps: '用了技能 plain-tone-polish', text: '删掉了 6 处抽象口号，每一句都改成了具体交付动作和时间预期，直接放进群里等你拍板。' },
      ]),
      makeDm('a3', ws, [
        { id: 'd5', from: 'a3', text: '你好，我是运营交付助手，定稿后会帮你整理朋友圈、主页和私信三个版本。' },
      ]),
    ];

    return {
      host,
      agents,
      threads,
      skills: [
        { name: 'market-research', description: '竞品定价与行业结构化调研', enabled: true },
        { name: 'editorial-critique', description: '毒舌主编审稿与去空话改写', enabled: true },
        { name: 'plain-tone-polish', description: '自然人话润色，去除套话与 AI 味', enabled: true },
      ],
      diff: {
        branch: '增长与内容项目（独立空间）',
        changedFiles: ['定价调研对比表.md', '朋友圈推广终稿.md', '主页短文案.md'],
        diffText:
          '@@ 朋友圈推广终稿.md\n- 一站式赋能你的增长飞轮，名额有限欲购从速！\n+ 【定稿】¥199 业务增长诊断：不讲虚概念，90 分钟直接拆你当前业务里最卡转化的一环，当场带走 1 份诊断表 + 3 条下周就能落地的改法。每周仅接 5 位，排满顺延。',
      },
      approvalMeta: {
        title: biz.approval.title,
        approveLabel: biz.approval.approveLabel,
        rejectLabel: isZh ? '再改一版' : 'Revise again',
        approvedSteps: isZh ? '已生成可复制终稿并归档到当前独立空间' : 'Final copy generated in workspace',
        approvedText: biz.approval.resultText,
        rejectedText: isZh ? '收到，已退回草稿，告诉我你想调整的语气或定价口径。' : 'Got it, returned to draft for revision.',
      },
    };
  }

  const ws = '~/projects/musedesk';
  const agents: Agent[] = isZh
    ? [
        { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '前端助手', role: '前端工程师', engine: 'Claude', grad: 0, workspace: ws, status: 'idle' },
        { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '后端老张', role: '后端工程师', engine: 'Codex', grad: 1, workspace: ws, status: 'waiting' },
        { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '验收小王', role: '测试验收', engine: 'Antigravity', grad: 2, workspace: ws, status: 'idle' },
      ]
    : [
        { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'Frontend AI', role: 'Frontend Engineer', engine: 'Claude', grad: 0, workspace: ws, status: 'idle' },
        { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: 'Backend AI', role: 'Backend Engineer', engine: 'Codex', grad: 1, workspace: ws, status: 'waiting' },
        { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: 'QA Reviewer', role: 'QA & E2E', engine: 'Antigravity', grad: 2, workspace: ws, status: 'idle' },
      ];

  const threads: Thread[] = [
    {
      id: 'g1',
      rawId: 'g1',
      hostId: 'demo-h1',
      type: 'group',
      name: isZh ? '研发多项目交付组' : 'Engineering Delivery Squad',
      agentId: '',
      members: ['a1', 'a2', 'a3'],
      lead: 'a1',
      workspace: ws,
      changes: 3,
      writer: 'a2',
      typing: [],
      messages: [
        { id: 'm1', from: 'user', text: '登录页要加 6 位动态验证码，前后端一起弄一下，执行库表迁移前找我确认。' },
        { id: 'm2', from: 'a1', steps: '已更新登录页输入框与错误提示', text: '收到，登录页已补好自动去空格与报错提示；@后端老张 接着补验证码校验接口；完成后 @验收小王 跑回归。' },
        { id: 'm3', from: 'system', text: '后端老张 接手修改，其他成员保持只读避免撞车' },
        { id: 'm4', from: 'a2', steps: '已补充校验接口与边界测试', text: '校验接口写好了，准备在隔离测试库执行变更验证，确认可以继续吗？', approval: { cmd: '运行隔离测试库迁移并执行 18 项回归用例', done: false } },
      ],
    },
    makeDm('a1', ws, [
      { id: 'd1', from: 'user', text: '首页在手机上按钮挤在一起了，帮我看下。' },
      { id: 'd2', from: 'a1', steps: '用了技能 ui-ux-pro-max', text: '已调整：375px 宽度下操作栏会自动换行，点击区域不小于 44px。' },
    ]),
    makeDm('a2', ws, [
      { id: 'd3', from: 'user', text: '订单列表查询有点慢，排查下原因。' },
      { id: 'd4', from: 'a2', text: '慢在时间字段缺少索引，补齐后响应从 1.8 秒降到 120 毫秒。' },
    ]),
    makeDm('a3', ws, [{ id: 'd5', from: 'a3', text: '你好，我是验收小王，负责跑自动化测试和页面验收。' }]),
  ];

  return {
    host,
    agents,
    threads,
    skills: [
      { name: 'code-review-guard', description: '安全、并发与边界质量审查', enabled: true },
      { name: 'ui-ux-pro-max', description: '界面设计规范与无障碍检查', enabled: true },
      { name: 'prd-spec-writer', description: '需求拆解与验收标准规范', enabled: true },
    ],
    diff: {
      branch: '核心主站项目（独立空间）',
      changedFiles: ['登录页校验优化', '验证码服务端校验', '回归测试用例'],
      diffText: '@@ 登录验证码校验\n+ 自动过滤输入首尾空格\n+ 严格校验 6 位数字并限制重试频率\n+ 补充 18 项回归用例并全部通过',
    },
    approvalMeta: {
      title: isZh ? '需要你拍板确认' : 'Approval required',
      approveLabel: isZh ? '允许执行' : 'Approve',
      rejectLabel: isZh ? '拦截' : 'Reject',
      approvedSteps: isZh ? '已完成测试库迁移与 18 项回归验证' : 'Completed staging migration & tests',
      approvedText: isZh ? '测试库迁移与 18 项回归全部通过！@验收小王 可以复核最终效果了。' : 'Migration and 18 regression checks passed!',
      rejectedText: isZh ? '好的，已拦截本次变更操作。' : 'Cancelled the action.',
    },
  };
}
