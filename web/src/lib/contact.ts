import type { Locale } from '@/lib/i18n';

export type ContactIntent = 'personal' | 'enterprise';

export const DEFAULT_CONTACT_EMAIL = 'support@musedesk.cc';

export const CONTACT_EMAIL: string =
  (import.meta.env.VITE_CONTACT_EMAIL ?? '').trim() || DEFAULT_CONTACT_EMAIL;

const MAILTO_TEMPLATES: Record<
  ContactIntent,
  { zh: { subject: string; body: string }; en: { subject: string; body: string } }
> = {
  personal: {
    zh: {
      subject: '[MuseDesk 个人托管代配]',
      body: [
        '你好，我想咨询 MuseDesk 个人托管代配服务：',
        '1. 日常主要用途（办公写作 / 资料调研 / 编程等）：',
        '2. 常用设备（电脑 / 手机）：',
        '3. 希望什么时候开始使用：',
      ].join('\n'),
    },
    en: {
      subject: '[MuseDesk Personal Managed Setup]',
      body: [
        "Hi MuseDesk team, I'd like to ask about personal managed setup:",
        '1. Main daily tasks (writing / research / coding, etc.):',
        '2. Primary devices (desktop / phone):',
        '3. Target timeline to get started:',
      ].join('\n'),
    },
  },
  enterprise: {
    zh: {
      subject: '[MuseDesk 企业合作与席位代配]',
      body: [
        '你好，我想咨询 MuseDesk 团队与企业合作代配：',
        '1. 团队规模（人数）：',
        '2. 主要业务场景：',
        '3. 设备与模型现状（需要协助配置主机/模型池，或已有自有主机）：',
        '4. 联系人与联系方式：',
      ].join('\n'),
    },
    en: {
      subject: '[MuseDesk Team & Enterprise Setup]',
      body: [
        "Hi MuseDesk team, I'd like to discuss team & enterprise onboarding:",
        '1. Team size:',
        '2. Primary workflows:',
        '3. Current setup (need managed hosts & model pool, or bringing own hosts):',
        '4. Contact name & preferred way to reach you:',
      ].join('\n'),
    },
  },
};

export function buildContactMailto(intent: ContactIntent, locale: Locale): string {
  const tpl = locale === 'zh-CN' ? MAILTO_TEMPLATES[intent].zh : MAILTO_TEMPLATES[intent].en;
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(tpl.subject)}&body=${encodeURIComponent(tpl.body)}`;
}

export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to hidden textarea copy below
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);

  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}
