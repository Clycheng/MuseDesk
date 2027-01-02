import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CLI_MODELS,
  buildModelsListRequestPayload,
  mergeAvailableModels,
  resolveEngineModelOptions,
  validateClientModelName,
} from '@/features/engines/engineModelHelpers';
import type { Host } from '@/types/musedesk';

const makeHost = (overrides?: Partial<Host>): Host => ({
  id: 'h1',
  name: 'MacBook',
  kind: 'mac',
  os: 'darwin',
  arch: 'arm64',
  status: 'online',
  usage: {},
  engines: {
    Claude: { logged: true, account: 'Signed in' },
    Codex: { logged: true, account: 'Signed in' },
    Antigravity: { logged: true, account: 'Signed in' },
  },
  engineCatalog: [
    {
      engine: 'claude',
      installed: true,
      loggedIn: true,
      availableModels: ['claude-sonnet-4-5', 'claude-opus-4-1'],
    },
    {
      engine: 'deepseek-api',
      installed: true,
      loggedIn: true,
      kind: 'api_openai',
      provider: 'deepseek',
      model: 'deepseek-chat',
      availableModels: ['deepseek-chat', 'deepseek-reasoner'],
    },
  ],
  ...overrides,
});

describe('engineModelHelpers (pure Node)', () => {
  it('exposes curated built-in CLI model catalogs for Claude, Codex, and Antigravity', () => {
    expect(BUILTIN_CLI_MODELS.claude).toContain('claude-sonnet-4-5');
    expect(BUILTIN_CLI_MODELS.codex).toContain('gpt-5.4');
    expect(BUILTIN_CLI_MODELS.antigravity).toContain('gemini-2.5-pro');
  });

  it('validates model names and blocks leading-dash CLI flag injection and illegal chars', () => {
    expect(validateClientModelName('')).toEqual({ ok: true, value: '' });
    expect(validateClientModelName('  claude-sonnet-4-5  ')).toEqual({ ok: true, value: 'claude-sonnet-4-5' });
    expect(validateClientModelName('qwen2.5-coder:14b')).toEqual({ ok: true, value: 'qwen2.5-coder:14b' });
    expect(validateClientModelName('deepseek-ai/DeepSeek-V3')).toEqual({ ok: true, value: 'deepseek-ai/DeepSeek-V3' });

    expect(validateClientModelName('-flag')).toMatchObject({ ok: false, reason: 'leading_dash' });
    expect(validateClientModelName('--model=evil')).toMatchObject({ ok: false, reason: 'leading_dash' });
    expect(validateClientModelName('gpt 4o')).toMatchObject({ ok: false, reason: 'invalid_chars' });
    expect(validateClientModelName('gpt"4o')).toMatchObject({ ok: false, reason: 'invalid_chars' });
    expect(validateClientModelName('gpt\\4o')).toMatchObject({ ok: false, reason: 'invalid_chars' });
    expect(validateClientModelName('a'.repeat(129))).toMatchObject({ ok: false, reason: 'too_long' });
  });

  it('deduplicates, filters unsafe entries, and caps merged model lists at 100', () => {
    const many = Array.from({ length: 130 }, (_, i) => `model-${i}`);
    const merged = mergeAvailableModels('custom-first', ['-bad', 'bad model', 'custom-first'], many);
    expect(merged.length).toBe(100);
    expect(merged[0]).toBe('custom-first');
    expect(merged).not.toContain('-bad');
    expect(merged).not.toContain('bad model');
  });

  it('resolves model options across built-in CLIs, custom APIs, dynamic lists, and legacy nodes', () => {
    const host = makeHost();
    const claudeOpts = resolveEngineModelOptions(host, 'Claude');
    expect(claudeOpts).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5']);

    const apiOpts = resolveEngineModelOptions(host, 'deepseek-api', ['deepseek-v3.1'], 'deepseek-chat');
    expect(apiOpts[0]).toBe('deepseek-chat');
    expect(apiOpts).toContain('deepseek-v3.1');
    expect(apiOpts).toContain('deepseek-reasoner');

    // Legacy host without availableModels still gets built-in fallback
    const legacyOpts = resolveEngineModelOptions(makeHost({ engineCatalog: undefined }), 'Codex');
    expect(legacyOpts).toContain('gpt-5.4');
  });

  it('builds sanitized engines.models.list request payloads omitting blank fields', () => {
    expect(
      buildModelsListRequestPayload({
        id: ' deepseek ',
        kind: 'api_openai',
        provider: 'deepseek',
        baseUrl: ' https://api.deepseek.com/v1 ',
        apiKey: '   ',
        model: '',
      }),
    ).toEqual({
      id: 'deepseek',
      kind: 'api_openai',
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
    });
  });
});
