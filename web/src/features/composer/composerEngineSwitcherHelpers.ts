import {
  BUILTIN_ENGINES, ENGINE_HEX, isApiEngine, isClaudeCompatEngine,
  isEngineReady, isPluginCliEngine, toUIEngineKey,
} from '@/lib/constants';
import type { EngineInfo, EngineKey, Host } from '@/types/musedesk';

export type EngineMenuBadgeTone = 'amber' | 'muted' | 'teal';

export interface EngineMenuOptionItem {
  key: string;
  uiKey: EngineKey;
  label: string;
  active: boolean;
  ready: boolean;
  signedOutTag?: boolean;
  badgeText?: string;
  badgeTone?: EngineMenuBadgeTone;
}

export interface EngineMenuGroup {
  id: 'builtin' | 'claude_compat' | 'api' | 'plugin_cli';
  testId?: string;
  titleZh: string;
  titleEn: string;
  items: EngineMenuOptionItem[];
}

export function resolveEngineSwitcherDotColor(curInfo: EngineInfo | undefined, currentEngine: EngineKey): string {
  return curInfo?.accentColor || ENGINE_HEX[curInfo?.provider || ''] || ENGINE_HEX[currentEngine] || '#0284c7';
}

export function partitionCustomHostEngines(customList: EngineInfo[]) {
  return {
    claudeCompatList: customList.filter((ce) => isClaudeCompatEngine(ce)),
    apiList: customList.filter((ce) => isApiEngine(ce)),
    pluginCliList: customList.filter((ce) => isPluginCliEngine(ce)),
  };
}

function mapCustomItems(
  activeHost: Host,
  currentEngine: EngineKey,
  list: EngineInfo[],
  badgeOf: (ce: EngineInfo) => { badgeText?: string; badgeTone?: EngineMenuBadgeTone },
): EngineMenuOptionItem[] {
  return list.map((ce) => {
    const uiKey = toUIEngineKey(ce.engine);
    return { key: ce.engine, uiKey, label: ce.displayName || uiKey, active: currentEngine === uiKey, ready: isEngineReady(activeHost, ce.engine), ...badgeOf(ce) };
  });
}

export function buildEngineMenuGroups(activeHost: Host, currentEngine: EngineKey, customList: EngineInfo[]): EngineMenuGroup[] {
  const { claudeCompatList, apiList, pluginCliList } = partitionCustomHostEngines(customList);
  const groups: EngineMenuGroup[] = [{
    id: 'builtin', titleZh: '本地终端', titleEn: 'Local CLIs',
    items: BUILTIN_ENGINES.map((eng) => ({ key: eng, uiKey: eng, label: eng, active: currentEngine === eng, ready: isEngineReady(activeHost, eng), signedOutTag: true })),
  }];
  if (claudeCompatList.length > 0) {
    groups.push({ id: 'claude_compat', testId: 'composer-engine-claude-compat-group', titleZh: '国产 Key · CC 直连', titleEn: 'Direct Key · CC', items: mapCustomItems(activeHost, currentEngine, claudeCompatList, () => ({ badgeText: 'CC 直连', badgeTone: 'amber' })) });
  }
  if (apiList.length > 0) {
    groups.push({ id: 'api', titleZh: '兼容 API', titleEn: 'Compatible APIs', items: mapCustomItems(activeHost, currentEngine, apiList, (ce) => ({ badgeText: ce.model || undefined, badgeTone: 'muted' })) });
  }
  if (pluginCliList.length > 0) {
    groups.push({ id: 'plugin_cli', testId: 'composer-engine-plugin-cli-group', titleZh: '本机插件 CLI', titleEn: 'Plugin CLIs', items: mapCustomItems(activeHost, currentEngine, pluginCliList, (ce) => ({ badgeText: ce.command || 'CLI', badgeTone: 'teal' })) });
  }
  return groups;
}
