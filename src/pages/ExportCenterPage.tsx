import { Download } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import {
  useActiveProject,
  useAggregateIndex,
  useFilteredEvents,
} from '../hooks/useActiveProject';
import { computeStateDiff } from '../modules/diff/stateDiff';
import {
  exportAnomaliesAsCsv,
  exportAnomaliesAsJson,
  exportEventsAsCsv,
  exportEventsAsJson,
  exportEventsAsJsonl,
  exportProjectBundleAsJson,
  exportRejectedRecordsAsCsv,
  exportRejectedRecordsAsJson,
  exportReplaySummaryAsJson,
  exportStateAsJson,
  exportStateDiffAsJson,
  triggerFileDownload,
} from '../modules/exporters/exporter';
import { replayAggregateStream } from '../modules/replay/engine';
import { useAppStore } from '../stores/useAppStore';

type EventScope = 'all' | 'filtered' | 'aggregate';

export const ExportCenterPage: React.FC = () => {
  const project = useActiveProject();
  const filteredExplorerEvents = useFilteredEvents();
  const replayMode = useAppStore((s) => s.replayMode);
  const selectedAggregateId = useAppStore((s) => s.selectedAggregateId);

  const index = useAggregateIndex(project?.events ?? []);

  const [scope, setScope] = useState<EventScope>('all');
  const [targetAggregateId, setTargetAggregateId] = useState<string>(
    selectedAggregateId || index.summaries[0]?.aggregateId || ''
  );
  const [seqStart, setSeqStart] = useState<string>('');
  const [seqEnd, setSeqEnd] = useState<string>('');

  const resolvedAggId =
    targetAggregateId && index.byAggregate.has(targetAggregateId)
      ? targetAggregateId
      : index.summaries[0]?.aggregateId ?? '';

  const scopedEvents = useMemo(() => {
    if (!project) return [];
    let base =
      scope === 'all'
        ? project.events
        : scope === 'filtered'
        ? filteredExplorerEvents
        : index.byAggregate.get(resolvedAggId) ?? [];

    const startNum = seqStart ? Number(seqStart) : null;
    const endNum = seqEnd ? Number(seqEnd) : null;
    if (startNum !== null || endNum !== null) {
      base = base.filter((e) => {
        if (startNum !== null && e.normalized.sequence < startNum) return false;
        if (endNum !== null && e.normalized.sequence > endNum) return false;
        return true;
      });
    }
    return base;
  }, [project, scope, filteredExplorerEvents, index, resolvedAggId, seqStart, seqEnd]);

  const replayForExport = useMemo(() => {
    if (!project || !resolvedAggId) return null;
    const aggEvents = index.byAggregate.get(resolvedAggId) ?? [];
    return replayAggregateStream(resolvedAggId, aggEvents, {
      mode: replayMode,
      rules: project.rules,
      orderingStrategy: 'sequence',
      startSequence: seqStart ? Number(seqStart) : undefined,
      endSequence: seqEnd ? Number(seqEnd) : undefined,
      checkpoints: project.checkpoints,
    });
  }, [project, resolvedAggId, index, replayMode, seqStart, seqEnd]);

  const latestStepDiff = useMemo(() => {
    if (!replayForExport || replayForExport.steps.length === 0) {
      return computeStateDiff(null, null);
    }
    const last = replayForExport.steps[replayForExport.steps.length - 1];
    return computeStateDiff(last.stateBefore, last.stateAfter);
  }, [replayForExport]);

  if (!project) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        Select or import a project to export datasets and reports.
      </div>
    );
  }

  const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const reviewedSet = new Set(project.reviewedAnomalyIds);

  return (
    <div className="max-w-[1400px] mx-auto space-y-6">
      <div className="border-b border-slate-200 dark:border-[#1f2430] pb-4">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
          Export Center
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Export normalized event streams, reconstructed states, diffs, anomaly validation reports, and portable project bundles.
        </p>
      </div>

      {/* Scope Configuration */}
      <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-4">
        <div className="text-xs font-semibold text-slate-900 dark:text-[#f0f6fc]">
          1. Event Export Scope &amp; Sequence Range
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400">Dataset Scope</span>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as EventScope)}
              className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
            >
              <option value="all">All project events ({project.events.length.toLocaleString()})</option>
              <option value="filtered">
                Explorer filtered events ({filteredExplorerEvents.length.toLocaleString()})
              </option>
              <option value="aggregate">Single aggregate stream</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400">
              Aggregate (for Single Stream / Replay Exports)
            </span>
            <select
              value={resolvedAggId}
              onChange={(e) => setTargetAggregateId(e.target.value)}
              className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono text-slate-900 dark:text-slate-100"
            >
              {index.summaries.slice(0, 500).map((s) => (
                <option key={s.aggregateId} value={s.aggregateId}>
                  {s.aggregateId} ({s.eventCount} events)
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400">Min Sequence (Optional)</span>
            <input
              type="number"
              min={1}
              value={seqStart}
              onChange={(e) => setSeqStart(e.target.value)}
              placeholder="e.g. 1"
              className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="space-y-1">
            <span className="text-slate-500 dark:text-slate-400">Max Sequence (Optional)</span>
            <input
              type="number"
              min={1}
              value={seqEnd}
              onChange={(e) => setSeqEnd(e.target.value)}
              placeholder="Latest"
              className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </label>
        </div>

        <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          Selected event scope contains{' '}
          <span className="font-semibold text-slate-900 dark:text-slate-200">
            {scopedEvents.length.toLocaleString()}
          </span>{' '}
          event record(s). Metadata and schema versions are preserved in all formats.
        </div>
      </section>

      {/* Export Actions Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Normalized Event Streams */}
        <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Normalized Event Streams
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              RFC 4180 escaped CSV, newline-delimited JSONL, or formatted JSON array.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={scopedEvents.length === 0}
              onClick={() =>
                triggerFileDownload(
                  exportEventsAsJson(scopedEvents),
                  `${slug}-events.json`,
                  'application/json'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Normalized JSON
            </button>
            <button
              type="button"
              disabled={scopedEvents.length === 0}
              onClick={() =>
                triggerFileDownload(
                  exportEventsAsJsonl(scopedEvents),
                  `${slug}-events.jsonl`,
                  'application/x-ndjson'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              JSONL / NDJSON
            </button>
            <button
              type="button"
              disabled={scopedEvents.length === 0}
              onClick={() =>
                triggerFileDownload(
                  exportEventsAsCsv(scopedEvents),
                  `${slug}-events.csv`,
                  'text/csv'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              CSV (with metadata)
            </button>
          </div>
        </section>

        {/* Replay, State & Diff Exports */}
        <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Reconstructed State &amp; Replay Reports
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
              Target: {resolvedAggId || 'none'} · Mode: {replayMode}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!replayForExport}
              onClick={() => {
                if (!replayForExport) return;
                const lastSeq =
                  replayForExport.steps[replayForExport.steps.length - 1]?.sequence ??
                  replayForExport.checkpointSequence ??
                  null;
                triggerFileDownload(
                  exportStateAsJson(resolvedAggId, lastSeq, replayForExport.finalState),
                  `${resolvedAggId}-reconstructed-state.json`,
                  'application/json'
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Reconstructed State JSON
            </button>
            <button
              type="button"
              disabled={!replayForExport}
              onClick={() => {
                if (!replayForExport) return;
                const last = replayForExport.steps[replayForExport.steps.length - 1];
                triggerFileDownload(
                  exportStateDiffAsJson(
                    resolvedAggId,
                    last ? last.sequence - 1 : null,
                    last ? last.sequence : null,
                    latestStepDiff
                  ),
                  `${resolvedAggId}-state-diff.json`,
                  'application/json'
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              State Diff JSON
            </button>
            <button
              type="button"
              disabled={!replayForExport}
              onClick={() => {
                if (!replayForExport) return;
                triggerFileDownload(
                  exportReplaySummaryAsJson(replayForExport),
                  `${resolvedAggId}-replay-summary.json`,
                  'application/json'
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Replay Summary JSON
            </button>
          </div>
        </section>

        {/* Anomaly & Validation Reports */}
        <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Anomaly &amp; Validation Reports
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {project.anomalies.length} anomaly finding(s) · {project.rejectedRecords.length} rejected import row(s)
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  exportAnomaliesAsJson(project.anomalies, reviewedSet),
                  `${slug}-anomaly-report.json`,
                  'application/json'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
            >
              <Download className="h-3.5 w-3.5" />
              Anomaly Report JSON
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  exportAnomaliesAsCsv(project.anomalies, reviewedSet),
                  `${slug}-anomaly-report.csv`,
                  'text/csv'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
            >
              <Download className="h-3.5 w-3.5" />
              Anomaly Report CSV
            </button>
            {project.rejectedRecords.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      exportRejectedRecordsAsJson(project.rejectedRecords),
                      `${slug}-rejected-records.json`,
                      'application/json'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Rejected JSON
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      exportRejectedRecordsAsCsv(project.rejectedRecords),
                      `${slug}-rejected-records.csv`,
                      'text/csv'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Rejected CSV
                </button>
              </>
            )}
          </div>
        </section>

        {/* Full Portable Project Bundle */}
        <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              EventFold Project Bundle
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Complete offline archive containing raw/normalized events, custom generic rules, snapshots, checkpoints, and anomaly review state.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              triggerFileDownload(
                exportProjectBundleAsJson(project),
                `${slug}.eventfold.json`,
                'application/json'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Export Project Bundle (.eventfold.json)
          </button>
        </section>
      </div>
    </div>
  );
};
