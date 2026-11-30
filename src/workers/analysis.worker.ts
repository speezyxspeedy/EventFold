import { detectAnomalies } from '../modules/anomalies/detector';
import { computeStateDiff } from '../modules/diff/stateDiff';
import { normalizeImportedRecords } from '../modules/importer/parser';
import { replayAggregateStream } from '../modules/replay/engine';
import type {
  FieldMapping,
  GenericReducerRule,
  ReplayMode,
  ReplayOptions,
  StoredEventRecord,
} from '../types';

export type WorkerRequest =
  | {
      type: 'NORMALIZE_IMPORT';
      taskId: string;
      rows: Record<string, unknown>[];
      mapping: FieldMapping;
      startImportIndex: number;
    }
  | {
      type: 'DETECT_ANOMALIES';
      taskId: string;
      events: StoredEventRecord[];
      mode: ReplayMode;
      rules: GenericReducerRule[];
    }
  | {
      type: 'REPLAY_AGGREGATE';
      taskId: string;
      aggregateId: string;
      events: StoredEventRecord[];
      options: ReplayOptions;
    }
  | {
      type: 'COMPUTE_DIFF';
      taskId: string;
      before: Record<string, unknown> | null;
      after: Record<string, unknown> | null;
    };

export type WorkerResponse =
  | { type: 'PROGRESS'; taskId: string; percent: number }
  | { type: 'RESULT'; taskId: string; payload: unknown }
  | { type: 'ERROR'; taskId: string; error: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'NORMALIZE_IMPORT') {
      const result = normalizeImportedRecords(req.rows, req.mapping, {
        startImportIndex: req.startImportIndex,
        onProgress: (percent) => {
          const msg: WorkerResponse = { type: 'PROGRESS', taskId: req.taskId, percent };
          self.postMessage(msg);
        },
      });
      const done: WorkerResponse = { type: 'RESULT', taskId: req.taskId, payload: result };
      self.postMessage(done);
    } else if (req.type === 'DETECT_ANOMALIES') {
      const anomalies = detectAnomalies(req.events, {
        mode: req.mode,
        rules: req.rules,
        onProgress: (percent) => {
          const msg: WorkerResponse = { type: 'PROGRESS', taskId: req.taskId, percent };
          self.postMessage(msg);
        },
      });
      const done: WorkerResponse = { type: 'RESULT', taskId: req.taskId, payload: anomalies };
      self.postMessage(done);
    } else if (req.type === 'REPLAY_AGGREGATE') {
      const result = replayAggregateStream(req.aggregateId, req.events, req.options);
      const done: WorkerResponse = { type: 'RESULT', taskId: req.taskId, payload: result };
      self.postMessage(done);
    } else if (req.type === 'COMPUTE_DIFF') {
      const diff = computeStateDiff(req.before, req.after);
      const done: WorkerResponse = { type: 'RESULT', taskId: req.taskId, payload: diff };
      self.postMessage(done);
    }
  } catch (err) {
    const errMsg: WorkerResponse = {
      type: 'ERROR',
      taskId: req.taskId,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(errMsg);
  }
};
