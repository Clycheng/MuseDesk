import { describe, expect, it } from 'vitest';
import {
  buildFirstSquadGroupPayload,
  FIRST_SQUAD_STARTER_PROMPTS,
  isMobileOnboardingContext,
  resolveOllamaPreProbeModel,
  ZERO_ENGINE_QUICK_PRESETS,
} from '@/features/chat/onboardingActivationHelpers';

describe('onboardingActivationHelpers (pure Node)', () => {
  it('provides 5 zero-overseas-account presets with Ollama requiring no API key', () => {
    const ids = ZERO_ENGINE_QUICK_PRESETS.map((p) => p.id);
    expect(ids).toEqual(['deepseek', 'kimi', 'glm', 'siliconflow', 'ollama']);
    for (const preset of ZERO_ENGINE_QUICK_PRESETS) {
      expect(preset.baseUrl.startsWith('http')).toBe(true);
      expect(preset.defaultModel.length).toBeGreaterThan(0);
      expect(preset.suggestedModels.length).toBeGreaterThanOrEqual(2);
      expect(preset.requiresKey).toBe(preset.id !== 'ollama');
    }
  });

  it('detects mobile onboarding context from User-Agent or narrow viewport width', () => {
    expect(
      isMobileOnboardingContext({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
        innerWidth: 390,
      }),
    ).toBe(true);
    expect(
      isMobileOnboardingContext({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        innerWidth: 640,
      }),
    ).toBe(true);
    expect(
      isMobileOnboardingContext({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        innerWidth: 1440,
      }),
    ).toBe(false);
  });

  it('exposes 2 bilingual collaborative starter prompts for the first AI squad', () => {
    expect(FIRST_SQUAD_STARTER_PROMPTS.length).toBe(2);
    for (const item of FIRST_SQUAD_STARTER_PROMPTS) {
      expect(item.labelZh.length).toBeGreaterThan(0);
      expect(item.labelEn.length).toBeGreaterThan(0);
      expect(item.promptZh.length).toBeGreaterThan(20);
      expect(item.promptEn.length).toBeGreaterThan(20);
    }
  });

  it('builds a 3-member AI squad group payload with review step and auto-hire presets', () => {
    const zhPayload = buildFirstSquadGroupPayload(false);
    expect(zhPayload.groupName).toBe('3 人 AI 协作小组');
    expect(zhPayload.workflow.gateMode).toBe('auto');
    expect(zhPayload.workflow.steps.map((s) => s.presetId)).toEqual(['starter-pm', 'starter-dev', 'starter-reviewer']);
    expect(zhPayload.workflow.steps[2].isReviewStep).toBe(true);
    expect(zhPayload.autoHirePresets).toHaveLength(3);
    expect(zhPayload.autoHirePresets.map((m) => m.name)).toEqual(['产品经理', '全栈开发', '代码审查']);

    const enPayload = buildFirstSquadGroupPayload(true);
    expect(enPayload.groupName).toBe('3-Agent AI Squad');
    expect(enPayload.autoHirePresets.map((m) => m.presetId)).toEqual(['starter-pm', 'starter-dev', 'starter-reviewer']);
  });

  it('resolves live Ollama models before testing to prevent 404 on uninstalled defaults (P1-2)', () => {
    expect(
      resolveOllamaPreProbeModel(
        { ok: true, source: 'live', models: ['llama3.2:latest', 'deepseek-r1:8b'] },
        'qwen2.5-coder:14b',
      ),
    ).toEqual({ ok: true, model: 'llama3.2:latest', models: ['llama3.2:latest', 'deepseek-r1:8b'] });

    expect(
      resolveOllamaPreProbeModel(
        { ok: true, source: 'live', models: ['llama3.2:latest', 'deepseek-r1:8b'] },
        'deepseek-r1:8b',
      ),
    ).toEqual({ ok: true, model: 'deepseek-r1:8b', models: ['llama3.2:latest', 'deepseek-r1:8b'] });

    expect(
      resolveOllamaPreProbeModel({ ok: true, source: 'preset', models: ['qwen2.5-coder:14b'], warning: 'connection refused' }, 'qwen2.5-coder:14b'),
    ).toEqual({ ok: false, reason: 'empty', detail: 'connection refused' });

    expect(
      resolveOllamaPreProbeModel({ ok: false, models: [], error: 'host offline' }, 'qwen2.5-coder:14b'),
    ).toEqual({ ok: false, reason: 'unreachable', detail: 'host offline' });
  });
});
