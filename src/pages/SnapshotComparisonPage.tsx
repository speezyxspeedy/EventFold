import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { JsonTreeView } from '../components/JsonTreeView';
import { useActiveProject, useAggregateIndex } from '../hooks/useActiveProject';
import {
  compareSnapshotWithReplay,
  parseSnapshotsJson,
} from '../modules/snapshots/comparator';
import { useAppStore } from '../stores/useAppStore';
import type { DiffChangeType } from '../types';

const SAMPLE_SNAPSHOT_JSON = `{
  "aggregateId": "order_101",
  "label": "Manual Audit Snapshot @ seq 6",
  "capturedAt": "2026-02-10T09:06:10.000Z",
  "sequence": 6,
  "state": {
    "orderId": "order_101",
    "customerId": "cust_maya_01",
    "status": "draft",
    "subtotal": 228.5,
    "paymentStatus": "unpaid"
  }
}`;

export const SnapshotComparisonPage: React.FC = () => {
  const project = useActiveProject();
  const replayMode = useAppStore((s) => s.replayMode);
  const addSnapshots = useAppStore((s) => s.addSnapshots);
  const deleteSnapshot = useAppStore((s) => s.deleteSnapshot);

  const index = useAggregateIndex(project?.events ?? []);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>('');
  const [filterAggregateId, setFilterAggregateId] = useState<string>('');
  const [importOpen, setImportOpen] = useState(false);
  const [rawSnapshotJson, setRawSnapshotJson] = useState('');
  const [parseErrors, setParseErrors] = useState<string[]>([]);

  const visibleSnapshots = useMemo(() => {
    if (!project) return [];
    if (!filterAggregateId) return project.snapshots;
    return project.snapshots.filter((s) => s.aggregateId === filterAggregateId);
  }, [project, filterAggregateId]);

  const activeSnapshot = useMemo(() => {
    if (visibleSnapshots.length === 0) return null;
    return (
      visibleSnapshots.find((s) => s.id === selectedSnapshotId) ??
      visibleSnapshots[0]
    );
  }, [visibleSnapshots, selectedSnapshotId]);

  const comparison = useMemo(() => {
    if (!project || !activeSnapshot) return null;
    return compareSnapshotWithReplay(activeSnapshot, project.events, {
      targetAggregateId: filterAggregateId || activeSnapshot.aggregateId,
      mode: replayMode,
      rules: project.rules,
      checkpoints: project.checkpoints,
    });
  }, [project, activeSnapshot, filterAggregateId, replayMode]);

  const diffHighlightMap = useMemo(() => {
    const map = new Map<string, DiffChangeType>();
    if (!comparison) return map;
    for (const entry of comparison.diff.entries) {
      map.set(entry.path, entry.changeType);
    }
    return map;
  }, [comparison]);

  const handleImportSnapshotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = parseSnapshotsJson(rawSnapshotJson);
    if (res.errors.length > 0 || res.snapshots.length === 0) {
      setParseErrors(res.errors.length > 0 ? res.errors : ['No valid snapshots found.']);
      return;
    }
    setParseErrors([]);
    const ok = await addSnapshots(res.snapshots);
    if (ok) {
      setSelectedSnapshotId(res.snapshots[0].id);
      setRawSnapshotJson('');
      setImportOpen(false);
    }
  };

  const handleSnapshotFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawSnapshotJson(reader.result);
      }
    };
    reader.readAsText(file);
  };

  if (!project) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        Select or import a project to compare snapshots.
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Snapshot Comparison
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verify saved state snapshots against deterministic event replay at the exact matching sequence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterAggregateId}
            onChange={(e) => setFilterAggregateId(e.target.value)}
            aria-label="Filter snapshots by aggregate"
            className="rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="">All aggregates ({project.snapshots.length} snapshots)</option>
            {index.summaries.slice(0, 200).map((s) => (
              <option key={s.aggregateId} value={s.aggregateId}>
                {s.aggregateId}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Import Snapshot
          </button>
        </div>
      </div>

      {/* Import Snapshot Panel */}
      {importOpen && (
        <form
          onSubmit={handleImportSnapshotSubmit}
          className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Import State Snapshot JSON (Single object or array)
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleSnapshotFile(f);
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130]"
              >
                <Upload className="h-3 w-3" />
                Load File
              </button>
              <button
                type="button"
                onClick={() => setRawSnapshotJson(SAMPLE_SNAPSHOT_JSON)}
                className="rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130]"
              >
                Insert Example
              </button>
            </div>
          </div>

          <textarea
            value={rawSnapshotJson}
            onChange={(e) => setRawSnapshotJson(e.target.value)}
            rows={7}
            placeholder='{"aggregateId":"order_101","capturedAt":"2026-01-01T12:00:00.000Z","sequence":8,"state":{"status":"submitted"}}'
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0b0e14] p-3 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          />

          {parseErrors.length > 0 && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-700 dark:text-rose-300">
              {parseErrors.join(' · ')}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded border border-slate-200 dark:border-[#252c3b] px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded bg-blue-600 hover:bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white"
            >
              Validate &amp; Save Snapshot
            </button>
          </div>
        </form>
      )}

      {/* Main Split: Snapshot List + Comparison Result */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Saved Snapshots List */}
        <section className="lg:col-span-4 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-[#1f2430] px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Saved Snapshots ({visibleSnapshots.length})
          </div>
          {visibleSnapshots.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
              No saved snapshots match this filter. Click <span className="font-medium">Import Snapshot</span> to add one.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-[#1b202c]">
              {visibleSnapshots.map((snap) => {
                const isSelected = activeSnapshot?.id === snap.id;
                return (
                  <div
                    key={snap.id}
                    className={`flex items-start justify-between gap-2 px-4 py-3 transition-colors ${
                      isSelected
                        ? 'bg-blue-500/12 dark:bg-blue-500/18'
                        : 'hover:bg-slate-50 dark:hover:bg-[#151a25]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSnapshotId(snap.id)}
                      className="flex-1 text-left min-w-0 space-y-1"
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-[#e6edf3] truncate">
                        {snap.label || `${snap.aggregateId} @ seq #${snap.sequence}`}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {snap.aggregateId} · seq #{snap.sequence}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-500">
                        Captured: {snap.capturedAt}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteSnapshot(snap.id)}
                      className="rounded p-1 text-slate-400 hover:text-rose-500 transition-colors shrink-0"
                      aria-label={`Delete snapshot ${snap.id}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Comparison Diagnostics & Diff */}
        <section className="lg:col-span-8 space-y-4">
          {!comparison ? (
            <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Select a saved snapshot on the left to compare it against the replayed aggregate state.
            </div>
          ) : (
            <>
              {/* Status Banner & Summary Metrics */}
              <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[#1f2430] pb-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
                      {comparison.snapshot.label || comparison.snapshot.aggregateId}
                    </div>
                    <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      Snapshot seq #{comparison.snapshot.sequence} vs Replayed seq #
                      {comparison.replayedSequence ?? 'none'} · Captured{' '}
                      {comparison.snapshot.capturedAt}
                    </div>
                  </div>
                  {comparison.diff.isIdentical && !comparison.sequenceMismatch ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Exact Match
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="h-4 w-4" />
                      {comparison.sequenceMismatch ? 'Sequence Mismatch & Drift' : 'State Drift Detected'}
                    </span>
                  )}
                </div>

                {comparison.sequenceMismatch && (
                  <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                    Sequence mismatch: snapshot claims sequence #{comparison.snapshot.sequence}, but event replay reached sequence #
                    {comparison.replayedSequence ?? 'none'} for aggregate &quot;
                    {comparison.snapshot.aggregateId}&quot;.
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded border border-slate-200 dark:border-[#232836] bg-slate-50/70 dark:bg-[#0d1017] p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Matching Fields
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {comparison.matchingFields.length}
                    </div>
                  </div>
                  <div className="rounded border border-slate-200 dark:border-[#232836] bg-slate-50/70 dark:bg-[#0d1017] p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Missing in Snapshot
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                      {comparison.missingFields.length}
                    </div>
                  </div>
                  <div className="rounded border border-slate-200 dark:border-[#232836] bg-slate-50/70 dark:bg-[#0d1017] p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Extra in Snapshot
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                      {comparison.extraFields.length}
                    </div>
                  </div>
                  <div className="rounded border border-slate-200 dark:border-[#232836] bg-slate-50/70 dark:bg-[#0d1017] p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Different Values
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                      {comparison.differentValues.length}
                    </div>
                  </div>
                </div>

                {comparison.snapshot.metadata && (
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    Snapshot Metadata: {JSON.stringify(comparison.snapshot.metadata)}
                  </div>
                )}
              </div>

              {/* Detailed Discrepancies Table */}
              {!comparison.diff.isIdentical && (
                <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
                  <div className="border-b border-slate-200 dark:border-[#1f2430] px-4 py-2.5 text-xs font-semibold text-slate-900 dark:text-[#f0f6fc]">
                    Discrepancies ({comparison.diff.entries.length})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="px-4 py-2 font-medium">Path</th>
                          <th className="px-3 py-2 font-medium">Classification</th>
                          <th className="px-3 py-2 font-medium">Replayed Value</th>
                          <th className="px-4 py-2 font-medium">Snapshot Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-[#1b202c] font-mono">
                        {comparison.diff.entries.map((entry) => (
                          <tr key={`${entry.path}_${entry.changeType}`}>
                            <td className="px-4 py-2 font-medium text-slate-900 dark:text-[#e6edf3]">
                              {entry.path}
                            </td>
                            <td className="px-3 py-2 font-sans">
                              <span
                                className={
                                  entry.changeType === 'removed'
                                    ? 'text-rose-600 dark:text-rose-400 font-medium'
                                    : 'text-amber-600 dark:text-amber-400 font-medium'
                                }
                              >
                                {entry.changeType === 'removed'
                                  ? 'Missing in snapshot'
                                  : entry.changeType === 'added'
                                  ? 'Extra in snapshot'
                                  : 'Different value'}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-400 max-w-xs truncate">
                              {entry.oldValue !== undefined ? JSON.stringify(entry.oldValue) : '—'}
                            </td>
                            <td className="px-4 py-2 text-slate-800 dark:text-slate-200 max-w-xs truncate">
                              {entry.newValue !== undefined ? JSON.stringify(entry.newValue) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Side-by-side JSON Comparison */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300 font-mono">
                    Replayed State @ seq #{comparison.replayedSequence ?? 'none'}
                  </div>
                  <JsonTreeView
                    data={comparison.replayedState}
                    diffHighlights={diffHighlightMap}
                    emptyLabel="Replay produced null state."
                    maxHeightClass="max-h-[380px]"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300 font-mono">
                    Saved Snapshot State @ seq #{comparison.snapshot.sequence}
                  </div>
                  <JsonTreeView
                    data={comparison.snapshot.state}
                    diffHighlights={diffHighlightMap}
                    maxHeightClass="max-h-[380px]"
                  />
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
};
