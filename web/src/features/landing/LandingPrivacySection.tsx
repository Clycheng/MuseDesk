import { ShieldCheck } from 'lucide-react';
import { PRIVACY_FACT_ROWS } from './landingStageData';

export interface LandingPrivacySectionProps {
  pick: (zh: string, en: string) => string;
}

export function LandingPrivacySection({ pick }: LandingPrivacySectionProps) {
  return (
    <section
      id="privacy"
      data-testid="landing-screen-4"
      className="border-t border-[var(--sep)] py-16 sm:py-20"
    >
      <div className="mx-auto max-w-[960px] px-5 sm:px-6">
        <div className="mx-auto max-w-[640px] text-center">
          <h2 className="text-[clamp(30px,3.8vw,46px)] leading-[1.12] font-extrabold tracking-[-0.038em] text-[var(--ink)]">
            {pick('代码和聊天，一个字都不上云', 'Code and chats never leave your machine')}
          </h2>
          <p className="mt-3 text-[15.5px] text-[var(--ink-2)]">
            {pick('文件、聊天和密钥全留本机，手机只走加密通道。', 'Files, chats, and keys stay local; mobile connects over an encrypted tunnel.')}
          </p>
        </div>

        <div
          data-testid="privacy-fact-table"
          className="mt-8 overflow-hidden rounded-[22px] border border-[var(--sep)] bg-[var(--surface-solid)] shadow-[0_14px_40px_-24px_rgba(15,23,42,0.14)]"
        >
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--sep)] bg-[var(--sidebar)] text-xs font-semibold text-[var(--ink-2)]">
                  <th className="px-5 py-3.5">{pick('数据内容', 'Data')}</th>
                  <th className="px-5 py-3.5 text-[var(--ink)]">{pick('你的电脑', 'Your Computer')}</th>
                  <th className="px-5 py-3.5">{pick('中继服务器', 'Tunnel Server')}</th>
                  <th className="px-5 py-3.5">{pick('第三方云', 'Third-Party Cloud')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sep)]">
                {PRIVACY_FACT_ROWS.map((row) => (
                  <tr key={row.item.en}>
                    <td className="px-5 py-4 font-semibold text-[var(--ink)]">{pick(row.item.zh, row.item.en)}</td>
                    <td className="px-5 py-4 font-semibold text-emerald-700 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck size={14} className="shrink-0" />
                        <span>{pick(row.local.zh, row.local.en)}</span>
                      </span>
                    </td>
                    <td className="px-5 py-4 text-[var(--ink-2)]">{pick(row.tunnel.zh, row.tunnel.en)}</td>
                    <td className="px-5 py-4 text-[var(--ink-3)]">{pick(row.thirdParty.zh, row.thirdParty.en)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
