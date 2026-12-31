export type StageId = 'handoff' | 'spaces' | 'mobile';

export interface BiCopy {
  zh: string;
  en: string;
}

export interface VisualStageStep {
  id: string;
  timeRange: string;
  caption: BiCopy;
}

export interface VisualStageSpec {
  id: StageId;
  indexLabel: string;
  title: BiCopy;
  guideLink: BiCopy;
  guideLabel: BiCopy;
  /** Optional recorded MP4 URL; left undefined until media files exist to avoid 404 requests. */
  videoSrc?: string;
  posterSrc?: string;
  steps: [VisualStageStep, VisualStageStep, VisualStageStep];
}

export const USE_CASE_VISUAL_STAGES: VisualStageSpec[] = [
  {
    id: 'handoff',
    indexLabel: '01',
    title: {
      zh: '撞 5 小时限流，换模型接着写',
      en: 'Hit a 5h limit? Keep going in Codex.',
    },
    guideLink: {
      zh: '/zh/guides/claude-code-xianliu-qiehuan-codex',
      en: '/guides/claude-code-rate-limit-switch-codex',
    },
    guideLabel: {
      zh: '看完整限流切 Codex 实战指南 →',
      en: 'Read the rate-limit handoff guide →',
    },
    steps: [
      {
        id: 'handoff-1',
        timeRange: '0–5s',
        caption: { zh: 'Claude 写到一半撞上限流', en: 'Claude hits its 5-hour limit' },
      },
      {
        id: 'handoff-2',
        timeRange: '5–10s',
        caption: { zh: '同对话点选切到 Codex', en: 'Switch to Codex in the same thread' },
      },
      {
        id: 'handoff-3',
        timeRange: '10–15s',
        caption: { zh: '不用重讲，直接改完跑通测试', en: 'Finishes the fix—no recapping' },
      },
    ],
  },
  {
    id: 'spaces',
    indexLabel: '02',
    title: {
      zh: '公司号和私活分开建库，绝不串号',
      en: 'Work & personal accounts never mix.',
    },
    guideLink: {
      zh: '/zh/guides/yiji-duozhanghao-claude-code-geli',
      en: '/guides/multiple-claude-code-accounts-work-personal',
    },
    guideLabel: {
      zh: '看双号独立分库与 Git 隔离指南 →',
      en: 'Read the work & personal isolation guide →',
    },
    steps: [
      {
        id: 'spaces-1',
        timeRange: '0–5s',
        caption: { zh: '一键切公司与个人空间，不用重登', en: 'Switch Work & Personal—no re-login' },
      },
      {
        id: 'spaces-2',
        timeRange: '5–10s',
        caption: { zh: '独立本地库，目录和记忆互不可见', en: 'Separate local DBs & repo folders' },
      },
      {
        id: 'spaces-3',
        timeRange: '10–15s',
        caption: { zh: '公司和个人 Git 邮箱自动分开', en: 'Separate Git emails & accounts' },
      },
    ],
  },
  {
    id: 'mobile',
    indexLabel: '03',
    title: {
      zh: '出门发微信改代码，手机点确认',
      en: 'Approve diffs from your phone.',
    },
    guideLink: {
      zh: '/zh/guides/weixin-yuancheng-kongzhi-claude-code',
      en: '/guides/control-claude-code-codex-from-phone-without-ssh',
    },
    guideLabel: {
      zh: '看手机与微信远程审批指南 →',
      en: 'Read the phone & WeChat control guide →',
    },
    steps: [
      {
        id: 'mobile-1',
        timeRange: '0–5s',
        caption: { zh: '发条微信语音就能让电脑改代码', en: 'Send a task from phone or WeChat' },
      },
      {
        id: 'mobile-2',
        timeRange: '5–10s',
        caption: { zh: '手机直看代码改动与运行日志', en: 'Inspect live logs & Git diffs' },
      },
      {
        id: 'mobile-3',
        timeRange: '10–15s',
        caption: { zh: '点一下确认，电脑继续跑完', en: 'Tap Approve—your machine finishes' },
      },
    ],
  },
];
