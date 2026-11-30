import {
  AlertTriangle,
  ArrowRight,
  GitCommitHorizontal,
  Play,
  RefreshCw,
  Table2,
  Upload,
} from 'lucide-react';
import React, { useMemo } from 'react';
import { useActiveProject, useAggregateIndex } from '../hooks/useActiveProject';
import { useAppStore } from '../stores/useAppStore';
import type { AnomalySeverity } from '../types';
import { formatShortTimestamp } from '../utils/hash';

const SEVERITY_ORDER: AnomalySeverity[] = [
  'Critical',
  'High',
  'Medium',
  'Low',
  'Informational',
];

export const DashboardPage: React.FC = () => {
  const project = useActiveProject();
  const projects = useAppStore((s) => s.projects);
  const selectProject = useAppStore((s) => s.selectProject);
  const setActiveSection = useAppStore((s) => s.setActiveSection);
  const setImportModalOpen = useAppStore((s) => s.setImportModalOpen);
  const runAnomalyScan = useAppStore((s) => s.runAnomalyScan);
  const jumpToEvent = useAppStore((s) => s.jumpToEvent);
  const setExplorerFilters = useAppStore((s) => s.setExplorerFilters);

  const index = useAggregateIndex(project?.events ?? []);

  const stats = useMemo(() => {
    if (!project) {
      return {
        totalEvents: 0,
        validEvents: 0,
        invalidEvents: 0,
        aggregates: 0,
        conflicts: 0,
        bySeverity: {} as Record<AnomalySeverity, number>,
      };
    }
    let validEvents = 0;
    let invalidEvents = 0;
    for (const e of project.events) {
      if (e.isValid) validEvents++;
      else invalidEvents++;
    }
    const bySeverity: Record<AnomalySeverity, number> = {
      Critical: 0,
      High: 0,
      Medium: 0,
      Low: 0,
      Informational: 0,
    };
    for (const a of project.anomalies) {
      bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1;
    }
    const conflicts = index.summaries.filter((s) => s.hasOrderingConflict).length;

    return {
      totalEvents: project.events.length,
      validEvents,
      invalidEvents,
      aggregates: index.summaries.length,
      conflicts,
      bySeverity,
    };
  }, [project, index]);

  if (!project) {
    return (
      <div className="max-w-3xl mx-auto py-16 text-center space-y-4">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-[#e6edf3]">
          No Active Project
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Import an event stream or create a new project in Settings to begin inspecting and replaying events.
        </p>
        <button
          type="button"
          onClick={() => setImportModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-medium text-white transition-colors"
        >
          <Upload className="h-3.5 w-3.5" />
          Import Events
        </button>
      </div>
    );
  }

  const cleanDemoProject = projects.find((p) => p.id === 'proj_clean_replay_demo');

  return (
    <div className="max-w-[1400px] mx-auto space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-[#1f2430] pb-4">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-[#f0f6fc]">
            {project.name}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
            {project.description}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {cleanDemoProject && project.id !== cleanDemoProject.id && (
            <button
              type="button"
              onClick={() => selectProject(cleanDemoProject.id)}
              className="rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] transition-colors whitespace-nowrap"
            >
              Open Clean Replay Demo
            </button>
          )}
          <button
            type="button"
            onClick={() => void runAnomalyScan()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] transition-colors whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Run Anomaly Scan
          </button>
        </div>
      </div>

      {/* Primary Dataset Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          {
            label: 'Total Events',
            value: stats.totalEvents.toLocaleString(),
            sub: `${stats.validEvents.toLocaleString()} valid · ${stats.invalidEvents.toLocaleString()} invalid`,
          },
          {
            label: 'Aggregates',
            value: stats.aggregates.toLocaleString(),
            sub: `${index.eventTypes.length} event types`,
          },
          {
            label: 'Detected Anomalies',
            value: project.anomalies.length.toLocaleString(),
            sub: `${stats.bySeverity.Critical} critical · ${stats.bySeverity.High} high`,
            tone:
              project.anomalies.length > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400',
          },
          {
            label: 'Ordering Conflicts',
            value: stats.conflicts.toLocaleString(),
            sub: 'Sequence vs timestamp',
            tone: stats.conflicts > 0 ? 'text-rose-600 dark:text-rose-400' : undefined,
          },
          {
            label: 'Saved Snapshots',
            value: project.snapshots.length.toLocaleString(),
            sub: 'Available for diffing',
          },
          {
            label: 'Replay Checkpoints',
            value: project.checkpoints.length.toLocaleString(),
            sub: `${project.rules.length} generic rules`,
          },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-3.5"
          >
            <div className="text-xs text-slate-500 dark:text-slate-400">{metric.label}</div>
            <div
              className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                metric.tone || 'text-slate-900 dark:text-[#f0f6fc]'
              }`}
            >
              {metric.value}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-500 font-mono tabular-nums truncate">
              {metric.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Main Two-Column Section: Aggregate Streams Table + Anomaly Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Aggregate Streams */}
        <section className="xl:col-span-8 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1f2430] px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
                Aggregate Streams
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Indexed streams ready for chronological inspection and deterministic state replay.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveSection('explorer')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Open Event Explorer
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {index.summaries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No events in this project yet. Click <span className="font-medium">Import Events</span> to load a JSON, JSONL, or CSV stream.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Aggregate ID</th>
                    <th className="px-3 py-2.5 font-medium">Type</th>
                    <th className="px-3 py-2.5 font-medium text-right">Events</th>
                    <th className="px-3 py-2.5 font-medium text-right">Seq Range</th>
                    <th className="px-3 py-2.5 font-medium">Integrity</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1c212d]">
                  {index.summaries.slice(0, 25).map((agg) => {
                    const aggAnomalies = project.anomalies.filter(
                      (a) => a.aggregateId === agg.aggregateId
                    ).length;
                    return (
                      <tr
                        key={agg.aggregateId}
                        className="hover:bg-slate-50 dark:hover:bg-[#151a25] transition-colors"
                      >
                        <td className="px-4 py-2.5 font-mono font-medium text-slate-900 dark:text-[#e6edf3]">
                          {agg.aggregateId}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">
                          {agg.aggregateType}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {agg.eventCount.toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          #{agg.minSequence}–#{agg.maxSequence}
                        </td>
                        <td className="px-3 py-2.5">
                          {aggAnomalies === 0 && !agg.hasOrderingConflict ? (
                            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                              Clean
                            </span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-medium">
                              {aggAnomalies} issue{aggAnomalies === 1 ? '' : 's'}
                              {agg.hasOrderingConflict ? ' · Ordering conflict' : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => jumpToEvent('timeline', agg.aggregateId)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1d2433] whitespace-nowrap"
                            >
                              <GitCommitHorizontal className="h-3 w-3" />
                              Timeline
                            </button>
                            <button
                              type="button"
                              onClick={() => jumpToEvent('replay', agg.aggregateId)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 whitespace-nowrap"
                            >
                              <Play className="h-3 w-3" />
                              Replay
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setExplorerFilters({ aggregateId: agg.aggregateId });
                                setActiveSection('explorer');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1d2433] whitespace-nowrap"
                            >
                              <Table2 className="h-3 w-3" />
                              Events
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {index.summaries.length > 25 && (
                <div className="border-t border-slate-200 dark:border-[#1f2430] px-4 py-2 text-xs text-slate-500 dark:text-slate-400">
                  Showing first 25 of {index.summaries.length.toLocaleString()} aggregates. Use Event Explorer or Replay Studio to select any aggregate.
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Column: Anomaly Breakdown & Recent Findings */}
        <section className="xl:col-span-4 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1f2430] px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Anomaly Summary
            </h2>
            <button
              type="button"
              onClick={() => setActiveSection('anomalies')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Inspect All
            </button>
          </div>

          <div className="p-4 space-y-4">
            <div className="grid grid-cols-5 gap-2 text-center border-b border-slate-200 dark:border-[#1f2430] pb-3.5">
              {SEVERITY_ORDER.map((sev) => (
                <div key={sev}>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {sev === 'Informational' ? 'Info' : sev}
                  </div>
                  <div
                    className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                      stats.bySeverity[sev] > 0 && (sev === 'Critical' || sev === 'High')
                        ? 'text-rose-600 dark:text-rose-400'
                        : stats.bySeverity[sev] > 0 && sev === 'Medium'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {stats.bySeverity[sev] ?? 0}
                  </div>
                </div>
              ))}
            </div>

            {project.anomalies.length === 0 ? (
              <div className="py-4 text-xs text-emerald-600 dark:text-emerald-400">
                No anomalies detected in this event stream. All sequences, timestamps, payloads, and state transitions validated cleanly.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#1c212d]">
                {project.anomalies.slice(0, 6).map((anm) => (
                  <button
                    key={anm.id}
                    type="button"
                    onClick={() => jumpToEvent('explorer', anm.aggregateId, anm.recordKey ?? null)}
                    className="w-full py-2.5 text-left hover:bg-slate-50 dark:hover:bg-[#151a25] transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-medium inline-flex items-center gap-1 ${
                          anm.severity === 'Critical' || anm.severity === 'High'
                            ? 'text-rose-600 dark:text-rose-400'
                            : anm.severity === 'Medium'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {anm.severity} · {anm.category.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {anm.aggregateId}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                      {anm.description}
                    </p>
                  </button>
                ))}
              </div>
            )}

            <div className="border-t border-slate-200 dark:border-[#1f2430] pt-3 text-[11px] text-slate-500 dark:text-slate-500 font-mono">
              Last updated: {formatShortTimestamp(project.updatedAt)}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
