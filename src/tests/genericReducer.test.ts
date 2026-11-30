import { describe, expect, it } from 'vitest';
import {
  applyGenericRules,
  validateGenericRule,
} from '../modules/reducers/genericReducer';
import type { GenericReducerRule, NormalizedEvent } from '../types';

function makeEvent(
  eventType: string,
  payload: Record<string, unknown>,
  seq = 1
): NormalizedEvent {
  return {
    eventId: `evt_${seq}`,
    aggregateId: 'agg_1',
    aggregateType: 'Wallet',
    eventType,
    sequence: seq,
    timestamp: '2026-01-01T10:00:00.000Z',
    payload,
    schemaVersion: 1,
  };
}

describe('Generic Declarative JSON State Reducer', () => {
  it('applies set operation along nested dot paths without mutating previous state', () => {
    const rule: GenericReducerRule = {
      id: 'r_set',
      eventType: 'BalanceUpdated',
      targetPath: 'profile.balance',
      operation: 'set',
      sourcePath: 'payload.newBalance',
    };
    const prev = { profile: { balance: 10, currency: 'USD' } };
    const out = applyGenericRules(prev, makeEvent('BalanceUpdated', { newBalance: 250 }), [rule]);
    expect(out.applied).toBe(true);
    expect(out.nextState).toEqual({ profile: { balance: 250, currency: 'USD' } });
    expect(prev.profile.balance).toBe(10);
  });

  it('applies increment operation starting from zero or existing numeric state', () => {
    const rule: GenericReducerRule = {
      id: 'r_inc',
      eventType: 'Credited',
      targetPath: 'wallet.balance',
      operation: 'increment',
      sourcePath: 'payload.amount',
    };
    const step1 = applyGenericRules(null, makeEvent('Credited', { amount: 45.5 }, 1), [rule]);
    expect(step1.applied).toBe(true);
    expect(step1.nextState).toEqual({ wallet: { balance: 45.5 } });

    const step2 = applyGenericRules(step1.nextState, makeEvent('Credited', { amount: 14.5 }, 2), [rule]);
    expect(step2.nextState).toEqual({ wallet: { balance: 60 } });
  });

  it('applies decrement operation accurately', () => {
    const rule: GenericReducerRule = {
      id: 'r_dec',
      eventType: 'Debited',
      targetPath: 'wallet.balance',
      operation: 'decrement',
      sourcePath: 'payload.amount',
    };
    const out = applyGenericRules(
      { wallet: { balance: 100 } },
      makeEvent('Debited', { amount: 32.25 }),
      [rule]
    );
    expect(out.applied).toBe(true);
    expect(out.nextState).toEqual({ wallet: { balance: 67.75 } });
  });

  it('applies append operation to initialize or extend arrays', () => {
    const rule: GenericReducerRule = {
      id: 'r_app',
      eventType: 'TagAdded',
      targetPath: 'tags',
      operation: 'append',
      sourcePath: 'payload.tag',
    };
    const step1 = applyGenericRules(null, makeEvent('TagAdded', { tag: { id: 't1', label: 'vip' } }), [rule]);
    const step2 = applyGenericRules(
      step1.nextState,
      makeEvent('TagAdded', { tag: { id: 't2', label: 'beta' } }, 2),
      [rule]
    );
    expect(step2.nextState?.tags).toEqual([
      { id: 't1', label: 'vip' },
      { id: 't2', label: 'beta' },
    ]);
  });

  it('applies removeById operation using custom idField', () => {
    const rule: GenericReducerRule = {
      id: 'r_rem',
      eventType: 'ItemRemoved',
      targetPath: 'cart.items',
      operation: 'removeById',
      sourcePath: 'payload.productId',
      idField: 'productId',
    };
    const start = {
      cart: {
        items: [
          { productId: 'sku_1', qty: 1 },
          { productId: 'sku_2', qty: 3 },
        ],
      },
    };
    const out = applyGenericRules(start, makeEvent('ItemRemoved', { productId: 'sku_1' }), [rule]);
    expect(out.applied).toBe(true);
    expect((out.nextState?.cart as { items: unknown[] }).items).toEqual([
      { productId: 'sku_2', qty: 3 },
    ]);
  });

  it('applies merge operation preserving untouched keys on target object', () => {
    const rule: GenericReducerRule = {
      id: 'r_merge',
      eventType: 'AddressPatched',
      targetPath: 'customer.address',
      operation: 'merge',
      sourcePath: 'payload.patch',
    };
    const start = { customer: { address: { city: 'Austin', country: 'US' } } };
    const out = applyGenericRules(
      start,
      makeEvent('AddressPatched', { patch: { postalCode: '78701' } }),
      [rule]
    );
    expect(out.applied).toBe(true);
    expect((out.nextState?.customer as { address: unknown }).address).toEqual({
      city: 'Austin',
      country: 'US',
      postalCode: '78701',
    });
  });

  it('rejects prototype pollution and malformed paths in rule definitions', () => {
    expect(
      validateGenericRule({
        id: 'bad1',
        eventType: 'Hack',
        targetPath: '__proto__.polluted',
        operation: 'set',
        sourcePath: 'payload.val',
      }).valid
    ).toBe(false);

    expect(
      validateGenericRule({
        id: 'bad2',
        eventType: 'Hack',
        targetPath: 'profile..name',
        operation: 'set',
        sourcePath: 'payload.val',
      }).valid
    ).toBe(false);

    expect(
      validateGenericRule({
        id: 'bad3',
        eventType: 'Hack',
        targetPath: 'constructor.prototype',
        operation: 'set',
        sourcePath: 'payload.val',
      }).valid
    ).toBe(false);
  });

  it('rejects unsupported operations cleanly', () => {
    const res = validateGenericRule({
      id: 'bad_op',
      eventType: 'Test',
      targetPath: 'a.b',
      operation: 'evalScript',
      sourcePath: 'payload.code',
    });
    expect(res.valid).toBe(false);
  });

  it('reports missing payload source path when no defaultValue is configured', () => {
    const rule: GenericReducerRule = {
      id: 'r_missing',
      eventType: 'BalanceUpdated',
      targetPath: 'balance',
      operation: 'set',
      sourcePath: 'payload.amount',
    };
    const out = applyGenericRules({ balance: 10 }, makeEvent('BalanceUpdated', { wrongKey: 5 }), [
      rule,
    ]);
    expect(out.applied).toBe(false);
    expect(out.error?.code).toBe('MISSING_SOURCE_PATH');
    expect(out.nextState).toEqual({ balance: 10 });
  });

  it('uses defaultValue with a warning when payload path is missing', () => {
    const rule: GenericReducerRule = {
      id: 'r_def',
      eventType: 'OrderSubmitted',
      targetPath: 'status',
      operation: 'set',
      sourcePath: 'payload.status',
      defaultValue: 'submitted',
    };
    const out = applyGenericRules({ status: 'draft' }, makeEvent('OrderSubmitted', {}), [rule]);
    expect(out.applied).toBe(true);
    expect(out.nextState).toEqual({ status: 'submitted' });
    expect(out.warnings.length).toBe(1);
  });
});
