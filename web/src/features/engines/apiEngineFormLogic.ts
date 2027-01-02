import { isLocalEndpointUrl } from '@/lib/constants';
import type { PublicCustomEngineConfig } from '@/types/musedesk';

export type EngineFormPickFn = (zh: string, en: string) => string;

export function allowsEmptyApiKey(provider: string, baseUrl: string): boolean {
  return provider === 'ollama' || isLocalEndpointUrl(baseUrl);
}

export function resolveApiKeyPlaceholder(
  editingEngine: PublicCustomEngineConfig | null,
  clearApiKey: boolean,
  allowsEmptyKey: boolean,
  pick: EngineFormPickFn,
): string {
  if (editingEngine) {
    if (clearApiKey) {
      return pick('将清除已保存密钥（本地端点可留空）', 'Saved key will be cleared (optional locally)');
    }
    if (editingEngine.hasApiKey) {
      const preview = editingEngine.apiKeyPreview || '****';
      return pick(`已保存（${preview}），留空保持原密钥不变`, `Saved (${preview}) — leave blank to keep current key`);
    }
    return pick('当前未配置密钥（本地端点可留空）', 'No key set (optional for local endpoints)');
  }
  if (allowsEmptyKey) {
    return pick('本地端点可留空，如设置了鉴权也可填写', 'Optional for local endpoints');
  }
  return pick('输入 API Key，或填写 $DEEPSEEK_API_KEY 引用本机环境变量', 'Enter API key or $DEEPSEEK_API_KEY for a local env var');
}

export function formatAdvancedSectionSummary(slugTrimmed: string, contextWindow: string, pick: EngineFormPickFn): string {
  return pick(
    `高级设置（引擎标识 ${slugTrimmed || '自动'} · 上下文窗口 ${contextWindow || '128000'}）`,
    `Advanced (ID: ${slugTrimmed || 'auto'} · Context: ${contextWindow || '128000'})`,
  );
}

export function resolveSlugValidationMessage(slugValid: boolean, slugConflict: boolean, pick: EngineFormPickFn): string | null {
  if (slugConflict) {
    return pick('该引擎标识已被使用，请换一个', 'This engine ID is already taken');
  }
  if (!slugValid) {
    return pick(
      '仅支持小写字母、数字、连字符和下划线，且不能与内置引擎重名',
      'Use lowercase letters, numbers, hyphens, or underscores; cannot match built-in IDs',
    );
  }
  return null;
}
