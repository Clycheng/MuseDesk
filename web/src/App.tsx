import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppUpdateBanner } from '@/components/AppUpdateBanner';
import { installAndroidBridgeLifecycle } from '@/lib/androidBridge';
import { LandingPage } from '@/pages/LandingPage';
import { ComparePage } from '@/pages/ComparePage';
import { UseCasesPage } from '@/pages/UseCasesPage';
import { WorkspacePage } from '@/pages/WorkspacePage';
import { DemoPage } from '@/pages/DemoPage';
import { InviteAcceptPage } from '@/features/team/InviteAcceptPage';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';

export function App() {
  useEffect(() => {
    return installAndroidBridgeLifecycle({
      onResume: () => {
        useWorkspaceStore.getState().reconnectActiveHost();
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
        <Route path="/invite/:token" element={<InviteAcceptPage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/vs" element={<ComparePage />} />
        <Route path="/use-cases" element={<UseCasesPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <AppUpdateBanner />
    </>
  );
}
