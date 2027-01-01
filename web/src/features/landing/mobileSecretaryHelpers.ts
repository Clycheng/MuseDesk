import { ANDROID_APK_URL, VOICE_PRESETS } from './landingStageData';

export type PhoneDecision = 'pending' | 'approved' | 'rejected';
export type MobileVoicePreset = (typeof VOICE_PRESETS)[number];
export type MobileNavTabId = 'messages' | 'todo' | 'team' | 'me';

export interface MobileNavTabSpec {
  id: MobileNavTabId;
  zh: string;
  en: string;
  active: boolean;
}

export const MOBILE_NAV_TABS: readonly MobileNavTabSpec[] = [
  { id: 'messages', zh: '消息', en: 'Chats', active: true },
  { id: 'todo', zh: '待办', en: 'Tasks', active: false },
  { id: 'team', zh: '团队', en: 'Team', active: false },
  { id: 'me', zh: '我的', en: 'Me', active: false },
] as const;

export function resolveActiveVoicePreset(
  presetId: string,
  presets: readonly MobileVoicePreset[] = VOICE_PRESETS,
): MobileVoicePreset {
  return presets.find((p) => p.id === presetId) ?? presets[0];
}

export function getPresetDecision(
  decisions: Record<string, PhoneDecision>,
  presetId: string,
): PhoneDecision {
  return decisions[presetId] ?? 'pending';
}

export function setPresetDecision(
  decisions: Record<string, PhoneDecision>,
  presetId: string,
  next: PhoneDecision,
): Record<string, PhoneDecision> {
  return { ...decisions, [presetId]: next };
}

export type MobileStageCta =
  | { kind: 'download'; href: string; download: string; label: string }
  | { kind: 'guide'; to: string; label: string };

export function resolveMobileStageCta(isZh: boolean): MobileStageCta {
  if (isZh) {
    return {
      kind: 'download',
      href: ANDROID_APK_URL,
      download: 'MuseDesk-android.apk',
      label: '下载 Android App',
    };
  }
  return {
    kind: 'guide',
    to: '/guides/control-claude-code-codex-from-phone-without-ssh',
    label: 'See phone & WeChat workflow',
  };
}
