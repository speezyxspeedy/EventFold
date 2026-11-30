export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export interface NormalizedEvent {
  eventId: string;
  aggregateId: string;
  aggregateType: string;
  eventType: string;
  sequence: number;
  timestamp: string;
  payload: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  schemaVersion: number;
}

export interface EventValidationIssue {
  field: string;
  code: string;
  message: string;
}

/**
 * Preserves the original imported record separately from normalized data
 * so imported, normalized, and validated layers never overwrite one another.
 */
export interface StoredEventRecord {
  recordKey: string;
  importIndex: number;
  normalized: NormalizedEvent;
  rawRecord: Record<string, unknown>;
  isValid: boolean;
  validationIssues: EventValidationIssue[];
}

export interface RejectedRecord {
  rowIndex: number;
  rawRecord: unknown;
  reasons: string[];
  missingFields: string[];
}

export type ImportFormat = 'json' | 'jsonl' | 'csv' | 'project';

export interface FieldMapping {
  eventId: string;
  aggregateId: string;
  aggregateType: string;
  eventType: string;
  sequence: string;
  timestamp: string;
  payload: string;
  metadata: string;
  schemaVersion: string;
}

export interface ImportStats {
  totalRecords: number;
  normalizedCount: number;
  invalidCount: number;
  missingFieldsCount: number;
  duplicateIdsCount: number;
  warningsCount: number;
}

export interface ImportNormalizationResult {
  records: StoredEventRecord[];
  rejected: RejectedRecord[];
  warnings: string[];
  stats: ImportStats;
}

export type OrderingStrategy = 'sequence' | 'timestamp' | 'import';

export interface OrderingConflict {
  aggregateId: string;
  eventAId: string;
  eventASequence: number;
  eventATimestamp: string;
  eventBId: string;
  eventBSequence: number;
  eventBTimestamp: string;
  description: string;
}

export interface AggregateSummary {
  aggregateId: string;
  aggregateType: string;
  eventCount: number;
  validCount: number;
  invalidCount: number;
  minSequence: number;
  maxSequence: number;
  firstTimestamp: string;
  lastTimestamp: string;
  eventTypes: string[];
  hasOrderingConflict: boolean;
}

export interface AggregateIndex {
  byAggregate: Map<string, StoredEventRecord[]>;
  byEventId: Map<string, StoredEventRecord[]>;
  sequenceLookup: Map<string, Map<number, StoredEventRecord[]>>;
  summaries: AggregateSummary[];
  eventTypes: string[];
  aggregateTypes: string[];
  schemaVersions: number[];
}

export type ReplayMode = 'order' | 'generic';

export type ReducerOperation =
  | 'set'
  | 'increment'
  | 'decrement'
  | 'append'
  | 'removeById'
  | 'merge';

export interface GenericReducerRule {
  id: string;
  name?: string;
  eventType: string;
  targetPath: string;
  operation: ReducerOperation;
  sourcePath: string;
  defaultValue?: unknown;
  idField?: string;
}

export interface OrderItem {
  productId: string;
  name?: string;
  quantity: number;
  unitPrice: number;
}

export interface ShippingAddress {
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  [key: string]: unknown;
}

export interface PaymentInfo {
  transactionId?: string;
  amount: number;
  currency: string;
  method?: string;
  capturedAt: string;
  status: 'captured';
}

export interface OrderState {
  orderId: string;
  customerId: string;
  status: 'draft' | 'submitted' | 'paid' | 'cancelled';
  items: OrderItem[];
  subtotal: number;
  shippingAddress: ShippingAddress | null;
  payment: PaymentInfo | null;
  paymentStatus: 'unpaid' | 'captured';
  cancellationReason?: string;
  createdAt: string;
  updatedAt: string;
  lastSequence: number;
  [key: string]: unknown;
}

export interface TransitionError {
  code: string;
  message: string;
  eventId: string;
  eventType: string;
  sequence: number;
}

export interface ReplayStepResult {
  stepIndex: number;
  recordKey: string;
  eventId: string;
  eventType: string;
  sequence: number;
  timestamp: string;
  applied: boolean;
  error?: TransitionError;
  warnings: string[];
  stateBefore: Record<string, unknown> | null;
  stateAfter: Record<string, unknown> | null;
}

export interface ReplayCheckpoint {
  id: string;
  aggregateId: string;
  lastAppliedSequence: number;
  state: Record<string, unknown>;
  createdAt: string;
  configFingerprint: string;
  replayMode: ReplayMode;
}

export interface ReplayOptions {
  mode: ReplayMode;
  rules?: GenericReducerRule[];
  orderingStrategy?: OrderingStrategy;
  startSequence?: number;
  endSequence?: number;
  checkpoints?: ReplayCheckpoint[];
  forceFullReplay?: boolean;
}

export interface ReplayResult {
  aggregateId: string;
  mode: ReplayMode;
  orderingStrategy: OrderingStrategy;
  configFingerprint: string;
  totalEventsInStream: number;
  processedCount: number;
  appliedCount: number;
  failedCount: number;
  usedCheckpoint: boolean;
  checkpointId?: string;
  checkpointSequence?: number;
  finalState: Record<string, unknown> | null;
  steps: ReplayStepResult[];
  errors: TransitionError[];
}

export type DiffChangeType = 'added' | 'removed' | 'modified';

export interface StateDiffEntry {
  path: string;
  changeType: DiffChangeType;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface StateDiffResult {
  entries: StateDiffEntry[];
  addedCount: number;
  removedCount: number;
  modifiedCount: number;
  unchangedCount: number;
  isIdentical: boolean;
}

export interface StateSnapshot {
  id: string;
  label?: string;
  aggregateId: string;
  capturedAt: string;
  sequence: number;
  state: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface SnapshotComparisonResult {
  snapshot: StateSnapshot;
  targetAggregateId: string;
  aggregateMismatch: boolean;
  sequenceMismatch: boolean;
  replayedSequence: number | null;
  replayedState: Record<string, unknown> | null;
  matchingFields: string[];
  missingFields: StateDiffEntry[];
  extraFields: StateDiffEntry[];
  differentValues: StateDiffEntry[];
  diff: StateDiffResult;
  replayErrors: TransitionError[];
}

export type AnomalySeverity =
  | 'Critical'
  | 'High'
  | 'Medium'
  | 'Low'
  | 'Informational';

export type AnomalyCategory =
  | 'DUPLICATE_EVENT_ID'
  | 'MISSING_EVENT_ID'
  | 'MISSING_AGGREGATE_ID'
  | 'MISSING_EVENT_TYPE'
  | 'INVALID_TIMESTAMP'
  | 'DUPLICATE_SEQUENCE'
  | 'SEQUENCE_GAP'
  | 'OUT_OF_ORDER_TIMESTAMP'
  | 'TIMESTAMP_SEQUENCE_DISAGREEMENT'
  | 'UNSUPPORTED_EVENT_TYPE'
  | 'SCHEMA_VERSION_MISMATCH'
  | 'INVALID_PAYLOAD_STRUCTURE'
  | 'INVALID_STATE_TRANSITION'
  | 'UNKNOWN_AGGREGATE_REFERENCE';

export interface Anomaly {
  id: string;
  severity: AnomalySeverity;
  category: AnomalyCategory;
  aggregateId: string;
  eventId: string;
  recordKey?: string;
  sequence: number | null;
  description: string;
  suggestedResolution: string;
  reviewed?: boolean;
}

export interface EventFoldProject {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  events: StoredEventRecord[];
  rejectedRecords: RejectedRecord[];
  rules: GenericReducerRule[];
  snapshots: StateSnapshot[];
  checkpoints: ReplayCheckpoint[];
  anomalies: Anomaly[];
  reviewedAnomalyIds: string[];
  defaultReplayMode: ReplayMode;
}

export interface ProjectBundle {
  format: 'eventfold-project';
  bundleVersion: 1;
  exportedAt: string;
  project: EventFoldProject;
}

export type AppSection =
  | 'dashboard'
  | 'explorer'
  | 'timeline'
  | 'replay'
  | 'inspector'
  | 'snapshots'
  | 'anomalies'
  | 'export'
  | 'settings';

export interface ExplorerFilters {
  search: string;
  aggregateId: string;
  eventType: string;
  aggregateType: string;
  dateFrom: string;
  dateTo: string;
  schemaVersion: string;
  validity: 'all' | 'valid' | 'invalid';
  sortBy: 'timestamp' | 'sequence' | 'importIndex';
  sortDir: 'asc' | 'desc';
}

export interface WorkerProgress {
  taskId: string;
  label: string;
  percent: number;
  detail?: string;
}
