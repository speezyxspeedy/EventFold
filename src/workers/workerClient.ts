import { detectAnomalies } from '../modules/anomalies/detector';
import { computeStateDiff } from '../modules/diff/stateDiff';
import { normalizeImportedRecords } from '../modules/importer/parser';
import { replayAggregateStream } from '../modules/replay/engine';
import type {
  Anomaly,
  FieldMapping,
  GenericReducerRule,
  ImportNormalizationResult,
  ReplayMode,
  ReplayOptions,
  ReplayResult,
  StateDiffResult,
  StoredEventRecord,
} from '../types';
import { generateId } from '../utils/hash';
import type { WorkerRequest, WorkerResponse } from './analysis.worker';

export class WorkerCancelledError extends Error {
  constructor(message = 'Background task was cancelled by user.') {
    super(message);
    this.name = 'WorkerCancelledError';
  }
}

interface ActiveTaskHandle {
  taskId: string;
  worker: Worker;
  reject: (reason?: unknown) => void;
}

class AnalysisWorkerManager {
  private activeTasks = new Map<string, ActiveTaskHandle>();

  private canUseWorker(): boolean {
    return typeof Worker !== 'undefined';
  }

  private runInWorker<T>(
    request: WorkerRequest,
    onProgress?: (percent: number) => void
  ): { taskId: string; promise: Promise<T> } {
    const { taskId } = request;

    const promise = new Promise<T>((resolve, reject) => {
      if (!this.canUseWorker()) {
        // Synchronous fallback for non-browser environments (e.g., Node/Vitest)
        try {
          if (request.type === 'NORMALIZE_IMPORT') {
            const res = normalizeImportedRecords(request.rows, request.mapping, {
              startImportIndex: request.startImportIndex,
              onProgress,
            });
            resolve(res as unknown as T);
          } else if (request.type === 'DETECT_ANOMALIES') {
            const res = detectAnomalies(request.events, {
              mode: request.mode,
              rules: request.rules,
              onProgress,
            });
            resolve(res as unknown as T);
          } else if (request.type === 'REPLAY_AGGREGATE') {
            const res = replayAggregateStream(
              request.aggregateId,
              request.events,
              request.options
            );
            resolve(res as unknown as T);
          } else if (request.type === 'COMPUTE_DIFF') {
            const res = computeStateDiff(request.before, request.after);
            resolve(res as unknown as T);
          }
        } catch (err) {
          reject(err);
        }
        return;
      }

      const worker = new Worker(new URL('./analysis.worker.ts', import.meta.url), {
        type: 'module',
      });

      this.activeTasks.set(taskId, { taskId, worker, reject });

      const cleanup = () => {
        this.activeTasks.delete(taskId);
        worker.terminate();
      };

      worker.onmessage = (evt: MessageEvent<WorkerResponse>) => {
        const msg = evt.data;
        if (msg.taskId !== taskId) return;

        if (msg.type === 'PROGRESS') {
          onProgress?.(msg.percent);
        } else if (msg.type === 'RESULT') {
          cleanup();
          resolve(msg.payload as T);
        } else if (msg.type === 'ERROR') {
          cleanup();
          reject(new Error(msg.error));
        }
      };

      worker.onerror = (err) => {
        cleanup();
        reject(new Error(err.message || 'Web Worker encountered an unexpected error.'));
      };

      worker.postMessage(request);
    });

    return { taskId, promise };
  }

  public cancelTask(taskId: string): boolean {
    const handle = this.activeTasks.get(taskId);
    if (!handle) return false;
    this.activeTasks.delete(taskId);
    handle.worker.terminate();
    handle.reject(new WorkerCancelledError());
    return true;
  }

  public cancelAll(): void {
    for (const [taskId] of this.activeTasks) {
      this.cancelTask(taskId);
    }
  }

  public normalizeImport(
    rows: Record<string, unknown>[],
    mapping: FieldMapping,
    startImportIndex: number,
    onProgress?: (percent: number) => void
  ): { taskId: string; promise: Promise<ImportNormalizationResult> } {
    const taskId = generateId('task_imp');
    return this.runInWorker<ImportNormalizationResult>(
      {
        type: 'NORMALIZE_IMPORT',
        taskId,
        rows,
        mapping,
        startImportIndex,
      },
      onProgress
    );
  }

  public detectAnomalies(
    events: StoredEventRecord[],
    mode: ReplayMode,
    rules: GenericReducerRule[],
    onProgress?: (percent: number) => void
  ): { taskId: string; promise: Promise<Anomaly[]> } {
    const taskId = generateId('task_anm');
    return this.runInWorker<Anomaly[]>(
      {
        type: 'DETECT_ANOMALIES',
        taskId,
        events,
        mode,
        rules,
      },
      onProgress
    );
  }

  public replayAggregate(
    aggregateId: string,
    events: StoredEventRecord[],
    options: ReplayOptions
  ): { taskId: string; promise: Promise<ReplayResult> } {
    const taskId = generateId('task_rpl');
    return this.runInWorker<ReplayResult>({
      type: 'REPLAY_AGGREGATE',
      taskId,
      aggregateId,
      events,
      options,
    });
  }

  public computeDiff(
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null
  ): { taskId: string; promise: Promise<StateDiffResult> } {
    const taskId = generateId('task_dif');
    return this.runInWorker<StateDiffResult>({
      type: 'COMPUTE_DIFF',
      taskId,
      before,
      after,
    });
  }
}

export const workerManager = new AnalysisWorkerManager();
