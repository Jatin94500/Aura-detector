import * as React from 'react';
import { Toaster } from 'sonner';
import { useAuraStore } from './store/useAuraStore';
import { Shell } from './components/Shell';
import { CommandPalette } from './components/CommandPalette';
import { EventDetailSheet } from './components/EventDetailSheet';

const HomePage = React.lazy(() => import('./pages/HomePage').then((module) => ({ default: module.HomePage })));
const DashboardPage = React.lazy(() => import('./pages/DashboardPage').then((module) => ({ default: module.DashboardPage })));
const AcquisitionPage = React.lazy(() => import('./pages/AcquisitionPage').then((module) => ({ default: module.AcquisitionPage })));
const EventsPage = React.lazy(() => import('./pages/EventsPage').then((module) => ({ default: module.EventsPage })));
const AnalysisPage = React.lazy(() => import('./pages/AnalysisPage').then((module) => ({ default: module.AnalysisPage })));
const ReportsPage = React.lazy(() => import('./pages/ReportsPage').then((module) => ({ default: module.ReportsPage })));
const SettingsPage = React.lazy(() => import('./pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));

export function App() {
  const route = useAuraStore((s) => s.route);
  const connectWs = useAuraStore((s) => s.connectWs);

  React.useEffect(() => {
    return connectWs();
  }, [connectWs]);

  return (
    <>
      {route === 'home' ? (
        <React.Suspense fallback={<div className="min-h-screen bg-[#0B0B0C]" aria-label="Loading home" />}>
          <HomePage />
        </React.Suspense>
      ) : route === 'dashboard' ? (
        <React.Suspense fallback={<WorkspaceLoading />}>
          <DashboardPage />
        </React.Suspense>
      ) : (
        <Shell>
          <React.Suspense fallback={<WorkspaceLoading />}>
            {route === 'acquisition' && <AcquisitionPage />}
            {route === 'events' && <EventsPage />}
            {route === 'analysis' && <AnalysisPage />}
            {route === 'reports' && <ReportsPage />}
            {route === 'settings' && <SettingsPage />}
          </React.Suspense>
        </Shell>
      )}
      <CommandPalette />
      <EventDetailSheet />
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: '#FFFFFF',
            color: '#111827',
            border: '1px solid #E5E7EB',
            borderRadius: '12px',
            boxShadow: '0 8px 24px rgba(17, 24, 39, 0.08)',
            fontSize: '12.5px',
          },
        }}
      />
    </>
  );
}

function WorkspaceLoading() {
  return (
    <div className="min-h-[calc(100vh-56px)] bg-white p-6" aria-label="Loading workspace">
      <div className="h-3 w-28 rounded bg-[#EBECEF]" />
      <div className="mt-4 h-8 w-56 rounded-lg bg-[#EBECEF]" />
      <div className="mt-6 grid gap-4 md:grid-cols-4">
        <div className="h-28 rounded-[18px] border border-[#EFEFF2] bg-[#F6F7F8]" />
        <div className="h-28 rounded-[18px] border border-[#EFEFF2] bg-[#F6F7F8]" />
        <div className="h-28 rounded-[18px] border border-[#EFEFF2] bg-[#F6F7F8]" />
        <div className="h-28 rounded-[18px] border border-[#EFEFF2] bg-[#F6F7F8]" />
      </div>
    </div>
  );
}

export default App;
