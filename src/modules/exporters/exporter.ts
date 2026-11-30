import type {
  Anomaly,
  EventFoldProject,
  NormalizedEvent,
  ProjectBundle,
  RejectedRecord,
  ReplayResult,
  StateDiffResult,
  StoredEventRecord,
} from '../../types';
import { escapeCsvCell } from '../../utils/hash';

export function extractNormalizedEvents(records: readonly StoredEventRecord[]): NormalizedEvent[] {
  return records.map((r) => ({
    eventId: r.normalized.eventId,
    aggregateId: r.normalized.aggregateId,
    aggregateType: r.normalized.aggregateType,
    eventType: r.normalized.eventType,
    sequence: r.normalized.sequence,
    timestamp: r.normalized.timestamp,
    payload: r.normalized.payload,
    ...(r.normalized.metadata !== undefined ? { metadata: r.normalized.metadata } : {}),
    schemaVersion: r.normalized.schemaVersion,
  }));
}

export function exportEventsAsJson(records: readonly StoredEventRecord[]): string {
  return JSON.stringify(extractNormalizedEvents(records), null, 2);
}

export function exportEventsAsJsonl(records: readonly StoredEventRecord[]): string {
  return extractNormalizedEvents(records)
    .map((evt) => JSON.stringify(evt))
    .join('\n');
}

export function exportEventsAsCsv(records: readonly StoredEventRecord[]): string {
  const headers = [
    'eventId',
    'aggregateId',
    'aggregateType',
    'eventType',
    'sequence',
    'timestamp',
    'schemaVersion',
    'payload',
    'metadata',
  ];

  const lines: string[] = [headers.join(',')];
  for (const rec of records) {
    const e = rec.normalized;
    const row = [
      escapeCsvCell(e.eventId),
      escapeCsvCell(e.aggregateId),
      escapeCsvCell(e.aggregateType),
      escapeCsvCell(e.eventType),
      escapeCsvCell(e.sequence),
      escapeCsvCell(e.timestamp),
      escapeCsvCell(e.schemaVersion),
      escapeCsvCell(JSON.stringify(e.payload ?? {})),
      escapeCsvCell(e.metadata !== undefined ? JSON.stringify(e.metadata) : ''),
    ];
    lines.push(row.join(','));
  }
  return lines.join('\r\n');
}

export function exportStateAsJson(
  aggregateId: string,
  sequence: number | null,
  state: Record<string, unknown> | null
): string {
  return JSON.stringify(
    {
      aggregateId,
      sequence,
      exportedAt: new Date().toISOString(),
      state,
    },
    null,
    2
  );
}

export function exportStateDiffAsJson(
  aggregateId: string,
  fromSequence: number | null,
  toSequence: number | null,
  diff: StateDiffResult
): string {
  return JSON.stringify(
    {
      aggregateId,
      fromSequence,
      toSequence,
      exportedAt: new Date().toISOString(),
      summary: {
        isIdentical: diff.isIdentical,
        addedCount: diff.addedCount,
        removedCount: diff.removedCount,
        modifiedCount: diff.modifiedCount,
        unchangedCount: diff.unchangedCount,
      },
      entries: diff.entries,
    },
    null,
    2
  );
}

export function exportAnomaliesAsJson(
  anomalies: readonly Anomaly[],
  reviewedIds: ReadonlySet<string> = new Set()
): string {
  const payload = {
    exportedAt: new Date().toISOString(),
    totalCount: anomalies.length,
    anomalies: anomalies.map((a) => ({
      ...a,
      reviewed: reviewedIds.has(a.id) || Boolean(a.reviewed),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function exportAnomaliesAsCsv(
  anomalies: readonly Anomaly[],
  reviewedIds: ReadonlySet<string> = new Set()
): string {
  const headers = [
    'id',
    'severity',
    'category',
    'aggregateId',
    'eventId',
    'sequence',
    'reviewed',
    'description',
    'suggestedResolution',
  ];
  const lines: string[] = [headers.join(',')];
  for (const a of anomalies) {
    const isReviewed = reviewedIds.has(a.id) || Boolean(a.reviewed);
    lines.push(
      [
        escapeCsvCell(a.id),
        escapeCsvCell(a.severity),
        escapeCsvCell(a.category),
        escapeCsvCell(a.aggregateId),
        escapeCsvCell(a.eventId),
        escapeCsvCell(a.sequence ?? ''),
        escapeCsvCell(isReviewed ? 'true' : 'false'),
        escapeCsvCell(a.description),
        escapeCsvCell(a.suggestedResolution),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}

export function exportReplaySummaryAsJson(replay: ReplayResult): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      aggregateId: replay.aggregateId,
      mode: replay.mode,
      orderingStrategy: replay.orderingStrategy,
      configFingerprint: replay.configFingerprint,
      totalEventsInStream: replay.totalEventsInStream,
      processedCount: replay.processedCount,
      appliedCount: replay.appliedCount,
      failedCount: replay.failedCount,
      usedCheckpoint: replay.usedCheckpoint,
      checkpointId: replay.checkpointId ?? null,
      checkpointSequence: replay.checkpointSequence ?? null,
      errors: replay.errors,
      finalState: replay.finalState,
    },
    null,
    2
  );
}

export function exportRejectedRecordsAsJson(rejected: readonly RejectedRecord[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      totalRejected: rejected.length,
      rejectedRecords: rejected,
    },
    null,
    2
  );
}

export function exportRejectedRecordsAsCsv(rejected: readonly RejectedRecord[]): string {
  const headers = ['rowIndex', 'missingFields', 'reasons', 'rawRecord'];
  const lines: string[] = [headers.join(',')];
  for (const r of rejected) {
    lines.push(
      [
        escapeCsvCell(r.rowIndex),
        escapeCsvCell(r.missingFields.join('; ')),
        escapeCsvCell(r.reasons.join(' | ')),
        escapeCsvCell(JSON.stringify(r.rawRecord)),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}

export function createProjectBundle(project: EventFoldProject): ProjectBundle {
  return {
    format: 'eventfold-project',
    bundleVersion: 1,
    exportedAt: new Date().toISOString(),
    project,
  };
}

export function exportProjectBundleAsJson(project: EventFoldProject): string {
  return JSON.stringify(createProjectBundle(project), null, 2);
}

export function triggerFileDownload(
  content: string,
  fileName: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
