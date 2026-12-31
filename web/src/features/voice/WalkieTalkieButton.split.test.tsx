import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n', () => ({
  useT: () => ({ locale: 'zh-CN', pick: (zh: string) => zh }),
}));

import { useComposerWalkieTalkie as directUseComposerWalkieTalkie } from './useComposerWalkieTalkie';
import {
  useComposerWalkieTalkie,
  WalkieTalkieButton,
  type WalkieTalkieButtonProps,
  WalkieTalkieToolbarButton,
} from './WalkieTalkieButton';
import { WalkieTalkieToolbarButton as directToolbarButton } from './WalkieTalkieToolbarButton';

const noop = () => {};

function baseProps(overrides: Partial<WalkieTalkieButtonProps> = {}): WalkieTalkieButtonProps {
  return {
    modeActive: true,
    supported: true,
    recording: false,
    cancelling: false,
    interimTranscript: '',
    error: null,
    ttsSupported: true,
    ttsSpeaking: false,
    autoReadEnabled: false,
    onToggleAutoRead: noop,
    onStopTTS: noop,
    onStartTalking: noop,
    onUpdatePointerY: noop,
    onStopTalking: noop,
    onCancelTalking: noop,
    onToggleTalking: noop,
    onCloseMode: noop,
    ...overrides,
  };
}

describe('WalkieTalkieButton split contract & render states (pure Node)', () => {
  it('re-exports useComposerWalkieTalkie and WalkieTalkieToolbarButton with identical references', () => {
    expect(useComposerWalkieTalkie).toBe(directUseComposerWalkieTalkie);
    expect(WalkieTalkieToolbarButton).toBe(directToolbarButton);
  });

  it('renders idle, normal, recording, cancelling, tap-toggle, TTS interrupt, error, and toolbar states', () => {
    expect(renderToStaticMarkup(<WalkieTalkieButton {...baseProps({ modeActive: false, ttsSpeaking: false })} />)).toBe('');

    const normalHtml = renderToStaticMarkup(<WalkieTalkieButton {...baseProps()} />);
    expect(normalHtml).toContain('data-testid="walkie-panel"');
    expect(normalHtml).toContain('data-testid="voice-security-badge"');
    expect(normalHtml).toContain('data-testid="voice-autoread-toggle"');
    expect(normalHtml).toContain('data-testid="walkie-close-btn"');
    expect(normalHtml).toContain('data-testid="walkie-hold-btn"');
    expect(normalHtml).toContain('data-testid="walkie-tap-toggle-btn"');
    expect(normalHtml).toContain('按住说话 / 松开发送（上滑取消）');
    expect(normalHtml).toContain('点按说');

    const recordingHtml = renderToStaticMarkup(
      <WalkieTalkieButton {...baseProps({ recording: true, cancelling: false, interimTranscript: '正在说需求' })} />,
    );
    expect(recordingHtml).toContain('data-testid="walkie-interim-pill"');
    expect(recordingHtml).toContain('正在说需求');
    expect(recordingHtml).toContain('松开发送 · 上滑取消');
    expect(recordingHtml).toContain('>发送<');

    const cancellingHtml = renderToStaticMarkup(
      <WalkieTalkieButton {...baseProps({ recording: true, cancelling: true })} />,
    );
    expect(cancellingHtml).toContain('data-testid="walkie-interim-pill"');
    expect(cancellingHtml).toContain('松开手指即可取消本次语音发送');
    expect(cancellingHtml).toContain('松开取消发送');

    const ttsAndErrHtml = renderToStaticMarkup(
      <WalkieTalkieButton {...baseProps({ ttsSpeaking: true, autoReadEnabled: true, error: '麦克风权限被拒绝' })} />,
    );
    expect(ttsAndErrHtml).toContain('data-testid="tts-interrupt-pill"');
    expect(ttsAndErrHtml).toContain('正在播报摘要 · 点此打断播报');
    expect(ttsAndErrHtml).toContain('data-testid="walkie-error-hint"');
    expect(ttsAndErrHtml).toContain('麦克风权限被拒绝');

    const toolbarHtml = renderToStaticMarkup(
      <WalkieTalkieToolbarButton active={true} recording={true} speaking={false} onToggle={noop} />,
    );
    expect(toolbarHtml).toContain('data-testid="walkie-mode-toggle"');
    expect(toolbarHtml).toContain('aria-pressed="true"');
    expect(toolbarHtml).toContain('对讲');
  });
});
