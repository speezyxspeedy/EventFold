import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIELD_MAPPING,
  detectImportFormat,
  inferFieldMapping,
  normalizeImportedRecords,
  parseSourceContent,
} from '../modules/importer/parser';

describe('Event Importer & Normalization', () => {
  it('parses and normalizes a valid JSON array stream', () => {
    const raw = JSON.stringify([
      {
        eventId: 'evt_01',
        aggregateId: 'order_1',
        aggregateType: 'Order',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'user_1', status: 'draft' },
        metadata: { source: 'checkout' },
        schemaVersion: 1,
      },
    ]);

    const parsed = parseSourceContent(raw, 'events.json');
    expect(parsed.format).toBe('json');
    expect(parsed.rows).toHaveLength(1);

    const res = normalizeImportedRecords(parsed.rows, DEFAULT_FIELD_MAPPING);
    expect(res.stats.totalRecords).toBe(1);
    expect(res.stats.normalizedCount).toBe(1);
    expect(res.stats.invalidCount).toBe(0);
    expect(res.records[0].isValid).toBe(true);
    expect(res.records[0].normalized.eventId).toBe('evt_01');
    expect(res.records[0].normalized.metadata).toEqual({ source: 'checkout' });
  });

  it('parses JSONL / NDJSON lines and preserves malformed lines without discarding them', () => {
    const jsonl = [
      JSON.stringify({
        eventId: 'e1',
        aggregateId: 'a1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      }),
      '{ this is broken json',
      JSON.stringify({
        eventId: 'e2',
        aggregateId: 'a1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 10 },
      }),
    ].join('\n');

    expect(detectImportFormat(jsonl, 'stream.jsonl')).toBe('jsonl');
    const parsed = parseSourceContent(jsonl, 'stream.jsonl');
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.parseErrors.length).toBeGreaterThan(0);

    const norm = normalizeImportedRecords(parsed.rows, DEFAULT_FIELD_MAPPING);
    expect(norm.records).toHaveLength(3);
    expect(norm.stats.normalizedCount).toBe(2);
    expect(norm.stats.invalidCount).toBe(1);
    expect(norm.rejected).toHaveLength(1);
    expect(norm.rejected[0].rowIndex).toBe(2);
  });

  it('parses CSV files with embedded JSON payload and metadata columns', () => {
    const csv = [
      'eventId,aggregateId,aggregateType,eventType,sequence,timestamp,schemaVersion,payload,metadata',
      'evt_csv_1,order_50,Order,OrderCreated,1,2026-01-02T08:00:00.000Z,2,"{""customerId"":""u_50""}","{""origin"":""csv""}"',
    ].join('\n');

    const parsed = parseSourceContent(csv, 'dump.csv');
    expect(parsed.format).toBe('csv');
    expect(parsed.rows).toHaveLength(1);

    const norm = normalizeImportedRecords(parsed.rows, DEFAULT_FIELD_MAPPING);
    expect(norm.stats.normalizedCount).toBe(1);
    expect(norm.records[0].normalized.schemaVersion).toBe(2);
    expect(norm.records[0].normalized.payload).toEqual({ customerId: 'u_50' });
    expect(norm.records[0].normalized.metadata).toEqual({ origin: 'csv' });
  });

  it('infers field mappings from alternative column names and applies custom dot-path mappings', () => {
    const customRows = [
      {
        uuid: 'u_100',
        stream_id: 'order_99',
        entityType: 'Order',
        action: 'OrderCreated',
        version: 1,
        occurred_at: '2026-01-05T12:00:00.000Z',
        nested: { body: { customerId: 'cust_99' } },
      },
    ];

    const inferred = inferFieldMapping(Object.keys(customRows[0]));
    expect(inferred.eventId).toBe('uuid');
    expect(inferred.aggregateId).toBe('stream_id');
    expect(inferred.eventType).toBe('action');
    expect(inferred.sequence).toBe('version');
    expect(inferred.timestamp).toBe('occurred_at');

    const norm = normalizeImportedRecords(customRows, {
      ...inferred,
      payload: 'nested.body',
    });
    expect(norm.stats.normalizedCount).toBe(1);
    expect(norm.records[0].normalized.payload).toEqual({ customerId: 'cust_99' });
  });

  it('tracks missing required fields and produces rejected records without dropping rows', () => {
    const rows = [
      {
        eventId: '',
        aggregateId: '',
        eventType: '',
        sequence: '',
        timestamp: '',
      },
    ];
    const norm = normalizeImportedRecords(rows, DEFAULT_FIELD_MAPPING);
    expect(norm.records).toHaveLength(1);
    expect(norm.records[0].isValid).toBe(false);
    expect(norm.stats.invalidCount).toBe(1);
    expect(norm.stats.missingFieldsCount).toBe(5);
    expect(norm.rejected[0].missingFields).toEqual([
      'eventId',
      'aggregateId',
      'eventType',
      'sequence',
      'timestamp',
    ]);
  });

  it('detects duplicate eventIds during import statistics calculation', () => {
    const rows = [
      {
        eventId: 'dup_1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'dup_1',
        aggregateId: 'ord_1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 5 },
      },
    ];
    const norm = normalizeImportedRecords(rows, DEFAULT_FIELD_MAPPING);
    expect(norm.stats.duplicateIdsCount).toBe(1);
    expect(norm.warnings.some((w) => w.includes('Duplicate eventId'))).toBe(true);
  });

  it('flags malformed nested payload strings and invalid schemaVersion values', () => {
    const rows = [
      {
        eventId: 'e_bad',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: '{"customerId": broken}',
        schemaVersion: -3,
      },
    ];
    const norm = normalizeImportedRecords(rows, DEFAULT_FIELD_MAPPING);
    expect(norm.records[0].isValid).toBe(false);
    expect(
      norm.records[0].validationIssues.some((i) => i.code === 'MALFORMED_JSON')
    ).toBe(true);
    expect(
      norm.records[0].validationIssues.some((i) => i.code === 'INVALID_SCHEMA_VERSION')
    ).toBe(true);
  });

  it('preserves rawRecord independently from normalized data without mutation', () => {
    const original = {
      eventId: 'evt_raw',
      aggregateId: 'ord_raw',
      eventType: 'OrderCreated',
      sequence: '1',
      timestamp: '2026-01-01T10:00:00.000Z',
      payload: { customerId: 'c_raw' },
      extraVendorField: 'keep_me',
    };
    const norm = normalizeImportedRecords([original], DEFAULT_FIELD_MAPPING);
    expect(norm.records[0].normalized.sequence).toBe(1);
    expect(norm.records[0].rawRecord.sequence).toBe('1');
    expect(norm.records[0].rawRecord.extraVendorField).toBe('keep_me');
    // Mutating normalized object should not affect rawRecord
    norm.records[0].normalized.payload.customerId = 'mutated';
    expect((norm.records[0].rawRecord.payload as Record<string, unknown>).customerId).toBe('c_raw');
  });

  it('handles empty datasets cleanly', () => {
    const parsed = parseSourceContent('[]', 'empty.json');
    expect(parsed.rows).toHaveLength(0);
    const norm = normalizeImportedRecords(parsed.rows, DEFAULT_FIELD_MAPPING);
    expect(norm.records).toHaveLength(0);
    expect(norm.stats.totalRecords).toBe(0);
  });

  it('handles very large payloads cleanly without truncation', () => {
    const largeNotes = 'x'.repeat(50_000);
    const rows = [
      {
        eventId: 'evt_large',
        aggregateId: 'ord_large',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c_big', notes: largeNotes },
      },
    ];
    const norm = normalizeImportedRecords(rows, DEFAULT_FIELD_MAPPING);
    expect(norm.stats.normalizedCount).toBe(1);
    expect((norm.records[0].normalized.payload.notes as string).length).toBe(50_000);
  });
});
