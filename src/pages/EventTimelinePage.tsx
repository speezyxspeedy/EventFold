import {
  AlertTriangle,
  Play,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { JsonTreeView } from '../components/JsonTreeView';
import { useActiveProject, useAggregateIndex } from '../hooks/useActiveProject';
import { detectOrderingConflicts, orderEvents } from '../modules/events/indexing';
import { useAppStore } from '../stores/useAppStore';
import type { OrderingStrategy, StoredEventRecord } from '../types';

export const EventTimelinePage: React.FC = () => {
  const project = useActiveProject();
  const selectedAggregateId = useAppStore((s) => s.selectedAggregateId);
  const setSelectedAggregateId = useAppStore((s) => s.setSelectedAggregateId);
  const timelineOrdering = useAppStore((s) => s.timelineOrdering);
  const setTimelineOrdering = useAppStore((s) => s.setTimelineOrdering);
  const selectedEventRecordKey = useAppStore((s) => s.selectedEventRecordKey);
  const setSelectedEventRecordKey = useAppStore((s) => s.setSelectedEventRecordKey);
  const jumpToEvent = useAppStore((s) => s.jumpToEvent);
  const setReplayRange = useAppStore((s) => s.setReplayRange);

  const index = useAggregateIndex(project?.events ?? []);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEventTypes, setSelectedEventTypes] = useState<Set<string>>(new Set());
  const [zoomLevel, setZoomLevel] = useState<1 | 2 | 3>(2);

  const activeAggregateId =
    selectedAggregateId && index.byAggregate.has(selectedAggregateId)
      ? selectedAggregateId
      : index.summaries[0]?.aggregateId ?? '';

  const aggregateEvents = useMemo(
    () => (activeAggregateId ? index.byAggregate.get(activeAggregateId) ?? [] : []),
    [activeAggregateId, index]
  );

  const orderingConflicts = useMemo(
    () => detectOrderingConflicts(aggregateEvents),
    [aggregateEvents]
  );

  const orderedEvents = useMemo(
    () => orderEvents(aggregateEvents, timelineOrdering),
    [aggregateEvents, timelineOrdering]
  );

  const availableEventTypes = useMemo(() => {
    const s = new Set<string>();
    aggregateEvents.forEach((e) => {
      if (e.normalized.eventType) s.add(e.normalized.eventType);
    });
    return Array.from(s).sort();
  }, [aggregateEvents]);

  const anomalyByRecordKey = useMemo(() => {
    const map = new Map<string, number>();
    if (!project) return map;
    for (const a of project.anomalies) {
      if (a.aggregateId !== activeAggregateId) continue;
      if (a.recordKey) {
        map.set(a.recordKey, (map.get(a.recordKey) ?? 0) + 1);
      }
    }
    return map;
  }, [project, activeAggregateId]);

  const filteredTimeline = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orderedEvents.filter((rec) => {
      if (selectedEventTypes.size > 0 && !selectedEventTypes.has(rec.normalized.eventType)) {
        return false;
      }
      if (!q) return true;
      const hay = `${rec.normalized.eventId} ${rec.normalized.eventType} ${rec.normalized.sequence} ${rec.normalized.timestamp} ${JSON.stringify(rec.normalized.payload)}`.toLowerCase();
      return hay.includes(q);
    });
  }, [orderedEvents, selectedEventTypes, searchQuery]);

  const focusedEvent: StoredEventRecord | null = useMemo(() => {
    if (selectedEventRecordKey) {
      const found = filteredTimeline.find((e) => e.recordKey === selectedEventRecordKey);
      if (found) return found;
    }
    return filteredTimeline[0] ?? null;
  }, [filteredTimeline, selectedEventRecordKey]);

  const toggleTypeFilter = (type: string) => {
    setSelectedEventTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  if (!project || index.summaries.length === 0) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        No aggregates available. Import an event stream to visualize timelines.
      </div>
    );
  }

  const cardWidthClass =
    zoomLevel === 1 ? 'min-w-[180px] w-[180px]' : zoomLevel === 2 ? 'min-w-[235px] w-[235px]' : 'min-w-[300px] w-[300px]';

  return (
    <div className="max-w-[1600px] mx-auto space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Event Timeline
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Inspect chronological sequence ordering, detect clock skew, and jump directly to Replay Studio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={activeAggregateId}
            onChange={(e) => {
              setSelectedAggregateId(e.target.value);
              setSelectedEventTypes(new Set());
            }}
            aria-label="Select aggregate for timeline"
            className="rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-mono font-medium text-slate-900 dark:text-[#e6edf3]"
          >
            {index.summaries.slice(0, 500).map((s) => (
              <option key={s.aggregateId} value={s.aggregateId}>
                {s.aggregateId} ({s.eventCount} events)
              </option>
            ))}
          </select>

          {/* Ordering Strategy Segmented Control */}
          <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-100 dark:bg-[#0d1017] p-0.5 text-xs">
            {(
              [
                { id: 'sequence', label: 'Sequence order' },
                { id: 'timestamp', label: 'Timestamp order' },
                { id: 'import', label: 'Import order' },
              ] as Array<{ id: OrderingStrategy; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimelineOrdering(opt.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  timelineOrdering === opt.id
                    ? 'bg-white dark:bg-[#1d2433] text-slate-900 dark:text-[#f0f6fc] shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822]">
            <button
              type="button"
              disabled={zoomLevel <= 1}
              onClick={() => setZoomLevel((z) => Math.max(1, z - 1) as 1 | 2 | 3)}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1d2433] disabled:opacity-35"
              aria-label="Zoom out timeline"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="px-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {zoomLevel === 1 ? '75%' : zoomLevel === 2 ? '100%' : '130%'}
            </span>
            <button
              type="button"
              disabled={zoomLevel >= 3}
              onClick={() => setZoomLevel((z) => Math.min(3, z + 1) as 1 | 2 | 3)}
              className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1d2433] disabled:opacity-35"
              aria-label="Zoom in timeline"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Explicit Ordering Conflict Warning */}
      {orderingConflicts.length > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Ordering Conflict Detected ({orderingConflicts.length}) — Sequence order and timestamp order disagree for {activeAggregateId}.
            </span>
          </div>
          <ul className="space-y-1 pl-6 text-xs text-amber-800/90 dark:text-amber-200/90 list-disc">
            {orderingConflicts.map((c, idx) => (
              <li key={idx}>{c.description}</li>
            ))}
          </ul>
          <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80 pl-6">
            Events are never silently reordered. Switch between Sequence, Timestamp, and Import ordering above to compare stream positions.
          </p>
        </div>
      )}

      {/* Timeline Search & Event Type Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-3">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search events in timeline..."
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setSelectedEventTypes(new Set())}
            className={`rounded border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              selectedEventTypes.size === 0
                ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-[#252c3b] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            All ({aggregateEvents.length})
          </button>
          {availableEventTypes.map((type) => {
            const active = selectedEventTypes.has(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => toggleTypeFilter(type)}
                className={`rounded border px-2.5 py-1 text-[11px] font-mono transition-colors whitespace-nowrap ${
                  active
                    ? 'border-blue-500/50 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-[#252c3b] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {type}
              </button>
            );
          })}
        </div>
      </div>

      {/* Horizontal Scrollable Visual Sequence Track */}
      <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4">
        <div className="flex items-center justify-between mb-3 text-xs text-slate-500 dark:text-slate-400 font-mono">
          <span>
            {activeAggregateId} · {filteredTimeline.length} displayed · Strategy: {timelineOrdering}
          </span>
          <span>Tie-breaker: eventId → importIndex</span>
        </div>

        {filteredTimeline.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
            No events match the active timeline filters.
          </div>
        ) : (
          <div className="overflow-x-auto pb-3">
            <div className="relative flex items-stretch gap-3 min-w-max py-2">
              {filteredTimeline.map((rec, idx) => {
                const isSelected = focusedEvent?.recordKey === rec.recordKey;
                const anomalyCount = anomalyByRecordKey.get(rec.recordKey) ?? 0;
                const hasConflict = orderingConflicts.some(
                  (c) =>
                    c.eventBId === rec.normalized.eventId &&
                    c.eventBSequence === rec.normalized.sequence
                );
                const isAnomalous = !rec.isValid || anomalyCount > 0 || hasConflict;

                return (
                  <React.Fragment key={rec.recordKey}>
                    <button
                      type="button"
                      onClick={() => setSelectedEventRecordKey(rec.recordKey)}
                      className={`${cardWidthClass} shrink-0 text-left rounded-md border p-3 transition-colors space-y-2 ${
                        isSelected
                          ? 'border-blue-500 bg-blue-500/10 dark:bg-blue-500/15'
                          : isAnomalous
                          ? 'border-rose-500/50 bg-rose-500/5 hover:border-rose-500'
                          : 'border-slate-200 dark:border-[#232836] bg-slate-50/70 dark:bg-[#0d1017] hover:border-slate-300 dark:hover:border-[#323a4d]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="font-semibold text-slate-900 dark:text-[#f0f6fc] tabular-nums">
                          seq #{rec.normalized.sequence}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          row #{rec.importIndex + 1}
                        </span>
                      </div>

                      <div className="text-xs font-semibold font-mono text-slate-900 dark:text-[#e6edf3] truncate">
                        {rec.normalized.eventType || '(missing type)'}
                      </div>

                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {rec.normalized.eventId || '(missing id)'}
                      </div>

                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-500 truncate">
                        {rec.normalized.timestamp || '(invalid timestamp)'}
                      </div>

                      {isAnomalous && (
                        <div className="pt-1 border-t border-rose-500/20 flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {hasConflict
                              ? 'Ordering conflict'
                              : anomalyCount > 0
                              ? `${anomalyCount} anomaly issue${anomalyCount === 1 ? '' : 's'}`
                              : 'Validation issue'}
                          </span>
                        </div>
                      )}
                    </button>

                    {idx < filteredTimeline.length - 1 && (
                      <div className="flex items-center text-slate-300 dark:text-slate-700 font-mono text-xs select-none">
                        →
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Selected Event Detail Drawer */}
      {focusedEvent && (
        <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#1f2430] pb-3">
            <div>
              <h2 className="text-sm font-semibold font-mono text-slate-900 dark:text-[#f0f6fc]">
                {focusedEvent.normalized.eventType} · seq #{focusedEvent.normalized.sequence}
              </h2>
              <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {focusedEvent.normalized.eventId} · {focusedEvent.normalized.timestamp} · schema v
                {focusedEvent.normalized.schemaVersion}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplayRange(undefined, focusedEvent.normalized.sequence);
                jumpToEvent('replay', activeAggregateId, focusedEvent.recordKey);
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              Replay up to seq #{focusedEvent.normalized.sequence}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">Payload</div>
              <JsonTreeView
                data={focusedEvent.normalized.payload}
                defaultExpandDepth={4}
                maxHeightClass="max-h-72"
              />
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Metadata &amp; Envelope
              </div>
              <JsonTreeView
                data={{
                  eventId: focusedEvent.normalized.eventId,
                  aggregateId: focusedEvent.normalized.aggregateId,
                  aggregateType: focusedEvent.normalized.aggregateType,
                  sequence: focusedEvent.normalized.sequence,
                  importRow: focusedEvent.importIndex + 1,
                  schemaVersion: focusedEvent.normalized.schemaVersion,
                  metadata: focusedEvent.normalized.metadata ?? null,
                }}
                defaultExpandDepth={3}
                maxHeightClass="max-h-72"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
