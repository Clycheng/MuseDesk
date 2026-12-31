import { sanitizeGenesisErrorMessage, type GenesisErrorCategory } from './genesisStageHelpers';

export type GenesisErrorActionKey = 'upgrade' | 'retry' | 'back' | 'engines' | 'wizard' | 'resume';
export type GenesisErrorIconKind = 'upgrade' | 'clock' | 'sparkles' | 'loader' | 'alert';

export interface GenesisErrorActionSpec {
  key: GenesisErrorActionKey;
  variant: 'primary' | 'secondary';
  label: string;
  testId?: string;
  icon?: 'upgrade' | 'sparkles';
}

export interface GenesisErrorViewModel {
  cat: GenesisErrorCategory;
  iconKind: GenesisErrorIconKind;
  title: string;
  versionBadge?: string;
  body: string;
  showCliUpgradeCmd: boolean;
  actions: GenesisErrorActionSpec[];
}

export interface BuildGenesisErrorViewModelInput {
  errorCategory: GenesisErrorCategory | null;
  sessionMessage?: string;
  nodeVerLabel: string;
  canOnlineUpgrade: boolean;
  isSimple: boolean;
  hasUpgradeHandler: boolean;
  pick: (zh: string, en: string) => string;
}

export function buildGenesisErrorViewModel({
  errorCategory, sessionMessage, nodeVerLabel, canOnlineUpgrade, isSimple, hasUpgradeHandler, pick,
}: BuildGenesisErrorViewModelInput): GenesisErrorViewModel {
  const cat: GenesisErrorCategory = errorCategory || 'generic';
  const backBrowse: GenesisErrorActionSpec = { key: 'back', variant: 'secondary', label: pick('返回寻人桌面', 'Back to Talent Studio') };
  const backEdit: GenesisErrorActionSpec = { key: 'back', variant: 'secondary', label: pick('返回修改描述', 'Edit Description') };

  if (cat === 'upgrade_required') {
    return {
      cat, iconKind: 'upgrade', title: pick('本机助手版本偏低', 'Local Node Needs an Update'),
      versionBadge: pick(`当前 ${nodeVerLabel} → 需要 v0.6.0+`, `Current ${nodeVerLabel} → Requires v0.6.0+`),
      body: pick('新版支持极速创生与专属技能锻造，一键在线热升级约 15 秒，历史记录与员工数据保持不变。', 'The latest version enables fast local creation and custom skills. Online upgrade takes ~15s with all history preserved.'),
      showCliUpgradeCmd: !canOnlineUpgrade && !isSimple,
      actions: [
        { key: hasUpgradeHandler ? 'upgrade' : 'wizard', variant: 'primary', testId: 'genesis-upgrade-btn', icon: 'upgrade', label: pick('一键升级本机助手', 'Upgrade Local Node') },
        backBrowse,
      ],
    };
  }
  if (cat === 'start_timeout') {
    return {
      cat, iconKind: 'clock', title: pick('电脑端暂未响应创生请求', 'Computer Did Not Respond in Time'),
      body: pick('12 秒内未收到电脑端启动确认，可能是本机版本偏旧或网络瞬断。你填写的描述和资料已完整保留。', 'No startup confirmation from your computer within 12s. Your node may be outdated or briefly disconnected; your draft is kept.'),
      showCliUpgradeCmd: false,
      actions: [
        { key: 'retry', variant: 'primary', testId: 'genesis-retry-btn', icon: 'sparkles', label: pick('立即重试', 'Retry Creation') },
        hasUpgradeHandler ? { key: 'upgrade', variant: 'secondary', testId: 'genesis-upgrade-btn', icon: 'upgrade', label: pick('升级本机助手', 'Upgrade Local Node') } : backEdit,
      ],
    };
  }
  if (cat === 'stalled') {
    return {
      cat, iconKind: 'clock', title: pick('本机 AI 引擎响应超时', 'Local AI Engine Timed Out'),
      body: sanitizeGenesisErrorMessage(sessionMessage, pick('当前本机模型响应较慢或正忙，你填写的岗位描述和本地资料草稿已完整保留。', 'Your local model took too long or is busy. Your description and attached files are safely kept.')),
      showCliUpgradeCmd: false,
      actions: [
        { key: 'retry', variant: 'primary', testId: 'genesis-retry-btn', icon: 'sparkles', label: pick('立即重试', 'Retry Creation') },
        isSimple ? backEdit : { key: 'engines', variant: 'secondary', label: pick('切换引擎', 'Switch Engine') },
      ],
    };
  }
  if (cat === 'no_ready_engine') {
    return {
      cat, iconKind: 'sparkles', title: pick('还没有就绪的 AI 服务', 'No Ready AI Service'),
      body: pick('这台电脑尚未配置可用模型，完成登录后即可回来继续创生。', 'This computer does not have a ready AI model yet. Sign in or configure one, then return to continue.'),
      showCliUpgradeCmd: false,
      actions: [
        { key: isSimple ? 'wizard' : 'engines', variant: 'primary', label: isSimple ? pick('查看电脑连接', 'Check Computer') : pick('去配置引擎', 'Configure Engines') },
        backBrowse,
      ],
    };
  }
  if (cat === 'in_progress') {
    return {
      cat, iconKind: 'loader', title: pick('已有创生任务正在进行', 'Creation Already in Progress'),
      body: pick('这台电脑正在为另一位 AI 员工锻造能力，你可以直接回到进行中的舞台查看进度。', 'This computer is already crafting another AI employee. You can return to the active stage to watch progress.'),
      showCliUpgradeCmd: false,
      actions: [{ key: 'resume', variant: 'primary', testId: 'genesis-resume-btn', label: pick('查看进行中任务', 'View Active Creation') }, backBrowse],
    };
  }
  const actions: GenesisErrorActionSpec[] = [
    { key: 'retry', variant: 'primary', testId: 'genesis-retry-btn', icon: 'sparkles', label: pick('重试创生', 'Retry Creation') },
    ...(!isSimple ? [{ key: 'engines' as const, variant: 'secondary' as const, testId: 'genesis-switch-engine-btn', label: pick('切换引擎', 'Switch Engine') }] : []),
    backEdit,
  ];
  return {
    cat, iconKind: 'alert', title: pick('本次创生未能完成', 'Creation Did Not Finish'),
    body: sanitizeGenesisErrorMessage(sessionMessage, pick('本机创生过程中遇到异常，你填写的岗位描述和资料已完整保留。', 'Local creation hit an error. Your description and attached files are safely kept.')),
    showCliUpgradeCmd: false, actions,
  };
}
