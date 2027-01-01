import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Mic } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { VOICE_PRESETS } from './landingStageData';
import { MobilePhonePreview } from './MobilePhonePreview';
import {
  getPresetDecision,
  type PhoneDecision,
  resolveActiveVoicePreset,
  resolveMobileStageCta,
  setPresetDecision,
} from './mobileSecretaryHelpers';

export function MobileSecretaryStage() {
  const { locale, pick } = useT();
  const isZh = locale === 'zh-CN';
  const [presetId, setPresetId] = useState(VOICE_PRESETS[0].id);
  const [decisions, setDecisions] = useState<Record<string, PhoneDecision>>({});

  const preset = resolveActiveVoicePreset(presetId);
  const decision = getPresetDecision(decisions, preset.id);
  const cta = resolveMobileStageCta(isZh);

  return (
    <section id="mobile" data-testid="landing-screen-2" className="border-t border-[var(--sep)] py-16 sm:py-20">
      <div className="mx-auto grid max-w-[1060px] items-center gap-10 px-5 sm:px-6 lg:grid-cols-[1fr_0.96fr] lg:gap-12">
        <div>
          <h2 className="text-[clamp(30px,3.8vw,46px)] leading-[1.12] font-extrabold tracking-[-0.038em] text-[var(--ink)]">
            {pick('不用打字，跟秘书说一声就行', 'Just speak to your secretary')}
          </h2>
          <p className="mt-3.5 max-w-[36ch] text-[16px] leading-relaxed text-[var(--ink-2)]">
            {pick(
              '按住说一句，秘书帮你分派团队，高风险动作弹卡等你拍板。',
              'Hold to speak. Your secretary dispatches the team and pauses risky steps for your tap.',
            )}
          </p>

          <div className="mt-6 space-y-2" role="group" aria-label={pick('点击切换语音示例', 'Switch voice sample')}>
            {VOICE_PRESETS.map((item) => {
              const active = item.id === preset.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mobile-voice-preset-${item.id}`}
                  aria-pressed={active}
                  onClick={() => setPresetId(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-left text-[13.5px] font-medium transition ${
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)]'
                      : 'border-[var(--sep)] bg-[var(--surface-solid)] text-[var(--ink-2)] hover:border-[var(--ink-3)]'
                  }`}
                >
                  <span
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                      active ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-2)]'
                    }`}
                  >
                    <Mic size={13} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{pick(item.spoken.zh, item.spoken.en)}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--ink-3)]">{item.durationSec}&quot;</span>
                </button>
              );
            })}
          </div>

          <div className="mt-6">
            {cta.kind === 'download' ? (
              <a
                href={cta.href}
                download={cta.download}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <Download size={15} />
                <span>{cta.label}</span>
                <span aria-hidden="true">→</span>
              </a>
            ) : (
              <Link
                to={cta.to}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
              >
                <span>{cta.label}</span>
                <span aria-hidden="true">→</span>
              </Link>
            )}
          </div>
        </div>

        <MobilePhonePreview
          preset={preset}
          decision={decision}
          onDecisionChange={(next) => setDecisions((prev) => setPresetDecision(prev, preset.id, next))}
        />
      </div>
    </section>
  );
}
