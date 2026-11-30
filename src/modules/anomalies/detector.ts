import type {
  Anomaly,
  AnomalyCategory,
  AnomalySeverity,
  GenericReducerRule,
  ReplayMode,
  StoredEventRecord,
} from '../../types';
import { fnv1aHash, isValidIsoTimestamp } from '../../utils/hash';
import { detectOrderingConflicts, orderEvents } from '../events/indexing';
import { BUILTIN_ORDER_EVENT_TYPES } from '../reducers/orderReducer';
import { replayAggregateStream } from '../replay/engine';

export interface AnomalyDetectionOptions {
  mode: ReplayMode;
  rules?: GenericReducerRule[];
  expectedSchemaVersion?: number;
  knownAggregateIds?: Set<string>;
  onProgress?: (percent: number) => void;
}

const SEVERITY_RANK: Record<AnomalySeverity, number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
  Informational: 4,
};

function makeAnomaly(params: {
  severity: AnomalySeverity;
  category: AnomalyCategory;
  aggregateId: string;
  eventId: string;
  recordKey?: string;
  sequence: number | null;
  description: string;
  suggestedResolution: string;
  salt?: string;
}): Anomaly {
  const hashInput = `${params.category}|${params.aggregateId}|${params.eventId}|${params.sequence ?? 'null'}|${params.recordKey ?? ''}|${params.salt ?? params.description}`;
  return {
    id: `anm_${fnv1aHash(hashInput)}`,
    severity: params.severity,
    category: params.category,
    aggregateId: params.aggregateId || '(missing)',
    eventId: params.eventId || '(missing)',
    recordKey: params.recordKey,
    sequence: params.sequence,
    description: params.description,
    suggestedResolution: params.suggestedResolution,
  };
}

function validateOrderPayloadStructure(event: StoredEventRecord): string | null {
  const { eventType, payload } = event.normalized;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Payload is not a plain JSON object.';
  }
  switch (eventType) {
    case 'OrderCreated':
      if (typeof payload.customerId !== 'string' || !payload.customerId.trim()) {
        return 'OrderCreated payload is missing required string field "customerId".';
      }
      return null;
    case 'ItemAdded':
      if (typeof payload.productId !== 'string' || !payload.productId.trim()) {
        return 'ItemAdded payload is missing required string field "productId".';
      }
      if (typeof payload.quantity !== 'number' || !Number.isFinite(payload.quantity) || payload.quantity <= 0) {
        return 'ItemAdded payload requires positive number "quantity".';
      }
      if (typeof payload.unitPrice !== 'number' || !Number.isFinite(payload.unitPrice) || payload.unitPrice < 0) {
        return 'ItemAdded payload requires non-negative number "unitPrice".';
      }
      return null;
    case 'ItemRemoved':
      if (typeof payload.productId !== 'string' || !payload.productId.trim()) {
        return 'ItemRemoved payload is missing required string field "productId".';
      }
      return null;
    case 'ShippingAddressUpdated': {
      const addr =
        payload.address && typeof payload.address === 'object' && !Array.isArray(payload.address)
          ? (payload.address as Record<string, unknown>)
          : payload;
      if (!addr || Object.keys(addr).length === 0) {
        return 'ShippingAddressUpdated payload contains no address properties.';
      }
      return null;
    }
    case 'PaymentCaptured':
      if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount) || payload.amount <= 0) {
        return 'PaymentCaptured payload requires positive number "amount".';
      }
      return null;
    default:
      return null;
  }
}

/**
 * Real deterministic anomaly detection engine.
 * Detects all 14 structural, temporal, schema, referential, and state-transition anomaly categories.
 * Every reported anomaly is backed by concrete event records and validation rules.
 */
export function detectAnomalies(
  events: readonly StoredEventRecord[],
  options: AnomalyDetectionOptions
): Anomaly[] {
  const anomalies: Anomaly[] = [];
  const total = events.length;
  if (total === 0) {
    options.onProgress?.(100);
    return anomalies;
  }

  const rules = options.rules ?? [];
  const supportedGenericTypes = new Set(rules.map((r) => r.eventType));
  const seenEventIds = new Map<string, StoredEventRecord>();
  const byAggregate = new Map<string, StoredEventRecord[]>();
  const schemaVersionsByType = new Map<string, Map<number, number>>();

  // Pass 1: Record-level checks & grouping
  for (let i = 0; i < total; i++) {
    const rec = events[i];
    const evt = rec.normalized;
    const seqVal = Number.isFinite(evt.sequence) && evt.sequence > 0 ? evt.sequence : null;

    // 1. Missing event ID
    if (!evt.eventId || !evt.eventId.trim()) {
      anomalies.push(
        makeAnomaly({
          severity: 'Critical',
          category: 'MISSING_EVENT_ID',
          aggregateId: evt.aggregateId,
          eventId: '(missing)',
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Imported record #${rec.importIndex + 1} is missing a required eventId.`,
          suggestedResolution:
            'Assign a globally unique deterministic eventId at the producer before appending to the event store.',
        })
      );
    } else {
      // 2. Duplicate event ID
      const firstSeen = seenEventIds.get(evt.eventId);
      if (firstSeen) {
        anomalies.push(
          makeAnomaly({
            severity: 'Critical',
            category: 'DUPLICATE_EVENT_ID',
            aggregateId: evt.aggregateId,
            eventId: evt.eventId,
            recordKey: rec.recordKey,
            sequence: seqVal,
            description: `Duplicate eventId "${evt.eventId}" detected (first appeared on aggregate "${firstSeen.normalized.aggregateId}" at import row #${firstSeen.importIndex + 1}, repeated at row #${rec.importIndex + 1}).`,
            suggestedResolution:
              'Deduplicate redelivered messages using an idempotency key or unique constraint on eventId.',
            salt: `dup_${rec.importIndex}`,
          })
        );
      } else {
        seenEventIds.set(evt.eventId, rec);
      }
    }

    // 3. Missing aggregate ID
    if (!evt.aggregateId || !evt.aggregateId.trim()) {
      anomalies.push(
        makeAnomaly({
          severity: 'Critical',
          category: 'MISSING_AGGREGATE_ID',
          aggregateId: '(missing)',
          eventId: evt.eventId,
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Event "${evt.eventId || `row #${rec.importIndex + 1}`}" has no aggregateId and cannot be routed to a stream.`,
          suggestedResolution:
            'Ensure every persisted domain event carries its owning aggregateId.',
        })
      );
    } else {
      let list = byAggregate.get(evt.aggregateId);
      if (!list) {
        list = [];
        byAggregate.set(evt.aggregateId, list);
      }
      list.push(rec);
    }

    // 4. Missing event type
    if (!evt.eventType || !evt.eventType.trim()) {
      anomalies.push(
        makeAnomaly({
          severity: 'High',
          category: 'MISSING_EVENT_TYPE',
          aggregateId: evt.aggregateId,
          eventId: evt.eventId,
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Event "${evt.eventId || `row #${rec.importIndex + 1}`}" is missing an eventType discriminator.`,
          suggestedResolution:
            'Populate eventType with a registered domain event name before serialization.',
        })
      );
    } else {
      // Track schema version counts per eventType
      let verMap = schemaVersionsByType.get(evt.eventType);
      if (!verMap) {
        verMap = new Map<number, number>();
        schemaVersionsByType.set(evt.eventType, verMap);
      }
      verMap.set(evt.schemaVersion, (verMap.get(evt.schemaVersion) ?? 0) + 1);

      // 10. Unsupported event type
      const isSupported =
        options.mode === 'order'
          ? BUILTIN_ORDER_EVENT_TYPES.has(evt.eventType)
          : supportedGenericTypes.has(evt.eventType);
      if (!isSupported) {
        anomalies.push(
          makeAnomaly({
            severity: 'Medium',
            category: 'UNSUPPORTED_EVENT_TYPE',
            aggregateId: evt.aggregateId,
            eventId: evt.eventId,
            recordKey: rec.recordKey,
            sequence: seqVal,
            description:
              options.mode === 'order'
                ? `Event type "${evt.eventType}" is not supported by the built-in Order aggregate reducer.`
                : `Event type "${evt.eventType}" has no matching rule in the generic reducer configuration.`,
            suggestedResolution:
              options.mode === 'order'
                ? 'Add a handler for this event type or switch to Generic Reducer mode and define a declarative rule.'
                : 'Define a declarative reducer rule for this event type in Replay Studio.',
          })
        );
      }
    }

    // 5. Invalid timestamp
    if (!isValidIsoTimestamp(evt.timestamp)) {
      anomalies.push(
        makeAnomaly({
          severity: 'High',
          category: 'INVALID_TIMESTAMP',
          aggregateId: evt.aggregateId,
          eventId: evt.eventId,
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Event "${evt.eventId || `row #${rec.importIndex + 1}`}" has an invalid timestamp: "${evt.timestamp || '(empty)'}".`,
          suggestedResolution:
            'Normalize timestamps to UTC ISO-8601 format (e.g. 2026-01-01T10:00:00.000Z).',
        })
      );
    }

    // 12. Invalid payload structure (malformed JSON during import OR missing required fields)
    const payloadImportIssue = rec.validationIssues.find((iss) => iss.field === 'payload');
    if (payloadImportIssue) {
      anomalies.push(
        makeAnomaly({
          severity: 'High',
          category: 'INVALID_PAYLOAD_STRUCTURE',
          aggregateId: evt.aggregateId,
          eventId: evt.eventId,
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Payload parsing error on "${evt.eventId}": ${payloadImportIssue.message}`,
          suggestedResolution:
            'Repair the serialized JSON payload in the source record before replaying.',
        })
      );
    } else if (options.mode === 'order' && evt.eventType && BUILTIN_ORDER_EVENT_TYPES.has(evt.eventType)) {
      const payloadErr = validateOrderPayloadStructure(rec);
      if (payloadErr) {
        anomalies.push(
          makeAnomaly({
            severity: 'High',
            category: 'INVALID_PAYLOAD_STRUCTURE',
            aggregateId: evt.aggregateId,
            eventId: evt.eventId,
            recordKey: rec.recordKey,
            sequence: seqVal,
            description: payloadErr,
            suggestedResolution:
              'Validate event payloads against the event schema contract prior to persistence.',
          })
        );
      }
    }

    // Schema version validity check (<= 0 or mismatch with explicit expectedSchemaVersion)
    if (!Number.isInteger(evt.schemaVersion) || evt.schemaVersion < 1) {
      anomalies.push(
        makeAnomaly({
          severity: 'Medium',
          category: 'SCHEMA_VERSION_MISMATCH',
          aggregateId: evt.aggregateId,
          eventId: evt.eventId,
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Event "${evt.eventId}" specifies invalid schemaVersion "${evt.schemaVersion}".`,
          suggestedResolution: 'Set schemaVersion to a positive integer matching the event contract.',
        })
      );
    } else if (
      options.expectedSchemaVersion !== undefined &&
      evt.schemaVersion !== options.expectedSchemaVersion
    ) {
      anomalies.push(
        makeAnomaly({
          severity: 'Medium',
          category: 'SCHEMA_VERSION_MISMATCH',
          aggregateId: evt.aggregateId,
          eventId: evt.eventId,
          recordKey: rec.recordKey,
          sequence: seqVal,
          description: `Event "${evt.eventId}" (${evt.eventType}) uses schemaVersion v${evt.schemaVersion}, expected v${options.expectedSchemaVersion}.`,
          suggestedResolution: 'Apply an upcaster or schema migration before replaying mixed versions.',
        })
      );
    }

    if (options.onProgress && i % Math.max(1, Math.floor(total / 20)) === 0) {
      options.onProgress(Math.round((i / total) * 40));
    }
  }

  // Pass 1b: Detect mixed schema versions within the same eventType (when no single expectedSchemaVersion was forced)
  if (options.expectedSchemaVersion === undefined) {
    for (const [eventType, verMap] of schemaVersionsByType.entries()) {
      if (verMap.size > 1) {
        // Majority version is treated as baseline; minority versions flagged
        let majorityVer = 1;
        let maxCount = -1;
        for (const [ver, count] of verMap.entries()) {
          if (count > maxCount || (count === maxCount && ver < majorityVer)) {
            maxCount = count;
            majorityVer = ver;
          }
        }
        for (const rec of events) {
          if (
            rec.normalized.eventType === eventType &&
            rec.normalized.schemaVersion !== majorityVer &&
            rec.normalized.schemaVersion >= 1
          ) {
            anomalies.push(
              makeAnomaly({
                severity: 'Low',
                category: 'SCHEMA_VERSION_MISMATCH',
                aggregateId: rec.normalized.aggregateId,
                eventId: rec.normalized.eventId,
                recordKey: rec.recordKey,
                sequence: rec.normalized.sequence > 0 ? rec.normalized.sequence : null,
                description: `Event "${rec.normalized.eventId}" (${eventType}) uses schemaVersion v${rec.normalized.schemaVersion}, diverging from stream majority v${majorityVer}.`,
                suggestedResolution:
                  'Verify upcaster compatibility between schema versions before running state projections.',
              })
            );
          }
        }
      }
    }
  }

  // Pass 2: Per-aggregate stream checks (sequences, timestamps, unknown aggregate, state transitions)
  const aggregateEntries = Array.from(byAggregate.entries());
  const aggTotal = aggregateEntries.length;

  for (let aIdx = 0; aIdx < aggTotal; aIdx++) {
    const [aggregateId, aggEvents] = aggregateEntries[aIdx];

    if (options.onProgress && aIdx % Math.max(1, Math.floor(aggTotal / 20)) === 0) {
      options.onProgress(40 + Math.round((aIdx / Math.max(1, aggTotal)) * 60));
    }

    // Check unknown aggregate reference
    if (options.knownAggregateIds && !options.knownAggregateIds.has(aggregateId)) {
      const first = aggEvents[0];
      anomalies.push(
        makeAnomaly({
          severity: 'High',
          category: 'UNKNOWN_AGGREGATE_REFERENCE',
          aggregateId,
          eventId: first?.normalized.eventId ?? '(none)',
          recordKey: first?.recordKey,
          sequence: first?.normalized.sequence ?? null,
          description: `Aggregate "${aggregateId}" is not present in the known aggregate registry (${aggEvents.length} event(s)).`,
          suggestedResolution:
            'Verify aggregateId routing or confirm whether the aggregate creation stream was omitted from export.',
        })
      );
    }

    // Sequence map for duplicate sequences & gaps
    const seqCounts = new Map<number, StoredEventRecord[]>();
    const validSeqNumbers: number[] = [];
    for (const rec of aggEvents) {
      const seq = rec.normalized.sequence;
      if (Number.isInteger(seq) && seq >= 1) {
        let bucket = seqCounts.get(seq);
        if (!bucket) {
          bucket = [];
          seqCounts.set(seq, bucket);
        }
        bucket.push(rec);
        validSeqNumbers.push(seq);
      }
    }

    // 6. Duplicate sequence numbers within an aggregate
    for (const [seq, bucket] of seqCounts.entries()) {
      if (bucket.length > 1) {
        const ids = bucket.map((b) => b.normalized.eventId || '(missing)').join(', ');
        for (let b = 1; b < bucket.length; b++) {
          const dupRec = bucket[b];
          anomalies.push(
            makeAnomaly({
              severity: 'Critical',
              category: 'DUPLICATE_SEQUENCE',
              aggregateId,
              eventId: dupRec.normalized.eventId,
              recordKey: dupRec.recordKey,
              sequence: seq,
              description: `Aggregate "${aggregateId}" has ${bucket.length} events competing for sequence #${seq} (${ids}).`,
              suggestedResolution:
                'Enforce optimistic concurrency control (unique index on aggregateId + sequence) in the event store.',
              salt: `dupseq_${seq}_${b}`,
            })
          );
        }
      }
    }

    // 7. Sequence gaps
    const uniqueSeqs = Array.from(new Set(validSeqNumbers)).sort((a, b) => a - b);
    if (uniqueSeqs.length > 0) {
      // Gap before first event (e.g. stream starts at sequence 2 or 3)
      if (uniqueSeqs[0] > 1) {
        const firstEvent = seqCounts.get(uniqueSeqs[0])?.[0];
        anomalies.push(
          makeAnomaly({
            severity: 'High',
            category: 'SEQUENCE_GAP',
            aggregateId,
            eventId: firstEvent?.normalized.eventId ?? '(none)',
            recordKey: firstEvent?.recordKey,
            sequence: uniqueSeqs[0],
            description: `Aggregate "${aggregateId}" starts at sequence #${uniqueSeqs[0]} instead of #1 (missing sequence(s) 1..${uniqueSeqs[0] - 1}).`,
            suggestedResolution:
              'Check whether earlier events were truncated, archived, or dropped during export.',
            salt: `gap_start_${uniqueSeqs[0]}`,
          })
        );
      }
      for (let s = 1; s < uniqueSeqs.length; s++) {
        const prevSeq = uniqueSeqs[s - 1];
        const currSeq = uniqueSeqs[s];
        if (currSeq > prevSeq + 1) {
          const afterGapEvent = seqCounts.get(currSeq)?.[0];
          const missingRange =
            currSeq - prevSeq === 2 ? `#${prevSeq + 1}` : `#${prevSeq + 1}..#${currSeq - 1}`;
          anomalies.push(
            makeAnomaly({
              severity: 'High',
              category: 'SEQUENCE_GAP',
              aggregateId,
              eventId: afterGapEvent?.normalized.eventId ?? '(none)',
              recordKey: afterGapEvent?.recordKey,
              sequence: currSeq,
              description: `Sequence gap in aggregate "${aggregateId}": missing sequence ${missingRange} between #${prevSeq} and #${currSeq}.`,
              suggestedResolution:
                'Retrieve missing events from the primary event log or inspect dead-letter queues before replaying.',
              salt: `gap_${prevSeq}_${currSeq}`,
            })
          );
        }
      }
    }

    // 8. Out-of-order timestamps (relative to original import order)
    let prevValidTsMs: number | null = null;
    let prevValidRec: StoredEventRecord | null = null;
    for (const rec of aggEvents) {
      if (!isValidIsoTimestamp(rec.normalized.timestamp)) continue;
      const ms = Date.parse(rec.normalized.timestamp);
      if (prevValidTsMs !== null && prevValidRec !== null && ms < prevValidTsMs) {
        anomalies.push(
          makeAnomaly({
            severity: 'Medium',
            category: 'OUT_OF_ORDER_TIMESTAMP',
            aggregateId,
            eventId: rec.normalized.eventId,
            recordKey: rec.recordKey,
            sequence: rec.normalized.sequence > 0 ? rec.normalized.sequence : null,
            description: `Event "${rec.normalized.eventId}" (${rec.normalized.timestamp}) arrived out of chronological order after "${prevValidRec.normalized.eventId}" (${prevValidRec.normalized.timestamp}).`,
            suggestedResolution:
              'Check producer clock skew (NTP drift) or asynchronous message consumer ordering.',
            salt: `ooo_${rec.importIndex}`,
          })
        );
      }
      prevValidTsMs = ms;
      prevValidRec = rec;
    }

    // 9. Timestamp and sequence disagreement
    const conflicts = detectOrderingConflicts(aggEvents);
    for (const conflict of conflicts) {
      const targetRec = aggEvents.find(
        (e) =>
          e.normalized.eventId === conflict.eventBId &&
          e.normalized.sequence === conflict.eventBSequence
      );
      anomalies.push(
        makeAnomaly({
          severity: 'High',
          category: 'TIMESTAMP_SEQUENCE_DISAGREEMENT',
          aggregateId,
          eventId: conflict.eventBId,
          recordKey: targetRec?.recordKey,
          sequence: conflict.eventBSequence,
          description: conflict.description,
          suggestedResolution:
            'Always rely on monotonic aggregate sequence numbers for deterministic state replay rather than wall-clock timestamps.',
          salt: `disagree_${conflict.eventASequence}_${conflict.eventBSequence}`,
        })
      );
    }

    // 14. Events referencing unknown / uninitialized aggregate in Order mode
    // (When an aggregate stream has events but never begins with OrderCreated)
    if (options.mode === 'order') {
      const orderedBySeq = orderEvents(aggEvents, 'sequence');
      const hasOrderCreated = orderedBySeq.some((e) => e.normalized.eventType === 'OrderCreated');
      if (!hasOrderCreated && orderedBySeq.length > 0) {
        const first = orderedBySeq[0];
        anomalies.push(
          makeAnomaly({
            severity: 'High',
            category: 'UNKNOWN_AGGREGATE_REFERENCE',
            aggregateId,
            eventId: first.normalized.eventId,
            recordKey: first.recordKey,
            sequence: first.normalized.sequence > 0 ? first.normalized.sequence : null,
            description: `Events reference aggregate "${aggregateId}" (starting with ${first.normalized.eventType}), but no OrderCreated event exists for this aggregate.`,
            suggestedResolution:
              'Verify whether the aggregateId is misspelled or if the initial OrderCreated event was lost.',
            salt: `uninit_${aggregateId}`,
          })
        );
      }
    }

    // 13. Invalid state transitions via actual deterministic replay engine
    const replay = replayAggregateStream(aggregateId, aggEvents, {
      mode: options.mode,
      rules,
      orderingStrategy: 'sequence',
      forceFullReplay: true,
    });

    for (const step of replay.steps) {
      if (!step.applied && step.error) {
        // Avoid double-reporting unsupported event types already reported as UNSUPPORTED_EVENT_TYPE
        if (
          step.error.code === 'UNSUPPORTED_EVENT_TYPE' ||
          step.error.code === 'NO_MATCHING_RULE'
        ) {
          continue;
        }
        anomalies.push(
          makeAnomaly({
            severity: 'High',
            category: 'INVALID_STATE_TRANSITION',
            aggregateId,
            eventId: step.eventId,
            recordKey: step.recordKey,
            sequence: step.sequence > 0 ? step.sequence : null,
            description: `Transition rejected (${step.error.code}): ${step.error.message}`,
            suggestedResolution:
              'Inspect preceding events in Replay Studio to identify the violated domain invariant or missing prerequisite event.',
            salt: `trans_${step.stepIndex}_${step.error.code}`,
          })
        );
      }
    }
  }

  anomalies.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const aggDiff = a.aggregateId.localeCompare(b.aggregateId);
    if (aggDiff !== 0) return aggDiff;
    return (a.sequence ?? 0) - (b.sequence ?? 0);
  });

  options.onProgress?.(100);
  return anomalies;
}
