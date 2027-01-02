export type ShowcaseTabId = 'business' | 'engineering';

export interface ShowcaseMessage {
  id: string;
  senderRole: 'user' | 'agent';
  author: string;
  roleTag?: string;
  badge?: string;
  accent?: 'amber' | 'sky' | 'violet' | 'emerald';
  text: string;
}

export interface ShowcaseApprovalCard {
  title: string;
  summary: string;
  approveLabel: string;
  approvedBadge: string;
  resultAuthor: string;
  resultText: string;
}

export interface ShowcaseScenario {
  id: ShowcaseTabId;
  tabLabel: string;
  tabTrackId: 'cta_showcase_tab_a' | 'cta_showcase_tab_b';
  activeSpace: string;
  siblingSpace: string;
  isolationHint: string;
  messages: ShowcaseMessage[];
  approval: ShowcaseApprovalCard;
}

export const SHOWCASE_SCENARIOS: Record<ShowcaseTabId, ShowcaseScenario> = {
  business: {
    id: 'business',
    tabLabel: '商业决策与内容交付组',
    tabTrackId: 'cta_showcase_tab_a',
    activeSpace: '增长与内容项目（独立空间）',
    siblingSpace: '公司主营业务（独立空间）',
    isolationHint: '两个项目空间的记忆、文档与通知严格分开，互不串味',
    messages: [
      {
        id: 'biz-1',
        senderRole: 'user',
        author: '老板派活',
        text: '下周上线一个 199 元的 1 对 1 业务诊断，先摸同行怎么定价，再写一版不吹牛的朋友圈和主页短文案，定稿前找我拍板。',
      },
      {
        id: 'biz-2',
        senderRole: 'agent',
        author: '商业调研员',
        roleTag: '竞品与定价',
        badge: '已核 5 家同类服务',
        accent: 'sky',
        text: '已核完 5 家同类服务：均价 199–399 元，转化最高的都把卖点落在「当场带走可落地诊断表」，而不是卖空洞课时长。建议定 ¥199，主打「90 分钟拆完 1 个卡点 + 交付诊断表」。',
      },
      {
        id: 'biz-3',
        senderRole: 'agent',
        author: '毒舌主编',
        roleTag: '审稿与改写',
        badge: '拦下 2 处空话',
        accent: 'amber',
        text: '拦下 2 处空话并改写：① 原句「一站式赋能你的增长飞轮」→ 改「90 分钟拆完你当前最卡转化的环节，带走 3 条下周就能改的动作」；② 原句「名额有限欲购从速」→ 删掉，改「每周只接 5 位，满员顺延下周」。', // copy-lint-allow: anti-slop demo before/after example
      },
    ],
    approval: {
      title: '确认定价与推广终稿',
      summary: '定价 ¥199（90 分钟 1v1 + 诊断表）· 已删除 2 处空洞营销词',
      approveLabel: '采纳修改并定稿',
      approvedBadge: '已拍板定稿',
      resultAuthor: '毒舌主编',
      resultText:
        '【定稿 · 可直接复制】¥199 业务增长诊断：不讲虚概念，90 分钟直接拆你当前业务里最卡转化的一环，当场带走 1 份诊断表 + 3 条下周就能落地的改法。每周仅接 5 位，排满顺延。',
    },
  },
  engineering: {
    id: 'engineering',
    tabLabel: '研发多项目交付组',
    tabTrackId: 'cta_showcase_tab_b',
    activeSpace: '核心主站项目（独立空间）',
    siblingSpace: '内部工具项目（独立空间）',
    isolationHint: '仓库目录、本地密钥与提交身份按空间独立隔离',
    messages: [
      {
        id: 'eng-1',
        senderRole: 'user',
        author: '项目派活',
        text: '登录页补上 6 位动态验证码，前后端和回归测试一起过一遍，执行库表变更前找我确认。',
      },
      {
        id: 'eng-2',
        senderRole: 'agent',
        author: '前端助手',
        roleTag: '页面交互',
        badge: '已完成表单校验',
        accent: 'sky',
        text: '登录页输入框与错误提示已改好，自动清理首尾空格；已同步接口约定给 @后端助手 接着补校验逻辑。',
      },
      {
        id: 'eng-3',
        senderRole: 'agent',
        author: '后端助手',
        roleTag: '服务与数据',
        badge: '等待执行确认',
        accent: 'violet',
        text: '校验接口与单测已就绪，敏感环境操作已暂停等待你的拍板确认。',
      },
    ],
    approval: {
      title: '确认执行测试环境库表变更',
      summary: '仅作用于隔离测试库 · 变更完成后自动交验收助手复测',
      approveLabel: '允许执行并继续验收',
      approvedBadge: '已允许执行',
      resultAuthor: '验收助手',
      resultText: '【验收通过】测试环境库表已更新，登录验证码主链路与异常分支共 18 项回归全部通过，可直接发起合并。',
    },
  },
};
