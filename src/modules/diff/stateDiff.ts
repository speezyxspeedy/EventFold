import type { StateDiffEntry, StateDiffResult } from '../../types';

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function walkDiff(
  before: unknown,
  after: unknown,
  path: string,
  entries: StateDiffEntry[],
  counters: { unchanged: number }
): void {
  if (deepEqual(before, after)) {
    counters.unchanged++;
    return;
  }

  // Both are plain objects: recurse key by key
  if (isPlainObject(before) && isPlainObject(after)) {
    const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const sortedKeys = Array.from(allKeys).sort();
    for (const key of sortedKeys) {
      const nextPath = path ? `${path}.${key}` : key;
      const inBefore = Object.prototype.hasOwnProperty.call(before, key);
      const inAfter = Object.prototype.hasOwnProperty.call(after, key);

      if (!inBefore && inAfter) {
        entries.push({
          path: nextPath,
          changeType: 'added',
          newValue: after[key],
        });
      } else if (inBefore && !inAfter) {
        entries.push({
          path: nextPath,
          changeType: 'removed',
          oldValue: before[key],
        });
      } else {
        walkDiff(before[key], after[key], nextPath, entries, counters);
      }
    }
    return;
  }

  // Both are arrays: compare element by element
  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i++) {
      const elemPath = `${path}[${i}]`;
      if (i >= before.length) {
        entries.push({
          path: elemPath,
          changeType: 'added',
          newValue: after[i],
        });
      } else if (i >= after.length) {
        entries.push({
          path: elemPath,
          changeType: 'removed',
          oldValue: before[i],
        });
      } else {
        walkDiff(before[i], after[i], elemPath, entries, counters);
      }
    }
    return;
  }

  // Primitive or type change
  if (before === undefined) {
    entries.push({
      path: path || '(root)',
      changeType: 'added',
      newValue: after,
    });
  } else if (after === undefined) {
    entries.push({
      path: path || '(root)',
      changeType: 'removed',
      oldValue: before,
    });
  } else {
    entries.push({
      path: path || '(root)',
      changeType: 'modified',
      oldValue: before,
      newValue: after,
    });
  }
}

/**
 * Computes a complete structural diff between two JSON state snapshots.
 */
export function computeStateDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined
): StateDiffResult {
  const entries: StateDiffEntry[] = [];
  const counters = { unchanged: 0 };

  if ((before === null || before === undefined) && (after === null || after === undefined)) {
    return {
      entries: [],
      addedCount: 0,
      removedCount: 0,
      modifiedCount: 0,
      unchangedCount: 0,
      isIdentical: true,
    };
  }

  if (before === null || before === undefined) {
    if (isPlainObject(after)) {
      const keys = Object.keys(after).sort();
      for (const k of keys) {
        entries.push({ path: k, changeType: 'added', newValue: after[k] });
      }
    } else {
      entries.push({ path: '(root)', changeType: 'added', newValue: after });
    }
  } else if (after === null || after === undefined) {
    if (isPlainObject(before)) {
      const keys = Object.keys(before).sort();
      for (const k of keys) {
        entries.push({ path: k, changeType: 'removed', oldValue: before[k] });
      }
    } else {
      entries.push({ path: '(root)', changeType: 'removed', oldValue: before });
    }
  } else {
    walkDiff(before, after, '', entries, counters);
  }

  let addedCount = 0;
  let removedCount = 0;
  let modifiedCount = 0;
  for (const e of entries) {
    if (e.changeType === 'added') addedCount++;
    else if (e.changeType === 'removed') removedCount++;
    else modifiedCount++;
  }

  return {
    entries,
    addedCount,
    removedCount,
    modifiedCount,
    unchangedCount: counters.unchanged,
    isIdentical: entries.length === 0,
  };
}
