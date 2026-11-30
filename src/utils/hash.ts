import type { GenericReducerRule, ReplayMode } from '../types';

/**
 * Deterministic FNV-1a 32-bit hash for generating replay configuration fingerprints
 * and deterministic issue IDs without external dependencies.
 */
export function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`)
    .join(',')}}`;
}

/**
 * Computes a deterministic fingerprint for the active replay engine configuration.
 * Any incompatible change to replay mode or generic reducer rules alters this fingerprint,
 * ensuring stale checkpoints are automatically invalidated.
 */
export function computeConfigFingerprint(
  mode: ReplayMode,
  rules: GenericReducerRule[] = []
): string {
  if (mode === 'order') {
    return `order-v1-${fnv1aHash('builtin:order:v1')}`;
  }
  const normalizedRules = rules.map((r) => ({
    eventType: r.eventType,
    targetPath: r.targetPath,
    operation: r.operation,
    sourcePath: r.sourcePath,
    defaultValue: r.defaultValue ?? null,
    idField: r.idField ?? 'id',
  }));
  return `generic-v1-${fnv1aHash(canonicalStringify(normalizedRules))}`;
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fallback to JSON clone if non-cloneable value appears
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function isValidIsoTimestamp(value: string): boolean {
  if (!value || typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  // Require at least YYYY-MM-DD shape or RFC 3339 date/time
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return false;
  const parsed = Date.parse(trimmed);
  return !Number.isNaN(parsed);
}

export function formatShortTimestamp(iso: string): string {
  if (!iso) return 'Invalid timestamp';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  const d = new Date(parsed);
  return d.toISOString().replace('T', ' ').replace('Z', ' UTC');
}
