import { useCallback, useEffect, useRef, useState } from 'react';
import { useVoiceSummaryTTS } from '@/features/voice/useVoiceSummaryTTS';
import { useWalkieTalkie } from '@/features/voice/useWalkieTalkie';
import {
  detectNewlyCompletedAgentMessage,
  extractVoiceSummary,
  type ThreadTailSnapshot,
} from '@/features/voice/voiceSummary';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import type { Thread } from '@/types/musedesk';

export function useComposerWalkieTalkie(activeThread: Thread, onSendVoiceOverride?: (text: string) => void) {
  const [modeActive, setModeActive] = useState(false);
  const tts = useVoiceSummaryTTS(activeThread.id);

  const handleSendVoice = useCallback(
    (transcript: string) => {
      const clean = transcript.trim();
      if (!clean) return;
      if (onSendVoiceOverride) {
        onSendVoiceOverride(clean);
        return;
      }
      useWorkspaceStore.getState().sendMessage(clean, { voiceOrigin: true });
    },
    [onSendVoiceOverride],
  );

  const walkie = useWalkieTalkie({
    threadId: activeThread.id,
    onSendVoice: handleSendVoice,
    onInterruptTTS: tts.stop,
  });

  // Watch activeThread.messages for newly completed agent replies (never historical replay).
  const tailSnapRef = useRef<ThreadTailSnapshot>({
    threadId: activeThread.id,
    tailId: activeThread.messages.length > 0 ? activeThread.messages[activeThread.messages.length - 1].id : null,
    tailStreaming: Boolean(
      activeThread.messages.length > 0 && activeThread.messages[activeThread.messages.length - 1].streaming,
    ),
    count: activeThread.messages.length,
    enteredAtMs: Date.now(),
  });
  const lastSpokenMsgIdRef = useRef<string | null>(null);

  useEffect(() => {
    const { message, nextSnapshot } = detectNewlyCompletedAgentMessage(
      tailSnapRef.current,
      activeThread.id,
      activeThread.messages,
      lastSpokenMsgIdRef.current,
    );
    tailSnapRef.current = nextSnapshot;

    if (message && tts.autoReadEnabled && !walkie.recording) {
      const summary = extractVoiceSummary(message.text);
      if (summary) {
        lastSpokenMsgIdRef.current = message.id;
        tts.speak(summary);
      }
    }
  }, [activeThread.id, activeThread.messages, tts.autoReadEnabled, tts.speak, walkie.recording]);

  // Tap/click anywhere while TTS is speaking immediately interrupts playback.
  useEffect(() => {
    if (!tts.speaking || typeof window === 'undefined') return;
    const interrupt = () => tts.stop();
    window.addEventListener('pointerdown', interrupt, { capture: true });
    return () => window.removeEventListener('pointerdown', interrupt, { capture: true });
  }, [tts.speaking, tts.stop]);

  const toggleMode = useCallback(() => {
    setModeActive((prev) => {
      if (prev) {
        walkie.cancelTalking();
      }
      return !prev;
    });
  }, [walkie.cancelTalking]);

  const closeMode = useCallback(() => {
    walkie.cancelTalking();
    setModeActive(false);
  }, [walkie.cancelTalking]);

  return {
    modeActive,
    toggleMode,
    closeMode,
    walkie,
    tts,
  };
}
