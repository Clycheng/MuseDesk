import { buildDemoDmThreads, makeDemoBaseHost, type DemoScenarioConfig } from './demoTypes';

export function buildZhCoreScenarios(): Record<'fullstack' | 'prototype' | 'model_relay', DemoScenarioConfig> {
  const fullstackAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '架构师 · 许知', role: '需求拆单与架构', engine: 'Claude', grad: 0, workspace: '~/code/acme-web（独立空间）', status: 'idle' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '全栈开发 · 周航', role: '前后端实现与自测', engine: 'Codex', grad: 1, workspace: '~/code/acme-web（独立空间）', status: 'waiting' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '独立审查 · 陈默', role: '安全审查与 QA 门禁', engine: 'Antigravity', grad: 3, workspace: '~/code/acme-web（独立空间）', status: 'idle' as const },
  ];
  const fullstackHost = makeDemoBaseHost('我的 MacBook Pro（纯本地）', 42, 26);

  const protoAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: 'UI 设计师 · 陆瑶', role: '交互原型与视觉', engine: 'Claude', grad: 2, workspace: '~/design/landing-v2（独立空间）', status: 'waiting' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '毒舌评审 · 顾言', role: '转化率与体验挑刺', engine: 'Codex', grad: 4, workspace: '~/design/landing-v2（独立空间）', status: 'idle' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '前端落地 · 林澈', role: '组件还原与响应式', engine: 'Antigravity', grad: 1, workspace: '~/design/landing-v2（独立空间）', status: 'idle' as const },
  ];

  const relayAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '主程 · 周航', role: '核心链路开发', engine: 'Claude', grad: 1, workspace: '~/code/data-sync（独立空间）', status: 'waiting' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '国产模型接力 · 陆明', role: 'DeepSeek / Ollama 续写', engine: 'api-deepseek', grad: 5, workspace: '~/code/data-sync（独立空间）', status: 'idle' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '回归测试 · 许诺', role: '上下文核对与单测', engine: 'Codex', grad: 3, workspace: '~/code/data-sync（独立空间）', status: 'idle' as const },
  ];

  return {
    fullstack: {
      id: 'fullstack',
      tabLabel: '全栈研发自动交付',
      shortLabel: '全栈交付',
      badge: 'CR 打回返工',
      summary: '1 句话派活 → 拆单 → 并行写码 → 独立 CR 实抓安全漏洞打回 → 秒修跑绿',
      trackId: 'cta_showcase_tab_b',
      host: fullstackHost,
      agents: fullstackAgents,
      skills: [{ name: 'strict-code-review', description: '5 类硬红线审查（安全/并发/边界/单测）', enabled: true }, { name: 'tdd-guard', description: '新增逻辑强制带自动化单测', enabled: true }],
      diff: {
        branch: 'feat/session-rate-guard',
        changedFiles: ['M  src/api/sessionGuard.ts (+42/-6)', 'A  src/api/sessionGuard.test.ts (+58/-0)'],
        diffText: 'diff --git a/src/api/sessionGuard.ts b/src/api/sessionGuard.ts\n@@ -14,6 +14,15 @@ export function verifySessionToken(raw: string) {\n-  return store.get(raw) ?? null;\n+  const clean = raw.trim();\n+  if (!clean || clean.length > 128) return null;\n+  const rec = store.get(clean);\n+  if (!rec || rec.expiresAt <= Date.now()) return null;\n+  return timingSafeEqual(rec.digest, sha256(clean)) ? rec : null;\n }',
      },
      approvalMeta: {
        title: 'QA 门禁全绿 · 等待最终拍板合入',
        approveLabel: '采纳修改并定稿',
        rejectLabel: '继续补充压测',
        approvedSteps: '合并分支 · 运行 28 项回归单测全绿 · 已归档变更日志',
        approvedText: '【定稿 · 已验收通过】`feat/session-rate-guard` 漏洞修复已合入并跑绿 28/28 单测，Diff 与审计记录留在本机工作区。',
        rejectedText: '收到，已退回全栈开发补充并发压测脚本后再提审。',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '全栈研发自动交付闭环', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/code/acme-web（独立空间）', changes: 2, writer: null, typing: [],
          messages: [
            { id: 'f1', from: 'user', text: '给登录会话校验加上防暴力枚举限流和常量时间比对，补齐单测后走 CR 和 QA。' },
            { id: 'f2', from: 'a1', steps: '已读取仓库鉴权目录 · 输出 3 条边界拆单', text: '拆单完成：① `sessionGuard.ts` 加长度校验 + 过期拦截 + `timingSafeEqual`；② 补并发限流单测；③ 交 @全栈开发 · 周航 落地后由 @独立审查 · 陈默 审计。' },
            { id: 'f3', from: 'a2', steps: '已编辑 src/api/sessionGuard.ts · 初版单测 12/12 通过', text: '初版已提交，请 @独立审查 · 陈默 核查边界与并发安全性。' },
            { id: 'f4', from: 'a3', steps: '独立审查拦截 1 项 P1 安全隐患', text: '【CR 打回 · P1】`verifySessionToken` 直接用 `===` 比较 token 摘要存在时序侧信道风险，且未拦截 `expiresAt === now` 边界。已退回 @全栈开发 · 周航 立即返工。' },
            {
              id: 'f5', from: 'a2', steps: '18 秒完成返工 · 改为 timingSafeEqual · 回归单测 28/28 全绿',
              text: '已按 CR 意见改用常量时间比对并补齐过期边界与并发单测，@独立审查 · 陈默 复审已 PASS。点击右侧「产出文件」可看真实 Diff，确认后即可合入：',
              approval: { reqId: 'demo-fs-1', cmd: '合并 feat/session-rate-guard（CR PASS · 28/28 单测全绿）', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/code/acme-web（独立空间）', fullstackAgents, true),
      ],
      quickBranches: [
        {
          id: 'race', label: '让 CR 再查一遍并发竞态', userPrompt: '请独立审查再核对一遍高并发刷新 token 时的竞态条件。',
          replies: [
            { from: 'a3', steps: '已复查锁粒度与过期写入路径', text: '核查完毕：刷新窗口采用原子版本号 CAS，旧 token 仅宽限 5 秒只读，无并发双花风险。' },
            { from: 'a2', steps: '已追加 6 条并发竞态单测', text: '已在 `sessionGuard.test.ts` 补齐 100 并发刷新压测，耗时 42ms 全绿（可在 Diff 抽屉查看新增行）。' },
          ],
          effect: { addDiffFile: 'A  src/api/sessionRace.test.ts (+34/-0)', extraDiffSnippet: '\n+// Added 100-concurrency token refresh race test (PASS)' },
        },
        {
          id: 'changelog', label: '生成发版变更清单', userPrompt: '按本次 Diff 生成一版给团队看的简洁发版说明。',
          replies: [
            { from: 'a1', steps: '已汇总 2 个变更文件与回归结果', text: '【定稿 · 发版说明】本次修复会话摘要比对时序风险，新增过期边界与并发单测 28 项，无数据库迁移、支持零停机滚动升级。' },
          ],
        },
      ],
      freeReplyLeadSteps: '已检索当前代码空间与 Diff 上下文',
      freeReplyReviewerSteps: '已同步复核安全与回归边界',
      buildFreeReplyLead: (p) => `已按「${p}」拆出改动点并定位到 \`src/api/sessionGuard.ts\`，本机连接后可直接执行修改与回归单测。`,
      buildFreeReplyReviewer: (p) => `审查补充：围绕「${p}」已挂入边界与空值用例清单，跑绿后才会放行合入。`,
    },

    prototype: {
      id: 'prototype',
      tabLabel: '一句话做交互原型',
      shortLabel: '交互原型',
      badge: '可点开预览',
      summary: '设计师产出安全可点击交互原型 + 毒舌评审逐条挑刺改稿',
      host: makeDemoBaseHost('我的 MacBook Pro（纯本地）', 31, 18),
      agents: protoAgents,
      skills: [{ name: 'stage-first-landing-design', description: '5 幕极简舞台首页门禁', enabled: true }, { name: 'product-landing-copy', description: '零黑话活人话文案门禁', enabled: true }],
      diff: { branch: 'feat/hero-interactive-proto', changedFiles: ['M  prototypes/hero-stage.tsx (+96/-12)'], diffText: 'diff --git a/prototypes/hero-stage.tsx b/prototypes/hero-stage.tsx\n+// Pure React interactive prototype — 1 clear headline, 1 stage, 1 primary CTA' },
      prototypeSpec: {
        title: '本地 AI 团队工作台 · 首屏交互原型',
        subtitle: '一句话把任务交给 3 位 AI 员工协同交付，代码和密钥 100% 留在本机。',
        variant: 'clean', badge: '纯免费 · 支持本机 CLI / Ollama / 国产 Key', primaryCta: '30 秒接入我的电脑', secondaryCta: '先看 6 个真实剧本',
        metrics: [{ label: '接入耗时', value: '30 秒' }, { label: '云端费用', value: '¥0 永久免费' }, { label: '数据位置', value: '100% 本机' }],
        checklist: ['首屏 H1 14 字无黑话', '1 屏直出可点互动舞台', '移动端 390px 单列无溢出'],
      },
      approvalMeta: {
        title: '原型改稿已完成 · 确认进入前端还原',
        approveLabel: '采纳修改并定稿',
        rejectLabel: '再精简一版',
        approvedSteps: '已锁定原型变体并同步设计 Token 至前端组件',
        approvedText: '【定稿 · 原型已拍板】首屏交互原型已确认，已交由前端落地组件还原并保持零额外文案堆砌。',
        rejectedText: '收到，已退回设计师继续做减法，只保留核心主舞台。',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '一句话做可点击交互原型', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/design/landing-v2（独立空间）', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'p1', from: 'user', text: '给我做一个极简的产品首屏交互原型，不要官话和 3x2 卡片墙，我要能直接点开试点。' },
            { id: 'p2', from: 'a1', steps: '已生成可交互原型 · 支持亮/暗切换与标签点选', text: '初版交互原型已就绪，点击上方「打开交互原型」可直接体验按钮切换与布局，请 @毒舌评审 · 顾言 挑刺。' },
            { id: 'p3', from: 'a2', steps: '已按活人话与转化门禁逐条挑刺', text: '【挑刺 2 处】① 原先副标题塞了“全链路赋能闭环”这种黑话，已砍成 1 句人话；② 把 3 个次要入口收成 1 个主 CTA，转化路径立减一半。' }, // copy-lint-allow: anti-slop demo before/after example
            {
              id: 'p4', from: 'a1', steps: '已完成原型改稿并同步安全预览面板',
              text: '已按毒舌评审意见重写首屏文案与主按钮层级。你可以立刻点「打开交互原型」实点切换，满意就直接拍板：',
              approval: { reqId: 'demo-proto-1', cmd: '锁定首屏交互原型并交前端组件还原', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/design/landing-v2（独立空间）', protoAgents, true),
      ],
      quickBranches: [
        {
          id: 'dark_proto', label: '原型切深色高对比版', userPrompt: '把交互原型切成深色极客高对比风格看看效果。',
          replies: [{ from: 'a1', steps: '已切换原型主题 Token → 深色高对比', text: '已切为深色高对比版！点上方「打开交互原型」即可实时查看深色舞台与对比度。' }],
          effect: { prototypeVariant: 'dark_contrast' },
        },
        {
          id: 'compact_proto', label: '砍掉次按钮只留 1 个主 CTA', userPrompt: '把次要按钮也砍掉，首屏只留一个最醒目的主按钮。',
          replies: [{ from: 'a2', steps: '已精简 CTA 数量 2 → 1', text: '干净利落！已同步更新原型为单主 CTA 版本，点「打开交互原型」即可验收。' }],
          effect: { prototypeVariant: 'compact_cta' },
        },
      ],
      freeReplyLeadSteps: '已同步原型组件结构与交互状态',
      freeReplyReviewerSteps: '已按转化率与可读性门禁复核',
      buildFreeReplyLead: (p) => `已将「${p}」记入原型迭代项并更新预览结构，可随时点上方「打开交互原型」对照验收。`,
      buildFreeReplyReviewer: (p) => `评审意见：围绕「${p}」建议保持首屏 <= 18 字标题，避免把说明文字堆成卡片墙。`,
    },

    model_relay: {
      id: 'model_relay',
      tabLabel: '多模型无缝接力',
      shortLabel: '模型热切',
      badge: '95% 额度救场',
      summary: 'Claude 额度 95% 告警 → 1 键热切 DeepSeek / Codex / Ollama 带着上下文续干',
      host: makeDemoBaseHost('我的 MacBook Pro（纯本地）', 95, 22, 12),
      agents: relayAgents,
      skills: [{ name: 'context-handoff', description: '跨模型无损同步三层记忆与修改记录', enabled: true }],
      diff: { branch: 'feat/incremental-sync', changedFiles: ['M  src/sync/checkpoint.ts (+49/-8)'], diffText: 'diff --git a/src/sync/checkpoint.ts b/src/sync/checkpoint.ts\n+// Context preserved across Claude -> DeepSeek hot-swap without losing lock rules' },
      approvalMeta: {
        title: '热切模型续写完成 · 确认保持新引擎继续',
        approveLabel: '采纳修改并定稿',
        rejectLabel: '切回 Codex 复核',
        approvedSteps: '已保存跨模型续写产物 · 锁定约束 100% 保留',
        approvedText: '【定稿 · 无损接力完成】从 Claude 95% 热切 DeepSeek 续写的功能与单测全部通过，未丢失任何历史约束。',
        rejectedText: '已交由 Codex 对接力产物做交叉复核。',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '多模型无缝热切接力', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/code/data-sync（独立空间）', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'm1', from: 'system', text: '⚠️ 检测到 Claude 本周期额度已达 95%，建议热切 DeepSeek / Codex / 本机 Ollama 无损续写' },
            { id: 'm2', from: 'a1', steps: '已打包当前工作区 Diff 与 4 条锁定约束', text: '前半段增量同步已写完 70%，额度将满。我已把当前修改和锁定红线沉淀进线程记忆，随时可一键热切模型接棒。' },
            { id: 'm3', from: 'a2', steps: '已接管同一对话上下文（0 重新解释）', text: '已切用 `DeepSeek (deepseek-chat)` 接手剩余 30% 重试逻辑，完整继承前面 4 条红线约束，无需重新贴背景！' },
            {
              id: 'm4', from: 'a3', steps: '已跑完跨模型续写回归单测 19/19 全绿',
              text: '核对完毕：DeepSeek 续写部分与前序架构风格完全一致，19 条单测全绿。点下方快捷按钮还可直接体验切去 Codex 或 Ollama：',
              approval: { reqId: 'demo-relay-1', cmd: '确认采用跨模型接力补丁并继续开发', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/code/data-sync（独立空间）', relayAgents, true),
      ],
      quickBranches: [
        {
          id: 'swap_deepseek', label: '全员一键热切 DeepSeek', userPrompt: '把当前小组主程全部热切为 DeepSeek 继续写完剩余单测。',
          replies: [{ from: 'a1', steps: '引擎已热切 → api-deepseek · 历史上下文完整保留', text: '已全员切至 `DeepSeek`，保留刚才 4 条锁定约束，继续补齐异常断网重试用例！' }],
          effect: { swapEngineTo: 'api-deepseek' },
        },
        {
          id: 'swap_codex', label: '切去 Codex 交叉复核', userPrompt: '切用 OpenAI Codex 独立复核一遍刚才的补丁。',
          replies: [{ from: 'a3', steps: '引擎已热切 → Codex (gpt-5.4)', text: '已切至 `Codex (gpt-5.4)` 完成独立复核：边界条件与幂等键全部通过。' }],
          effect: { swapEngineTo: 'Codex' },
        },
      ],
      freeReplyLeadSteps: '已沿当前引擎与共享记忆续写',
      freeReplyReviewerSteps: '已核对跨引擎上下文一致性',
      buildFreeReplyLead: (p) => `已在当前模型上直接接手「${p}」，无需重复解释前置背景；顶部灵动岛可随时一键热切其他引擎。`,
      buildFreeReplyReviewer: (p) => `上下文核验通过：针对「${p}」的改动与当前线程锁定规则完全一致。`,
    },
  };
}
