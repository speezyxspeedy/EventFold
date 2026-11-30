import { create } from 'zustand';
import {
  buildCleanReplayDemoProject,
  buildEcommerceSampleProject,
  DEFAULT_GENERIC_RULES,
  generateSyntheticBenchmarkEvents,
} from '../modules/projects/demoData';
import {
  deleteProjectFromDb,
  getStoredActiveProjectId,
  getStoredTheme,
  loadAllProjects,
  saveProjectToDb,
  setStoredActiveProjectId,
  setStoredTheme,
  StoragePersistenceError,
} from '../modules/projects/persistence';
import type {
  Anomaly,
  AppSection,
  EventFoldProject,
  ExplorerFilters,
  GenericReducerRule,
  OrderingStrategy,
  RejectedRecord,
  ReplayCheckpoint,
  ReplayMode,
  StateSnapshot,
  StoredEventRecord,
  WorkerProgress,
} from '../types';
import { deepClone, generateId } from '../utils/hash';
import { WorkerCancelledError, workerManager } from '../workers/workerClient';

export const DEFAULT_EXPLORER_FILTERS: ExplorerFilters = {
  search: '',
  aggregateId: '',
  eventType: '',
  aggregateType: '',
  dateFrom: '',
  dateTo: '',
  schemaVersion: '',
  validity: 'all',
  sortBy: 'sequence',
  sortDir: 'asc',
};

interface AppNotification {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

interface AppState {
  initialized: boolean;
  isLoading: boolean;
  theme: 'dark' | 'light';
  activeSection: AppSection;
  importModalOpen: boolean;

  projects: EventFoldProject[];
  activeProjectId: string | null;
  projectGeneration: number;

  // Navigation & workbench focus state
  selectedAggregateId: string;
  selectedEventRecordKey: string | null;
  timelineOrdering: OrderingStrategy;
  replayMode: ReplayMode;
  replaySelectedStepIndex: number | null;
  replayStartSequence: number | undefined;
  replayEndSequence: number | undefined;
  replayForceFull: boolean;

  explorerFilters: ExplorerFilters;
  workerProgress: WorkerProgress | null;
  notification: AppNotification | null;

  // Lifecycle
  initializeApp: () => Promise<void>;
  setTheme: (theme: 'dark' | 'light') => void;
  toggleTheme: () => void;
  setActiveSection: (section: AppSection) => void;
  setImportModalOpen: (open: boolean) => void;
  clearNotification: () => void;
  notify: (level: AppNotification['level'], message: string) => void;

  // Project management
  selectProject: (projectId: string) => void;
  createProject: (name: string, description?: string) => Promise<EventFoldProject | null>;
  renameProject: (projectId: string, newName: string) => Promise<boolean>;
  duplicateProject: (projectId: string) => Promise<EventFoldProject | null>;
  deleteProject: (projectId: string) => Promise<boolean>;
  importProjectBundle: (project: EventFoldProject) => Promise<boolean>;
  resetDemoProjects: () => Promise<void>;

  // Data mutations (persisted to IndexedDB with visible error handling)
  commitImportedEvents: (
    records: StoredEventRecord[],
    rejected: RejectedRecord[],
    mode: 'replace' | 'append' | 'new_project',
    newProjectName?: string
  ) => Promise<boolean>;
  runAnomalyScan: () => Promise<void>;
  toggleAnomalyReviewed: (anomalyId: string) => Promise<void>;
  saveGenericRule: (rule: GenericReducerRule) => Promise<boolean>;
  deleteGenericRule: (ruleId: string) => Promise<boolean>;
  addSnapshots: (snapshots: StateSnapshot[]) => Promise<boolean>;
  deleteSnapshot: (snapshotId: string) => Promise<boolean>;
  saveCheckpoint: (checkpoint: ReplayCheckpoint) => Promise<boolean>;
  deleteCheckpoint: (checkpointId: string) => Promise<boolean>;
  clearCheckpoints: () => Promise<boolean>;
  loadBenchmarkDataset: (count: number) => Promise<boolean>;

  // Workbench focus & navigation helpers
  setSelectedAggregateId: (aggregateId: string) => void;
  setSelectedEventRecordKey: (recordKey: string | null) => void;
  setTimelineOrdering: (ordering: OrderingStrategy) => void;
  setReplayMode: (mode: ReplayMode) => void;
  setReplaySelectedStepIndex: (idx: number | null) => void;
  setReplayRange: (start?: number, end?: number) => void;
  setReplayForceFull: (force: boolean) => void;
  setExplorerFilters: (patch: Partial<ExplorerFilters>) => void;
  resetExplorerFilters: () => void;
  jumpToEvent: (
    section: 'explorer' | 'timeline' | 'replay',
    aggregateId: string,
    recordKey?: string | null
  ) => void;

  // Worker cancellation
  cancelActiveWorkerTask: () => void;
}

function applyThemeToDom(theme: 'dark' | 'light'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

function getDefaultAggregateForProject(project: EventFoldProject | undefined): string {
  if (!project || project.events.length === 0) return '';
  const firstValid = project.events.find((e) => e.normalized.aggregateId);
  return firstValid?.normalized.aggregateId ?? '';
}

export const useAppStore = create<AppState>((set, get) => {
  const persistProject = async (updated: EventFoldProject): Promise<boolean> => {
    try {
      await saveProjectToDb(updated);
      set((state) => ({
        projects: state.projects
          .map((p) => (p.id === updated.id ? updated : p))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      }));
      return true;
    } catch (err) {
      const msg =
        err instanceof StoragePersistenceError
          ? err.message
          : `Failed to persist project to IndexedDB: ${(err as Error).message}`;
      get().notify('error', msg);
      return false;
    }
  };

  return {
    initialized: false,
    isLoading: true,
    theme: getStoredTheme(),
    activeSection: 'dashboard',
    importModalOpen: false,

    projects: [],
    activeProjectId: null,
    projectGeneration: 0,

    selectedAggregateId: '',
    selectedEventRecordKey: null,
    timelineOrdering: 'sequence',
    replayMode: 'order',
    replaySelectedStepIndex: null,
    replayStartSequence: undefined,
    replayEndSequence: undefined,
    replayForceFull: false,

    explorerFilters: { ...DEFAULT_EXPLORER_FILTERS },
    workerProgress: null,
    notification: null,

    notify: (level, message) => {
      set({
        notification: {
          id: generateId('ntf'),
          level,
          message,
        },
      });
    },

    clearNotification: () => set({ notification: null }),

    setTheme: (theme) => {
      setStoredTheme(theme);
      applyThemeToDom(theme);
      set({ theme });
    },

    toggleTheme: () => {
      const next = get().theme === 'dark' ? 'light' : 'dark';
      get().setTheme(next);
    },

    setActiveSection: (section) => set({ activeSection: section }),
    setImportModalOpen: (open) => set({ importModalOpen: open }),

    initializeApp: async () => {
      const theme = getStoredTheme();
      applyThemeToDom(theme);
      set({ isLoading: true, theme });

      try {
        let projects = await loadAllProjects();

        if (projects.length === 0) {
          const ecom = buildEcommerceSampleProject();
          const clean = buildCleanReplayDemoProject();
          await saveProjectToDb(ecom);
          await saveProjectToDb(clean);
          projects = [ecom, clean];
        }

        const storedId = getStoredActiveProjectId();
        const active =
          projects.find((p) => p.id === storedId) ??
          projects.find((p) => p.id === 'proj_ecommerce_demo') ??
          projects[0];

        setStoredActiveProjectId(active?.id ?? null);

        set({
          initialized: true,
          isLoading: false,
          projects,
          activeProjectId: active?.id ?? null,
          selectedAggregateId: getDefaultAggregateForProject(active),
          replayMode: active?.defaultReplayMode ?? 'order',
        });
      } catch (err) {
        // Surface IndexedDB errors visibly rather than pretending persistence succeeded
        const ecom = buildEcommerceSampleProject();
        const clean = buildCleanReplayDemoProject();
        set({
          initialized: true,
          isLoading: false,
          projects: [ecom, clean],
          activeProjectId: ecom.id,
          selectedAggregateId: getDefaultAggregateForProject(ecom),
          replayMode: 'order',
          notification: {
            id: generateId('ntf'),
            level: 'error',
            message:
              err instanceof Error
                ? err.message
                : 'IndexedDB initialization failed. Running in memory only.',
          },
        });
      }
    },

    selectProject: (projectId) => {
      workerManager.cancelAll();
      const target = get().projects.find((p) => p.id === projectId);
      if (!target) return;
      setStoredActiveProjectId(projectId);
      set((state) => ({
        activeProjectId: projectId,
        projectGeneration: state.projectGeneration + 1,
        selectedAggregateId: getDefaultAggregateForProject(target),
        selectedEventRecordKey: null,
        replayMode: target.defaultReplayMode ?? 'order',
        replaySelectedStepIndex: null,
        replayStartSequence: undefined,
        replayEndSequence: undefined,
        explorerFilters: { ...DEFAULT_EXPLORER_FILTERS },
        workerProgress: null,
      }));
    },

    createProject: async (name, description = '') => {
      const trimmed = name.trim();
      if (!trimmed) {
        get().notify('error', 'Project name cannot be empty.');
        return null;
      }
      const now = new Date().toISOString();
      const project: EventFoldProject = {
        id: generateId('proj'),
        name: trimmed,
        description: description.trim() || 'Local event stream project.',
        createdAt: now,
        updatedAt: now,
        events: [],
        rejectedRecords: [],
        rules: deepClone(DEFAULT_GENERIC_RULES),
        snapshots: [],
        checkpoints: [],
        anomalies: [],
        reviewedAnomalyIds: [],
        defaultReplayMode: 'order',
      };
      try {
        await saveProjectToDb(project);
        setStoredActiveProjectId(project.id);
        set((state) => ({
          projects: [project, ...state.projects],
          activeProjectId: project.id,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: '',
          selectedEventRecordKey: null,
          explorerFilters: { ...DEFAULT_EXPLORER_FILTERS },
        }));
        get().notify('success', `Created project "${project.name}".`);
        return project;
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to create project in IndexedDB.'
        );
        return null;
      }
    },

    renameProject: async (projectId, newName) => {
      const trimmed = newName.trim();
      if (!trimmed) {
        get().notify('error', 'Project name cannot be empty.');
        return false;
      }
      const existing = get().projects.find((p) => p.id === projectId);
      if (!existing) return false;
      const updated: EventFoldProject = {
        ...existing,
        name: trimmed,
        updatedAt: new Date().toISOString(),
      };
      const ok = await persistProject(updated);
      if (ok) get().notify('success', `Renamed project to "${trimmed}".`);
      return ok;
    },

    duplicateProject: async (projectId) => {
      const existing = get().projects.find((p) => p.id === projectId);
      if (!existing) return null;
      const now = new Date().toISOString();
      const copy: EventFoldProject = {
        ...deepClone(existing),
        id: generateId('proj'),
        name: `${existing.name} (Copy)`,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await saveProjectToDb(copy);
        setStoredActiveProjectId(copy.id);
        set((state) => ({
          projects: [copy, ...state.projects],
          activeProjectId: copy.id,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: getDefaultAggregateForProject(copy),
        }));
        get().notify('success', `Duplicated project as "${copy.name}".`);
        return copy;
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to duplicate project in IndexedDB.'
        );
        return null;
      }
    },

    deleteProject: async (projectId) => {
      const state = get();
      const target = state.projects.find((p) => p.id === projectId);
      if (!target) return false;

      try {
        await deleteProjectFromDb(projectId);
        const remaining = state.projects.filter((p) => p.id !== projectId);
        const nextActive =
          state.activeProjectId === projectId ? remaining[0] ?? null : remaining.find((p) => p.id === state.activeProjectId) ?? remaining[0] ?? null;

        setStoredActiveProjectId(nextActive?.id ?? null);
        set({
          projects: remaining,
          activeProjectId: nextActive?.id ?? null,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: getDefaultAggregateForProject(nextActive ?? undefined),
          selectedEventRecordKey: null,
        });
        get().notify('info', `Deleted project "${target.name}".`);
        return true;
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to delete project from IndexedDB.'
        );
        return false;
      }
    },

    importProjectBundle: async (importedProject) => {
      const now = new Date().toISOString();
      const existingSameId = get().projects.some((p) => p.id === importedProject.id);
      const projectToSave: EventFoldProject = {
        ...deepClone(importedProject),
        id: existingSameId ? generateId('proj') : importedProject.id,
        name: existingSameId ? `${importedProject.name} (Imported)` : importedProject.name,
        updatedAt: now,
      };
      try {
        await saveProjectToDb(projectToSave);
        setStoredActiveProjectId(projectToSave.id);
        set((state) => ({
          projects: [projectToSave, ...state.projects],
          activeProjectId: projectToSave.id,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: getDefaultAggregateForProject(projectToSave),
          selectedEventRecordKey: null,
          replayMode: projectToSave.defaultReplayMode ?? 'order',
        }));
        get().notify('success', `Imported project bundle "${projectToSave.name}".`);
        return true;
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to save imported project bundle.'
        );
        return false;
      }
    },

    resetDemoProjects: async () => {
      const ecom = buildEcommerceSampleProject();
      const clean = buildCleanReplayDemoProject();
      try {
        await saveProjectToDb(ecom);
        await saveProjectToDb(clean);
        const all = await loadAllProjects();
        setStoredActiveProjectId(ecom.id);
        set((state) => ({
          projects: all,
          activeProjectId: ecom.id,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: getDefaultAggregateForProject(ecom),
          selectedEventRecordKey: null,
          replayMode: 'order',
        }));
        get().notify('success', 'Restored sample E-Commerce and Clean Replay demo projects.');
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to restore demo projects.'
        );
      }
    },

    commitImportedEvents: async (records, rejected, mode, newProjectName) => {
      const state = get();
      const active = state.projects.find((p) => p.id === state.activeProjectId);

      let targetProject: EventFoldProject;
      if (mode === 'new_project' || !active) {
        const now = new Date().toISOString();
        targetProject = {
          id: generateId('proj'),
          name: newProjectName?.trim() || `Imported Stream (${new Date().toLocaleDateString()})`,
          description: `Imported ${records.length} event record(s).`,
          createdAt: now,
          updatedAt: now,
          events: records,
          rejectedRecords: rejected,
          rules: deepClone(DEFAULT_GENERIC_RULES),
          snapshots: [],
          checkpoints: [],
          anomalies: [],
          reviewedAnomalyIds: [],
          defaultReplayMode: 'order',
        };
      } else if (mode === 'replace') {
        targetProject = {
          ...active,
          events: records,
          rejectedRecords: rejected,
          checkpoints: [],
          anomalies: [],
          updatedAt: new Date().toISOString(),
        };
      } else {
        const offset = active.events.length;
        const reindexed = records.map((r, i) => ({
          ...r,
          importIndex: offset + i,
          recordKey: `rec_${offset + i}_${r.normalized.eventId || 'noid'}`,
        }));
        targetProject = {
          ...active,
          events: [...active.events, ...reindexed],
          rejectedRecords: [...active.rejectedRecords, ...rejected],
          checkpoints: [],
          updatedAt: new Date().toISOString(),
        };
      }

      try {
        await saveProjectToDb(targetProject);
        const exists = state.projects.some((p) => p.id === targetProject.id);
        const updatedList = exists
          ? state.projects.map((p) => (p.id === targetProject.id ? targetProject : p))
          : [targetProject, ...state.projects];

        setStoredActiveProjectId(targetProject.id);
        set({
          projects: updatedList,
          activeProjectId: targetProject.id,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: getDefaultAggregateForProject(targetProject),
          selectedEventRecordKey: null,
          explorerFilters: { ...DEFAULT_EXPLORER_FILTERS },
        });

        // Automatically kick off anomaly scan in worker for the newly imported stream
        void get().runAnomalyScan();
        get().notify(
          'success',
          `Imported ${records.length.toLocaleString()} record(s) into "${targetProject.name}".`
        );
        return true;
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to save imported events to IndexedDB.'
        );
        return false;
      }
    },

    runAnomalyScan: async () => {
      const state = get();
      const project = state.projects.find((p) => p.id === state.activeProjectId);
      if (!project) return;

      const capturedProjectId = project.id;
      const capturedGeneration = state.projectGeneration;
      const mode = state.replayMode;

      const { taskId, promise } = workerManager.detectAnomalies(
        project.events,
        mode,
        project.rules,
        (percent) => {
          set((curr) => {
            if (curr.workerProgress?.taskId !== taskId) return curr;
            return {
              workerProgress: {
                ...curr.workerProgress,
                percent,
              },
            };
          });
        }
      );

      set({
        workerProgress: {
          taskId,
          label: 'Scanning stream for anomalies',
          percent: 0,
          detail: `${project.events.length.toLocaleString()} events`,
        },
      });

      try {
        const anomalies: Anomaly[] = await promise;
        const latest = get();
        // Guard against stale worker results overwriting newer project data
        if (
          latest.activeProjectId !== capturedProjectId ||
          latest.projectGeneration !== capturedGeneration
        ) {
          return;
        }
        const currentProj = latest.projects.find((p) => p.id === capturedProjectId);
        if (!currentProj) return;

        const updated: EventFoldProject = {
          ...currentProj,
          anomalies,
          updatedAt: new Date().toISOString(),
        };
        set({ workerProgress: null });
        const saved = await persistProject(updated);
        if (saved) {
          get().notify(
            anomalies.length === 0 ? 'success' : 'info',
            `Anomaly scan complete: ${anomalies.length} issue(s) found across ${currentProj.events.length.toLocaleString()} events.`
          );
        }
      } catch (err) {
        set((curr) => (curr.workerProgress?.taskId === taskId ? { workerProgress: null } : curr));
        if (err instanceof WorkerCancelledError) {
          get().notify('info', 'Anomaly scan cancelled.');
        } else {
          get().notify(
            'error',
            `Anomaly scan failed: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    },

    toggleAnomalyReviewed: async (anomalyId) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return;
      const setIds = new Set(project.reviewedAnomalyIds);
      if (setIds.has(anomalyId)) setIds.delete(anomalyId);
      else setIds.add(anomalyId);

      await persistProject({
        ...project,
        reviewedAnomalyIds: Array.from(setIds),
        updatedAt: new Date().toISOString(),
      });
    },

    saveGenericRule: async (rule) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const exists = project.rules.some((r) => r.id === rule.id);
      const nextRules = exists
        ? project.rules.map((r) => (r.id === rule.id ? rule : r))
        : [...project.rules, rule];

      const ok = await persistProject({
        ...project,
        rules: nextRules,
        updatedAt: new Date().toISOString(),
      });
      if (ok) get().notify('success', `Saved reducer rule for "${rule.eventType}".`);
      return ok;
    },

    deleteGenericRule: async (ruleId) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const ok = await persistProject({
        ...project,
        rules: project.rules.filter((r) => r.id !== ruleId),
        updatedAt: new Date().toISOString(),
      });
      if (ok) get().notify('info', 'Removed reducer rule.');
      return ok;
    },

    addSnapshots: async (newSnapshots) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const ok = await persistProject({
        ...project,
        snapshots: [...newSnapshots, ...project.snapshots],
        updatedAt: new Date().toISOString(),
      });
      if (ok) get().notify('success', `Imported ${newSnapshots.length} snapshot(s).`);
      return ok;
    },

    deleteSnapshot: async (snapshotId) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const ok = await persistProject({
        ...project,
        snapshots: project.snapshots.filter((s) => s.id !== snapshotId),
        updatedAt: new Date().toISOString(),
      });
      if (ok) get().notify('info', 'Deleted snapshot.');
      return ok;
    },

    saveCheckpoint: async (checkpoint) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const filtered = project.checkpoints.filter(
        (c) =>
          !(
            c.aggregateId === checkpoint.aggregateId &&
            c.lastAppliedSequence === checkpoint.lastAppliedSequence &&
            c.configFingerprint === checkpoint.configFingerprint
          )
      );
      const ok = await persistProject({
        ...project,
        checkpoints: [checkpoint, ...filtered],
        updatedAt: new Date().toISOString(),
      });
      if (ok) {
        get().notify(
          'success',
          `Saved checkpoint for ${checkpoint.aggregateId} at seq #${checkpoint.lastAppliedSequence}.`
        );
      }
      return ok;
    },

    deleteCheckpoint: async (checkpointId) => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const ok = await persistProject({
        ...project,
        checkpoints: project.checkpoints.filter((c) => c.id !== checkpointId),
        updatedAt: new Date().toISOString(),
      });
      if (ok) get().notify('info', 'Deleted replay checkpoint.');
      return ok;
    },

    clearCheckpoints: async () => {
      const project = get().projects.find((p) => p.id === get().activeProjectId);
      if (!project) return false;
      const ok = await persistProject({
        ...project,
        checkpoints: [],
        updatedAt: new Date().toISOString(),
      });
      if (ok) get().notify('info', 'Cleared all checkpoints for active project.');
      return ok;
    },

    loadBenchmarkDataset: async (count) => {
      const events = generateSyntheticBenchmarkEvents(count, 10);
      const now = new Date().toISOString();
      const project: EventFoldProject = {
        id: generateId('proj_bench'),
        name: `Benchmark Stream (${count.toLocaleString()} events)`,
        description: `Generated synthetic benchmark dataset with ${count.toLocaleString()} events across ${(count / 10).toLocaleString()} aggregates.`,
        createdAt: now,
        updatedAt: now,
        events,
        rejectedRecords: [],
        rules: deepClone(DEFAULT_GENERIC_RULES),
        snapshots: [],
        checkpoints: [],
        anomalies: [],
        reviewedAnomalyIds: [],
        defaultReplayMode: 'order',
      };
      try {
        await saveProjectToDb(project);
        setStoredActiveProjectId(project.id);
        set((state) => ({
          projects: [project, ...state.projects],
          activeProjectId: project.id,
          projectGeneration: state.projectGeneration + 1,
          selectedAggregateId: getDefaultAggregateForProject(project),
          selectedEventRecordKey: null,
          explorerFilters: { ...DEFAULT_EXPLORER_FILTERS },
        }));
        get().notify(
          'success',
          `Generated and persisted ${count.toLocaleString()} benchmark events.`
        );
        return true;
      } catch (err) {
        get().notify(
          'error',
          err instanceof Error ? err.message : 'Failed to store benchmark project in IndexedDB.'
        );
        return false;
      }
    },

    setSelectedAggregateId: (aggregateId) =>
      set({
        selectedAggregateId: aggregateId,
        replaySelectedStepIndex: null,
        replayStartSequence: undefined,
        replayEndSequence: undefined,
      }),

    setSelectedEventRecordKey: (recordKey) => set({ selectedEventRecordKey: recordKey }),
    setTimelineOrdering: (ordering) => set({ timelineOrdering: ordering }),
    setReplayMode: (mode) => set({ replayMode: mode, replaySelectedStepIndex: null }),
    setReplaySelectedStepIndex: (idx) => set({ replaySelectedStepIndex: idx }),
    setReplayRange: (start, end) =>
      set({
        replayStartSequence: start,
        replayEndSequence: end,
        replaySelectedStepIndex: null,
      }),
    setReplayForceFull: (force) => set({ replayForceFull: force }),
    setExplorerFilters: (patch) =>
      set((state) => ({
        explorerFilters: { ...state.explorerFilters, ...patch },
      })),
    resetExplorerFilters: () => set({ explorerFilters: { ...DEFAULT_EXPLORER_FILTERS } }),

    jumpToEvent: (section, aggregateId, recordKey) => {
      set({
        activeSection: section,
        selectedAggregateId: aggregateId || get().selectedAggregateId,
        selectedEventRecordKey: recordKey ?? null,
      });
    },

    cancelActiveWorkerTask: () => {
      const current = get().workerProgress;
      if (current) {
        workerManager.cancelTask(current.taskId);
        set({ workerProgress: null });
      }
    },
  };
});
