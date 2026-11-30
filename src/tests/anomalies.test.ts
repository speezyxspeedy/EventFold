import { describe, expect, it } from 'vitest';
import { detectAnomalies } from '../modules/anomalies/detector';
import { DEFAULT_FIELD_MAPPING, normalizeImportedRecords } from '../modules/importer/parser';
import {
  buildCleanReplayDemoProject,
  buildEcommerceSampleProject,
} from '../modules/projects/demoData';

function norm(raw: Record<string, unknown>[]) {
  return normalizeImportedRecords(raw, DEFAULT_FIELD_MAPPING).records;
}

describe('Anomaly Detection Engine', () => {
  it('detects duplicate event IDs', () => {
    const records = norm([
      {
        eventId: 'dup_id',
        aggregateId: 'o1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'dup_id',
        aggregateId: 'o1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 10 },
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    expect(anomalies.some((a) => a.category === 'DUPLICATE_EVENT_ID')).toBe(true);
  });

  it('detects missing eventId, aggregateId, and eventType', () => {
    const records = norm([
      {
        eventId: '',
        aggregateId: '',
        eventType: '',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: {},
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    const cats = new Set(anomalies.map((a) => a.category));
    expect(cats.has('MISSING_EVENT_ID')).toBe(true);
    expect(cats.has('MISSING_AGGREGATE_ID')).toBe(true);
    expect(cats.has('MISSING_EVENT_TYPE')).toBe(true);
  });

  it('detects sequence gaps within an aggregate stream', () => {
    const records = norm([
      {
        eventId: 'e1',
        aggregateId: 'o_gap',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e4',
        aggregateId: 'o_gap',
        eventType: 'ItemAdded',
        sequence: 4,
        timestamp: '2026-01-01T10:04:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 20 },
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    const gap = anomalies.find((a) => a.category === 'SEQUENCE_GAP');
    expect(gap).toBeDefined();
    expect(gap?.description).toContain('#2..#3');
  });

  it('detects duplicate sequence numbers within an aggregate', () => {
    const records = norm([
      {
        eventId: 'e1',
        aggregateId: 'o_dupseq',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2a',
        aggregateId: 'o_dupseq',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 20 },
      },
      {
        eventId: 'e2b',
        aggregateId: 'o_dupseq',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { productId: 'p2', quantity: 1, unitPrice: 30 },
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    expect(anomalies.some((a) => a.category === 'DUPLICATE_SEQUENCE')).toBe(true);
  });

  it('detects timestamp and sequence disagreement as well as out-of-order timestamps', () => {
    const records = norm([
      {
        eventId: 'e1',
        aggregateId: 'o_ts',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:05:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'o_ts',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 20 },
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    const cats = new Set(anomalies.map((a) => a.category));
    expect(cats.has('TIMESTAMP_SEQUENCE_DISAGREEMENT')).toBe(true);
    expect(cats.has('OUT_OF_ORDER_TIMESTAMP')).toBe(true);
  });

  it('detects invalid timestamps', () => {
    const records = norm([
      {
        eventId: 'e1',
        aggregateId: 'o_badts',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: 'invalid-date-value',
        payload: { customerId: 'c1' },
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    expect(anomalies.some((a) => a.category === 'INVALID_TIMESTAMP')).toBe(true);
  });

  it('detects events referencing an unknown/uninitialized aggregate', () => {
    const records = norm([
      {
        eventId: 'e1',
        aggregateId: 'order_orphan',
        eventType: 'ItemAdded',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 15 },
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    expect(anomalies.some((a) => a.category === 'UNKNOWN_AGGREGATE_REFERENCE')).toBe(true);
    expect(anomalies.some((a) => a.category === 'INVALID_STATE_TRANSITION')).toBe(true);
  });

  it('detects unsupported event types and schema version mismatches', () => {
    const records = norm([
      {
        eventId: 'e1',
        aggregateId: 'o_ver',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
        schemaVersion: 1,
      },
      {
        eventId: 'e2',
        aggregateId: 'o_ver',
        eventType: 'OrderCreated',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { customerId: 'c1' },
        schemaVersion: 1,
      },
      {
        eventId: 'e3',
        aggregateId: 'o_ver',
        eventType: 'OrderCreated',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { customerId: 'c1' },
        schemaVersion: 3,
      },
      {
        eventId: 'e4',
        aggregateId: 'o_ver',
        eventType: 'MysteryEvent',
        sequence: 4,
        timestamp: '2026-01-01T10:03:00.000Z',
        payload: {},
        schemaVersion: 1,
      },
    ]);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    expect(anomalies.some((a) => a.category === 'UNSUPPORTED_EVENT_TYPE')).toBe(true);
    expect(anomalies.some((a) => a.category === 'SCHEMA_VERSION_MISMATCH')).toBe(true);
  });

  it('verifies the Clean Order Replay Demo has zero anomalies while E-Commerce sample exposes realistic anomalies', () => {
    const clean = buildCleanReplayDemoProject();
    expect(clean.anomalies).toHaveLength(0);

    const ecom = buildEcommerceSampleProject();
    expect(ecom.events.length).toBeGreaterThanOrEqual(50);
    expect(ecom.anomalies.length).toBeGreaterThanOrEqual(8);
  });

  it('handles missing sequence numbers gracefully during anomaly scanning', () => {
    const records = norm([
      {
        eventId: 'e_noseq',
        aggregateId: 'o_noseq',
        eventType: 'OrderCreated',
        sequence: '',
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
    ]);
    expect(records[0].isValid).toBe(false);
    const anomalies = detectAnomalies(records, { mode: 'order' });
    expect(Array.isArray(anomalies)).toBe(true);
  });
});
