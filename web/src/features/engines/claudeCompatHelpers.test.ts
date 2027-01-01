import { describe, expect, it } from 'vitest';
import { getClaudeCompatPreset } from '@/lib/constants';
import type { Host, PublicCustomEngineConfig } from '@/types/musedesk';
import {
  buildClaudeCompatTestPayload,
  buildClaudeCompatUpsertPayload,
  createEditCompatFormState,
  createPresetCompatFormState,
  parseClaudeCompatTestResult,
  resolveClaudeCliInstallInfo,
  validateClaudeCompatForm,
} from './claudeCompatHelpers';

const pickZh = (zh: string, _en: string) => zh;

describe('claudeCompatHelpers', () => {
  it('resolves Claude CLI install status from catalog or host engines fallback', () => {
    expect(resolveClaudeCliInstallInfo(null)).toEqual({ installed: false, version: '' });
    const hostFromCatalog = {
      engineCatalog: [{ engine: 'claude', installed: true, loggedIn: false, version: '2.1.0' }],
      engines: { Claude: { installed: false, logged: false, account: '' } },
    } as unknown as Host;
    expect(resolveClaudeCliInstallInfo(hostFromCatalog)).toEqual({ installed: true, version: '2.1.0' });
    const hostFromLegacy = {
      engines: { Claude: { installed: true, logged: false, account: '', version: '1.9.0' } },
    } as unknown as Host;
    expect(resolveClaudeCliInstallInfo(hostFromLegacy)).toEqual({ installed: true, version: '1.9.0' });
  });

  it('creates preset and edit form states with unique slugs and safe defaults', () => {
    const preset = getClaudeCompatPreset('deepseek_cc')!;
    const zhForm = createPresetCompatFormState(preset, false, ['cc-deepseek']);
    expect(zhForm.displayName).toContain('CC');
    expect(zhForm.slug).not.toBe('cc-deepseek');
    expect(zhForm.apiKey).toBe('');

    const enForm = createPresetCompatFormState(preset, true, []);
    expect(enForm.displayName).toBe(`${preset.labelEn} CC`);

    const eng: PublicCustomEngineConfig = {
      id: 'cc-custom', displayName: 'Custom CC', kind: 'claude_compat', provider: '',
      baseUrl: 'https://api.example.com', model: 'm1', contextWindow: 0, enabled: false,
    };
    expect(createEditCompatFormState(eng)).toMatchObject({
      provider: 'custom_cc', slug: 'cc-custom', contextWindow: '200000', accentColor: '#d97706',
    });
  });

  it('validates local vs remote endpoints, edit blank key preservation, and slug syntax', () => {
    const preset = getClaudeCompatPreset('deepseek_cc')!;
    const base = createPresetCompatFormState(preset, false, []);
    expect(validateClaudeCompatForm({ ...base, displayName: ' ' }, pickZh)).toBe('请输入引擎名称');
    expect(validateClaudeCompatForm({ ...base, baseUrl: '' }, pickZh)).toBe('请输入 Anthropic 兼容端点地址');
    expect(validateClaudeCompatForm({ ...base, model: '' }, pickZh)).toBe('请输入模型名称');
    expect(validateClaudeCompatForm(base, pickZh)).toContain('API Key');
    expect(validateClaudeCompatForm({ ...base, baseUrl: 'http://localhost:11434/anthropic' }, pickZh)).toBeNull();
    expect(validateClaudeCompatForm({ ...base, apiKey: '$DEEPSEEK_KEY', slug: 'BAD SLUG!' }, pickZh)).toContain('slug');
    expect(validateClaudeCompatForm({ ...base, apiKey: '$DEEPSEEK_KEY' }, pickZh)).toBeNull();

    const editForm = createEditCompatFormState({
      id: 'cc-ds', displayName: 'DS', kind: 'claude_compat', provider: 'deepseek_cc',
      baseUrl: 'https://api.deepseek.com/anthropic', model: 'deepseek-chat', contextWindow: 128000, enabled: true,
    });
    expect(validateClaudeCompatForm(editForm, pickZh)).toBeNull();
  });

  it('builds test/upsert payloads with contextWindow fallback and parses probe results', () => {
    const form = createPresetCompatFormState(getClaudeCompatPreset('deepseek_cc')!, false, []);
    const testPayload = buildClaudeCompatTestPayload({ ...form, slug: ' CC-DS ', apiKey: ' sk-1 ' });
    expect(testPayload).toMatchObject({ id: 'cc-ds', kind: 'claude_compat', apiKey: 'sk-1' });

    const upsertBadCtx = buildClaudeCompatUpsertPayload({ ...form, contextWindow: 'invalid' });
    expect(upsertBadCtx).toMatchObject({ contextWindow: 200000, enabled: true });

    expect(parseClaudeCompatTestResult({ ok: true, latencyMs: 42, version: '2.0', resolvedPath: '/usr/bin/claude' }, pickZh)).toEqual({
      status: 'ok', latencyMs: 42, version: '2.0', resolvedPath: '/usr/bin/claude',
    });
    expect(parseClaudeCompatTestResult({ ok: false }, pickZh)).toEqual({ status: 'error', error: '连通性探测失败' });
  });
});
