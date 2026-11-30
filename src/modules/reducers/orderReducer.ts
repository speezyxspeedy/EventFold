import type {
  NormalizedEvent,
  OrderItem,
  OrderState,
  ShippingAddress,
  TransitionError,
} from '../../types';
import { deepClone } from '../../utils/hash';

export const BUILTIN_ORDER_EVENT_TYPES = new Set([
  'OrderCreated',
  'ItemAdded',
  'ItemRemoved',
  'ShippingAddressUpdated',
  'OrderSubmitted',
  'PaymentCaptured',
  'OrderCancelled',
]);

export interface OrderReducerStepOutput {
  applied: boolean;
  nextState: OrderState | null;
  error?: TransitionError;
  warnings: string[];
}

function recalculateSubtotal(items: readonly OrderItem[]): number {
  const sum = items.reduce((acc, item) => acc + item.quantity * item.unitPrice, 0);
  return Math.round(sum * 100) / 100;
}

function makeError(
  event: NormalizedEvent,
  code: string,
  message: string
): TransitionError {
  return {
    code,
    message,
    eventId: event.eventId,
    eventType: event.eventType,
    sequence: event.sequence,
  };
}

/**
 * Pure, deterministic built-in reducer for the Order aggregate.
 * Validates all business invariants and state transitions.
 * Never mutates `currentState` or `event`.
 */
export function applyOrderEvent(
  currentState: OrderState | null,
  event: NormalizedEvent
): OrderReducerStepOutput {
  const warnings: string[] = [];
  const payload = event.payload ?? {};

  if (!BUILTIN_ORDER_EVENT_TYPES.has(event.eventType)) {
    return {
      applied: false,
      nextState: currentState,
      error: makeError(
        event,
        'UNSUPPORTED_EVENT_TYPE',
        `Unsupported Order event type "${event.eventType}".`
      ),
      warnings,
    };
  }

  switch (event.eventType) {
    case 'OrderCreated': {
      if (currentState !== null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_ALREADY_EXISTS',
            `Cannot apply OrderCreated: order "${event.aggregateId}" already exists.`
          ),
          warnings,
        };
      }
      const customerId =
        typeof payload.customerId === 'string' && payload.customerId.trim()
          ? payload.customerId.trim()
          : '';
      if (!customerId) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'INVALID_PAYLOAD',
            'OrderCreated requires a non-empty string "customerId" in payload.'
          ),
          warnings,
        };
      }
      const initialStatus =
        payload.status === 'draft' || payload.status === undefined
          ? 'draft'
          : (String(payload.status) as OrderState['status']);
      if (initialStatus !== 'draft') {
        warnings.push(`OrderCreated specified non-standard initial status "${initialStatus}".`);
      }

      const initialItems: OrderItem[] = [];
      if (Array.isArray(payload.items)) {
        for (const rawItem of payload.items) {
          if (rawItem && typeof rawItem === 'object') {
            const it = rawItem as Record<string, unknown>;
            if (typeof it.productId === 'string' && Number(it.quantity) > 0 && Number(it.unitPrice) >= 0) {
              initialItems.push({
                productId: it.productId,
                name: typeof it.name === 'string' ? it.name : undefined,
                quantity: Number(it.quantity),
                unitPrice: Number(it.unitPrice),
              });
            }
          }
        }
      }

      const nextState: OrderState = {
        orderId: event.aggregateId,
        customerId,
        status: initialStatus === 'draft' ? 'draft' : 'draft',
        items: initialItems,
        subtotal: recalculateSubtotal(initialItems),
        shippingAddress: null,
        payment: null,
        paymentStatus: 'unpaid',
        createdAt: event.timestamp,
        updatedAt: event.timestamp,
        lastSequence: event.sequence,
      };
      return { applied: true, nextState, warnings };
    }

    case 'ItemAdded': {
      if (currentState === null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_FOUND',
            `Cannot add item before order "${event.aggregateId}" has been created.`
          ),
          warnings,
        };
      }
      if (currentState.status === 'cancelled') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_CANCELLED',
            'Cannot add items to a cancelled order.'
          ),
          warnings,
        };
      }
      if (currentState.status === 'submitted' || currentState.status === 'paid') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_LOCKED',
            `Cannot add items after order status is "${currentState.status}".`
          ),
          warnings,
        };
      }
      const productId =
        typeof payload.productId === 'string' && payload.productId.trim()
          ? payload.productId.trim()
          : '';
      const quantity = Number(payload.quantity);
      const unitPrice = Number(payload.unitPrice);

      if (!productId) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(event, 'INVALID_PAYLOAD', 'ItemAdded requires string "productId".'),
          warnings,
        };
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'INVALID_PAYLOAD',
            `ItemAdded requires a positive numeric "quantity" (received ${String(payload.quantity)}).`
          ),
          warnings,
        };
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'INVALID_PAYLOAD',
            `ItemAdded requires a non-negative numeric "unitPrice" (received ${String(payload.unitPrice)}).`
          ),
          warnings,
        };
      }

      const nextState = deepClone(currentState);
      const existing = nextState.items.find((i) => i.productId === productId);
      if (existing) {
        existing.quantity += quantity;
        existing.unitPrice = unitPrice;
        if (typeof payload.name === 'string') existing.name = payload.name;
      } else {
        nextState.items.push({
          productId,
          ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
          quantity,
          unitPrice,
        });
      }
      nextState.subtotal = recalculateSubtotal(nextState.items);
      nextState.updatedAt = event.timestamp;
      nextState.lastSequence = event.sequence;
      return { applied: true, nextState, warnings };
    }

    case 'ItemRemoved': {
      if (currentState === null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_FOUND',
            `Cannot remove item before order "${event.aggregateId}" has been created.`
          ),
          warnings,
        };
      }
      if (currentState.status !== 'draft') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_LOCKED',
            `Cannot remove items when order status is "${currentState.status}".`
          ),
          warnings,
        };
      }
      const productId =
        typeof payload.productId === 'string' && payload.productId.trim()
          ? payload.productId.trim()
          : '';
      if (!productId) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(event, 'INVALID_PAYLOAD', 'ItemRemoved requires string "productId".'),
          warnings,
        };
      }

      const existingIdx = currentState.items.findIndex((i) => i.productId === productId);
      if (existingIdx === -1) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ITEM_NOT_FOUND',
            `Cannot remove product "${productId}": product is not present in order "${event.aggregateId}".`
          ),
          warnings,
        };
      }

      const nextState = deepClone(currentState);
      const qtyToRemove = payload.quantity !== undefined ? Number(payload.quantity) : null;
      if (qtyToRemove !== null && Number.isFinite(qtyToRemove) && qtyToRemove > 0) {
        const target = nextState.items[existingIdx];
        if (qtyToRemove < target.quantity) {
          target.quantity -= qtyToRemove;
        } else {
          nextState.items.splice(existingIdx, 1);
        }
      } else {
        nextState.items.splice(existingIdx, 1);
      }
      nextState.subtotal = recalculateSubtotal(nextState.items);
      nextState.updatedAt = event.timestamp;
      nextState.lastSequence = event.sequence;
      return { applied: true, nextState, warnings };
    }

    case 'ShippingAddressUpdated': {
      if (currentState === null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_FOUND',
            `Cannot update shipping address before order "${event.aggregateId}" exists.`
          ),
          warnings,
        };
      }
      if (currentState.status === 'cancelled') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_CANCELLED',
            'Cannot update shipping address on a cancelled order.'
          ),
          warnings,
        };
      }

      const rawAddr =
        payload.address && typeof payload.address === 'object' && !Array.isArray(payload.address)
          ? (payload.address as ShippingAddress)
          : (payload as ShippingAddress);

      if (!rawAddr || typeof rawAddr !== 'object' || Object.keys(rawAddr).length === 0) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'INVALID_PAYLOAD',
            'ShippingAddressUpdated requires address fields in payload.'
          ),
          warnings,
        };
      }

      const nextState = deepClone(currentState);
      nextState.shippingAddress = deepClone(rawAddr);
      nextState.updatedAt = event.timestamp;
      nextState.lastSequence = event.sequence;
      return { applied: true, nextState, warnings };
    }

    case 'OrderSubmitted': {
      if (currentState === null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_FOUND',
            `Cannot submit order "${event.aggregateId}" before it exists.`
          ),
          warnings,
        };
      }
      if (currentState.status === 'cancelled') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(event, 'ORDER_CANCELLED', 'Cannot submit a cancelled order.'),
          warnings,
        };
      }
      if (currentState.status !== 'draft') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'INVALID_TRANSITION',
            `Cannot submit order from status "${currentState.status}".`
          ),
          warnings,
        };
      }
      if (currentState.items.length === 0) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'EMPTY_ORDER',
            `Cannot submit empty order "${event.aggregateId}": at least one item is required.`
          ),
          warnings,
        };
      }

      const nextState = deepClone(currentState);
      nextState.status = 'submitted';
      nextState.updatedAt = event.timestamp;
      nextState.lastSequence = event.sequence;
      return { applied: true, nextState, warnings };
    }

    case 'PaymentCaptured': {
      if (currentState === null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_FOUND',
            `Cannot capture payment before order "${event.aggregateId}" exists.`
          ),
          warnings,
        };
      }
      if (currentState.status === 'cancelled') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_CANCELLED',
            `Cannot capture payment for cancelled order "${event.aggregateId}".`
          ),
          warnings,
        };
      }
      if (currentState.status === 'draft') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_SUBMITTED',
            `Cannot capture payment before order "${event.aggregateId}" is submitted.`
          ),
          warnings,
        };
      }
      if (currentState.paymentStatus === 'captured') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'PAYMENT_ALREADY_CAPTURED',
            `Payment has already been captured for order "${event.aggregateId}".`
          ),
          warnings,
        };
      }

      const amount = Number(payload.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'INVALID_PAYLOAD',
            `PaymentCaptured requires a positive numeric "amount" (received ${String(payload.amount)}).`
          ),
          warnings,
        };
      }

      const nextState = deepClone(currentState);
      nextState.payment = {
        transactionId:
          typeof payload.transactionId === 'string' ? payload.transactionId : undefined,
        amount,
        currency: typeof payload.currency === 'string' ? payload.currency : 'USD',
        method: typeof payload.method === 'string' ? payload.method : undefined,
        capturedAt: event.timestamp,
        status: 'captured',
      };
      nextState.paymentStatus = 'captured';
      nextState.status = 'paid';
      nextState.updatedAt = event.timestamp;
      nextState.lastSequence = event.sequence;
      return { applied: true, nextState, warnings };
    }

    case 'OrderCancelled': {
      if (currentState === null) {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_NOT_FOUND',
            `Cannot cancel order "${event.aggregateId}" before it exists.`
          ),
          warnings,
        };
      }
      if (currentState.status === 'cancelled') {
        return {
          applied: false,
          nextState: currentState,
          error: makeError(
            event,
            'ORDER_ALREADY_CANCELLED',
            `Order "${event.aggregateId}" is already cancelled.`
          ),
          warnings,
        };
      }

      const nextState = deepClone(currentState);
      nextState.status = 'cancelled';
      if (typeof payload.reason === 'string' && payload.reason.trim()) {
        nextState.cancellationReason = payload.reason.trim();
      }
      nextState.updatedAt = event.timestamp;
      nextState.lastSequence = event.sequence;
      return { applied: true, nextState, warnings };
    }

    default: {
      return {
        applied: false,
        nextState: currentState,
        error: makeError(
          event,
          'UNSUPPORTED_EVENT_TYPE',
          `Unsupported Order event type "${event.eventType}".`
        ),
        warnings,
      };
    }
  }
}
