import { describe, expect, it } from 'vitest';
import type { PublicCustomEngineConfig } from '@/types/musedesk';
import {
  allowsEmptyApiKey,
  formatAdvancedSectionSummary,
  resolveApiKeyPlaceholder,
  resolveSlugValidationMessage,
} from './apiEngineFormLogic';

const zh = (z: string) => z;
const en = (_z: string, e: string) => e;

const SAVED_ENGINE: PublicCustomEngineConfig = {
  id: 'deepseek',
  displayName: 'DeepSeek',
  kind: 'api_openai',
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  contextWindow: 128000,
  enabled: true,
  hasApiKey: true,
  apiKeyPreview: 'sk-****89ab',
};

describe('apiEngineFormLogic (pure Node)', () => {
  it('detects when empty API key is allowed for ollama and local endpoints', () => {
    expect(allowsEmptyApiKey('ollama', 'https://remote.example.com/v1')).toBe(true);
    expect(allowsEmptyApiKey('custom', 'http://127.0.0.1:11434/v1')).toBe(true);
    expect(allowsEmptyApiKey('custom', 'http://localhost:8000/v1')).toBe(true);
    expect(allowsEmptyApiKey('deepseek', 'https://api.deepseek.com/v1')).toBe(false);
  });

  it('resolves all 5 API key placeholder branches across zh and en', () => {
    expect(resolveApiKeyPlaceholder(SAVED_ENGINE, true, true, zh)).toContain('将清除已保存密钥');
    expect(resolveApiKeyPlaceholder(SAVED_ENGINE, true, true, en)).toContain('Saved key will be cleared');

    expect(resolveApiKeyPlaceholder(SAVED_ENGINE, false, false, zh)).toContain('sk-****89ab');
    expect(resolveApiKeyPlaceholder({ ...SAVED_ENGINE, apiKeyPreview: '' }, false, false, en)).toContain('****');

    expect(resolveApiKeyPlaceholder({ ...SAVED_ENGINE, hasApiKey: false }, false, true, zh)).toContain('当前未配置密钥');
    expect(resolveApiKeyPlaceholder({ ...SAVED_ENGINE, hasApiKey: false }, false, true, en)).toContain('No key set');

    expect(resolveApiKeyPlaceholder(null, false, true, zh)).toContain('本地端点可留空');
    expect(resolveApiKeyPlaceholder(null, false, true, en)).toBe('Optional for local endpoints');

    expect(resolveApiKeyPlaceholder(null, false, false, zh)).toContain('$DEEPSEEK_API_KEY');
    expect(resolveApiKeyPlaceholder(null, false, false, en)).toContain('$DEEPSEEK_API_KEY');
  });

  it('formats advanced section summary with defaults and custom values', () => {
    expect(formatAdvancedSectionSummary('', '', zh)).toBe('高级设置（引擎标识 自动 · 上下文窗口 128000）');
    expect(formatAdvancedSectionSummary('', '', en)).toBe('Advanced (ID: auto · Context: 128000)');
    expect(formatAdvancedSectionSummary('deepseek', '64000', zh)).toBe('高级设置（引擎标识 deepseek · 上下文窗口 64000）');
    expect(formatAdvancedSectionSummary('deepseek', '64000', en)).toBe('Advanced (ID: deepseek · Context: 64000)');
  });

  it('resolves slug validation messages for valid, conflict, and invalid states', () => {
    expect(resolveSlugValidationMessage(true, false, zh)).toBeNull();
    expect(resolveSlugValidationMessage(true, true, zh)).toContain('已被使用');
    expect(resolveSlugValidationMessage(false, true, en)).toBe('This engine ID is already taken');
    expect(resolveSlugValidationMessage(false, false, zh)).toContain('仅支持小写字母');
    expect(resolveSlugValidationMessage(false, false, en)).toContain('lowercase letters');
  });
});
