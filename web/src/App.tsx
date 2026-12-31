import { useEffect } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AppUpdateBanner } from '@/components/AppUpdateBanner';
import { installAndroidBridgeLifecycle } from '@/lib/androidBridge';
import { LandingPage } from '@/pages/LandingPage';
import { ComparePage } from '@/pages/ComparePage';
import { UseCasesPage } from '@/pages/UseCasesPage';
import { WorkspacePage } from '@/pages/WorkspacePage';
import { DemoPage } from '@/pages/DemoPage';
import { SeoDocPage } from '@/pages/SeoDocPage';
import { GuidesIndexPage } from '@/pages/GuidesIndexPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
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
        <Route path="/" element={<LandingPage locale="en" />} />
        <Route path="/zh" element={<LandingPage locale="zh-CN" />} />
        <Route path="/app/*" element={<WorkspacePage />} />
        <Route path="/invite/:token" element={<InviteAcceptPage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/vs" element={<ComparePage locale="en" />} />
        <Route path="/zh/vs" element={<ComparePage locale="zh-CN" />} />
        <Route path="/vs/:slug" element={<SeoDocPage locale="en" />} />
        <Route path="/zh/vs/:slug" element={<SeoDocPage locale="zh-CN" />} />
        <Route path="/use-cases" element={<UseCasesPage locale="en" />} />
        <Route path="/zh/use-cases" element={<UseCasesPage locale="zh-CN" />} />
        <Route path="/faq" element={<SeoDocPage path="/faq" locale="en" />} />
        <Route path="/zh/faq" element={<SeoDocPage path="/zh/faq" locale="zh-CN" />} />
        <Route path="/guides" element={<GuidesIndexPage locale="en" />} />
        <Route path="/zh/guides" element={<GuidesIndexPage locale="zh-CN" />} />
        <Route path="/guides/:slug" element={<SeoDocPage locale="en" />} />
        <Route path="/zh/guides/:slug" element={<SeoDocPage locale="zh-CN" />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <AppUpdateBanner />
    </>
  );
}
