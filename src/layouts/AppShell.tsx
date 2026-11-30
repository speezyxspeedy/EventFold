import {
  Activity,
  AlertTriangle,
  Braces,
  Download,
  GitCommitHorizontal,
  GitCompareArrows,
  LayoutDashboard,
  Menu,
  Moon,
  Play,
  Settings,
  Sun,
  Table2,
  Upload,
  X,
} from 'lucide-react';
import React, { useState } from 'react';
import { useActiveProject, useAggregateIndex } from '../hooks/useActiveProject';
import { useAppStore } from '../stores/useAppStore';
import type { AppSection } from '../types';

interface NavItem {
  id: AppSection;
  label: string;
  icon: React.FC<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'explorer', label: 'Event Explorer', icon: Table2 },
  { id: 'timeline', label: 'Event Timeline', icon: GitCommitHorizontal },
  { id: 'replay', label: 'Replay Studio', icon: Play },
  { id: 'inspector', label: 'State Inspector', icon: Braces },
  { id: 'snapshots', label: 'Snapshot Comparison', icon: GitCompareArrows },
  { id: 'anomalies', label: 'Anomaly Analysis', icon: AlertTriangle },
  { id: 'export', label: 'Export Center', icon: Download },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeSection = useAppStore((s) => s.activeSection);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const projects = useAppStore((s) => s.projects);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const selectProject = useAppStore((s) => s.selectProject);
  const setImportModalOpen = useAppStore((s) => s.setImportModalOpen);
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const workerProgress = useAppStore((s) => s.workerProgress);
  const cancelActiveWorkerTask = useAppStore((s) => s.cancelActiveWorkerTask);
  const notification = useAppStore((s) => s.notification);
  const clearNotification = useAppStore((s) => s.clearNotification);

  const activeProject = useActiveProject();
  const aggregateIndex = useAggregateIndex(activeProject?.events ?? []);

  const unreviewedAnomalyCount = activeProject
    ? activeProject.anomalies.filter(
        (a) => !activeProject.reviewedAnomalyIds.includes(a.id)
      ).length
    : 0;

  const renderNavList = (closeDrawer?: () => void) => (
    <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5" aria-label="Primary navigation">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setActiveSection(item.id);
              closeDrawer?.();
            }}
            className={`w-full flex items-center justify-between gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-slate-200/80 dark:bg-[#1b2130] text-slate-900 dark:text-[#f0f6fc]'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#151a25] hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span className="truncate">{item.label}</span>
            </span>
            {item.id === 'anomalies' && unreviewedAnomalyCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                {unreviewedAnomalyCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-50 dark:bg-[#0b0d11] text-slate-900 dark:text-[#e6edf3]">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 flex-col border-r border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#0f1219]">
        <div className="flex h-13 items-center px-4 border-b border-slate-200 dark:border-[#1f2430]">
          <button
            type="button"
            onClick={() => setActiveSection('dashboard')}
            className="flex items-center gap-2 text-left whitespace-nowrap shrink-0"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white font-mono text-xs font-bold">
              EF
            </span>
            <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-[#f0f6fc]">
              EventFold
            </span>
          </button>
        </div>

        {renderNavList()}

        <div className="border-t border-slate-200 dark:border-[#1f2430] px-4 py-3 text-[11px] text-slate-500 dark:text-slate-500">
          Local-first browser storage · Offline engine
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col bg-white dark:bg-[#0f1219] border-r border-slate-200 dark:border-[#1f2430]">
            <div className="flex h-13 items-center justify-between px-4 border-b border-slate-200 dark:border-[#1f2430]">
              <span className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
                EventFold
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderNavList(() => setMobileMenuOpen(false))}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Toolbar */}
        <header className="flex h-13 shrink-0 items-center justify-between gap-4 border-b border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#0f1219] px-4 lg:px-6">
          {/* Left: Mobile toggle + Project selector + Active dataset info */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1b2130]"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-2 min-w-0">
              <label htmlFor="project-selector" className="sr-only">
                Active Project
              </label>
              <select
                id="project-selector"
                value={activeProjectId ?? ''}
                onChange={(e) => selectProject(e.target.value)}
                className="max-w-[220px] sm:max-w-[260px] truncate rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-[#e6edf3] focus:border-blue-500 focus:outline-none"
              >
                {projects.length === 0 ? (
                  <option value="">No projects</option>
                ) : (
                  projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            {activeProject && (
              <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
                <span>{activeProject.events.length.toLocaleString()} events</span>
                <span aria-hidden="true">·</span>
                <span>{aggregateIndex.summaries.length.toLocaleString()} aggregates</span>
                {activeProject.snapshots.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeProject.snapshots.length} snapshots</span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Right: Processing status (only when running) + Import Events + Theme toggle */}
          <div className="flex items-center gap-2.5 shrink-0">
            {workerProgress && (
              <div className="flex items-center gap-2 rounded-md border border-blue-500/35 bg-blue-500/10 px-2.5 py-1 text-xs text-blue-700 dark:text-blue-300 whitespace-nowrap">
                <Activity className="h-3.5 w-3.5 animate-spin shrink-0" />
                <span className="hidden sm:inline">{workerProgress.label}</span>
                <span className="font-mono tabular-nums">{workerProgress.percent}%</span>
                <button
                  type="button"
                  onClick={cancelActiveWorkerTask}
                  className="ml-1 text-[11px] underline hover:text-blue-900 dark:hover:text-blue-100"
                >
                  Cancel
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Events</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230] transition-colors shrink-0"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Visible Notification Banner (Errors, Quota Failures, Confirmations) */}
        {notification && (
          <div
            role="status"
            className={`flex items-center justify-between gap-3 border-b px-4 lg:px-6 py-2 text-xs ${
              notification.level === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : notification.level === 'warning'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : notification.level === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300'
            }`}
          >
            <span>{notification.message}</span>
            <button
              type="button"
              onClick={clearNotification}
              className="rounded p-0.5 hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 overflow-y-auto px-4 lg:px-6 py-5">{children}</main>
      </div>
    </div>
  );
};
