import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildAggregateIndex, orderEvents } from '../modules/events/indexing';
import {
  exportAnomaliesAsCsv,
  exportAnomaliesAsJson,
  exportEventsAsCsv,
  exportEventsAsJson,
  exportEventsAsJsonl,
  exportProjectBundleAsJson,
} from '../modules/exporters/exporter';
import { DEFAULT_FIELD_MAPPING, normalizeImportedRecords, parseSourceContent } from '../modules/importer/parser';
import {
  buildCleanReplayDemoProject,
  buildEcommerceSampleProject,
  generateSyntheticBenchmarkEvents,
} from '../modules/projects/demoData';
import {
  clearAllProjectsFromDb,
  deleteProjectFromDb,
  loadAllProjects,
  parseProjectBundleJson,
  saveProjectToDb,
} from '../modules/projects/persistence';
import { replayAggregateStream } from '../modules/replay/engine';

describe('Persistence, Exporters, Ordering Tie-Breakers & 100k Scale', () => {
  beforeEach(async () => {
    await clearAllProjectsFromDb();
  });

  it('persists, reloads, and deletes projects in IndexedDB accurately', async () => {
    const project = buildCleanReplayDemoProject();
    await saveProjectToDb(project);

    const loaded = await loadAllProjects();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe(project.id);
    expect(loaded[0].events).toHaveLength(project.events.length);
    expect(loaded[0].snapshots).toHaveLength(project.snapshots.length);

    await deleteProjectFromDb(project.id);
    const afterDelete = await loadAllProjects();
    expect(afterDelete).toHaveLength(0);
  });

  it('exports and re-imports an EventFold project bundle roundtrip', () => {
    const original = buildEcommerceSampleProject();
    const json = exportProjectBundleAsJson(original);
    const parsed = parseProjectBundleJson(json);
    expect(parsed.error).toBeUndefined();
    expect(parsed.bundle?.format).toBe('eventfold-project');
    expect(parsed.bundle?.project.name).toBe(original.name);
    expect(parsed.bundle?.project.events).toHaveLength(original.events.length);
  });

  it('rejects corrupt project bundles explicitly', () => {
    const bad = parseProjectBundleJson('{"format":"unknown","project":{}}');
    expect(bad.bundle).toBeUndefined();
    expect(bad.error).toContain('Corrupt or unsupported');
  });

  it('exports normalized events as JSON and JSONL preserving metadata and schemaVersion', () => {
    const project = buildCleanReplayDemoProject();
    const subset = project.events.slice(0, 3);

    const jsonStr = exportEventsAsJson(subset);
    const parsedJson = JSON.parse(jsonStr);
    expect(parsedJson).toHaveLength(3);
    expect(parsedJson[0].schemaVersion).toBe(1);
    expect(parsedJson[0].metadata).toBeDefined();

    const jsonlStr = exportEventsAsJsonl(subset);
    const lines = jsonlStr.split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[1]).eventId).toBe(subset[1].normalized.eventId);
  });

  it('properly escapes commas, quotes, and newlines in CSV exports and re-parses cleanly', () => {
    const records = normalizeImportedRecords(
      [
        {
          eventId: 'evt_csv_escape',
          aggregateId: 'order_csv',
          aggregateType: 'Order',
          eventType: 'OrderCancelled',
          sequence: 1,
          timestamp: '2026-01-01T10:00:00.000Z',
          payload: { reason: 'Customer said, "Cancel immediately"\nLine 2' },
          metadata: { note: 'comma, "quoted"' },
          schemaVersion: 2,
        },
      ],
      DEFAULT_FIELD_MAPPING
    ).records;

    const csv = exportEventsAsCsv(records);
    const reparsed = parseSourceContent(csv, 'reimport.csv', 'csv');
    expect(reparsed.parseErrors).toHaveLength(0);
    expect(reparsed.rows).toHaveLength(1);
    const norm = normalizeImportedRecords(reparsed.rows, DEFAULT_FIELD_MAPPING);
    expect(norm.records[0].normalized.schemaVersion).toBe(2);
    expect(norm.records[0].normalized.payload.reason).toBe(
      'Customer said, "Cancel immediately"\nLine 2'
    );
    expect(norm.records[0].normalized.metadata).toEqual({ note: 'comma, "quoted"' });
  });

  it('exports anomaly reports as JSON and RFC-4180 escaped CSV including reviewed status', () => {
    const project = buildEcommerceSampleProject();
    const firstId = project.anomalies[0].id;
    const reviewed = new Set([firstId]);

    const json = JSON.parse(exportAnomaliesAsJson(project.anomalies, reviewed));
    expect(json.totalCount).toBe(project.anomalies.length);
    expect(json.anomalies[0].reviewed).toBe(true);

    const csv = exportAnomaliesAsCsv(project.anomalies, reviewed);
    const lines = csv.split('\r\n');
    expect(lines[0]).toContain('suggestedResolution');
    expect(lines.length).toBe(project.anomalies.length + 1);
  });

  it('breaks ties deterministically using eventId when timestamps are identical', () => {
    const records = normalizeImportedRecords(
      [
        {
          eventId: 'evt_b',
          aggregateId: 'ord_tie',
          eventType: 'ItemAdded',
          sequence: 2,
          timestamp: '2026-01-01T10:00:00.000Z',
          payload: { productId: 'p2', quantity: 1, unitPrice: 10 },
        },
        {
          eventId: 'evt_a',
          aggregateId: 'ord_tie',
          eventType: 'OrderCreated',
          sequence: 1,
          timestamp: '2026-01-01T10:00:00.000Z',
          payload: { customerId: 'c1' },
        },
      ],
      DEFAULT_FIELD_MAPPING
    ).records;

    const byTs = orderEvents(records, 'timestamp');
    expect(byTs.map((r) => r.normalized.eventId)).toEqual(['evt_a', 'evt_b']);

    const byImport = orderEvents(records, 'import');
    expect(byImport.map((r) => r.normalized.eventId)).toEqual(['evt_b', 'evt_a']);
  });

  it('indexes and replays a 100,000-event multi-aggregate test dataset efficiently', () => {
    const dataset = generateSyntheticBenchmarkEvents(100_000, 10);
    expect(dataset).toHaveLength(100_000);

    const t0 = performance.now();
    const index = buildAggregateIndex(dataset);
    const indexMs = performance.now() - t0;

    expect(index.summaries).toHaveLength(10_000);
    expect(indexMs).toBeLessThan(4000);

    const targetAgg = 'bench_order_05000';
    const aggEvents = index.byAggregate.get(targetAgg)!;
    expect(aggEvents).toHaveLength(10);

    const replay = replayAggregateStream(targetAgg, aggEvents, { mode: 'order' });
    expect(replay.appliedCount).toBe(10);
    expect(replay.failedCount).toBe(0);
    expect((replay.finalState as { status: string }).status).toBe('paid');
  });
});
