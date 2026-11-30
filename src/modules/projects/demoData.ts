import type {
  EventFoldProject,
  GenericReducerRule,
  StateSnapshot,
  StoredEventRecord,
} from '../../types';
import { computeConfigFingerprint } from '../../utils/hash';
import { detectAnomalies } from '../anomalies/detector';
import { DEFAULT_FIELD_MAPPING, normalizeImportedRecords } from '../importer/parser';
import { createCheckpointFromReplay, replayAggregateStream } from '../replay/engine';

export const DEFAULT_GENERIC_RULES: GenericReducerRule[] = [
  {
    id: 'rule_order_created_customer',
    name: 'Set Customer ID',
    eventType: 'OrderCreated',
    targetPath: 'customerId',
    operation: 'set',
    sourcePath: 'payload.customerId',
  },
  {
    id: 'rule_order_created_status',
    name: 'Set Initial Status',
    eventType: 'OrderCreated',
    targetPath: 'status',
    operation: 'set',
    sourcePath: 'payload.status',
    defaultValue: 'draft',
  },
  {
    id: 'rule_item_added_append',
    name: 'Append Added Item',
    eventType: 'ItemAdded',
    targetPath: 'items',
    operation: 'append',
    sourcePath: 'payload',
  },
  {
    id: 'rule_item_added_count',
    name: 'Increment Item Count',
    eventType: 'ItemAdded',
    targetPath: 'metrics.totalQuantity',
    operation: 'increment',
    sourcePath: 'payload.quantity',
  },
  {
    id: 'rule_item_removed',
    name: 'Remove Item by productId',
    eventType: 'ItemRemoved',
    targetPath: 'items',
    operation: 'removeById',
    sourcePath: 'payload.productId',
    idField: 'productId',
  },
  {
    id: 'rule_shipping_merge',
    name: 'Merge Shipping Address',
    eventType: 'ShippingAddressUpdated',
    targetPath: 'shippingAddress',
    operation: 'merge',
    sourcePath: 'payload.address',
  },
  {
    id: 'rule_submitted_status',
    name: 'Mark Order Submitted',
    eventType: 'OrderSubmitted',
    targetPath: 'status',
    operation: 'set',
    sourcePath: 'payload.status',
    defaultValue: 'submitted',
  },
  {
    id: 'rule_payment_captured',
    name: 'Record Payment Amount',
    eventType: 'PaymentCaptured',
    targetPath: 'payment.amount',
    operation: 'set',
    sourcePath: 'payload.amount',
  },
  {
    id: 'rule_order_cancelled',
    name: 'Mark Order Cancelled',
    eventType: 'OrderCancelled',
    targetPath: 'status',
    operation: 'set',
    sourcePath: 'payload.status',
    defaultValue: 'cancelled',
  },
];

/**
 * Generates the primary demo project ("E-Commerce Event Stream")
 * containing 6 aggregates, 56 events, multiple event types & sequences,
 * rich metadata, saved snapshots (matching & drifted), and intentional
 * anomalies for demonstrating the Anomaly Analysis workbench.
 */
export function buildEcommerceSampleProject(): EventFoldProject {
  const rawEvents: Record<string, unknown>[] = [
    // --- Aggregate 1: order_101 (Complete paid order lifecycle, 10 clean events) ---
    {
      eventId: 'evt_101_01',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T09:00:00.000Z',
      payload: { customerId: 'cust_maya_01', status: 'draft' },
      metadata: { source: 'checkout-api', correlationId: 'corr_101', region: 'us-east-1' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_02',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T09:01:12.000Z',
      payload: { productId: 'sku_kb_75', name: 'Tactile Mechanical Keyboard', quantity: 1, unitPrice: 165.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_03',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-02-10T09:02:05.000Z',
      payload: { productId: 'sku_cable_usbc', name: 'Braided USB-C Cable', quantity: 2, unitPrice: 19.5 },
      metadata: { source: 'cart-service', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_04',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 4,
      timestamp: '2026-02-10T09:03:20.000Z',
      payload: { productId: 'sku_wrist_rest', name: 'Walnut Wrist Rest', quantity: 1, unitPrice: 44.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_05',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'ItemRemoved',
      sequence: 5,
      timestamp: '2026-02-10T09:04:10.000Z',
      payload: { productId: 'sku_cable_usbc', quantity: 1 },
      metadata: { source: 'cart-service', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_06',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 6,
      timestamp: '2026-02-10T09:06:00.000Z',
      payload: {
        address: {
          street: '410 Townsend St',
          city: 'San Francisco',
          state: 'CA',
          postalCode: '94107',
          country: 'US',
        },
      },
      metadata: { source: 'checkout-api', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_07',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 7,
      timestamp: '2026-02-10T09:06:45.000Z',
      payload: {
        address: {
          street: '410 Townsend St, Suite 320',
          city: 'San Francisco',
          state: 'CA',
          postalCode: '94107',
          country: 'US',
        },
      },
      metadata: { source: 'checkout-api', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_08',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 8,
      timestamp: '2026-02-10T09:08:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-orchestrator', correlationId: 'corr_101' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_101_09',
      aggregateId: 'order_101',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 9,
      timestamp: '2026-02-10T09:08:14.000Z',
      payload: { transactionId: 'tx_99281a', amount: 228.5, currency: 'USD', method: 'card' },
      metadata: { source: 'payments-worker', correlationId: 'corr_101', processor: 'stripe' },
      schemaVersion: 1,
    },

    // --- Aggregate 2: order_102 (Order built then cancelled, 8 clean events) ---
    {
      eventId: 'evt_102_01',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T10:15:00.000Z',
      payload: { customerId: 'cust_liam_02', status: 'draft' },
      metadata: { source: 'checkout-api', correlationId: 'corr_102', region: 'eu-west-1' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_102_02',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T10:16:02.000Z',
      payload: { productId: 'sku_monitor_27', name: '27-inch 4K IPS Display', quantity: 1, unitPrice: 540.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_102' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_102_03',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-02-10T10:16:45.000Z',
      payload: { productId: 'sku_arm_vesa', name: 'Articulated VESA Arm', quantity: 1, unitPrice: 120.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_102' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_102_04',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 4,
      timestamp: '2026-02-10T10:18:10.000Z',
      payload: {
        address: {
          street: '22 Bishopsgate',
          city: 'London',
          postalCode: 'EC2N 4BQ',
          country: 'GB',
        },
      },
      metadata: { source: 'checkout-api', correlationId: 'corr_102' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_102_05',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'ItemRemoved',
      sequence: 5,
      timestamp: '2026-02-10T10:19:00.000Z',
      payload: { productId: 'sku_arm_vesa' },
      metadata: { source: 'cart-service', correlationId: 'corr_102' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_102_06',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 6,
      timestamp: '2026-02-10T10:20:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-orchestrator', correlationId: 'corr_102' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_102_07',
      aggregateId: 'order_102',
      aggregateType: 'Order',
      eventType: 'OrderCancelled',
      sequence: 7,
      timestamp: '2026-02-10T10:24:30.000Z',
      payload: { reason: 'Customer requested cancellation before payment capture' },
      metadata: { source: 'support-console', actor: 'agent_14', correlationId: 'corr_102' },
      schemaVersion: 1,
    },

    // --- Aggregate 3: order_103 (Contains sequence gap, timestamp disagreement, & schema version mismatch) ---
    {
      eventId: 'evt_103_01',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T11:00:00.000Z',
      payload: { customerId: 'cust_priya_03', status: 'draft' },
      metadata: { source: 'checkout-api', correlationId: 'corr_103' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_103_02',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T11:04:00.000Z',
      payload: { productId: 'sku_dock_tb4', name: 'Thunderbolt 4 Dock', quantity: 1, unitPrice: 279.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_103' },
      schemaVersion: 1,
    },
    {
      // Intentional anomaly: Timestamp earlier than sequence #2 (clock skew / ordering conflict)
      eventId: 'evt_103_03',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-02-10T11:02:15.000Z',
      payload: { productId: 'sku_ssd_2tb', name: 'NVMe 2TB External Drive', quantity: 1, unitPrice: 189.0 },
      metadata: { source: 'cart-service-node-b', correlationId: 'corr_103' },
      schemaVersion: 2, // Intentional schema version divergence
    },
    // Intentional anomaly: Sequence #4 missing (sequence gap 3 -> 5)
    {
      eventId: 'evt_103_05',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 5,
      timestamp: '2026-02-10T11:07:30.000Z',
      payload: {
        address: {
          street: '800 Boylston St',
          city: 'Boston',
          state: 'MA',
          postalCode: '02199',
          country: 'US',
        },
      },
      metadata: { source: 'checkout-api', correlationId: 'corr_103' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_103_06',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 6,
      timestamp: '2026-02-10T11:09:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-orchestrator', correlationId: 'corr_103' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_103_07',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 7,
      timestamp: '2026-02-10T11:09:12.000Z',
      payload: { transactionId: 'tx_30184c', amount: 468.0, currency: 'USD', method: 'card' },
      metadata: { source: 'payments-worker', correlationId: 'corr_103' },
      schemaVersion: 1,
    },
    {
      // Intentional anomaly: Unsupported event type
      eventId: 'evt_103_08',
      aggregateId: 'order_103',
      aggregateType: 'Order',
      eventType: 'LoyaltyPointsAwarded',
      sequence: 8,
      timestamp: '2026-02-10T11:10:00.000Z',
      payload: { points: 468, tier: 'gold' },
      metadata: { source: 'rewards-service', correlationId: 'corr_103' },
      schemaVersion: 1,
    },

    // --- Aggregate 4: order_104 (Contains duplicate eventId, duplicate sequence, & invalid transitions) ---
    {
      eventId: 'evt_104_01',
      aggregateId: 'order_104',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T12:00:00.000Z',
      payload: { customerId: 'cust_diego_04', status: 'draft' },
      metadata: { source: 'checkout-api', correlationId: 'corr_104' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_104_02',
      aggregateId: 'order_104',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T12:01:00.000Z',
      payload: { productId: 'sku_headset_pro', name: 'Studio Monitoring Headset', quantity: 1, unitPrice: 215.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_104' },
      schemaVersion: 1,
    },
    {
      // Intentional anomaly: Duplicate eventId & duplicate sequence #2 (at-least-once consumer redelivery)
      eventId: 'evt_104_02',
      aggregateId: 'order_104',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T12:01:01.000Z',
      payload: { productId: 'sku_headset_pro', name: 'Studio Monitoring Headset', quantity: 1, unitPrice: 215.0 },
      metadata: { source: 'cart-service-retry', correlationId: 'corr_104' },
      schemaVersion: 1,
    },
    {
      // Intentional anomaly: Invalid transition (removing absent item)
      eventId: 'evt_104_03',
      aggregateId: 'order_104',
      aggregateType: 'Order',
      eventType: 'ItemRemoved',
      sequence: 3,
      timestamp: '2026-02-10T12:02:10.000Z',
      payload: { productId: 'sku_nonexistent_999' },
      metadata: { source: 'cart-service', correlationId: 'corr_104' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_104_04',
      aggregateId: 'order_104',
      aggregateType: 'Order',
      eventType: 'OrderCancelled',
      sequence: 4,
      timestamp: '2026-02-10T12:03:00.000Z',
      payload: { reason: 'Fraud risk threshold triggered' },
      metadata: { source: 'risk-engine', correlationId: 'corr_104' },
      schemaVersion: 1,
    },
    {
      // Intentional anomaly: Invalid transition (capturing payment after order cancelled)
      eventId: 'evt_104_05',
      aggregateId: 'order_104',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 5,
      timestamp: '2026-02-10T12:03:18.000Z',
      payload: { transactionId: 'tx_race_441', amount: 215.0, currency: 'USD', method: 'card' },
      metadata: { source: 'payments-worker', correlationId: 'corr_104' },
      schemaVersion: 1,
    },

    // --- Aggregate 5: order_105 (Clean multi-item corporate bulk order, 12 events) ---
    {
      eventId: 'evt_105_01',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T13:10:00.000Z',
      payload: { customerId: 'cust_acme_corp', status: 'draft' },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105', accountTier: 'enterprise' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_02',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T13:11:05.000Z',
      payload: { productId: 'sku_laptop_stand', name: 'CNC Aluminum Laptop Stand', quantity: 5, unitPrice: 78.0 },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_03',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-02-10T13:11:40.000Z',
      payload: { productId: 'sku_mouse_ergo', name: 'Wireless Ergonomic Mouse', quantity: 5, unitPrice: 92.0 },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_04',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 4,
      timestamp: '2026-02-10T13:12:15.000Z',
      payload: { productId: 'sku_webcam_4k', name: '4K Conference Webcam', quantity: 3, unitPrice: 149.0 },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_05',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 5,
      timestamp: '2026-02-10T13:13:00.000Z',
      payload: { productId: 'sku_hub_usb', name: '7-Port Powered USB Hub', quantity: 5, unitPrice: 45.0 },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_06',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ItemRemoved',
      sequence: 6,
      timestamp: '2026-02-10T13:14:20.000Z',
      payload: { productId: 'sku_webcam_4k', quantity: 1 },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_07',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 7,
      timestamp: '2026-02-10T13:15:10.000Z',
      payload: { productId: 'sku_desk_mat', name: 'Wool Felt Desk Mat', quantity: 5, unitPrice: 36.0 },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_08',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 8,
      timestamp: '2026-02-10T13:16:40.000Z',
      payload: {
        address: {
          street: '100 Congress Ave, Floor 14',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
      metadata: { source: 'b2b-portal', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_09',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 9,
      timestamp: '2026-02-10T13:18:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-orchestrator', correlationId: 'corr_105' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_105_10',
      aggregateId: 'order_105',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 10,
      timestamp: '2026-02-10T13:18:22.000Z',
      payload: { transactionId: 'tx_b2b_88412', amount: 1553.0, currency: 'USD', method: 'ach_wire' },
      metadata: { source: 'payments-worker', correlationId: 'corr_105' },
      schemaVersion: 1,
    },

    // --- Aggregate 6: order_106 (Clean draft-to-paid stream with 8 events) ---
    {
      eventId: 'evt_106_01',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T14:00:00.000Z',
      payload: { customerId: 'cust_hana_06', status: 'draft' },
      metadata: { source: 'mobile-ios', correlationId: 'corr_106' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_106_02',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T14:00:50.000Z',
      payload: { productId: 'sku_mic_usb', name: 'Dynamic Broadcast Microphone', quantity: 1, unitPrice: 249.0 },
      metadata: { source: 'mobile-ios', correlationId: 'corr_106' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_106_03',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-02-10T14:01:30.000Z',
      payload: { productId: 'sku_boom_arm', name: 'Low-Profile Mic Boom Arm', quantity: 1, unitPrice: 99.0 },
      metadata: { source: 'mobile-ios', correlationId: 'corr_106' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_106_04',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 4,
      timestamp: '2026-02-10T14:02:15.000Z',
      payload: { productId: 'sku_pop_filter', name: 'Acoustic Pop Filter', quantity: 1, unitPrice: 24.0 },
      metadata: { source: 'mobile-ios', correlationId: 'corr_106' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_106_05',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 5,
      timestamp: '2026-02-10T14:04:00.000Z',
      payload: {
        address: {
          street: '1201 Third Ave',
          city: 'Seattle',
          state: 'WA',
          postalCode: '98101',
          country: 'US',
        },
      },
      metadata: { source: 'mobile-ios', correlationId: 'corr_106' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_106_06',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 6,
      timestamp: '2026-02-10T14:05:10.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-orchestrator', correlationId: 'corr_106' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_106_07',
      aggregateId: 'order_106',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 7,
      timestamp: '2026-02-10T14:05:25.000Z',
      payload: { transactionId: 'tx_mob_71902', amount: 372.0, currency: 'USD', method: 'apple_pay' },
      metadata: { source: 'payments-worker', correlationId: 'corr_106' },
      schemaVersion: 1,
    },

    // --- Aggregate 7: order_999 (Intentionally malformed / orphan aggregate examples for Anomaly Analysis) ---
    {
      // Orphan aggregate reference: ItemAdded without OrderCreated
      eventId: 'evt_999_01',
      aggregateId: 'order_999',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 1,
      timestamp: '2026-02-10T15:00:00.000Z',
      payload: { productId: 'sku_chair_ergo', name: 'Mesh Task Chair', quantity: 1, unitPrice: 680.0 },
      metadata: { source: 'legacy-importer' },
      schemaVersion: 1,
    },
    {
      // Invalid timestamp & invalid payload (negative quantity)
      eventId: 'evt_999_02',
      aggregateId: 'order_999',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: 'not-a-valid-timestamp',
      payload: { productId: 'sku_lamp_led', quantity: -2, unitPrice: 65.0 },
      metadata: { source: 'legacy-importer' },
      schemaVersion: 1,
    },
    {
      // Missing eventId
      eventId: '',
      aggregateId: 'order_999',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 3,
      timestamp: '2026-02-10T15:04:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'legacy-importer' },
      schemaVersion: 1,
    },

    // --- Aggregate 8: order_107 (Clean checkout flow, 7 events) ---
    {
      eventId: 'evt_107_01',
      aggregateId: 'order_107',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-02-10T16:00:00.000Z',
      payload: { customerId: 'cust_omar_07', status: 'draft' },
      metadata: { source: 'checkout-api', correlationId: 'corr_107' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_107_02',
      aggregateId: 'order_107',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-02-10T16:01:00.000Z',
      payload: { productId: 'sku_keycap_pbt', name: 'PBT Dye-Sub Keycap Set', quantity: 2, unitPrice: 64.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_107' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_107_03',
      aggregateId: 'order_107',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-02-10T16:02:10.000Z',
      payload: { productId: 'sku_switch_pack', name: 'Linear Switches (70 Pack)', quantity: 1, unitPrice: 38.0 },
      metadata: { source: 'cart-service', correlationId: 'corr_107' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_107_04',
      aggregateId: 'order_107',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 4,
      timestamp: '2026-02-10T16:03:20.000Z',
      payload: {
        address: {
          street: '55 Bloor St W',
          city: 'Toronto',
          state: 'ON',
          postalCode: 'M4W 1A5',
          country: 'CA',
        },
      },
      metadata: { source: 'checkout-api', correlationId: 'corr_107' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_107_05',
      aggregateId: 'order_107',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 5,
      timestamp: '2026-02-10T16:04:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-orchestrator', correlationId: 'corr_107' },
      schemaVersion: 1,
    },
    {
      eventId: 'evt_107_06',
      aggregateId: 'order_107',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 6,
      timestamp: '2026-02-10T16:04:18.000Z',
      payload: { transactionId: 'tx_ca_19401', amount: 166.0, currency: 'CAD', method: 'card' },
      metadata: { source: 'payments-worker', correlationId: 'corr_107' },
      schemaVersion: 1,
    },
  ];

  const normalized = normalizeImportedRecords(rawEvents, DEFAULT_FIELD_MAPPING);
  const anomalies = detectAnomalies(normalized.records, { mode: 'order' });

  // Compute real state at seq 8 for order_101 to build an exact matching snapshot
  const order101At8 = replayAggregateStream('order_101', normalized.records, {
    mode: 'order',
    endSequence: 8,
  });

  // Compute real state at seq 10 for order_105 and introduce realistic projection drift
  const order105At10 = replayAggregateStream('order_105', normalized.records, {
    mode: 'order',
    endSequence: 10,
  });

  const driftedOrder105State: Record<string, unknown> = order105At10.finalState
    ? {
        ...order105At10.finalState,
        subtotal: 1702.0, // Stale subtotal before ItemRemoved seq #6 was projected
        legacyPromoFlag: true, // Extra field not produced by current reducer
      }
    : {};
  delete driftedOrder105State.payment; // Missing field in snapshot

  const snapshots: StateSnapshot[] = [
    {
      id: 'snap_order_101_seq8',
      label: 'order_101 @ seq 8 (Exact Match)',
      aggregateId: 'order_101',
      capturedAt: '2026-02-10T09:08:05.000Z',
      sequence: 8,
      state: order101At8.finalState ?? {},
      metadata: { capturedBy: 'snapshot-cron', storageNode: 'pg-read-01' },
    },
    {
      id: 'snap_order_105_seq10_drift',
      label: 'order_105 @ seq 10 (Projection Drift)',
      aggregateId: 'order_105',
      capturedAt: '2026-02-10T13:19:00.000Z',
      sequence: 10,
      state: driftedOrder105State,
      metadata: { capturedBy: 'legacy-projector', storageNode: 'pg-read-02' },
    },
  ];

  // Create one initial checkpoint for order_105 at seq 5 so checkpoint acceleration is visible
  const order105At5 = replayAggregateStream('order_105', normalized.records, {
    mode: 'order',
    endSequence: 5,
  });
  const checkpoints =
    order105At5.finalState
      ? [createCheckpointFromReplay('order_105', 5, order105At5.finalState, 'order')]
      : [];

  return {
    id: 'proj_ecommerce_demo',
    name: 'E-Commerce Event Stream',
    description:
      'Sample e-commerce order event store with 8 aggregates, 53 events, saved snapshots, checkpoints, and realistic production anomalies for debugging.',
    createdAt: '2026-02-10T09:00:00.000Z',
    updatedAt: '2026-02-10T16:10:00.000Z',
    events: normalized.records,
    rejectedRecords: normalized.rejected,
    rules: DEFAULT_GENERIC_RULES,
    snapshots,
    checkpoints,
    anomalies,
    reviewedAnomalyIds: [],
    defaultReplayMode: 'order',
  };
}

/**
 * Separate clean event stream strictly for deterministic replay demonstrations.
 * Contains ZERO intentional anomalies.
 */
export function buildCleanReplayDemoProject(): EventFoldProject {
  const rawEvents: Record<string, unknown>[] = [
    // clean_order_201: Full lifecycle (8 events)
    {
      eventId: 'cln_201_01',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-03-01T08:00:00.000Z',
      payload: { customerId: 'user_elena', status: 'draft' },
      metadata: { source: 'checkout-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_201_02',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-03-01T08:01:00.000Z',
      payload: { productId: 'prod_router_wifi7', name: 'Tri-Band Wi-Fi 7 Router', quantity: 1, unitPrice: 329.0 },
      metadata: { source: 'checkout-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_201_03',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-03-01T08:02:10.000Z',
      payload: { productId: 'prod_cat6a_patch', name: 'Cat6A Patch Cable (2m)', quantity: 4, unitPrice: 11.5 },
      metadata: { source: 'checkout-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_201_04',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'ItemRemoved',
      sequence: 4,
      timestamp: '2026-03-01T08:03:00.000Z',
      payload: { productId: 'prod_cat6a_patch', quantity: 2 },
      metadata: { source: 'checkout-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_201_05',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 5,
      timestamp: '2026-03-01T08:04:15.000Z',
      payload: {
        address: {
          street: '742 Evergreen Terrace',
          city: 'Portland',
          state: 'OR',
          postalCode: '97205',
          country: 'US',
        },
      },
      metadata: { source: 'checkout-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_201_06',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 6,
      timestamp: '2026-03-01T08:05:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_201_07',
      aggregateId: 'clean_order_201',
      aggregateType: 'Order',
      eventType: 'PaymentCaptured',
      sequence: 7,
      timestamp: '2026-03-01T08:05:19.000Z',
      payload: { transactionId: 'tx_clean_201', amount: 352.0, currency: 'USD', method: 'card' },
      metadata: { source: 'billing-service', traceId: 'tr_201' },
      schemaVersion: 1,
    },

    // clean_order_202: Cancelled cleanly before capture (6 events)
    {
      eventId: 'cln_202_01',
      aggregateId: 'clean_order_202',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-03-01T09:10:00.000Z',
      payload: { customerId: 'user_marcus', status: 'draft' },
      metadata: { source: 'checkout-service', traceId: 'tr_202' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_202_02',
      aggregateId: 'clean_order_202',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-03-01T09:11:00.000Z',
      payload: { productId: 'prod_nas_4bay', name: '4-Bay NAS Enclosure', quantity: 1, unitPrice: 489.0 },
      metadata: { source: 'checkout-service', traceId: 'tr_202' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_202_03',
      aggregateId: 'clean_order_202',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 3,
      timestamp: '2026-03-01T09:12:00.000Z',
      payload: {
        address: {
          street: '1900 Market St',
          city: 'Denver',
          state: 'CO',
          postalCode: '80202',
          country: 'US',
        },
      },
      metadata: { source: 'checkout-service', traceId: 'tr_202' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_202_04',
      aggregateId: 'clean_order_202',
      aggregateType: 'Order',
      eventType: 'OrderSubmitted',
      sequence: 4,
      timestamp: '2026-03-01T09:13:00.000Z',
      payload: { status: 'submitted' },
      metadata: { source: 'order-service', traceId: 'tr_202' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_202_05',
      aggregateId: 'clean_order_202',
      aggregateType: 'Order',
      eventType: 'OrderCancelled',
      sequence: 5,
      timestamp: '2026-03-01T09:14:30.000Z',
      payload: { reason: 'Customer switched to 6-bay model' },
      metadata: { source: 'order-service', traceId: 'tr_202' },
      schemaVersion: 1,
    },

    // clean_order_203: Active draft order with multiple modifications (5 events)
    {
      eventId: 'cln_203_01',
      aggregateId: 'clean_order_203',
      aggregateType: 'Order',
      eventType: 'OrderCreated',
      sequence: 1,
      timestamp: '2026-03-01T10:00:00.000Z',
      payload: { customerId: 'user_sophia', status: 'draft' },
      metadata: { source: 'web-storefront', traceId: 'tr_203' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_203_02',
      aggregateId: 'clean_order_203',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 2,
      timestamp: '2026-03-01T10:01:20.000Z',
      payload: { productId: 'prod_ups_1500', name: '1500VA Sinewave UPS', quantity: 1, unitPrice: 239.0 },
      metadata: { source: 'web-storefront', traceId: 'tr_203' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_203_03',
      aggregateId: 'clean_order_203',
      aggregateType: 'Order',
      eventType: 'ItemAdded',
      sequence: 3,
      timestamp: '2026-03-01T10:02:10.000Z',
      payload: { productId: 'prod_surge_bar', name: 'Rackmount PDU 8-Outlet', quantity: 2, unitPrice: 54.0 },
      metadata: { source: 'web-storefront', traceId: 'tr_203' },
      schemaVersion: 1,
    },
    {
      eventId: 'cln_203_04',
      aggregateId: 'clean_order_203',
      aggregateType: 'Order',
      eventType: 'ShippingAddressUpdated',
      sequence: 4,
      timestamp: '2026-03-01T10:04:00.000Z',
      payload: {
        address: {
          street: '350 Fifth Ave',
          city: 'New York',
          state: 'NY',
          postalCode: '10118',
          country: 'US',
        },
      },
      metadata: { source: 'web-storefront', traceId: 'tr_203' },
      schemaVersion: 1,
    },
  ];

  const normalized = normalizeImportedRecords(rawEvents, DEFAULT_FIELD_MAPPING);
  const anomalies = detectAnomalies(normalized.records, { mode: 'order' });

  const replay201 = replayAggregateStream('clean_order_201', normalized.records, {
    mode: 'order',
    endSequence: 7,
  });

  const snapshots: StateSnapshot[] = [
    {
      id: 'snap_clean_201_final',
      label: 'clean_order_201 @ seq 7 (Verified)',
      aggregateId: 'clean_order_201',
      capturedAt: '2026-03-01T08:06:00.000Z',
      sequence: 7,
      state: replay201.finalState ?? {},
      metadata: { verifiedBy: 'replay-engine', configFingerprint: computeConfigFingerprint('order') },
    },
  ];

  return {
    id: 'proj_clean_replay_demo',
    name: 'Clean Order Replay Demo',
    description:
      'Anomaly-free event stream dedicated to clean time-travel debugging, deterministic replay, and verified snapshot comparison.',
    createdAt: '2026-03-01T08:00:00.000Z',
    updatedAt: '2026-03-01T10:05:00.000Z',
    events: normalized.records,
    rejectedRecords: [],
    rules: DEFAULT_GENERIC_RULES,
    snapshots,
    checkpoints: [],
    anomalies,
    reviewedAnomalyIds: [],
    defaultReplayMode: 'order',
  };
}

/**
 * Generates a synthetic clean event stream of arbitrary size (e.g. 10,000 or 100,000 events)
 * for local performance benchmarking of indexing, pagination, anomaly scanning, and replay.
 */
export function generateSyntheticBenchmarkEvents(
  totalEvents: number,
  eventsPerAggregate = 10
): StoredEventRecord[] {
  const records: StoredEventRecord[] = new Array(totalEvents);
  const baseMs = Date.parse('2026-01-01T00:00:00.000Z');
  const perAgg = Math.max(4, eventsPerAggregate);

  for (let i = 0; i < totalEvents; i++) {
    const aggNum = Math.floor(i / perAgg) + 1;
    const seq = (i % perAgg) + 1;
    const aggregateId = `bench_order_${String(aggNum).padStart(5, '0')}`;
    const eventId = `bench_evt_${String(i + 1).padStart(7, '0')}`;
    const timestamp = new Date(baseMs + i * 1000).toISOString();

    let eventType: string;
    let payload: Record<string, unknown>;

    if (seq === 1) {
      eventType = 'OrderCreated';
      payload = { customerId: `cust_${aggNum}`, status: 'draft' };
    } else if (seq === perAgg - 1) {
      eventType = 'OrderSubmitted';
      payload = { status: 'submitted' };
    } else if (seq === perAgg) {
      eventType = 'PaymentCaptured';
      payload = { transactionId: `tx_${aggNum}`, amount: 99.0, currency: 'USD' };
    } else if (seq === perAgg - 2) {
      eventType = 'ShippingAddressUpdated';
      payload = {
        address: { street: `${aggNum} Market St`, city: 'Seattle', country: 'US' },
      };
    } else {
      eventType = 'ItemAdded';
      payload = {
        productId: `sku_${seq}`,
        name: `Component ${seq}`,
        quantity: 1,
        unitPrice: 25.0,
      };
    }

    const normalized = {
      eventId,
      aggregateId,
      aggregateType: 'Order',
      eventType,
      sequence: seq,
      timestamp,
      payload,
      metadata: { source: 'benchmark-generator' },
      schemaVersion: 1,
    };

    records[i] = {
      recordKey: `rec_${i}_${eventId}`,
      importIndex: i,
      normalized,
      rawRecord: normalized,
      isValid: true,
      validationIssues: [],
    };
  }

  return records;
}
