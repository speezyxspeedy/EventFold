import type {
  GenericReducerRule,
  NormalizedEvent,
  ReducerOperation,
  TransitionError,
} from '../../types';
import { deepClone } from '../../utils/hash';
import {
  GenericReducerRuleSchema,
  getValueAtPath,
  setValueAtPath,
  validatePathSegments,
} from '../events/schema';

export const SUPPORTED_REDUCER_OPERATIONS: readonly ReducerOperation[] = [
  'set',
  'increment',
  'decrement',
  'append',
  'removeById',
  'merge',
] as const;

export interface RuleValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateGenericRule(rule: unknown): RuleValidationResult {
  const parsed = GenericReducerRuleSchema.safeParse(rule);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'rule'}: ${i.message}`),
    };
  }
  const r = parsed.data;
  if (!SUPPORTED_REDUCER_OPERATIONS.includes(r.operation)) {
    return {
      valid: false,
      errors: [`Unsupported operation "${String(r.operation)}".`],
    };
  }
  const targetCheck = validatePathSegments(r.targetPath);
  if (!targetCheck.valid) {
    return { valid: false, errors: [targetCheck.error ?? 'Invalid targetPath'] };
  }
  if (r.sourcePath) {
    const sourceCheck = validatePathSegments(r.sourcePath);
    if (!sourceCheck.valid) {
      return { valid: false, errors: [sourceCheck.error ?? 'Invalid sourcePath'] };
    }
  }
  return { valid: true, errors: [] };
}

export interface GenericReducerStepOutput {
  applied: boolean;
  nextState: Record<string, unknown> | null;
  error?: TransitionError;
  warnings: string[];
}

/**
 * Resolves sourcePath against either the full event envelope (if path starts with
 * `payload.`, `metadata.`, `eventId`, `aggregateId`, `sequence`, `timestamp`) or
 * directly inside `event.payload`.
 */
function resolveEventSourceValue(
  event: NormalizedEvent,
  sourcePath: string
): { found: boolean; value: unknown } {
  if (!sourcePath) {
    return { found: false, value: undefined };
  }

  const envelopePrefixes = [
    'payload',
    'metadata',
    'eventId',
    'aggregateId',
    'aggregateType',
    'eventType',
    'sequence',
    'timestamp',
    'schemaVersion',
  ];

  const firstSeg = sourcePath.split('.')[0];
  if (envelopePrefixes.includes(firstSeg)) {
    return getValueAtPath(event, sourcePath);
  }
  return getValueAtPath(event.payload, sourcePath);
}

/**
 * Pure, safe, declarative generic JSON state reducer.
 * Never executes arbitrary JavaScript or eval.
 * Never mutates input state or event.
 */
export function applyGenericRules(
  currentState: Record<string, unknown> | null,
  event: NormalizedEvent,
  rules: readonly GenericReducerRule[]
): GenericReducerStepOutput {
  const warnings: string[] = [];
  const matchingRules = rules.filter((r) => r.eventType === event.eventType);

  if (matchingRules.length === 0) {
    return {
      applied: false,
      nextState: currentState,
      error: {
        code: 'NO_MATCHING_RULE',
        message: `No generic reducer rule configured for event type "${event.eventType}".`,
        eventId: event.eventId,
        eventType: event.eventType,
        sequence: event.sequence,
      },
      warnings,
    };
  }

  let workingState: Record<string, unknown> = currentState ? deepClone(currentState) : {};

  for (const rule of matchingRules) {
    const validation = validateGenericRule(rule);
    if (!validation.valid) {
      return {
        applied: false,
        nextState: currentState,
        error: {
          code: 'INVALID_RULE',
          message: `Invalid rule "${rule.id}": ${validation.errors.join('; ')}`,
          eventId: event.eventId,
          eventType: event.eventType,
          sequence: event.sequence,
        },
        warnings,
      };
    }

    const resolved = rule.sourcePath
      ? resolveEventSourceValue(event, rule.sourcePath)
      : { found: false, value: undefined };

    let inputValue = resolved.found ? resolved.value : rule.defaultValue;

    if (!resolved.found) {
      if (rule.defaultValue !== undefined) {
        warnings.push(
          `Rule "${rule.id}": source path "${rule.sourcePath}" missing on ${event.eventId}; used defaultValue.`
        );
      } else {
        return {
          applied: false,
          nextState: currentState,
          error: {
            code: 'MISSING_SOURCE_PATH',
            message: `Rule "${rule.id}": source path "${rule.sourcePath}" was not found in event "${event.eventId}" and no defaultValue was provided.`,
            eventId: event.eventId,
            eventType: event.eventType,
            sequence: event.sequence,
          },
          warnings,
        };
      }
    }

    const existingAtTarget = getValueAtPath(workingState, rule.targetPath);

    switch (rule.operation) {
      case 'set': {
        workingState = setValueAtPath(workingState, rule.targetPath, inputValue);
        break;
      }

      case 'increment':
      case 'decrement': {
        const delta = Number(inputValue);
        if (!Number.isFinite(delta)) {
          return {
            applied: false,
            nextState: currentState,
            error: {
              code: 'NON_NUMERIC_OPERAND',
              message: `Rule "${rule.id}" (${rule.operation}): source value "${String(inputValue)}" is not a finite number.`,
              eventId: event.eventId,
              eventType: event.eventType,
              sequence: event.sequence,
            },
            warnings,
          };
        }
        const currentNum =
          existingAtTarget.found && typeof existingAtTarget.value === 'number'
            ? existingAtTarget.value
            : 0;
        const nextNum = rule.operation === 'increment' ? currentNum + delta : currentNum - delta;
        const rounded = Math.round(nextNum * 1e6) / 1e6;
        workingState = setValueAtPath(workingState, rule.targetPath, rounded);
        break;
      }

      case 'append': {
        const currentArr = Array.isArray(existingAtTarget.value)
          ? deepClone(existingAtTarget.value)
          : [];
        if (existingAtTarget.found && !Array.isArray(existingAtTarget.value)) {
          warnings.push(
            `Rule "${rule.id}": targetPath "${rule.targetPath}" was not an array; initialized new array.`
          );
        }
        currentArr.push(deepClone(inputValue));
        workingState = setValueAtPath(workingState, rule.targetPath, currentArr);
        break;
      }

      case 'removeById': {
        const currentArr = Array.isArray(existingAtTarget.value)
          ? deepClone(existingAtTarget.value)
          : [];
        const idField = rule.idField || 'id';
        const targetId =
          inputValue && typeof inputValue === 'object' && idField in (inputValue as Record<string, unknown>)
            ? (inputValue as Record<string, unknown>)[idField]
            : inputValue;

        const filtered = currentArr.filter((item) => {
          if (item && typeof item === 'object') {
            return (item as Record<string, unknown>)[idField] !== targetId;
          }
          return item !== targetId;
        });

        if (filtered.length === currentArr.length) {
          warnings.push(
            `Rule "${rule.id}": removeById did not find item with ${idField}="${String(targetId)}" at "${rule.targetPath}".`
          );
        }
        workingState = setValueAtPath(workingState, rule.targetPath, filtered);
        break;
      }

      case 'merge': {
        if (!inputValue || typeof inputValue !== 'object' || Array.isArray(inputValue)) {
          return {
            applied: false,
            nextState: currentState,
            error: {
              code: 'INVALID_MERGE_SOURCE',
              message: `Rule "${rule.id}" (merge): source value must be a plain object.`,
              eventId: event.eventId,
              eventType: event.eventType,
              sequence: event.sequence,
            },
            warnings,
          };
        }
        const baseObj =
          existingAtTarget.found &&
          existingAtTarget.value &&
          typeof existingAtTarget.value === 'object' &&
          !Array.isArray(existingAtTarget.value)
            ? deepClone(existingAtTarget.value as Record<string, unknown>)
            : {};
        const merged = {
          ...baseObj,
          ...deepClone(inputValue as Record<string, unknown>),
        };
        workingState = setValueAtPath(workingState, rule.targetPath, merged);
        break;
      }

      default: {
        return {
          applied: false,
          nextState: currentState,
          error: {
            code: 'UNSUPPORTED_OPERATION',
            message: `Unsupported operation "${String(rule.operation)}".`,
            eventId: event.eventId,
            eventType: event.eventType,
            sequence: event.sequence,
          },
          warnings,
        };
      }
    }
  }

  return {
    applied: true,
    nextState: workingState,
    warnings,
  };
}
