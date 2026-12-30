import { describe, expect, it } from 'vitest';
import {
  API_ENGINE_PRESETS,
  formatBytes,
  formatModifiedTime,
  isLoopbackApiUrl,
  validateApiBaseUrl,
  validateEngineId,
} from './enginePresets';

describe('API_ENGINE_PRESETS alignment', () => {
  it('includes all 6 built-in provider presets plus custom matching packages/core', () => {
    const providers = API_ENGINE_PRESETS.map((p) => p.provider);
    expect(providers).toEqual(['deepseek', 'kimi', 'qwen', 'openai', 'anthropic', 'ollama', 'custom']);

    const anthropic = API_ENGINE_PRESETS.find((p) => p.provider === 'anthropic');
    expect(anthropic?.kind).toBe('api_anthropic');
    expect(anthropic?.defaultBaseUrl).toBe('https://api.anthropic.com');

    const ollama = API_ENGINE_PRESETS.find((p) => p.provider === 'ollama');
    expect(ollama?.allowEmptyKey).toBe(true);
    expect(ollama?.defaultBaseUrl).toBe('http://127.0.0.1:11434/v1');
  });
});

describe('validateEngineId', () => {
  it('accepts valid custom slugs and normalizes case', () => {
    expect(validateEngineId(' DeepSeek_01 ')).toEqual({ ok: true, value: 'deepseek_01' });
    expect(validateEngineId('my-api-2')).toEqual({ ok: true, value: 'my-api-2' });
  });

  it('rejects reserved built-in IDs and invalid formats', () => {
    expect(validateEngineId('claude')).toMatchObject({ ok: false });
    expect(validateEngineId('codex')).toMatchObject({ ok: false });
    expect(validateEngineId('antigravity')).toMatchObject({ ok: false });
    expect(validateEngineId('a')).toMatchObject({ ok: false });
    expect(validateEngineId('-bad')).toMatchObject({ ok: false });
    expect(validateEngineId('bad slug')).toMatchObject({ ok: false });
  });
});

describe('validateApiBaseUrl', () => {
  it('preserves API path while stripping trailing slash and accepts loopback http', () => {
    expect(validateApiBaseUrl('https://api.deepseek.com/v1/')).toEqual({
      ok: true,
      value: 'https://api.deepseek.com/v1',
    });
    expect(validateApiBaseUrl('http://127.0.0.1:11434/v1/')).toEqual({
      ok: true,
      value: 'http://127.0.0.1:11434/v1',
    });
    expect(isLoopbackApiUrl('http://localhost:11434/v1')).toBe(true);
    expect(isLoopbackApiUrl('https://api.openai.com/v1')).toBe(false);
  });

  it('rejects public http, credentials, query strings, fragments, and unsafe schemes', () => {
    expect(validateApiBaseUrl('')).toMatchObject({ ok: false });
    expect(validateApiBaseUrl('http://api.deepseek.com/v1')).toMatchObject({ ok: false });
    expect(validateApiBaseUrl('https://u:p@api.deepseek.com/v1')).toMatchObject({ ok: false });
    expect(validateApiBaseUrl('https://api.deepseek.com/v1?key=1')).toMatchObject({ ok: false });
    expect(validateApiBaseUrl('https://api.deepseek.com/v1#frag')).toMatchObject({ ok: false });
    expect(validateApiBaseUrl('javascript:alert(1)')).toMatchObject({ ok: false });
  });
});

describe('formatting helpers', () => {
  it('formats byte sizes and modified timestamps cleanly', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatModifiedTime(0)).toBe('未知');
    expect(formatModifiedTime(1735540000000)).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
