import { buildDemoDmThreads, makeDemoBaseHost, type DemoScenarioConfig } from './demoTypes';

export function buildZhOpsScenarios(): Record<'night_ops' | 'research_desk' | 'space_isolation', DemoScenarioConfig> {
  const opsAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '夜间巡检 · 程朗', role: '7×24 健康巡检与定位', engine: 'Claude', grad: 0, workspace: '~/ops/order-api（独立空间）', status: 'idle' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '热修开发 · 周航', role: '止血补丁与回归验证', engine: 'Codex', grad: 1, workspace: '~/ops/order-api（独立空间）', status: 'waiting' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '发布门卫 · 陈默', role: '高危审批与上线核验', engine: 'Antigravity', grad: 3, workspace: '~/ops/order-api（独立空间）', status: 'idle' as const },
  ];

  const researchAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '商业调研员 · 苏念', role: '竞品拆解与数据核验', engine: 'Claude', grad: 2, workspace: '~/research/q2-launch（独立空间）', status: 'idle' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '毒舌主编 · 顾言', role: '删空话与定稿把关', engine: 'Codex', grad: 4, workspace: '~/research/q2-launch（独立空间）', status: 'waiting' as const },
    { id: 'a3', rawId: 'a3', hostId: 'demo-h1', name: '增长策划 · 林悦', role: '渠道对比与转化表', engine: 'Antigravity', grad: 5, workspace: '~/research/q2-launch（独立空间）', status: 'idle' as const },
  ];

  const spaceAgents = [
    { id: 'a1', rawId: 'a1', hostId: 'demo-h1', name: '空间隔离助手 · 简宁', role: '当前空间主程（隔离记忆）', engine: 'Claude', grad: 1, workspace: '~/work/company-core（公司独立空间）', status: 'waiting' as const },
    { id: 'a2', rawId: 'a2', hostId: 'demo-h1', name: '合规门卫 · 陈默', role: 'Git 身份与目录边界核查', engine: 'Codex', grad: 3, workspace: '~/work/company-core（公司独立空间）', status: 'idle' as const },
  ];

  return {
    night_ops: {
      id: 'night_ops',
      tabLabel: '夜间巡检 + 手机审批',
      shortLabel: '夜间审批',
      badge: '手机秒批',
      summary: '凌晨自动抓出连接池泄漏写好补丁 → 推高危审批卡到手机 → 点允许自动跑绿',
      host: makeDemoBaseHost('公司测试机 · Mac mini', 28, 19),
      agents: opsAgents,
      skills: [{ name: 'proc-guard', description: '进程与连接池泄漏自动检测与熔断', enabled: true }],
      diff: {
        branch: 'hotfix/db-conn-release',
        changedFiles: ['M  internal/db/pool.go (+11/-2)'],
        diffText: 'diff --git a/internal/db/pool.go b/internal/db/pool.go\n+  defer rows.Close() // Prevent connection leak on early error return\n+  db.SetConnMaxIdleTime(2 * time.Minute)',
      },
      approvalMeta: {
        title: '手机远程审批 · 执行热修回归并重启服务',
        approveLabel: '采纳修改并定稿',
        rejectLabel: '仅保留补丁暂不重启',
        approvedSteps: '已获手机端授权 · 回归测试 PASS · 连接池回落至 14%',
        approvedText: '【定稿 · 线上已恢复】热修已生效，数据库连接池占用由 96% 回落至 14%，完整巡检报告已归档本机。',
        rejectedText: '收到，已保留补丁在热修分支，暂不重启线上进程。',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '夜间 7×24 巡检 + 手机远程审批', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/ops/order-api（独立空间）', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'n1', from: 'system', text: '🌙 03:12 定时巡检触发：检测到 order-api 数据库连接池飙升至 96%' },
            { id: 'n2', from: 'a1', steps: '已抓取堆栈与最近 3 次提交 · 定位未关闭 rows 句柄', text: '根因已锁定：`internal/db/pool.go` 异常分支漏掉 `defer rows.Close()`。已转交 @热修开发 · 周航 生成最小止血补丁。' },
            {
              id: 'n3', from: 'a2', steps: '已写入补丁 · 本地 -race 回归测试通过 · 等待高危审批',
              text: '补丁已准备就绪，重启生产进程属于高危操作，已推送审批卡到你的手机。你点一下允许我就自动上线并复核指标：',
              approval: { reqId: 'demo-ops-1', cmd: '应用 hotfix/db-conn-release 并平滑重启 order-api', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/ops/order-api（独立空间）', opsAgents, true),
      ],
      quickBranches: [
        {
          id: 'ops_logs', label: '看泄漏前后的连接数对比', userPrompt: '把补丁前后 10 分钟的连接池和响应延迟数据拉出来对比。',
          replies: [{ from: 'a1', steps: '已汇总实时监控快照', text: '补丁前：活跃连接 96/100，P99 延迟 1,420ms；补丁压测后：活跃连接稳定 14/100，P99 回落至 38ms。' }],
        },
        {
          id: 'ops_rollback', label: '准备好一键回滚预案', userPrompt: '同步给出一行零犹豫回滚命令，防止异常。',
          replies: [{ from: 'a3', steps: '已记录上线前镜像哈希与回滚指令', text: '回滚预案已锁定：如 3 分钟内错误率 > 0.2%，自动切回上一个稳定二进制快照并推送告警。' }],
        },
      ],
      freeReplyLeadSteps: '已结合夜间巡检日志与服务指标分析',
      freeReplyReviewerSteps: '已核对高危审批边界',
      buildFreeReplyLead: (p) => `已按「${p}」检索巡检快照，所有高危操作都会先弹审批卡经你手机确认后才执行。`,
      buildFreeReplyReviewer: (p) => `安全守卫提醒：涉及「${p}」的变更已自动绑定回滚点与只读验证步骤。`,
    },

    research_desk: {
      id: 'research_desk',
      tabLabel: '商业决策与内容交付组',
      shortLabel: '调研审稿',
      badge: '毒舌删空话',
      summary: '竞品抓数 + 毒舌主编逐句删空话，直接产出可复制对比表与定稿',
      trackId: 'cta_showcase_tab_a',
      host: makeDemoBaseHost('我的 MacBook Pro（纯本地）', 36, 20),
      agents: researchAgents,
      skills: [{ name: 'dbs-resonate', description: '诊断共鸣断点与删空话审稿', enabled: true }],
      diff: {
        branch: 'docs/q2-competitor-brief',
        changedFiles: ['M  docs/competitor-matrix.md (+74/-19)'],
        diffText: 'diff --git a/docs/competitor-matrix.md b/docs/competitor-matrix.md\n+| 维度 | 传统云端 Agent | MuseDesk（纯本地） |\n+| 数据隐私 | 代码上传云端 | 100% 留在本机 |\n+| 价格 | $20-$200/月 | 100% 免费自带模型 |',
      },
      approvalMeta: {
        title: '毒舌审稿定稿 · 确认输出最终版',
        approveLabel: '采纳修改并定稿',
        rejectLabel: '再补 1 组价格对比',
        approvedSteps: '已删除空话并输出可复制定稿',
        approvedText: '【定稿 · 可直接复制】不用再为云端中转付月费：用你本机已有的 Claude / Codex / 国产 Key / Ollama，30 秒拉起 3 人 AI 协作小组，数据 100% 留在本机。',
        rejectedText: '收到，已退回商业调研员补齐实测成本对比表。',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '商业决策与内容交付组', agentId: '',
          members: ['a1', 'a2', 'a3'], lead: 'a1', workspace: '~/research/q2-launch（独立空间）', changes: 1, writer: null, typing: [],
          messages: [
            { id: 'r1', from: 'user', text: '把市面上 4 款热门 AI 编程工作台扒一遍，别写空话，输出对比表和一段能直接发公众号的结论。' },
            { id: 'r2', from: 'a1', steps: '已核对 4 家官网定价与本地化能力', text: '实测对比完成：3 家云端工具强绑月费（$20-$60/月）且代码须上传云端；本机直连方案在隐私与自带国产 Key / Ollama 成本上优势最直观。' },
            {
              id: 'r3', from: 'a2', steps: '已删掉 6 句 AI 腔套话 · 压成可直接发布的实话版',
              text: '【审稿改稿】把初稿里“赋能全链路降本增效”全删了，只留用户一眼能验证的事实对比（点击右上「产出文件」看完整 Markdown 对比表）。确认即可出可直接复制定稿：', // copy-lint-allow: anti-slop demo before/after example
              approval: { reqId: 'demo-res-1', cmd: '确认删除空话并生成可直接复制的最终稿', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/research/q2-launch（独立空间）', researchAgents, true),
      ],
      quickBranches: [
        {
          id: 'res_xhs', label: '改写成小红书 300 字短帖', userPrompt: '按这个对比结论改写成一篇自然不油腻的小红书笔记。',
          replies: [{ from: 'a3', steps: '已按去 AI 腔规则改写短帖', text: '【定稿 · 小红书版】终于不用在 3 个终端窗口之间来回复制上下文了！昨晚试了纯本地的多 Agent 工作台，Claude 额度快满直接一键切 DeepSeek 续写，代码和 Key 全留自己电脑，零月费真香。' }],
        },
        {
          id: 'res_table', label: '补一列国产 Key 成本实测', userPrompt: '给对比表补上 DeepSeek 与 Ollama 零成本实测列。',
          replies: [{ from: 'a1', steps: '已追加国产 API 与 Ollama 实测列', text: '已补充：DeepSeek API 跑完一整轮 3 人小组评审约 ¥0.08，本机 Ollama 离线跑完全 ¥0。' }],
        },
      ],
      freeReplyLeadSteps: '已结合调研事实表与竞品数据整理',
      freeReplyReviewerSteps: '已按去空话门禁把关',
      buildFreeReplyLead: (p) => `已围绕「${p}」拆出可核验的事实依据与对比维度，不堆空话形容词。`,
      buildFreeReplyReviewer: (p) => `毒舌复核：关于「${p}」的表达已去掉套话，只保留读者能立刻验证的结论。`,
    },

    space_isolation: {
      id: 'space_isolation',
      tabLabel: '公司 / 个人多空间隔离',
      shortLabel: '多空间隔离',
      badge: '物理硬隔离',
      summary: '一键切换「公司空间 vs 个人空间」，记忆、代码目录与 Git 身份完全不串台',
      host: makeDemoBaseHost('我的 MacBook Pro（双空间隔离）', 34, 15),
      agents: spaceAgents,
      skills: [{ name: 'workspace-isolation-guard', description: '按空间硬隔离 SQLite 记忆、目录与 Git 作者', enabled: true }],
      diff: {
        branch: 'space/isolation-audit',
        changedFiles: ['M  .musedesk/workspaces.json (+22/-0)'],
        diffText: 'diff --git a/.musedesk/workspaces.json b/.musedesk/workspaces.json\n+  "company": { "root": "~/work/company-core", "gitAuthor": "alex@company.com" }\n+  "personal": { "root": "~/side/indie-app", "gitAuthor": "alex-personal@users.noreply.github.com" }',
      },
      spaces: [
        {
          id: 'company', name: '公司主营业务（独立空间）', workspacePath: '~/work/company-core',
          sqliteDb: '~/.musedesk/spaces/company/node.db', gitAuthor: 'Alex <alex@company.com>',
          memoryTag: '仅检索公司业务规则与私有接口', sampleNote: '严禁把公司代码或配置写入个人仓库',
        },
        {
          id: 'personal', name: '个人副业项目（独立空间）', workspacePath: '~/side/indie-app',
          sqliteDb: '~/.musedesk/spaces/personal/node.db', gitAuthor: 'Alex <alex@users.noreply.github.com>',
          memoryTag: '仅检索个人副业项目文档与偏好', sampleNote: '使用个人开源账号与免费本地 Ollama/DeepSeek',
        },
      ],
      approvalMeta: {
        title: '空间边界核验通过 · 确认启用硬隔离锁',
        approveLabel: '采纳修改并定稿',
        rejectLabel: '检查 Git 钩子规则',
        approvedSteps: '已锁定当前空间目录白名单与 Git 作者校验',
        approvedText: '【定稿 · 空间隔离已生效】公司空间与个人空间已按目录、记忆库与 Git 提交作者彻底物理分家，绝不串台。',
        rejectedText: '已展开 Git pre-commit 作者拦截清单供核查。',
      },
      threads: [
        {
          id: 'g1', rawId: 'g1', hostId: 'demo-h1', type: 'group', name: '公司 / 个人多空间物理硬隔离', agentId: '',
          members: ['a1', 'a2'], lead: 'a1', workspace: '~/work/company-core（公司独立空间）', changes: 1, writer: null, typing: [],
          messages: [
            { id: 's1', from: 'user', text: '我同一台 Mac 既做公司项目又写个人开源，怎么保证 AI 记忆和 Git 提交绝对不串台？' },
            { id: 's2', from: 'a1', steps: '已加载当前空间独立索引（0 跨空间读取）', text: '每个空间拥有独立的目录白名单、独立记忆检索域与独立 Git 作者身份。点下方按钮可以直接在「公司空间」与「个人空间」之间实时切换观察隔离状态！' },
            {
              id: 's3', from: 'a2', steps: 'Git 提交身份门禁与目录越界拦截校验通过',
              text: '已验证：在个人空间无法检索到公司空间的任何记忆或文件，提交时也会自动拦截错误的公司邮箱：',
              approval: { reqId: 'demo-space-1', cmd: '启用双空间硬隔离守卫与 Git 作者门禁', done: false },
            },
          ],
        },
        ...buildDemoDmThreads('demo-h1', '~/work/company-core（公司独立空间）', spaceAgents, true),
      ],
      quickBranches: [
        {
          id: 'to_personal', label: '切去「个人副业空间」看隔离', userPrompt: '我现在切到个人副业空间，帮我确认当前目录、记忆库和 Git 身份。',
          replies: [{ from: 'a1', steps: '已切换隔离上下文 → 个人副业项目（独立空间）', text: '已切至【个人副业空间】：目录 `~/side/indie-app`，Git 作者 `alex@users.noreply.github.com`，公司空间记忆检索结果严格为 `0` 条！' }],
          effect: { spaceId: 'personal' },
        },
        {
          id: 'to_company', label: '切回「公司主营空间」', userPrompt: '切回公司主营空间，核对公司仓库边界。',
          replies: [{ from: 'a2', steps: '已切回隔离上下文 → 公司主营业务（独立空间）', text: '已切回【公司主营空间】：目录 `~/work/company-core`，Git 作者已恢复为公司邮箱，个人项目文档不可见。' }],
          effect: { spaceId: 'company' },
        },
      ],
      freeReplyLeadSteps: '已严格限定在当前空间检索',
      freeReplyReviewerSteps: '已校验跨空间零泄露边界',
      buildFreeReplyLead: (p) => `已在当前隔离空间内响应「${p}」，不会读取或写入其他空间的记忆与目录。`,
      buildFreeReplyReviewer: (p) => `隔离校验通过：本次关于「${p}」的上下文与提交身份均锁定在当前空间内。`,
    },
  };
}
