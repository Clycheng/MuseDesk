export interface AiTeamRoleItem {
  rawId: string;
  name: string;
  task: string;
  engine: 'Claude' | 'DeepSeek' | 'Codex';
  grad: number;
}

export function buildAiTeamCanvasModel(step: number, isZh: boolean) {
  const roles: AiTeamRoleItem[] = [
    { rawId: 'uc-team-res', name: isZh ? '调研员' : 'Researcher', task: isZh ? '查 5 家竞品定价' : 'Check 5 pricing pages', engine: 'Claude', grad: 1 },
    { rawId: 'uc-team-write', name: isZh ? '内容编辑' : 'Writer', task: isZh ? '起草对比简报' : 'Draft comparison brief', engine: 'DeepSeek', grad: 4 },
    { rawId: 'uc-team-rev', name: isZh ? '把关评审' : 'Reviewer', task: isZh ? '核对数据原链' : 'Verify source links', engine: 'Codex', grad: 3 },
  ];
  const statusBadge =
    step === 0
      ? isZh ? '已配齐 3 位角色' : '3 roles ready'
      : step === 1
        ? isZh ? '并行执行中' : 'Running in parallel'
        : isZh ? '已汇总成简报' : 'Brief ready';
  return {
    groupAvatarName: isZh ? '新品调研群' : 'Launch Group',
    groupTitle: isZh ? '新品调研群' : 'Launch Research Group',
    statusBadge,
    promptText: isZh ? '指令：“整理 5 家竞品定价，做成一页对比表。”' : 'Prompt: “Compare 5 competitor pricing pages in a 1-page brief.”',
    roles,
    deliverableText: isZh ? '1 页竞品定价简报已汇总，等你查看' : '1-page pricing brief compiled for review',
    deliverableFile: 'pricing-brief.md',
  };
}

export function buildAutomationCanvasModel(step: number, isZh: boolean) {
  return {
    nodes: [
      { label: isZh ? '1. 自动出稿' : '1. Draft', active: step === 0 },
      { label: isZh ? '2. 自动把关' : '2. Review', active: step === 1 },
      { label: isZh ? '3. 你来拍板' : '3. Sign-off', active: step === 2 },
    ],
    step0Text: isZh ? '编辑完成初稿 → 自动转给评审检查口径与链接' : 'Writer finished draft → auto-routed to Reviewer',
    step1Text: isZh ? '发现缺少 2 处价格出处 → 自动打回补齐后通过' : 'Missing 2 source links → sent back & fixed automatically',
    step2Text: isZh ? '发布前自动停下：等待你点击确认' : 'Paused before publish: waiting for your click',
    step2Badge: step === 2 ? (isZh ? '已确认' : 'Approved') : (isZh ? '待确认' : 'Pending'),
  };
}

export function buildA2aCanvasModel(step: number, isZh: boolean) {
  return {
    secretaryName: isZh ? '平台秘书' : 'Secretary',
    secretarySub: isZh ? '跨 3 个群盯进度' : 'Watching 3 groups',
    summaryText:
      step === 2
        ? isZh ? '✓ 3 条线进展已汇总到主群，只剩发布时间等你定。' : '✓ All 3 tracks summarized into your main thread.'
        : isZh ? '自动轮询各群状态，缺资料主动跨群去要。' : 'Polls sibling threads and fetches missing files.',
    groups: [
      { name: isZh ? '内容脚本群' : 'Content Group', status: isZh ? '脚本已定稿' : 'Script ready', ok: true },
      {
        name: isZh ? '产品评审群' : 'Product Group',
        status: step === 1 ? (isZh ? '秘书正在催补参数…' : 'Secretary requesting spec…') : (isZh ? '参数已对齐' : 'Spec aligned'),
        ok: step !== 1,
      },
      { name: isZh ? '研发联调群' : 'Dev Group', status: isZh ? '主流程通过' : 'Checks green', ok: true },
    ],
  };
}

export function buildSharedContextCanvasModel(step: number, isZh: boolean) {
  return {
    title: isZh ? '项目共享记忆区' : 'Shared Space Context',
    counterText: step === 1 ? (isZh ? '68 轮 → 6 条重点' : '68 turns → 6 notes') : (isZh ? '3 份共享文档' : '3 shared docs'),
    docs: [
      { label: isZh ? '项目规范.md' : 'project-rules.md', tag: isZh ? '全局共享' : 'Shared' },
      { label: isZh ? '竞品定价表.md' : 'pricing-table.md', tag: isZh ? '实时同步' : 'Live' },
      { label: isZh ? '会议结论.md' : 'decisions.md', tag: isZh ? '自动更新' : 'Updated' },
    ],
    summaryText:
      step === 2
        ? isZh ? '新加入的 Codex 直接读取上述记录，续跑第 69 轮' : 'Codex joins and picks up turn 69 with zero recapping'
        : isZh ? '长对话自动提炼重点，窗口清爽不失忆' : 'Compacts long history into key takeaways automatically',
  };
}

export function buildMultiEngineCanvasModel(step: number, isZh: boolean) {
  return {
    builderName: isZh ? '核心执行' : 'Builder',
    title: isZh ? '多模型混编会话' : 'Multi-Model Thread',
    primaryEngine: (step === 0 ? 'Claude' : 'Codex') as 'Claude' | 'Codex',
    secondaryEngine: 'DeepSeek' as const,
    step0Text: isZh ? 'Claude 写长文触发限流，同群还有 Codex / DeepSeek / Kimi 可切' : 'Claude hit its rate limit; Codex, DeepSeek & Kimi stand by',
    step1Text: isZh ? '同对话一键切换：Claude → Codex' : 'Switch in-thread: Claude → Codex',
    step1Badge: isZh ? '历史已续接' : 'History kept',
    step2Text: isZh ? 'Codex 顺着前面结论做完，不用重讲背景' : 'Codex completes the task with full prior context',
  };
}
