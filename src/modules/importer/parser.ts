import Papa from 'papaparse';
import type {
  EventValidationIssue,
  FieldMapping,
  ImportFormat,
  ImportNormalizationResult,
  NormalizedEvent,
  ProjectBundle,
  RejectedRecord,
  StoredEventRecord,
} from '../../types';
import { deepClone, isValidIsoTimestamp } from '../../utils/hash';
import { getValueAtPath, ProjectBundleSchema } from '../events/schema';

export interface ParsedSourceResult {
  format: ImportFormat;
  rows: Record<string, unknown>[];
  detectedKeys: string[];
  parseErrors: string[];
  projectBundle?: ProjectBundle;
}

export const DEFAULT_FIELD_MAPPING: FieldMapping = {
  eventId: 'eventId',
  aggregateId: 'aggregateId',
  aggregateType: 'aggregateType',
  eventType: 'eventType',
  sequence: 'sequence',
  timestamp: 'timestamp',
  payload: 'payload',
  metadata: 'metadata',
  schemaVersion: 'schemaVersion',
};

const FIELD_CANDIDATES: Record<keyof FieldMapping, string[]> = {
  eventId: ['eventId', 'event_id', 'id', 'uuid', 'msgId', 'messageId'],
  aggregateId: ['aggregateId', 'aggregate_id', 'entityId', 'entity_id', 'streamId', 'stream_id', 'orderId'],
  aggregateType: ['aggregateType', 'aggregate_type', 'entityType', 'streamType', 'domain'],
  eventType: ['eventType', 'event_type', 'type', 'name', 'eventName', 'action'],
  sequence: ['sequence', 'seq', 'version', 'revision', 'eventNumber', 'streamPosition', 'position'],
  timestamp: ['timestamp', 'occurredAt', 'occurred_at', 'createdAt', 'created_at', 'time', 'date', 'ts'],
  payload: ['payload', 'data', 'body', 'eventData', 'event_data'],
  metadata: ['metadata', 'meta', 'headers', 'context'],
  schemaVersion: ['schemaVersion', 'schema_version', 'eventVersion', 'v'],
};

export function detectImportFormat(content: string, fileName?: string): ImportFormat {
  const trimmed = content.trim();
  const ext = fileName?.toLowerCase().split('.').pop() ?? '';

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && parsed.format === 'eventfold-project' && parsed.project) {
        return 'project';
      }
      if (Array.isArray(parsed.events)) {
        return 'json';
      }
      // Single JSON object could be JSONL with 1 line or JSON object
      return 'jsonl';
    } catch {
      // Multiple newline-delimited JSON objects
      return 'jsonl';
    }
  }

  if (trimmed.startsWith('[')) {
    return 'json';
  }

  if (ext === 'jsonl' || ext === 'ndjson') {
    return 'jsonl';
  }

  if (ext === 'csv' || ext === 'tsv') {
    return 'csv';
  }

  // Heuristic: check if first non-empty line is valid JSON object -> JSONL
  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? '';
  if (firstLine.startsWith('{') && firstLine.endsWith('}')) {
    return 'jsonl';
  }

  return 'csv';
}

export function parseSourceContent(
  content: string,
  fileName?: string,
  forcedFormat?: ImportFormat
): ParsedSourceResult {
  const trimmed = content.trim();
  const format = forcedFormat ?? detectImportFormat(content, fileName);
  const parseErrors: string[] = [];

  if (!trimmed) {
    return {
      format,
      rows: [],
      detectedKeys: [],
      parseErrors: ['Input content is empty.'],
    };
  }

  if (format === 'project') {
    try {
      const parsed = JSON.parse(trimmed);
      const validated = ProjectBundleSchema.safeParse(parsed);
      if (!validated.success) {
        return {
          format: 'project',
          rows: [],
          detectedKeys: [],
          parseErrors: [
            `Invalid EventFold project bundle: ${validated.error.issues
              .map((i) => `${i.path.join('.')}: ${i.message}`)
              .join('; ')}`,
          ],
        };
      }
      return {
        format: 'project',
        rows: [],
        detectedKeys: [],
        parseErrors: [],
        projectBundle: validated.data as unknown as ProjectBundle,
      };
    } catch (err) {
      return {
        format: 'project',
        rows: [],
        detectedKeys: [],
        parseErrors: [`Failed to parse project JSON: ${(err as Error).message}`],
      };
    }
  }

  let rows: Record<string, unknown>[] = [];

  if (format === 'json') {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        rows = parsed.map((item, idx) => {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            return item as Record<string, unknown>;
          }
          parseErrors.push(`Row ${idx + 1}: expected JSON object, received ${typeof item}.`);
          return { __rawMalformedValue: item };
        });
      } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).events)) {
        const list = (parsed as Record<string, unknown>).events as unknown[];
        rows = list.map((item, idx) => {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            return item as Record<string, unknown>;
          }
          parseErrors.push(`Row ${idx + 1}: expected JSON object inside "events" array.`);
          return { __rawMalformedValue: item };
        });
      } else if (parsed && typeof parsed === 'object') {
        rows = [parsed as Record<string, unknown>];
      } else {
        parseErrors.push('JSON root must be an array of event objects or an object containing an "events" array.');
      }
    } catch (err) {
      parseErrors.push(`JSON syntax error: ${(err as Error).message}`);
    }
  } else if (format === 'jsonl') {
    const lines = trimmed.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          rows.push(obj as Record<string, unknown>);
        } else {
          parseErrors.push(`Line ${i + 1}: JSON value is not an object.`);
          rows.push({ __rawMalformedLine: line, __lineNumber: i + 1 });
        }
      } catch (err) {
        parseErrors.push(`Line ${i + 1}: Invalid JSON (${(err as Error).message}).`);
        rows.push({ __rawMalformedLine: line, __lineNumber: i + 1 });
      }
    }
  } else if (format === 'csv') {
    const result = Papa.parse<Record<string, unknown>>(trimmed, {
      header: true,
      skipEmptyLines: 'greedy',
      dynamicTyping: false,
    });
    if (result.errors.length > 0) {
      for (const e of result.errors) {
        parseErrors.push(`CSV row ${(e.row ?? 0) + 1}: ${e.message}`);
      }
    }
    rows = result.data.map((r) => (r && typeof r === 'object' ? r : { __rawMalformedValue: r }));
  }

  const keySet = new Set<string>();
  const sampleLimit = Math.min(rows.length, 50);
  for (let i = 0; i < sampleLimit; i++) {
    const row = rows[i];
    if (row && typeof row === 'object') {
      for (const k of Object.keys(row)) {
        if (!k.startsWith('__raw')) {
          keySet.add(k);
        }
      }
    }
  }

  return {
    format,
    rows,
    detectedKeys: Array.from(keySet),
    parseErrors,
  };
}

export function inferFieldMapping(detectedKeys: readonly string[]): FieldMapping {
  const lowerMap = new Map<string, string>();
  for (const key of detectedKeys) {
    lowerMap.set(key.toLowerCase(), key);
  }

  const pick = (field: keyof FieldMapping): string => {
    for (const candidate of FIELD_CANDIDATES[field]) {
      if (detectedKeys.includes(candidate)) return candidate;
      const found = lowerMap.get(candidate.toLowerCase());
      if (found) return found;
    }
    return '';
  };

  return {
    eventId: pick('eventId'),
    aggregateId: pick('aggregateId'),
    aggregateType: pick('aggregateType'),
    eventType: pick('eventType'),
    sequence: pick('sequence'),
    timestamp: pick('timestamp'),
    payload: pick('payload'),
    metadata: pick('metadata'),
    schemaVersion: pick('schemaVersion'),
  };
}

function readMappedField(row: Record<string, unknown>, mappingPath: string): unknown {
  if (!mappingPath) return undefined;
  if (Object.prototype.hasOwnProperty.call(row, mappingPath)) {
    return row[mappingPath];
  }
  const nested = getValueAtPath(row, mappingPath);
  return nested.found ? nested.value : undefined;
}

function parseObjectField(
  rawVal: unknown,
  fieldName: string,
  issues: EventValidationIssue[]
): Record<string, unknown> | undefined {
  if (rawVal === undefined || rawVal === null || rawVal === '') {
    return undefined;
  }
  if (typeof rawVal === 'object' && !Array.isArray(rawVal)) {
    return deepClone(rawVal as Record<string, unknown>);
  }
  if (typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (!trimmed) return undefined;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      issues.push({
        field: fieldName,
        code: 'INVALID_OBJECT',
        message: `${fieldName} JSON must represent a plain object.`,
      });
      return undefined;
    } catch {
      issues.push({
        field: fieldName,
        code: 'MALFORMED_JSON',
        message: `${fieldName} contains malformed JSON.`,
      });
      return undefined;
    }
  }
  issues.push({
    field: fieldName,
    code: 'INVALID_TYPE',
    message: `${fieldName} must be an object or JSON string.`,
  });
  return undefined;
}

export interface NormalizeOptions {
  startImportIndex?: number;
  defaultAggregateType?: string;
  onProgress?: (percent: number) => void;
}

/**
 * Normalizes imported rows using the user-selected FieldMapping.
 * - Never mutates raw records
 * - Never silently discards invalid rows (preserves them in `records` with validation issues
 *   AND records rejected rows in `rejected` for inspection/download)
 */
export function normalizeImportedRecords(
  rows: readonly Record<string, unknown>[],
  mapping: FieldMapping,
  options: NormalizeOptions = {}
): ImportNormalizationResult {
  const startImportIndex = options.startImportIndex ?? 0;
  const defaultAggregateType = options.defaultAggregateType ?? 'Order';

  const records: StoredEventRecord[] = [];
  const rejected: RejectedRecord[] = [];
  const warnings: string[] = [];
  const seenEventIds = new Set<string>();

  let normalizedCount = 0;
  let invalidCount = 0;
  let missingFieldsCount = 0;
  let duplicateIdsCount = 0;

  const total = rows.length;
  const progressStep = Math.max(1, Math.floor(total / 25));

  for (let i = 0; i < total; i++) {
    if (options.onProgress && i % progressStep === 0 && total > 0) {
      options.onProgress(Math.round((i / total) * 100));
    }

    const rawOriginal = rows[i];
    const rawClone =
      rawOriginal && typeof rawOriginal === 'object'
        ? deepClone(rawOriginal)
        : ({ __rawMalformedValue: rawOriginal } as Record<string, unknown>);

    const issues: EventValidationIssue[] = [];
    const missingFields: string[] = [];

    if ('__rawMalformedLine' in rawClone || '__rawMalformedValue' in rawClone) {
      issues.push({
        field: 'record',
        code: 'MALFORMED_RECORD',
        message: 'Row could not be parsed as a valid event object.',
      });
    }

    // Event ID
    const rawEventId = readMappedField(rawClone, mapping.eventId);
    const eventId =
      rawEventId !== undefined && rawEventId !== null ? String(rawEventId).trim() : '';
    if (!eventId) {
      missingFields.push('eventId');
      issues.push({
        field: 'eventId',
        code: 'MISSING_FIELD',
        message: 'Missing required eventId.',
      });
    } else if (seenEventIds.has(eventId)) {
      duplicateIdsCount++;
      warnings.push(`Row ${i + 1}: Duplicate eventId "${eventId}".`);
    } else {
      seenEventIds.add(eventId);
    }

    // Aggregate ID
    const rawAggregateId = readMappedField(rawClone, mapping.aggregateId);
    const aggregateId =
      rawAggregateId !== undefined && rawAggregateId !== null
        ? String(rawAggregateId).trim()
        : '';
    if (!aggregateId) {
      missingFields.push('aggregateId');
      issues.push({
        field: 'aggregateId',
        code: 'MISSING_FIELD',
        message: 'Missing required aggregateId.',
      });
    }

    // Aggregate Type
    const rawAggregateType = readMappedField(rawClone, mapping.aggregateType);
    let aggregateType =
      rawAggregateType !== undefined && rawAggregateType !== null
        ? String(rawAggregateType).trim()
        : '';
    if (!aggregateType) {
      aggregateType = defaultAggregateType;
      warnings.push(
        `Row ${i + 1}: Missing aggregateType, defaulted to "${defaultAggregateType}".`
      );
    }

    // Event Type
    const rawEventType = readMappedField(rawClone, mapping.eventType);
    const eventType =
      rawEventType !== undefined && rawEventType !== null ? String(rawEventType).trim() : '';
    if (!eventType) {
      missingFields.push('eventType');
      issues.push({
        field: 'eventType',
        code: 'MISSING_FIELD',
        message: 'Missing required eventType.',
      });
    }

    // Sequence
    const rawSequence = readMappedField(rawClone, mapping.sequence);
    let sequence = Number.NaN;
    if (rawSequence === undefined || rawSequence === null || String(rawSequence).trim() === '') {
      missingFields.push('sequence');
      issues.push({
        field: 'sequence',
        code: 'MISSING_FIELD',
        message: 'Missing required sequence number.',
      });
    } else {
      const parsedSeq = Number(rawSequence);
      if (!Number.isInteger(parsedSeq) || parsedSeq < 1) {
        issues.push({
          field: 'sequence',
          code: 'INVALID_SEQUENCE',
          message: `Invalid sequence "${String(rawSequence)}". Must be a positive integer.`,
        });
      } else {
        sequence = parsedSeq;
      }
    }

    // Timestamp
    const rawTimestamp = readMappedField(rawClone, mapping.timestamp);
    const timestamp =
      rawTimestamp !== undefined && rawTimestamp !== null ? String(rawTimestamp).trim() : '';
    if (!timestamp) {
      missingFields.push('timestamp');
      issues.push({
        field: 'timestamp',
        code: 'MISSING_FIELD',
        message: 'Missing required timestamp.',
      });
    } else if (!isValidIsoTimestamp(timestamp)) {
      issues.push({
        field: 'timestamp',
        code: 'INVALID_TIMESTAMP',
        message: `Invalid ISO-8601 timestamp "${timestamp}".`,
      });
    }

    // Payload
    const rawPayload = readMappedField(rawClone, mapping.payload);
    let payload: Record<string, unknown> = {};
    if (rawPayload === undefined || rawPayload === null || rawPayload === '') {
      // Check if remaining unmapped fields exist in flat CSV/JSON (only when payload mapping is empty)
      if (!mapping.payload) {
        const mappedKeys = new Set(Object.values(mapping).filter(Boolean));
        const inferredPayload: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rawClone)) {
          if (!mappedKeys.has(k) && !k.startsWith('__raw')) {
            inferredPayload[k] = v;
          }
        }
        payload = inferredPayload;
      } else {
        warnings.push(`Row ${i + 1}: Empty payload for event "${eventId || `#${i + 1}`}".`);
      }
    } else {
      const parsedPayload = parseObjectField(rawPayload, 'payload', issues);
      if (parsedPayload) {
        payload = parsedPayload;
      }
    }

    // Metadata (optional)
    const rawMetadata = readMappedField(rawClone, mapping.metadata);
    const metadata = parseObjectField(rawMetadata, 'metadata', issues);

    // Schema Version
    const rawSchemaVersion = readMappedField(rawClone, mapping.schemaVersion);
    let schemaVersion = 1;
    if (
      rawSchemaVersion !== undefined &&
      rawSchemaVersion !== null &&
      String(rawSchemaVersion).trim() !== ''
    ) {
      const parsedVer = Number(rawSchemaVersion);
      if (!Number.isInteger(parsedVer) || parsedVer < 1) {
        issues.push({
          field: 'schemaVersion',
          code: 'INVALID_SCHEMA_VERSION',
          message: `Invalid schemaVersion "${String(rawSchemaVersion)}". Must be a positive integer.`,
        });
        schemaVersion = 0;
      } else {
        schemaVersion = parsedVer;
      }
    }

    const isValid = issues.length === 0;
    if (missingFields.length > 0) {
      missingFieldsCount += missingFields.length;
    }

    const normalized: NormalizedEvent = {
      eventId,
      aggregateId,
      aggregateType,
      eventType,
      sequence: Number.isFinite(sequence) ? sequence : 0,
      timestamp,
      payload,
      metadata,
      schemaVersion,
    };

    const importIndex = startImportIndex + i;
    const recordKey = `rec_${importIndex}_${eventId || 'noid'}`;

    if (isValid) {
      normalizedCount++;
    } else {
      invalidCount++;
      rejected.push({
        rowIndex: i + 1,
        rawRecord: deepClone(rawClone),
        reasons: issues.map((iss) => `${iss.field}: ${iss.message}`),
        missingFields,
      });
    }

    // Never silently discard records: store every record with separate raw & normalized layers
    records.push({
      recordKey,
      importIndex,
      normalized,
      rawRecord: rawClone,
      isValid,
      validationIssues: issues,
    });
  }

  if (options.onProgress) {
    options.onProgress(100);
  }

  return {
    records,
    rejected,
    warnings,
    stats: {
      totalRecords: total,
      normalizedCount,
      invalidCount,
      missingFieldsCount,
      duplicateIdsCount,
      warningsCount: warnings.length,
    },
  };
}
