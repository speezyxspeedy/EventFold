import { describe, expect, it } from 'vitest';
import { computeStateDiff } from '../modules/diff/stateDiff';
import { DEFAULT_FIELD_MAPPING, normalizeImportedRecords } from '../modules/importer/parser';
import {
  compareSnapshotWithReplay,
  parseSnapshotsJson,
} from '../modules/snapshots/comparator';
import type { StateSnapshot } from '../types';

describe('State Diff Engine & Snapshot Comparison', () => {
  it('computes added, removed, and modified fields across nested objects', () => {
    const before = {
      status: 'draft',
      customer: { id: 'c1', tier: 'standard', legacy: true },
      subtotal: 100,
    };
    const after = {
      status: 'submitted',
      customer: { id: 'c1', tier: 'gold', verified: true },
      subtotal: 100,
    };
    const diff = computeStateDiff(before, after);
    expect(diff.isIdentical).toBe(false);
    expect(diff.addedCount).toBe(1);
    expect(diff.removedCount).toBe(1);
    expect(diff.modifiedCount).toBe(2);

    const byPath = new Map(diff.entries.map((e) => [e.path, e]));
    expect(byPath.get('status')).toEqual({
      path: 'status',
      changeType: 'modified',
      oldValue: 'draft',
      newValue: 'submitted',
    });
    expect(byPath.get('customer.legacy')?.changeType).toBe('removed');
    expect(byPath.get('customer.verified')?.changeType).toBe('added');
    expect(byPath.get('customer.tier')?.newValue).toBe('gold');
  });

  it('computes element-level diffs across nested arrays', () => {
    const before = {
      status: 'draft',
      items: [{ productId: 'p1', quantity: 1 }],
    };
    const after = {
      status: 'submitted',
      items: [
        { productId: 'p1', quantity: 2 },
        { productId: 'p2', quantity: 1 },
      ],
    };
    const diff = computeStateDiff(before, after);
    const paths = diff.entries.map((e) => `${e.path}:${e.changeType}`);
    expect(paths).toContain('status:modified');
    expect(paths).toContain('items[0].quantity:modified');
    expect(paths).toContain('items[1]:added');
  });

  it('reports identical objects with zero diff entries', () => {
    const obj = { a: 1, b: [1, 2, { c: 'x' }] };
    const diff = computeStateDiff(obj, { a: 1, b: [1, 2, { c: 'x' }] });
    expect(diff.isIdentical).toBe(true);
    expect(diff.entries).toHaveLength(0);
  });

  it('validates and imports single and array snapshot JSON while rejecting invalid formats', () => {
    const valid = parseSnapshotsJson(
      JSON.stringify({
        aggregateId: 'order_101',
        capturedAt: '2026-01-01T12:00:00.000Z',
        sequence: 2,
        state: { status: 'draft' },
      })
    );
    expect(valid.errors).toHaveLength(0);
    expect(valid.snapshots).toHaveLength(1);
    expect(valid.snapshots[0].aggregateId).toBe('order_101');

    const invalid = parseSnapshotsJson(
      JSON.stringify({ aggregateId: '', capturedAt: 'bad-date', sequence: -1, state: 'not-object' })
    );
    expect(invalid.snapshots).toHaveLength(0);
    expect(invalid.errors.length).toBeGreaterThan(0);
  });

  it('compares a matching snapshot against replayed state with zero discrepancies', () => {
    const records = normalizeImportedRecords(
      [
        {
          eventId: 'e1',
          aggregateId: 'ord_s1',
          eventType: 'OrderCreated',
          sequence: 1,
          timestamp: '2026-01-01T10:00:00.000Z',
          payload: { customerId: 'c1' },
        },
        {
          eventId: 'e2',
          aggregateId: 'ord_s1',
          eventType: 'ItemAdded',
          sequence: 2,
          timestamp: '2026-01-01T10:01:00.000Z',
          payload: { productId: 'p1', quantity: 2, unitPrice: 12 },
        },
      ],
      DEFAULT_FIELD_MAPPING
    ).records;

    const snap: StateSnapshot = {
      id: 'snap_1',
      aggregateId: 'ord_s1',
      capturedAt: '2026-01-01T10:02:00.000Z',
      sequence: 2,
      state: {
        orderId: 'ord_s1',
        customerId: 'c1',
        status: 'draft',
        items: [{ productId: 'p1', quantity: 2, unitPrice: 12 }],
        subtotal: 24,
        shippingAddress: null,
        payment: null,
        paymentStatus: 'unpaid',
        createdAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:01:00.000Z',
        lastSequence: 2,
      },
    };

    const comparison = compareSnapshotWithReplay(snap, records, { mode: 'order' });
    expect(comparison.aggregateMismatch).toBe(false);
    expect(comparison.sequenceMismatch).toBe(false);
    expect(comparison.diff.isIdentical).toBe(true);
    expect(comparison.matchingFields.length).toBeGreaterThan(5);
  });

  it('detects missing fields, extra fields, and different values in a drifted snapshot', () => {
    const records = normalizeImportedRecords(
      [
        {
          eventId: 'e1',
          aggregateId: 'ord_s2',
          eventType: 'OrderCreated',
          sequence: 1,
          timestamp: '2026-01-01T10:00:00.000Z',
          payload: { customerId: 'c1' },
        },
      ],
      DEFAULT_FIELD_MAPPING
    ).records;

    const snap: StateSnapshot = {
      id: 'snap_drift',
      aggregateId: 'ord_s2',
      capturedAt: '2026-01-01T10:01:00.000Z',
      sequence: 1,
      state: {
        orderId: 'ord_s2',
        customerId: 'wrong_customer',
        extraField: 'stale_value',
      },
    };

    const comparison = compareSnapshotWithReplay(snap, records, { mode: 'order' });
    expect(comparison.differentValues.some((d) => d.path === 'customerId')).toBe(true);
    expect(comparison.extraFields.some((d) => d.path === 'extraField')).toBe(true);
    expect(comparison.missingFields.some((d) => d.path === 'status')).toBe(true);
  });

  it('flags sequence mismatch when snapshot sequence exceeds available event stream', () => {
    const records = normalizeImportedRecords(
      [
        {
          eventId: 'e1',
          aggregateId: 'ord_s3',
          eventType: 'OrderCreated',
          sequence: 1,
          timestamp: '2026-01-01T10:00:00.000Z',
          payload: { customerId: 'c1' },
        },
      ],
      DEFAULT_FIELD_MAPPING
    ).records;

    const snap: StateSnapshot = {
      id: 'snap_seq_mismatch',
      aggregateId: 'ord_s3',
      capturedAt: '2026-01-01T12:00:00.000Z',
      sequence: 8,
      state: { status: 'submitted' },
    };

    const comparison = compareSnapshotWithReplay(snap, records, { mode: 'order' });
    expect(comparison.sequenceMismatch).toBe(true);
    expect(comparison.replayedSequence).toBe(1);
  });

  it('refuses to compare a snapshot against an unrelated aggregate', () => {
    const snap: StateSnapshot = {
      id: 'snap_other',
      aggregateId: 'order_A',
      capturedAt: '2026-01-01T12:00:00.000Z',
      sequence: 1,
      state: { status: 'draft' },
    };

    const comparison = compareSnapshotWithReplay(snap, [], {
      targetAggregateId: 'order_B',
      mode: 'order',
    });
    expect(comparison.aggregateMismatch).toBe(true);
    expect(comparison.replayedState).toBeNull();
  });
});
