import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppUpdateBanner } from '@/components/AppUpdateBanner';
import { installAndroidBridgeLifecycle } from '@/lib/androidBridge';
import { hostWS, requestHostSyncDebounced } from '@/lib/ws';
import { LandingPage } from '@/pages/LandingPage';
import { WorkspacePage } from '@/pages/WorkspacePage';
import { DemoPage } from '@/pages/DemoPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

export function App() {
  useEffect(() => {
    return installAndroidBridgeLifecycle({
      onResume: () => {
        const state = useWorkspaceStore.getState();
        const hostId = state.activeHostId || hostWS.currentHostId();
        if (!hostId) return;
        if (state.wsStatus === 'connected' && hostWS.currentHostId() === hostId) {
          requestHostSyncDebounced(800);
          return;
        }
        hostWS.connect(
          hostId,
          (env) => useWorkspaceStore.getState().handleEnvelope(env),
          (status) => useWorkspaceStore.setState({ wsStatus: status }),
        );
      },
      onOpenThread: (threadId) => {
        const clean = threadId.trim();
        if (!clean) return;
        const state = useWorkspaceStore.getState();
        const match = state.threads.find((t) => t.id === clean || t.rawId === clean);
        if (match) {
          state.selectThread(match.id);
        }
      },
    });
  }, []);

  return (
    <>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/app/*" element={<WorkspacePage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <AppUpdateBanner />
    </>
  );
}
