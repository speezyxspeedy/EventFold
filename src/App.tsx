import { useEffect } from 'react';
import { ImportModal } from './components/ImportModal';
import { AppShell } from './layouts/AppShell';
import { AnomalyAnalysisPage } from './pages/AnomalyAnalysisPage';
import { DashboardPage } from './pages/DashboardPage';
import { EventExplorerPage } from './pages/EventExplorerPage';
import { EventTimelinePage } from './pages/EventTimelinePage';
import { ExportCenterPage } from './pages/ExportCenterPage';
import { ReplayStudioPage } from './pages/ReplayStudioPage';
import { SettingsPage } from './pages/SettingsPage';
import { SnapshotComparisonPage } from './pages/SnapshotComparisonPage';
import { StateInspectorPage } from './pages/StateInspectorPage';
import { useAppStore } from './stores/useAppStore';

export default function App() {
  const initializeApp = useAppStore((s) => s.initializeApp);
  const initialized = useAppStore((s) => s.initialized);
  const activeSection = useAppStore((s) => s.activeSection);

  useEffect(() => {
    void initializeApp();
  }, [initializeApp]);

  const renderSection = () => {
    if (!initialized) {
      return (
        <div className="flex h-full items-center justify-center text-xs font-mono text-slate-500 dark:text-slate-400">
          Loading local EventFold workspace from IndexedDB...
        </div>
      );
    }

    switch (activeSection) {
      case 'dashboard':
        return <DashboardPage />;
      case 'explorer':
        return <EventExplorerPage />;
      case 'timeline':
        return <EventTimelinePage />;
      case 'replay':
        return <ReplayStudioPage />;
      case 'inspector':
        return <StateInspectorPage />;
      case 'snapshots':
        return <SnapshotComparisonPage />;
      case 'anomalies':
        return <AnomalyAnalysisPage />;
      case 'export':
        return <ExportCenterPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <AppShell>
      {renderSection()}
      <ImportModal />
    </AppShell>
  );
}
