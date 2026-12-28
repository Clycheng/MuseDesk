import { Navigate, Route, Routes } from 'react-router-dom';
import { AppUpdateBanner } from '@/components/AppUpdateBanner';
import { LandingPage } from '@/pages/LandingPage';
import { WorkspacePage } from '@/pages/WorkspacePage';
import { DemoPage } from '@/pages/DemoPage';

export function App() {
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
