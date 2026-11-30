import type {
  GenericReducerRule,
  ReplayCheckpoint,
  ReplayMode,
  SnapshotComparisonResult,
  StateSnapshot,
  StoredEventRecord,
} from '../../types';
import { generateId } from '../../utils/hash';
import { computeStateDiff } from '../diff/stateDiff';
import { StateSnapshotInputSchema } from '../events/schema';
import { replayAggregateStream } from '../replay/engine';

export interface ParsedSnapshotResult {
  snapshots: StateSnapshot[];
  errors: string[];
}

/**
 * Safely parses and validates one or an array of snapshot JSON definitions.
 */
export function parseSnapshotsJson(rawJson: string): ParsedSnapshotResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { snapshots: [], errors: ['Snapshot JSON input is empty.'] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      snapshots: [],
      errors: [`Invalid JSON syntax: ${(err as Error).message}`],
    };
  }

  const items = Array.isArray(parsed) ? parsed : [parsed];
  const snapshots: StateSnapshot[] = [];
  const errors: string[] = [];

  items.forEach((item, idx) => {
    const res = StateSnapshotInputSchema.safeParse(item);
    if (!res.success) {
      errors.push(
        `Snapshot #${idx + 1}: ${res.error.issues
          .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
          .join('; ')}`
      );
      return;
    }
    const data = res.data;
    snapshots.push({
      id: data.id || generateId('snap'),
      label: data.label,
      aggregateId: data.aggregateId,
      capturedAt: data.capturedAt,
      sequence: data.sequence,
      state: data.state,
      metadata: data.metadata,
    });
  });

  return { snapshots, errors };
}

function collectLeafPaths(obj: unknown, prefix = ''): string[] {
  if (obj === null || typeof obj !== 'object') {
    return prefix ? [prefix] : [];
  }
  if (Array.isArray(obj)) {
    if (obj.length === 0) return prefix ? [prefix] : [];
    const paths: string[] = [];
    obj.forEach((item, idx) => {
      paths.push(...collectLeafPaths(item, `${prefix}[${idx}]`));
    });
    return paths;
  }
  const keys = Object.keys(obj as Record<string, unknown>).sort();
  if (keys.length === 0) return prefix ? [prefix] : [];
  const paths: string[] = [];
  for (const key of keys) {
    const next = prefix ? `${prefix}.${key}` : key;
    paths.push(...collectLeafPaths((obj as Record<string, unknown>)[key], next));
  }
  return paths;
}

export interface CompareSnapshotOptions {
  targetAggregateId?: string;
  mode: ReplayMode;
  rules?: GenericReducerRule[];
  checkpoints?: ReplayCheckpoint[];
}

/**
 * Compares a saved snapshot against the actual deterministic replayed state
 * at the snapshot's sequence number.
 * Refuses to compare snapshots against unrelated aggregates.
 */
export function compareSnapshotWithReplay(
  snapshot: StateSnapshot,
  allEvents: readonly StoredEventRecord[],
  options: CompareSnapshotOptions
): SnapshotComparisonResult {
  const targetAggregateId = options.targetAggregateId ?? snapshot.aggregateId;

  // Guard: do not compare snapshots against unrelated aggregates
  if (targetAggregateId !== snapshot.aggregateId) {
    const emptyDiff = computeStateDiff(null, null);
    return {
      snapshot,
      targetAggregateId,
      aggregateMismatch: true,
      sequenceMismatch: false,
      replayedSequence: null,
      replayedState: null,
      matchingFields: [],
      missingFields: [],
      extraFields: [],
      differentValues: [],
      diff: emptyDiff,
      replayErrors: [],
    };
  }

  const replay = replayAggregateStream(snapshot.aggregateId, allEvents, {
    mode: options.mode,
    rules: options.rules,
    orderingStrategy: 'sequence',
    endSequence: snapshot.sequence,
    checkpoints: options.checkpoints,
  });

  const lastAppliedStep = [...replay.steps].reverse().find((s) => s.applied);
  const replayedSequence =
    lastAppliedStep?.sequence ??
    (replay.usedCheckpoint ? replay.checkpointSequence ?? null : null);

  const sequenceMismatch = replayedSequence !== snapshot.sequence;

  // Diff convention:
  // before = replayedState (ground truth from event stream)
  // after  = snapshot.state (saved snapshot being audited)
  // -> 'removed' means field present in replayed state but MISSING from snapshot
  // -> 'added'   means EXTRA field present in snapshot but absent from replayed state
  // -> 'modified' means DIFFERENT value between replayed state and snapshot
  const diff = computeStateDiff(replay.finalState, snapshot.state);

  const missingFields = diff.entries.filter((e) => e.changeType === 'removed');
  const extraFields = diff.entries.filter((e) => e.changeType === 'added');
  const differentValues = diff.entries.filter((e) => e.changeType === 'modified');

  const changedPathSet = new Set(diff.entries.map((e) => e.path));
  const replayedLeafPaths = replay.finalState ? collectLeafPaths(replay.finalState) : [];
  const snapshotLeafPaths = new Set(collectLeafPaths(snapshot.state));

  const matchingFields = replayedLeafPaths.filter((p) => {
    if (!snapshotLeafPaths.has(p)) return false;
    for (const changed of changedPathSet) {
      if (p === changed || p.startsWith(`${changed}.`) || p.startsWith(`${changed}[`)) {
        return false;
      }
    }
    return true;
  });

  return {
    snapshot,
    targetAggregateId,
    aggregateMismatch: false,
    sequenceMismatch,
    replayedSequence,
    replayedState: replay.finalState,
    matchingFields,
    missingFields,
    extraFields,
    differentValues,
    diff,
    replayErrors: replay.errors,
  };
}
