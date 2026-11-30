import type {
  AggregateIndex,
  AggregateSummary,
  OrderingConflict,
  OrderingStrategy,
  StoredEventRecord,
} from '../../types';
import { isValidIsoTimestamp } from '../../utils/hash';

function parseTimestampMs(ts: string): number {
  if (!isValidIsoTimestamp(ts)) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/**
 * Deterministic ordering with stable tie-breaking using eventId,
 * then original importIndex if eventIds are duplicated.
 * Never mutates the input array.
 */
export function orderEvents(
  events: readonly StoredEventRecord[],
  strategy: OrderingStrategy
): StoredEventRecord[] {
  const copy = [...events];
  copy.sort((a, b) => {
    if (strategy === 'import') {
      return a.importIndex - b.importIndex;
    }

    if (strategy === 'sequence') {
      const seqA = Number.isFinite(a.normalized.sequence)
        ? a.normalized.sequence
        : Number.POSITIVE_INFINITY;
      const seqB = Number.isFinite(b.normalized.sequence)
        ? b.normalized.sequence
        : Number.POSITIVE_INFINITY;
      if (seqA !== seqB) return seqA - seqB;
    } else if (strategy === 'timestamp') {
      const tsA = parseTimestampMs(a.normalized.timestamp);
      const tsB = parseTimestampMs(b.normalized.timestamp);
      if (tsA !== tsB) return tsA - tsB;
    }

    // Deterministic tie-breaker: eventId lexicographical, then importIndex
    const idCmp = (a.normalized.eventId || '').localeCompare(b.normalized.eventId || '');
    if (idCmp !== 0) return idCmp;
    return a.importIndex - b.importIndex;
  });
  return copy;
}

/**
 * Detects explicit conflicts where sequence order disagrees with timestamp order
 * within a single aggregate stream.
 */
export function detectOrderingConflicts(
  aggregateEvents: readonly StoredEventRecord[]
): OrderingConflict[] {
  const conflicts: OrderingConflict[] = [];
  const validSeqEvents = aggregateEvents.filter(
    (e) =>
      Number.isFinite(e.normalized.sequence) &&
      e.normalized.sequence > 0 &&
      isValidIsoTimestamp(e.normalized.timestamp)
  );

  const bySequence = orderEvents(validSeqEvents, 'sequence');
  for (let i = 1; i < bySequence.length; i++) {
    const prev = bySequence[i - 1];
    const curr = bySequence[i];
    if (curr.normalized.sequence <= prev.normalized.sequence) {
      continue;
    }
    const prevMs = Date.parse(prev.normalized.timestamp);
    const currMs = Date.parse(curr.normalized.timestamp);
    if (currMs < prevMs) {
      conflicts.push({
        aggregateId: curr.normalized.aggregateId,
        eventAId: prev.normalized.eventId,
        eventASequence: prev.normalized.sequence,
        eventATimestamp: prev.normalized.timestamp,
        eventBId: curr.normalized.eventId,
        eventBSequence: curr.normalized.sequence,
        eventBTimestamp: curr.normalized.timestamp,
        description: `Sequence #${curr.normalized.sequence} (${curr.normalized.eventId}) has an earlier timestamp (${curr.normalized.timestamp}) than sequence #${prev.normalized.sequence} (${prev.normalized.eventId} at ${prev.normalized.timestamp}).`,
      });
    }
  }
  return conflicts;
}

/**
 * Builds efficient O(N) aggregate, eventId, and sequence indexes for fast
 * filtering, timeline navigation, and replay lookups even at 100,000+ events.
 */
export function buildAggregateIndex(events: readonly StoredEventRecord[]): AggregateIndex {
  const byAggregate = new Map<string, StoredEventRecord[]>();
  const byEventId = new Map<string, StoredEventRecord[]>();
  const sequenceLookup = new Map<string, Map<number, StoredEventRecord[]>>();
  const eventTypeSet = new Set<string>();
  const aggregateTypeSet = new Set<string>();
  const schemaVersionSet = new Set<number>();

  for (let i = 0; i < events.length; i++) {
    const rec = events[i];
    const aggId = rec.normalized.aggregateId || '(missing)';
    let aggList = byAggregate.get(aggId);
    if (!aggList) {
      aggList = [];
      byAggregate.set(aggId, aggList);
    }
    aggList.push(rec);

    const evtId = rec.normalized.eventId;
    if (evtId) {
      let idList = byEventId.get(evtId);
      if (!idList) {
        idList = [];
        byEventId.set(evtId, idList);
      }
      idList.push(rec);
    }

    let seqMap = sequenceLookup.get(aggId);
    if (!seqMap) {
      seqMap = new Map<number, StoredEventRecord[]>();
      sequenceLookup.set(aggId, seqMap);
    }
    const seq = rec.normalized.sequence;
    let seqList = seqMap.get(seq);
    if (!seqList) {
      seqList = [];
      seqMap.set(seq, seqList);
    }
    seqList.push(rec);

    if (rec.normalized.eventType) eventTypeSet.add(rec.normalized.eventType);
    if (rec.normalized.aggregateType) aggregateTypeSet.add(rec.normalized.aggregateType);
    if (Number.isFinite(rec.normalized.schemaVersion)) {
      schemaVersionSet.add(rec.normalized.schemaVersion);
    }
  }

  const summaries: AggregateSummary[] = [];
  for (const [aggregateId, list] of byAggregate.entries()) {
    let validCount = 0;
    let invalidCount = 0;
    let minSeq = Number.POSITIVE_INFINITY;
    let maxSeq = Number.NEGATIVE_INFINITY;
    let firstTs = '';
    let lastTs = '';
    let firstMs = Number.POSITIVE_INFINITY;
    let lastMs = Number.NEGATIVE_INFINITY;
    const types = new Set<string>();
    const aggregateType = list[0]?.normalized.aggregateType || 'Unknown';

    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.isValid) validCount++;
      else invalidCount++;
      if (Number.isFinite(e.normalized.sequence) && e.normalized.sequence > 0) {
        if (e.normalized.sequence < minSeq) minSeq = e.normalized.sequence;
        if (e.normalized.sequence > maxSeq) maxSeq = e.normalized.sequence;
      }
      if (isValidIsoTimestamp(e.normalized.timestamp)) {
        const ms = Date.parse(e.normalized.timestamp);
        if (ms < firstMs) {
          firstMs = ms;
          firstTs = e.normalized.timestamp;
        }
        if (ms > lastMs) {
          lastMs = ms;
          lastTs = e.normalized.timestamp;
        }
      }
      if (e.normalized.eventType) types.add(e.normalized.eventType);
    }

    const conflicts = detectOrderingConflicts(list);

    summaries.push({
      aggregateId,
      aggregateType,
      eventCount: list.length,
      validCount,
      invalidCount,
      minSequence: minSeq === Number.POSITIVE_INFINITY ? 0 : minSeq,
      maxSequence: maxSeq === Number.NEGATIVE_INFINITY ? 0 : maxSeq,
      firstTimestamp: firstTs,
      lastTimestamp: lastTs,
      eventTypes: Array.from(types).sort(),
      hasOrderingConflict: conflicts.length > 0,
    });
  }

  summaries.sort((a, b) => a.aggregateId.localeCompare(b.aggregateId));

  return {
    byAggregate,
    byEventId,
    sequenceLookup,
    summaries,
    eventTypes: Array.from(eventTypeSet).sort(),
    aggregateTypes: Array.from(aggregateTypeSet).sort(),
    schemaVersions: Array.from(schemaVersionSet).sort((a, b) => a - b),
  };
}
