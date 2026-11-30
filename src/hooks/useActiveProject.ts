import { useMemo } from 'react';
import { buildAggregateIndex } from '../modules/events/indexing';
import { useAppStore } from '../stores/useAppStore';
import type { AggregateIndex, EventFoldProject, ExplorerFilters, StoredEventRecord } from '../types';
import { isValidIsoTimestamp } from '../utils/hash';

export function useActiveProject(): EventFoldProject | null {
  const projects = useAppStore((s) => s.projects);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  return useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId]
  );
}

export function useAggregateIndex(events: readonly StoredEventRecord[]): AggregateIndex {
  return useMemo(() => buildAggregateIndex(events), [events]);
}

export function filterAndSortEvents(
  events: readonly StoredEventRecord[],
  filters: ExplorerFilters
): StoredEventRecord[] {
  const searchLower = filters.search.trim().toLowerCase();
  const fromMs = filters.dateFrom ? Date.parse(filters.dateFrom) : Number.NaN;
  const toMs = filters.dateTo ? Date.parse(filters.dateTo) : Number.NaN;
  const schemaVerFilter = filters.schemaVersion ? Number(filters.schemaVersion) : null;

  const filtered: StoredEventRecord[] = [];

  for (let i = 0; i < events.length; i++) {
    const rec = events[i];
    const e = rec.normalized;

    if (filters.aggregateId && e.aggregateId !== filters.aggregateId) continue;
    if (filters.eventType && e.eventType !== filters.eventType) continue;
    if (filters.aggregateType && e.aggregateType !== filters.aggregateType) continue;
    if (schemaVerFilter !== null && e.schemaVersion !== schemaVerFilter) continue;
    if (filters.validity === 'valid' && !rec.isValid) continue;
    if (filters.validity === 'invalid' && rec.isValid) continue;

    if (!Number.isNaN(fromMs) || !Number.isNaN(toMs)) {
      if (!isValidIsoTimestamp(e.timestamp)) continue;
      const tsMs = Date.parse(e.timestamp);
      if (!Number.isNaN(fromMs) && tsMs < fromMs) continue;
      if (!Number.isNaN(toMs) && tsMs > toMs) continue;
    }

    if (searchLower) {
      const hay =
        `${e.eventId} ${e.aggregateId} ${e.aggregateType} ${e.eventType} ${e.timestamp}`.toLowerCase();
      if (!hay.includes(searchLower)) {
        const payloadStr = JSON.stringify(e.payload ?? {}).toLowerCase();
        if (!payloadStr.includes(searchLower)) continue;
      }
    }

    filtered.push(rec);
  }

  const dir = filters.sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    let cmp = 0;
    if (filters.sortBy === 'sequence') {
      cmp = a.normalized.sequence - b.normalized.sequence;
      if (cmp === 0) cmp = a.normalized.aggregateId.localeCompare(b.normalized.aggregateId);
    } else if (filters.sortBy === 'timestamp') {
      const ta = isValidIsoTimestamp(a.normalized.timestamp)
        ? Date.parse(a.normalized.timestamp)
        : Number.POSITIVE_INFINITY;
      const tb = isValidIsoTimestamp(b.normalized.timestamp)
        ? Date.parse(b.normalized.timestamp)
        : Number.POSITIVE_INFINITY;
      cmp = ta - tb;
    } else {
      cmp = a.importIndex - b.importIndex;
    }
    if (cmp === 0) {
      cmp = (a.normalized.eventId || '').localeCompare(b.normalized.eventId || '');
    }
    if (cmp === 0) {
      cmp = a.importIndex - b.importIndex;
    }
    return cmp * dir;
  });

  return filtered;
}

export function useFilteredEvents(): StoredEventRecord[] {
  const project = useActiveProject();
  const filters = useAppStore((s) => s.explorerFilters);
  return useMemo(
    () => (project ? filterAndSortEvents(project.events, filters) : []),
    [project, filters]
  );
}
