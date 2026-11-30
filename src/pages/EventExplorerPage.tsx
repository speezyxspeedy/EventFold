import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  Download,
  GitCommitHorizontal,
  Play,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { JsonTreeView } from '../components/JsonTreeView';
import {
  useActiveProject,
  useAggregateIndex,
  useFilteredEvents,
} from '../hooks/useActiveProject';
import { orderEvents } from '../modules/events/indexing';
import {
  exportEventsAsCsv,
  exportEventsAsJson,
  triggerFileDownload,
} from '../modules/exporters/exporter';
import { useAppStore } from '../stores/useAppStore';

type ColumnKey =
  | 'eventId'
  | 'aggregateId'
  | 'aggregateType'
  | 'eventType'
  | 'sequence'
  | 'timestamp'
  | 'schemaVersion'
  | 'status';

const ALL_COLUMNS: Array<{ key: ColumnKey; label: string }> = [
  { key: 'eventId', label: 'Event ID' },
  { key: 'aggregateId', label: 'Aggregate' },
  { key: 'aggregateType', label: 'Agg. Type' },
  { key: 'eventType', label: 'Event Type' },
  { key: 'sequence', label: 'Sequence' },
  { key: 'timestamp', label: 'Timestamp' },
  { key: 'schemaVersion', label: 'Schema' },
  { key: 'status', label: 'Validation' },
];

export const EventExplorerPage: React.FC = () => {
  const project = useActiveProject();
  const filters = useAppStore((s) => s.explorerFilters);
  const setExplorerFilters = useAppStore((s) => s.setExplorerFilters);
  const resetExplorerFilters = useAppStore((s) => s.resetExplorerFilters);
  const selectedEventRecordKey = useAppStore((s) => s.selectedEventRecordKey);
  const setSelectedEventRecordKey = useAppStore((s) => s.setSelectedEventRecordKey);
  const jumpToEvent = useAppStore((s) => s.jumpToEvent);
  const notify = useAppStore((s) => s.notify);

  const index = useAggregateIndex(project?.events ?? []);
  const filteredEvents = useFilteredEvents();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [visibleColumns, setVisibleColumns] = useState<Record<ColumnKey, boolean>>({
    eventId: true,
    aggregateId: true,
    aggregateType: false,
    eventType: true,
    sequence: true,
    timestamp: true,
    schemaVersion: true,
    status: true,
  });
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'normalized' | 'raw' | 'payload' | 'metadata'>(
    'normalized'
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredEvents.slice(start, start + pageSize);
  }, [filteredEvents, safePage, pageSize]);

  const inspectedRecord = useMemo(() => {
    if (!project) return null;
    if (selectedEventRecordKey) {
      return (
        project.events.find((e) => e.recordKey === selectedEventRecordKey) ??
        filteredEvents[0] ??
        null
      );
    }
    return filteredEvents[0] ?? null;
  }, [project, selectedEventRecordKey, filteredEvents]);

  // Previous & next events within the same aggregate stream (ordered deterministically by sequence)
  const aggregateNeighbors = useMemo(() => {
    if (!inspectedRecord) return { prev: null, next: null, position: 0, total: 0 };
    const aggList = index.byAggregate.get(inspectedRecord.normalized.aggregateId) ?? [];
    const ordered = orderEvents(aggList, 'sequence');
    const idx = ordered.findIndex((r) => r.recordKey === inspectedRecord.recordKey);
    return {
      prev: idx > 0 ? ordered[idx - 1] : null,
      next: idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : null,
      position: idx + 1,
      total: ordered.length,
    };
  }, [inspectedRecord, index]);

  const toggleSort = (col: 'timestamp' | 'sequence') => {
    if (filters.sortBy === col) {
      setExplorerFilters({ sortDir: filters.sortDir === 'asc' ? 'desc' : 'asc' });
    } else {
      setExplorerFilters({ sortBy: col, sortDir: 'asc' });
    }
    setPage(1);
  };

  const toggleRowSelection = (recordKey: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(recordKey)) next.delete(recordKey);
      else next.add(recordKey);
      return next;
    });
  };

  const toggleSelectAllOnPage = () => {
    const allSelected = pageRows.length > 0 && pageRows.every((r) => selectedKeys.has(r.recordKey));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        pageRows.forEach((r) => next.delete(r.recordKey));
      } else {
        pageRows.forEach((r) => next.add(r.recordKey));
      }
      return next;
    });
  };

  const handleCopyEventJson = async (recordKey: string, data: unknown) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopiedKey(recordKey);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      notify('warning', 'Clipboard access is unavailable in this browser context.');
    }
  };

  const handleExportFiltered = (format: 'json' | 'csv') => {
    const targetRecords =
      selectedKeys.size > 0
        ? filteredEvents.filter((r) => selectedKeys.has(r.recordKey))
        : filteredEvents;
    if (targetRecords.length === 0) {
      notify('warning', 'No events match the current filter to export.');
      return;
    }
    const baseName = `${(project?.name || 'events').toLowerCase().replace(/\s+/g, '-')}-filtered`;
    if (format === 'json') {
      triggerFileDownload(exportEventsAsJson(targetRecords), `${baseName}.json`, 'application/json');
    } else {
      triggerFileDownload(exportEventsAsCsv(targetRecords), `${baseName}.csv`, 'text/csv');
    }
  };

  if (!project) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        Select or import a project to explore events.
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto space-y-4">
      {/* Page Title & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Event Explorer
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Showing {filteredEvents.length.toLocaleString()} of{' '}
            {project.events.length.toLocaleString()} events
            {selectedKeys.size > 0 ? ` · ${selectedKeys.size} selected` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              type="button"
              onClick={() => setColumnMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
            >
              <Columns3 className="h-3.5 w-3.5" />
              Columns
            </button>
            {columnMenuOpen && (
              <div className="absolute right-0 mt-1 z-20 w-44 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] p-2 shadow-lg space-y-1">
                {ALL_COLUMNS.map((col) => (
                  <label
                    key={col.key}
                    className="flex items-center gap-2 rounded px-2 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1d2433] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={visibleColumns[col.key]}
                      onChange={() =>
                        setVisibleColumns((prev) => ({
                          ...prev,
                          [col.key]: !prev[col.key],
                        }))
                      }
                      className="accent-blue-600"
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => handleExportFiltered('json')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() => handleExportFiltered('csv')}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-3 space-y-2.5">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="lg:col-span-2 relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => {
                setExplorerFilters({ search: e.target.value });
                setPage(1);
              }}
              placeholder="Search event ID, aggregate, type, or payload..."
              className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <select
            value={filters.aggregateId}
            onChange={(e) => {
              setExplorerFilters({ aggregateId: e.target.value });
              setPage(1);
            }}
            aria-label="Filter by aggregate ID"
            className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="">All aggregates ({index.summaries.length})</option>
            {index.summaries.slice(0, 500).map((s) => (
              <option key={s.aggregateId} value={s.aggregateId}>
                {s.aggregateId} ({s.eventCount})
              </option>
            ))}
          </select>

          <select
            value={filters.eventType}
            onChange={(e) => {
              setExplorerFilters({ eventType: e.target.value });
              setPage(1);
            }}
            aria-label="Filter by event type"
            className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="">All event types</option>
            {index.eventTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={filters.aggregateType}
            onChange={(e) => {
              setExplorerFilters({ aggregateType: e.target.value });
              setPage(1);
            }}
            aria-label="Filter by aggregate type"
            className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="">All aggregate types</option>
            {index.aggregateTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={filters.schemaVersion}
            onChange={(e) => {
              setExplorerFilters({ schemaVersion: e.target.value });
              setPage(1);
            }}
            aria-label="Filter by schema version"
            className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
          >
            <option value="">All schema versions</option>
            {index.schemaVersions.map((v) => (
              <option key={v} value={String(v)}>
                Schema v{v}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
              <span>From</span>
              <input
                type="datetime-local"
                value={filters.dateFrom}
                onChange={(e) => {
                  setExplorerFilters({ dateFrom: e.target.value });
                  setPage(1);
                }}
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2 py-1 text-xs font-mono text-slate-800 dark:text-slate-200"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
              <span>To</span>
              <input
                type="datetime-local"
                value={filters.dateTo}
                onChange={(e) => {
                  setExplorerFilters({ dateTo: e.target.value });
                  setPage(1);
                }}
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2 py-1 text-xs font-mono text-slate-800 dark:text-slate-200"
              />
            </label>
            <div className="inline-flex items-center rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] p-0.5">
              {(['all', 'valid', 'invalid'] as const).map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setExplorerFilters({ validity: val });
                    setPage(1);
                  }}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize transition-colors ${
                    filters.validity === val
                      ? 'bg-white dark:bg-[#1e2536] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              resetExplorerFilters();
              setSelectedKeys(new Set());
              setPage(1);
            }}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap"
          >
            <RotateCcw className="h-3 w-3" />
            Reset Filters
          </button>
        </div>
      </div>

      {/* Main Split: Event Table (left) + Event Inspector (right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-7 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="w-8 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all events on current page"
                      checked={
                        pageRows.length > 0 &&
                        pageRows.every((r) => selectedKeys.has(r.recordKey))
                      }
                      onChange={toggleSelectAllOnPage}
                      className="accent-blue-600"
                    />
                  </th>
                  {visibleColumns.eventId && <th className="px-3 py-2.5 font-medium">Event ID</th>}
                  {visibleColumns.aggregateId && (
                    <th className="px-3 py-2.5 font-medium">Aggregate</th>
                  )}
                  {visibleColumns.aggregateType && (
                    <th className="px-3 py-2.5 font-medium">Agg. Type</th>
                  )}
                  {visibleColumns.eventType && (
                    <th className="px-3 py-2.5 font-medium">Event Type</th>
                  )}
                  {visibleColumns.sequence && (
                    <th className="px-3 py-2.5 font-medium text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('sequence')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                      >
                        <span>Seq</span>
                        {filters.sortBy === 'sequence' &&
                          (filters.sortDir === 'asc' ? (
                            <ArrowUp className="h-3 w-3" />
                          ) : (
                            <ArrowDown className="h-3 w-3" />
                          ))}
                      </button>
                    </th>
                  )}
                  {visibleColumns.timestamp && (
                    <th className="px-3 py-2.5 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort('timestamp')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                      >
                        <span>Timestamp</span>
                        {filters.sortBy === 'timestamp' &&
                          (filters.sortDir === 'asc' ? (
                            <ArrowUp className="h-3 w-3" />
                          ) : (
                            <ArrowDown className="h-3 w-3" />
                          ))}
                      </button>
                    </th>
                  )}
                  {visibleColumns.schemaVersion && (
                    <th className="px-3 py-2.5 font-medium text-right">Schema</th>
                  )}
                  {visibleColumns.status && (
                    <th className="px-3 py-2.5 font-medium">Validation</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#1b202c] font-mono">
                {pageRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-10 text-center font-sans text-xs text-slate-500 dark:text-slate-400"
                    >
                      No events match the active search and filter criteria.
                    </td>
                  </tr>
                ) : (
                  pageRows.map((rec) => {
                    const isFocused = inspectedRecord?.recordKey === rec.recordKey;
                    return (
                      <tr
                        key={rec.recordKey}
                        onClick={() => setSelectedEventRecordKey(rec.recordKey)}
                        className={`cursor-pointer transition-colors ${
                          isFocused
                            ? 'bg-blue-500/10 dark:bg-blue-500/15'
                            : 'hover:bg-slate-50 dark:hover:bg-[#151a25]'
                        }`}
                      >
                        <td
                          className="px-3 py-2"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRowSelection(rec.recordKey);
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={selectedKeys.has(rec.recordKey)}
                            onChange={() => {}}
                            aria-label={`Select event ${rec.normalized.eventId || rec.recordKey}`}
                            className="accent-blue-600"
                          />
                        </td>
                        {visibleColumns.eventId && (
                          <td className="px-3 py-2 text-slate-900 dark:text-[#e6edf3] max-w-[130px] truncate">
                            {rec.normalized.eventId || (
                              <span className="text-rose-500">(missing)</span>
                            )}
                          </td>
                        )}
                        {visibleColumns.aggregateId && (
                          <td className="px-3 py-2 text-slate-700 dark:text-slate-300 max-w-[120px] truncate">
                            {rec.normalized.aggregateId || (
                              <span className="text-rose-500">(missing)</span>
                            )}
                          </td>
                        )}
                        {visibleColumns.aggregateType && (
                          <td className="px-3 py-2 font-sans text-slate-600 dark:text-slate-400">
                            {rec.normalized.aggregateType}
                          </td>
                        )}
                        {visibleColumns.eventType && (
                          <td className="px-3 py-2 text-slate-800 dark:text-slate-200 max-w-[165px] truncate">
                            {rec.normalized.eventType || (
                              <span className="text-rose-500">(missing)</span>
                            )}
                          </td>
                        )}
                        {visibleColumns.sequence && (
                          <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {rec.normalized.sequence}
                          </td>
                        )}
                        {visibleColumns.timestamp && (
                          <td className="px-3 py-2 tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {rec.normalized.timestamp || '(missing)'}
                          </td>
                        )}
                        {visibleColumns.schemaVersion && (
                          <td className="px-3 py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            v{rec.normalized.schemaVersion}
                          </td>
                        )}
                        {visibleColumns.status && (
                          <td className="px-3 py-2 font-sans whitespace-nowrap">
                            {rec.isValid ? (
                              <span className="text-emerald-600 dark:text-emerald-400">Valid</span>
                            ) : (
                              <span className="text-rose-600 dark:text-rose-400">
                                Invalid ({rec.validationIssues.length})
                              </span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>
                Page {safePage} / {totalPages}
              </span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Rows per page"
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-2 py-0.5 text-xs text-slate-700 dark:text-slate-300"
              >
                {[25, 50, 100, 250].map((size) => (
                  <option key={size} value={size}>
                    {size} / page
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230] disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Detailed Event Inspector Panel */}
        <aside className="xl:col-span-5 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          {!inspectedRecord ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Select any event row to inspect its normalized schema, original imported record, payload, metadata, and stream neighbors.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-[#1f2430]">
              <div className="px-4 py-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold font-mono text-slate-900 dark:text-[#f0f6fc] truncate">
                    {inspectedRecord.normalized.eventType || '(missing eventType)'}
                  </div>
                  <div className="mt-0.5 text-xs font-mono text-slate-500 dark:text-slate-400">
                    {inspectedRecord.normalized.eventId || '(missing id)'} ·{' '}
                    {inspectedRecord.normalized.aggregateId || '(missing aggregate)'} · seq #
                    {inspectedRecord.normalized.sequence}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyEventJson(
                        inspectedRecord.recordKey,
                        inspectedRecord.normalized
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1b2130]"
                  >
                    {copiedKey === inspectedRecord.recordKey ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedEventRecordKey(null)}
                    className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    aria-label="Clear selected event"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Validation Status */}
              <div className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-[#0d1017]">
                <div className="flex items-center gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Validation:</span>
                  {inspectedRecord.isValid ? (
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      Valid normalized event
                    </span>
                  ) : (
                    <span className="font-medium text-rose-600 dark:text-rose-400">
                      {inspectedRecord.validationIssues.length} validation issue(s)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      jumpToEvent(
                        'timeline',
                        inspectedRecord.normalized.aggregateId,
                        inspectedRecord.recordKey
                      )
                    }
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    <GitCommitHorizontal className="h-3.5 w-3.5" />
                    Timeline
                  </button>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      jumpToEvent(
                        'replay',
                        inspectedRecord.normalized.aggregateId,
                        inspectedRecord.recordKey
                      )
                    }
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Replay
                  </button>
                </div>
              </div>

              {!inspectedRecord.isValid && (
                <div className="px-4 py-2.5 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-300 space-y-1">
                  {inspectedRecord.validationIssues.map((iss, i) => (
                    <div key={i} className="font-mono">
                      [{iss.field}] {iss.message}
                    </div>
                  ))}
                </div>
              )}

              {/* Previous & Next Event in Aggregate */}
              <div className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  disabled={!aggregateNeighbors.prev}
                  onClick={() =>
                    aggregateNeighbors.prev &&
                    setSelectedEventRecordKey(aggregateNeighbors.prev.recordKey)
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1a202e] disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>
                    Prev{' '}
                    {aggregateNeighbors.prev
                      ? `(#${aggregateNeighbors.prev.normalized.sequence})`
                      : ''}
                  </span>
                </button>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {aggregateNeighbors.position} / {aggregateNeighbors.total} in stream
                </span>
                <button
                  type="button"
                  disabled={!aggregateNeighbors.next}
                  onClick={() =>
                    aggregateNeighbors.next &&
                    setSelectedEventRecordKey(aggregateNeighbors.next.recordKey)
                  }
                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1a202e] disabled:opacity-35"
                >
                  <span>
                    Next{' '}
                    {aggregateNeighbors.next
                      ? `(#${aggregateNeighbors.next.normalized.sequence})`
                      : ''}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Layer Tabs */}
              <div className="px-4 pt-3 pb-4 space-y-3">
                <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#0d1017] p-1">
                  {(
                    [
                      { id: 'normalized', label: 'Normalized' },
                      { id: 'raw', label: 'Original Record' },
                      { id: 'payload', label: 'Payload' },
                      { id: 'metadata', label: 'Metadata' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInspectorTab(tab.id)}
                      className={`flex-1 rounded px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        inspectorTab === tab.id
                          ? 'bg-white dark:bg-[#1c2333] text-slate-900 dark:text-[#f0f6fc] shadow-xs'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {inspectorTab === 'normalized' && (
                  <JsonTreeView data={inspectedRecord.normalized} defaultExpandDepth={3} />
                )}
                {inspectorTab === 'raw' && (
                  <JsonTreeView data={inspectedRecord.rawRecord} defaultExpandDepth={3} />
                )}
                {inspectorTab === 'payload' && (
                  <JsonTreeView data={inspectedRecord.normalized.payload} defaultExpandDepth={4} />
                )}
                {inspectorTab === 'metadata' && (
                  <JsonTreeView
                    data={inspectedRecord.normalized.metadata ?? null}
                    emptyLabel="No metadata recorded on this event."
                    defaultExpandDepth={3}
                  />
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
