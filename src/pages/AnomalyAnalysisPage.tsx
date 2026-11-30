import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useActiveProject } from '../hooks/useActiveProject';
import {
  exportAnomaliesAsCsv,
  exportAnomaliesAsJson,
  triggerFileDownload,
} from '../modules/exporters/exporter';
import { useAppStore } from '../stores/useAppStore';
import type { AnomalyCategory, AnomalySeverity } from '../types';

const SEVERITIES: AnomalySeverity[] = [
  'Critical',
  'High',
  'Medium',
  'Low',
  'Informational',
];

export const AnomalyAnalysisPage: React.FC = () => {
  const project = useActiveProject();
  const runAnomalyScan = useAppStore((s) => s.runAnomalyScan);
  const toggleAnomalyReviewed = useAppStore((s) => s.toggleAnomalyReviewed);
  const jumpToEvent = useAppStore((s) => s.jumpToEvent);
  const workerProgress = useAppStore((s) => s.workerProgress);

  const [severityFilter, setSeverityFilter] = useState<AnomalySeverity | ''>('');
  const [categoryFilter, setCategoryFilter] = useState<AnomalyCategory | ''>('');
  const [reviewFilter, setReviewFilter] = useState<'all' | 'open' | 'reviewed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const reviewedSet = useMemo(
    () => new Set(project?.reviewedAnomalyIds ?? []),
    [project]
  );

  const categoriesPresent = useMemo(() => {
    if (!project) return [];
    const s = new Set<AnomalyCategory>();
    project.anomalies.forEach((a) => s.add(a.category));
    return Array.from(s).sort();
  }, [project]);

  const filteredAnomalies = useMemo(() => {
    if (!project) return [];
    const q = searchQuery.trim().toLowerCase();
    return project.anomalies.filter((a) => {
      const isRev = reviewedSet.has(a.id);
      if (severityFilter && a.severity !== severityFilter) return false;
      if (categoryFilter && a.category !== categoryFilter) return false;
      if (reviewFilter === 'open' && isRev) return false;
      if (reviewFilter === 'reviewed' && !isRev) return false;
      if (q) {
        const hay =
          `${a.id} ${a.category} ${a.aggregateId} ${a.eventId} ${a.description} ${a.suggestedResolution}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [project, reviewedSet, severityFilter, categoryFilter, reviewFilter, searchQuery]);

  const severityCounts = useMemo(() => {
    const counts: Record<AnomalySeverity, number> = {
      Critical: 0,
      High: 0,
      Medium: 0,
      Low: 0,
      Informational: 0,
    };
    project?.anomalies.forEach((a) => {
      counts[a.severity] = (counts[a.severity] ?? 0) + 1;
    });
    return counts;
  }, [project]);

  if (!project) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        Select or import a project to run anomaly analysis.
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Anomaly Analysis
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Deterministic structural, temporal, schema, referential, and state-transition integrity checks backed by actual stream data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(workerProgress)}
            onClick={() => void runAnomalyScan()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Run Full Scan
          </button>
          <button
            type="button"
            onClick={() =>
              triggerFileDownload(
                exportAnomaliesAsJson(filteredAnomalies, reviewedSet),
                `${project.name.toLowerCase().replace(/\s+/g, '-')}-anomalies.json`,
                'application/json'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          <button
            type="button"
            onClick={() =>
              triggerFileDownload(
                exportAnomaliesAsCsv(filteredAnomalies, reviewedSet),
                `${project.name.toLowerCase().replace(/\s+/g, '-')}-anomalies.csv`,
                'text/csv'
              )
            }
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Severity Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {SEVERITIES.map((sev) => {
          const active = severityFilter === sev;
          return (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(active ? '' : sev)}
              className={`rounded-md border p-3 text-left transition-colors ${
                active
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] hover:border-slate-300 dark:hover:border-[#2f374a]'
              }`}
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">{sev}</div>
              <div
                className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                  severityCounts[sev] > 0 && (sev === 'Critical' || sev === 'High')
                    ? 'text-rose-600 dark:text-rose-400'
                    : severityCounts[sev] > 0 && sev === 'Medium'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-[#f0f6fc]'
                }`}
              >
                {severityCounts[sev]}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search aggregate, event ID, description..."
            className="w-full rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as AnomalyCategory | '')}
          aria-label="Filter anomalies by category"
          className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
        >
          <option value="">All categories ({categoriesPresent.length})</option>
          {categoriesPresent.map((cat) => (
            <option key={cat} value={cat}>
              {cat.replace(/_/g, ' ')}
            </option>
          ))}
        </select>

        <div className="inline-flex items-center rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] p-0.5 text-xs">
          {(['all', 'open', 'reviewed'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setReviewFilter(status)}
              className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                reviewFilter === status
                  ? 'bg-white dark:bg-[#1e2536] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Anomaly Table */}
      <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
        {filteredAnomalies.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CheckCircle2 className="h-6 w-6 text-emerald-500 mx-auto" />
            <div className="text-sm font-medium text-slate-900 dark:text-[#f0f6fc]">
              {project.anomalies.length === 0
                ? 'Stream Integrity Verified — Zero Anomalies'
                : 'No anomalies match your current filters'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {project.anomalies.length === 0
                ? 'All identifiers, sequence monotonicity, timestamps, schemas, payloads, and domain transitions passed validation.'
                : 'Clear severity, category, or review filters to inspect other findings.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#1b202c]">
            {filteredAnomalies.map((anm) => {
              const isReviewed = reviewedSet.has(anm.id);
              return (
                <div
                  key={anm.id}
                  className={`p-4 transition-colors space-y-2 ${
                    isReviewed
                      ? 'bg-slate-50/50 dark:bg-[#0d1017]/60 opacity-75'
                      : 'hover:bg-slate-50/80 dark:hover:bg-[#151a25]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          anm.severity === 'Critical' || anm.severity === 'High'
                            ? 'text-rose-600 dark:text-rose-400'
                            : anm.severity === 'Medium'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        {anm.severity}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono font-medium text-slate-900 dark:text-[#e6edf3]">
                        {anm.category}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono text-slate-600 dark:text-slate-400">
                        {anm.aggregateId}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {anm.eventId}
                        {anm.sequence !== null ? ` (seq #${anm.sequence})` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-xs shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          jumpToEvent('explorer', anm.aggregateId, anm.recordKey ?? null)
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 whitespace-nowrap"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Inspect Event
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          jumpToEvent('timeline', anm.aggregateId, anm.recordKey ?? null)
                        }
                        className="rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230] whitespace-nowrap"
                      >
                        Timeline
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleAnomalyReviewed(anm.id)}
                        className={`rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                          isReviewed
                            ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                            : 'border-slate-200 dark:border-[#252c3b] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230]'
                        }`}
                      >
                        {isReviewed ? 'Reviewed' : 'Mark Reviewed'}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-800 dark:text-slate-200">
                    {anm.description}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Suggested resolution: {anm.suggestedResolution}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
