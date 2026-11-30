import { z } from 'zod';
import { deepClone, isValidIsoTimestamp } from '../../utils/hash';

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

export const ReducerOperationSchema = z.enum([
  'set',
  'increment',
  'decrement',
  'append',
  'removeById',
  'merge',
]);

export function validatePathSegments(path: string): { valid: boolean; segments: string[]; error?: string } {
  if (typeof path !== 'string' || !path.trim()) {
    return { valid: false, segments: [], error: 'Path cannot be empty.' };
  }
  const trimmed = path.trim();
  if (trimmed.includes('..') || trimmed.startsWith('.') || trimmed.endsWith('.')) {
    return { valid: false, segments: [], error: `Malformed path "${path}".` };
  }
  const segments = trimmed.split('.');
  for (const seg of segments) {
    if (!seg || !/^[a-zA-Z0-9_-]+$/.test(seg)) {
      return {
        valid: false,
        segments: [],
        error: `Invalid path segment "${seg}" in "${path}". Only alphanumeric, underscore, and hyphen characters are allowed.`,
      };
    }
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      return {
        valid: false,
        segments: [],
        error: `Unsafe path segment "${seg}" is forbidden.`,
      };
    }
  }
  return { valid: true, segments };
}

export const NormalizedEventSchema = z.object({
  eventId: z.string().min(1, 'eventId is required'),
  aggregateId: z.string().min(1, 'aggregateId is required'),
  aggregateType: z.string().min(1, 'aggregateType is required'),
  eventType: z.string().min(1, 'eventType is required'),
  sequence: z.number().int('sequence must be an integer').positive('sequence must be >= 1'),
  timestamp: z.string().refine(isValidIsoTimestamp, 'timestamp must be a valid ISO-8601 date string'),
  payload: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()).optional(),
  schemaVersion: z.number().int('schemaVersion must be an integer').positive('schemaVersion must be >= 1'),
});

export const GenericReducerRuleSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  eventType: z.string().min(1, 'Event type is required'),
  targetPath: z.string().min(1, 'Target path is required').superRefine((val, ctx) => {
    const check = validatePathSegments(val);
    if (!check.valid) {
      ctx.addIssue({
        code: 'custom',
        message: check.error ?? 'Invalid targetPath',
      });
    }
  }),
  operation: ReducerOperationSchema,
  sourcePath: z.string().superRefine((val, ctx) => {
    if (val === '') return;
    const check = validatePathSegments(val);
    if (!check.valid) {
      ctx.addIssue({
        code: 'custom',
        message: check.error ?? 'Invalid sourcePath',
      });
    }
  }),
  defaultValue: z.unknown().optional(),
  idField: z.string().min(1).optional(),
});

export const StateSnapshotInputSchema = z.object({
  id: z.string().optional(),
  label: z.string().optional(),
  aggregateId: z.string().min(1, 'aggregateId is required'),
  capturedAt: z.string().refine(isValidIsoTimestamp, 'capturedAt must be a valid ISO timestamp'),
  sequence: z.number().int().nonnegative('sequence must be a non-negative integer'),
  state: z.record(z.string(), z.unknown()),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ProjectBundleSchema = z.object({
  format: z.literal('eventfold-project'),
  bundleVersion: z.literal(1),
  exportedAt: z.string(),
  project: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    events: z.array(z.any()),
    rejectedRecords: z.array(z.any()).optional().default([]),
    rules: z.array(GenericReducerRuleSchema).optional().default([]),
    snapshots: z.array(z.any()).optional().default([]),
    checkpoints: z.array(z.any()).optional().default([]),
    anomalies: z.array(z.any()).optional().default([]),
    reviewedAnomalyIds: z.array(z.string()).optional().default([]),
    defaultReplayMode: z.enum(['order', 'generic']).optional().default('order'),
  }),
});

/**
 * Safely reads a nested value from an object using dot-separated path.
 * Returns { found: boolean, value: unknown } so callers can distinguish
 * missing paths from explicitly null/undefined values.
 */
export function getValueAtPath(
  source: unknown,
  path: string
): { found: boolean; value: unknown } {
  if (!path) {
    return { found: true, value: source };
  }
  const check = validatePathSegments(path);
  if (!check.valid) {
    return { found: false, value: undefined };
  }
  let current: unknown = source;
  for (const segment of check.segments) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return { found: false, value: undefined };
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      return { found: false, value: undefined };
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return { found: true, value: current };
}

/**
 * Immutably sets a nested path on a plain object without mutating the input object
 * and without risking prototype pollution.
 */
export function setValueAtPath(
  target: Record<string, unknown>,
  path: string,
  value: unknown
): Record<string, unknown> {
  const check = validatePathSegments(path);
  if (!check.valid) {
    throw new Error(check.error ?? `Invalid path: ${path}`);
  }
  const root = deepClone(target);
  let cursor: Record<string, unknown> = root;
  for (let i = 0; i < check.segments.length - 1; i++) {
    const seg = check.segments[i];
    const next = cursor[seg];
    if (next === null || typeof next !== 'object' || Array.isArray(next)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }
  const leaf = check.segments[check.segments.length - 1];
  cursor[leaf] = deepClone(value);
  return root;
}
