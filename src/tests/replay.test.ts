import { describe, expect, it } from 'vitest';
import { DEFAULT_FIELD_MAPPING, normalizeImportedRecords } from '../modules/importer/parser';
import {
  createCheckpointFromReplay,
  replayAggregateStream,
} from '../modules/replay/engine';
import type { GenericReducerRule, OrderState, StoredEventRecord } from '../types';

function makeRecords(raw: Record<string, unknown>[]): StoredEventRecord[] {
  return normalizeImportedRecords(raw, DEFAULT_FIELD_MAPPING).records;
}

describe('Built-in Order Replay Engine & Checkpoints', () => {
  it('reconstructs OrderCreated initial state accurately', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'cust_1', status: 'draft' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    const state = res.finalState as OrderState;
    expect(res.appliedCount).toBe(1);
    expect(res.failedCount).toBe(0);
    expect(state.orderId).toBe('ord_1');
    expect(state.customerId).toBe('cust_1');
    expect(state.status).toBe('draft');
    expect(state.items).toEqual([]);
    expect(state.subtotal).toBe(0);
  });

  it('applies ItemAdded and recalculates subtotal deterministically', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'cust_1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 2, unitPrice: 15.5 },
      },
      {
        eventId: 'e3',
        aggregateId: 'ord_1',
        eventType: 'ItemAdded',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { productId: 'p2', quantity: 1, unitPrice: 40 },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    const state = res.finalState as OrderState;
    expect(state.items).toHaveLength(2);
    expect(state.subtotal).toBe(71);
  });

  it('applies ItemRemoved for partial quantity and full removal', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'cust_1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 3, unitPrice: 10 },
      },
      {
        eventId: 'e3',
        aggregateId: 'ord_1',
        eventType: 'ItemRemoved',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { productId: 'p1', quantity: 1 },
      },
      {
        eventId: 'e4',
        aggregateId: 'ord_1',
        eventType: 'ItemRemoved',
        sequence: 4,
        timestamp: '2026-01-01T10:03:00.000Z',
        payload: { productId: 'p1' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    expect((res.steps[2].stateAfter as OrderState).items[0].quantity).toBe(2);
    expect((res.finalState as OrderState).items).toHaveLength(0);
    expect((res.finalState as OrderState).subtotal).toBe(0);
  });

  it('applies ShippingAddressUpdated, OrderSubmitted, and PaymentCaptured in lifecycle order', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'cust_1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 100 },
      },
      {
        eventId: 'e3',
        aggregateId: 'ord_1',
        eventType: 'ShippingAddressUpdated',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { address: { city: 'Seattle', country: 'US' } },
      },
      {
        eventId: 'e4',
        aggregateId: 'ord_1',
        eventType: 'OrderSubmitted',
        sequence: 4,
        timestamp: '2026-01-01T10:03:00.000Z',
        payload: { status: 'submitted' },
      },
      {
        eventId: 'e5',
        aggregateId: 'ord_1',
        eventType: 'PaymentCaptured',
        sequence: 5,
        timestamp: '2026-01-01T10:04:00.000Z',
        payload: { transactionId: 'tx_1', amount: 100, currency: 'USD' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    const state = res.finalState as OrderState;
    expect(res.appliedCount).toBe(5);
    expect(state.shippingAddress?.city).toBe('Seattle');
    expect(state.status).toBe('paid');
    expect(state.paymentStatus).toBe('captured');
    expect(state.payment?.transactionId).toBe('tx_1');
  });

  it('marks order cancelled on OrderCancelled with reason', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'cust_1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'OrderCancelled',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { reason: 'User changed mind' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    const state = res.finalState as OrderState;
    expect(state.status).toBe('cancelled');
    expect(state.cancellationReason).toBe('User changed mind');
  });

  it('rejects ItemAdded before OrderCreated', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_missing',
        eventType: 'ItemAdded',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 10 },
      },
    ]);
    const res = replayAggregateStream('ord_missing', records, { mode: 'order' });
    expect(res.appliedCount).toBe(0);
    expect(res.failedCount).toBe(1);
    expect(res.errors[0].code).toBe('ORDER_NOT_FOUND');
  });

  it('rejects ItemRemoved for an absent product', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'ItemRemoved',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'ghost_sku' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    expect(res.failedCount).toBe(1);
    expect(res.errors[0].code).toBe('ITEM_NOT_FOUND');
  });

  it('rejects submitting an empty order', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'OrderSubmitted',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: {},
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    expect(res.failedCount).toBe(1);
    expect(res.errors[0].code).toBe('EMPTY_ORDER');
    expect((res.finalState as OrderState).status).toBe('draft');
  });

  it('rejects capturing payment for a cancelled order', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'OrderCancelled',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { reason: 'Timeout' },
      },
      {
        eventId: 'e3',
        aggregateId: 'ord_1',
        eventType: 'PaymentCaptured',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: { amount: 50, currency: 'USD' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    expect(res.failedCount).toBe(1);
    expect(res.errors[0].code).toBe('ORDER_CANCELLED');
  });

  it('reports unsupported event types without mutating state', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'CouponApplied',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { code: 'SAVE10' },
      },
    ]);
    const res = replayAggregateStream('ord_1', records, { mode: 'order' });
    expect(res.failedCount).toBe(1);
    expect(res.errors[0].code).toBe('UNSUPPORTED_EVENT_TYPE');
    expect((res.finalState as OrderState).lastSequence).toBe(1);
  });

  it('is strictly deterministic across repeated executions regardless of input array order', () => {
    const raw = [
      {
        eventId: 'e3',
        aggregateId: 'ord_det',
        eventType: 'OrderSubmitted',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: {},
      },
      {
        eventId: 'e1',
        aggregateId: 'ord_det',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c_det' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_det',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 2, unitPrice: 25 },
      },
    ];
    const recordsA = makeRecords(raw);
    const recordsB = makeRecords([...raw].reverse());
    const resA = replayAggregateStream('ord_det', recordsA, { mode: 'order' });
    const resB = replayAggregateStream('ord_det', recordsB, { mode: 'order' });
    expect(resA.finalState).toEqual(resB.finalState);
  });

  it('replays up to a selected endSequence and handles empty streams', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_1',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_1',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 30 },
      },
      {
        eventId: 'e3',
        aggregateId: 'ord_1',
        eventType: 'OrderSubmitted',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: {},
      },
    ]);

    const partial = replayAggregateStream('ord_1', records, {
      mode: 'order',
      endSequence: 2,
    });
    expect(partial.steps).toHaveLength(2);
    expect((partial.finalState as OrderState).status).toBe('draft');

    const empty = replayAggregateStream('nonexistent', records, { mode: 'order' });
    expect(empty.finalState).toBeNull();
    expect(empty.steps).toHaveLength(0);
  });

  it('uses a compatible checkpoint to accelerate replay and supports forceFullReplay', () => {
    const records = makeRecords([
      {
        eventId: 'e1',
        aggregateId: 'ord_cp',
        eventType: 'OrderCreated',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { customerId: 'c1' },
      },
      {
        eventId: 'e2',
        aggregateId: 'ord_cp',
        eventType: 'ItemAdded',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { productId: 'p1', quantity: 1, unitPrice: 50 },
      },
      {
        eventId: 'e3',
        aggregateId: 'ord_cp',
        eventType: 'OrderSubmitted',
        sequence: 3,
        timestamp: '2026-01-01T10:02:00.000Z',
        payload: {},
      },
    ]);

    const upTo2 = replayAggregateStream('ord_cp', records, {
      mode: 'order',
      endSequence: 2,
    });
    const cp = createCheckpointFromReplay('ord_cp', 2, upTo2.finalState!, 'order');

    const accelerated = replayAggregateStream('ord_cp', records, {
      mode: 'order',
      checkpoints: [cp],
    });
    expect(accelerated.usedCheckpoint).toBe(true);
    expect(accelerated.checkpointSequence).toBe(2);
    expect(accelerated.processedCount).toBe(1);
    expect((accelerated.finalState as OrderState).status).toBe('submitted');

    const forcedFull = replayAggregateStream('ord_cp', records, {
      mode: 'order',
      checkpoints: [cp],
      forceFullReplay: true,
    });
    expect(forcedFull.usedCheckpoint).toBe(false);
    expect(forcedFull.processedCount).toBe(3);
    expect(forcedFull.finalState).toEqual(accelerated.finalState);
  });

  it('invalidates checkpoints automatically when generic reducer rules change incompatibly', () => {
    const records = makeRecords([
      {
        eventId: 'g1',
        aggregateId: 'acct_1',
        eventType: 'Deposited',
        sequence: 1,
        timestamp: '2026-01-01T10:00:00.000Z',
        payload: { amount: 100 },
      },
      {
        eventId: 'g2',
        aggregateId: 'acct_1',
        eventType: 'Deposited',
        sequence: 2,
        timestamp: '2026-01-01T10:01:00.000Z',
        payload: { amount: 50 },
      },
    ]);

    const rulesV1: GenericReducerRule[] = [
      {
        id: 'r1',
        eventType: 'Deposited',
        targetPath: 'balance',
        operation: 'increment',
        sourcePath: 'payload.amount',
      },
    ];

    const first = replayAggregateStream('acct_1', records, {
      mode: 'generic',
      rules: rulesV1,
      endSequence: 1,
    });
    const cpV1 = createCheckpointFromReplay('acct_1', 1, first.finalState!, 'generic', rulesV1);

    // Modified rules: change targetPath to ledger.balance
    const rulesV2: GenericReducerRule[] = [
      {
        id: 'r1',
        eventType: 'Deposited',
        targetPath: 'ledger.balance',
        operation: 'increment',
        sourcePath: 'payload.amount',
      },
    ];

    const replayedWithNewRules = replayAggregateStream('acct_1', records, {
      mode: 'generic',
      rules: rulesV2,
      checkpoints: [cpV1],
    });
    expect(replayedWithNewRules.usedCheckpoint).toBe(false);
    expect(replayedWithNewRules.processedCount).toBe(2);
    expect(replayedWithNewRules.finalState).toEqual({ ledger: { balance: 150 } });
  });
});
