import { Download, Search } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { JsonTreeView } from '../components/JsonTreeView';
import { useActiveProject, useAggregateIndex } from '../hooks/useActiveProject';
import { computeStateDiff } from '../modules/diff/stateDiff';
import {
  exportStateAsJson,
  exportStateDiffAsJson,
  triggerFileDownload,
} from '../modules/exporters/exporter';
import { replayAggregateStream } from '../modules/replay/engine';
import { useAppStore } from '../stores/useAppStore';
import type { DiffChangeType } from '../types';

export const StateInspectorPage: React.FC = () => {
  const project = useActiveProject();
  const selectedAggregateId = useAppStore((s) => s.selectedAggregateId);
  const setSelectedAggregateId = useAppStore((s) => s.setSelectedAggregateId);
  const replayMode = useAppStore((s) => s.replayMode);
  const setReplayMode = useAppStore((s) => s.setReplayMode);

  const index = useAggregateIndex(project?.events ?? []);

  const activeAggregateId =
    selectedAggregateId && index.byAggregate.has(selectedAggregateId)
      ? selectedAggregateId
      : index.summaries[0]?.aggregateId ?? '';

  const aggregateEvents = useMemo(
    () => (activeAggregateId ? index.byAggregate.get(activeAggregateId) ?? [] : []),
    [activeAggregateId, index]
  );

  const replayResult = useMemo(() => {
    if (!project || !activeAggregateId) return null;
    return replayAggregateStream(activeAggregateId, aggregateEvents, {
      mode: replayMode,
      rules: project.rules,
      orderingStrategy: 'sequence',
      forceFullReplay: true,
    });
  }, [project, activeAggregateId, aggregateEvents, replayMode]);

  const totalSteps = replayResult?.steps.length ?? 0;

  // -1 represents initial state before first event (null)
  const [fromIndex, setFromIndex] = useState<number | null>(null);
  const [toIndex, setToIndex] = useState<number | null>(null);
  const [searchKeys, setSearchKeys] = useState('');

  const resolvedToIdx =
    totalSteps === 0
      ? -1
      : toIndex === null
      ? totalSteps - 1
      : Math.max(-1, Math.min(toIndex, totalSteps - 1));

  const resolvedFromIdx =
    totalSteps === 0
      ? -1
      : fromIndex === null
      ? Math.max(-1, resolvedToIdx - 1)
      : Math.max(-1, Math.min(fromIndex, totalSteps - 1));

  const beforeState =
    resolvedFromIdx >= 0 && replayResult
      ? replayResult.steps[resolvedFromIdx]?.stateAfter ?? null
      : null;

  const afterState =
    resolvedToIdx >= 0 && replayResult
      ? replayResult.steps[resolvedToIdx]?.stateAfter ?? null
      : null;

  const fromSeq =
    resolvedFromIdx >= 0 && replayResult
      ? replayResult.steps[resolvedFromIdx]?.sequence ?? null
      : 0;
  const toSeq =
    resolvedToIdx >= 0 && replayResult
      ? replayResult.steps[resolvedToIdx]?.sequence ?? null
      : 0;

  const diff = useMemo(
    () => computeStateDiff(beforeState, afterState),
    [beforeState, afterState]
  );

  const highlightMap = useMemo(() => {
    const map = new Map<string, DiffChangeType>();
    for (const entry of diff.entries) {
      map.set(entry.path, entry.changeType);
    }
    return map;
  }, [diff]);

  if (!project || index.summaries.length === 0) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        No aggregates available. Import an event stream to inspect state transitions.
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
            State Inspector &amp; Diff Engine
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Search nested state keys and compare exact reconstructed states between any two points in event history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              triggerFileDownload(
                exportStateAsJson(activeAggregateId, toSeq, afterState),
                `${activeAggregateId}-state-seq-${toSeq ?? 0}.json`,
                'application/json'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export Current State
          </button>
          <button
            type="button"
            onClick={() =>
              triggerFileDownload(
                exportStateDiffAsJson(activeAggregateId, fromSeq, toSeq, diff),
                `${activeAggregateId}-diff-${fromSeq ?? 0}-to-${toSeq ?? 0}.json`,
                'application/json'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export Diff JSON
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-3.5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
        <label className="space-y-1 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Aggregate</span>
          <select
            value={activeAggregateId}
            onChange={(e) => {
              setSelectedAggregateId(e.target.value);
              setFromIndex(null);
              setToIndex(null);
            }}
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
          >
            {index.summaries.slice(0, 500).map((s) => (
              <option key={s.aggregateId} value={s.aggregateId}>
                {s.aggregateId}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Reducer Mode</span>
          <select
            value={replayMode}
            onChange={(e) => setReplayMode(e.target.value as 'order' | 'generic')}
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="order">Built-in Order Reducer</option>
            <option value="generic">Generic JSON Rules</option>
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Before State</span>
          <select
            value={resolvedFromIdx}
            onChange={(e) => setFromIndex(Number(e.target.value))}
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
          >
            <option value={-1}>Initial (null)</option>
            {replayResult?.steps.map((s, i) => (
              <option key={`${s.recordKey}_from_${i}`} value={i}>
                #{s.sequence} · {s.eventType}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="text-slate-500 dark:text-slate-400">After State</span>
          <select
            value={resolvedToIdx}
            onChange={(e) => setToIndex(Number(e.target.value))}
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
          >
            <option value={-1}>Initial (null)</option>
            {replayResult?.steps.map((s, i) => (
              <option key={`${s.recordKey}_to_${i}`} value={i}>
                #{s.sequence} · {s.eventType}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs">
          <span className="text-slate-500 dark:text-slate-400">Search State Keys / Values</span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchKeys}
              onChange={(e) => setSearchKeys(e.target.value)}
              placeholder="e.g. status, items, subtotal"
              className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </label>
      </div>

      {/* State Diff Summary & Changed Paths Table */}
      <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[#1f2430] px-4 py-3 text-xs">
          <div className="font-semibold text-slate-900 dark:text-[#f0f6fc]">
            State Diff (seq #{fromSeq ?? 0} → seq #{toSeq ?? 0})
          </div>
          <div className="flex items-center gap-3 font-mono tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400">
              +{diff.addedCount} added
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="text-amber-600 dark:text-amber-400">
              ~{diff.modifiedCount} modified
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="text-rose-600 dark:text-rose-400">
              -{diff.removedCount} removed
            </span>
          </div>
        </div>

        {diff.isIdentical ? (
          <div className="px-4 py-6 text-xs text-slate-500 dark:text-slate-400 text-center">
            No differences detected between the two selected states.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400 sticky top-0">
                <tr>
                  <th className="px-4 py-2 font-medium">Changed Path</th>
                  <th className="px-3 py-2 font-medium">Change Type</th>
                  <th className="px-3 py-2 font-medium">Old Value</th>
                  <th className="px-4 py-2 font-medium">New Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#1b202c] font-mono">
                {diff.entries.map((entry) => (
                  <tr
                    key={`${entry.path}_${entry.changeType}`}
                    className="hover:bg-slate-50 dark:hover:bg-[#151a25]"
                  >
                    <td className="px-4 py-2 text-slate-900 dark:text-[#e6edf3] font-medium">
                      {entry.path}
                    </td>
                    <td className="px-3 py-2 font-sans">
                      <span
                        className={`font-medium capitalize ${
                          entry.changeType === 'added'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : entry.changeType === 'removed'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {entry.changeType}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400 max-w-xs truncate">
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
        )}
      </section>

      {/* Side-by-side Collapsible JSON State Trees */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300 font-mono">
            Before State (seq #{fromSeq ?? 0})
          </div>
          <JsonTreeView
            data={beforeState}
            searchQuery={searchKeys}
            diffHighlights={highlightMap}
            emptyLabel="null (before aggregate creation)"
            defaultExpandDepth={4}
            maxHeightClass="max-h-[480px]"
          />
        </div>
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300 font-mono">
            After State (seq #{toSeq ?? 0})
          </div>
          <JsonTreeView
            data={afterState}
            searchQuery={searchKeys}
            diffHighlights={highlightMap}
            emptyLabel="null (aggregate not initialized)"
            defaultExpandDepth={4}
            maxHeightClass="max-h-[480px]"
          />
        </div>
      </div>
    </div>
  );
};
