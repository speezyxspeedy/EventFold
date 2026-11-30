import type {
  OrderState,
  ReplayCheckpoint,
  ReplayOptions,
  ReplayResult,
  ReplayStepResult,
  StoredEventRecord,
  TransitionError,
} from '../../types';
import { computeConfigFingerprint, deepClone, generateId } from '../../utils/hash';
import { orderEvents } from '../events/indexing';
import { applyGenericRules } from '../reducers/genericReducer';
import { applyOrderEvent } from '../reducers/orderReducer';

/**
 * Finds the nearest compatible checkpoint for the given aggregate,
 * replay configuration fingerprint, and target sequence range.
 * Never returns a checkpoint whose configFingerprint disagrees with the active replay config.
 */
export function findNearestCompatibleCheckpoint(
  checkpoints: readonly ReplayCheckpoint[] | undefined,
  aggregateId: string,
  configFingerprint: string,
  maxSequence: number,
  minAllowedSequence?: number
): ReplayCheckpoint | null {
  if (!checkpoints || checkpoints.length === 0) return null;

  let best: ReplayCheckpoint | null = null;
  for (const cp of checkpoints) {
    if (cp.aggregateId !== aggregateId) continue;
    if (cp.configFingerprint !== configFingerprint) continue;
    if (cp.lastAppliedSequence > maxSequence) continue;
    if (minAllowedSequence !== undefined && cp.lastAppliedSequence < minAllowedSequence) continue;
    if (!best || cp.lastAppliedSequence > best.lastAppliedSequence) {
      best = cp;
    }
  }
  return best;
}

/**
 * Deterministic event replay engine.
 * Reconstructs aggregate state by applying ordered events without mutating the input stream.
 * Supports:
 * - Built-in Order aggregate reducer
 * - Generic declarative JSON rules reducer
 * - Optional startSequence / endSequence slicing
 * - Compatible checkpoint acceleration (or explicit full replay)
 */
export function replayAggregateStream(
  aggregateId: string,
  allEvents: readonly StoredEventRecord[],
  options: ReplayOptions
): ReplayResult {
  const orderingStrategy = options.orderingStrategy ?? 'sequence';
  const rules = options.rules ?? [];
  const configFingerprint = computeConfigFingerprint(options.mode, rules);

  // Filter events for the selected aggregate without mutating input
  const aggregateEvents = allEvents.filter((e) => e.normalized.aggregateId === aggregateId);
  const ordered = orderEvents(aggregateEvents, orderingStrategy);

  const startSeq = options.startSequence;
  const endSeq = options.endSequence;

  // Determine the full stream slice up to endSeq
  const upToEnd =
    endSeq !== undefined
      ? ordered.filter((e) => e.normalized.sequence <= endSeq)
      : ordered;

  // Select events within [startSeq, endSeq]
  const targetRange =
    startSeq !== undefined
      ? upToEnd.filter((e) => e.normalized.sequence >= startSeq)
      : upToEnd;

  let currentState: Record<string, unknown> | null = null;
  let usedCheckpoint = false;
  let checkpointId: string | undefined;
  let checkpointSequence: number | undefined;
  let eventsToExecute: StoredEventRecord[] = targetRange;

  // Checkpoints are eligible when using sequence ordering and not forced to full replay
  if (
    !options.forceFullReplay &&
    orderingStrategy === 'sequence' &&
    options.checkpoints &&
    options.checkpoints.length > 0 &&
    targetRange.length > 0
  ) {
    const effectiveMaxSeq =
      endSeq ?? targetRange[targetRange.length - 1]?.normalized.sequence ?? 0;
    const minNeededSeq = startSeq !== undefined ? startSeq - 1 : 0;

    // If startSequence is specified > 1, a checkpoint at or below startSeq - 1 can seed initial state.
    // If startSequence is not specified, any compatible checkpoint <= effectiveMaxSeq accelerates replay.
    const candidate =
      startSeq !== undefined && startSeq > 1
        ? findNearestCompatibleCheckpoint(
            options.checkpoints,
            aggregateId,
            configFingerprint,
            minNeededSeq
          )
        : findNearestCompatibleCheckpoint(
            options.checkpoints,
            aggregateId,
            configFingerprint,
            effectiveMaxSeq
          );

    if (candidate) {
      usedCheckpoint = true;
      checkpointId = candidate.id;
      checkpointSequence = candidate.lastAppliedSequence;
      currentState = deepClone(candidate.state);

      if (startSeq !== undefined && startSeq > 1) {
        // Apply any bridge events strictly between checkpoint and startSeq, then targetRange
        eventsToExecute = upToEnd.filter(
          (e) => e.normalized.sequence > candidate.lastAppliedSequence
        );
      } else {
        eventsToExecute = targetRange.filter(
          (e) => e.normalized.sequence > candidate.lastAppliedSequence
        );
      }
    }
  }

  const steps: ReplayStepResult[] = [];
  const errors: TransitionError[] = [];
  let appliedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < eventsToExecute.length; i++) {
    const rec = eventsToExecute[i];
    const evt = rec.normalized;
    const stateBefore = currentState ? deepClone(currentState) : null;

    if (options.mode === 'order') {
      const stepOut = applyOrderEvent(currentState as OrderState | null, evt);
      if (stepOut.applied) {
        appliedCount++;
        currentState = stepOut.nextState as Record<string, unknown> | null;
      } else {
        failedCount++;
        if (stepOut.error) errors.push(stepOut.error);
      }
      steps.push({
        stepIndex: i,
        recordKey: rec.recordKey,
        eventId: evt.eventId,
        eventType: evt.eventType,
        sequence: evt.sequence,
        timestamp: evt.timestamp,
        applied: stepOut.applied,
        error: stepOut.error,
        warnings: stepOut.warnings,
        stateBefore,
        stateAfter: currentState ? deepClone(currentState) : null,
      });
    } else {
      const stepOut = applyGenericRules(currentState, evt, rules);
      if (stepOut.applied) {
        appliedCount++;
        currentState = stepOut.nextState;
      } else {
        failedCount++;
        if (stepOut.error) errors.push(stepOut.error);
      }
      steps.push({
        stepIndex: i,
        recordKey: rec.recordKey,
        eventId: evt.eventId,
        eventType: evt.eventType,
        sequence: evt.sequence,
        timestamp: evt.timestamp,
        applied: stepOut.applied,
        error: stepOut.error,
        warnings: stepOut.warnings,
        stateBefore,
        stateAfter: currentState ? deepClone(currentState) : null,
      });
    }
  }

  return {
    aggregateId,
    mode: options.mode,
    orderingStrategy,
    configFingerprint,
    totalEventsInStream: ordered.length,
    processedCount: eventsToExecute.length,
    appliedCount,
    failedCount,
    usedCheckpoint,
    checkpointId,
    checkpointSequence,
    finalState: currentState ? deepClone(currentState) : null,
    steps,
    errors,
  };
}

export function createCheckpointFromReplay(
  aggregateId: string,
  lastAppliedSequence: number,
  state: Record<string, unknown>,
  mode: ReplayOptions['mode'],
  rules: ReplayOptions['rules'] = []
): ReplayCheckpoint {
  return {
    id: generateId('chk'),
    aggregateId,
    lastAppliedSequence,
    state: deepClone(state),
    createdAt: new Date().toISOString(),
    configFingerprint: computeConfigFingerprint(mode, rules),
    replayMode: mode,
  };
}
