import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  FastForward,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { JsonTreeView } from '../components/JsonTreeView';
import { useActiveProject, useAggregateIndex } from '../hooks/useActiveProject';
import {
  SUPPORTED_REDUCER_OPERATIONS,
  validateGenericRule,
} from '../modules/reducers/genericReducer';
import {
  createCheckpointFromReplay,
  replayAggregateStream,
} from '../modules/replay/engine';
import { useAppStore } from '../stores/useAppStore';
import type { GenericReducerRule, ReducerOperation } from '../types';
import { generateId } from '../utils/hash';

const EMPTY_RULE_DRAFT = {
  id: '',
  name: '',
  eventType: '',
  targetPath: '',
  operation: 'set' as ReducerOperation,
  sourcePath: '',
  defaultValueText: '',
  idField: 'id',
};

export const ReplayStudioPage: React.FC = () => {
  const project = useActiveProject();
  const selectedAggregateId = useAppStore((s) => s.selectedAggregateId);
  const setSelectedAggregateId = useAppStore((s) => s.setSelectedAggregateId);
  const replayMode = useAppStore((s) => s.replayMode);
  const setReplayMode = useAppStore((s) => s.setReplayMode);
  const replayStartSequence = useAppStore((s) => s.replayStartSequence);
  const replayEndSequence = useAppStore((s) => s.replayEndSequence);
  const setReplayRange = useAppStore((s) => s.setReplayRange);
  const replayForceFull = useAppStore((s) => s.replayForceFull);
  const setReplayForceFull = useAppStore((s) => s.setReplayForceFull);
  const selectedStepIndex = useAppStore((s) => s.replaySelectedStepIndex);
  const setSelectedStepIndex = useAppStore((s) => s.setReplaySelectedStepIndex);
  const saveCheckpoint = useAppStore((s) => s.saveCheckpoint);
  const saveGenericRule = useAppStore((s) => s.saveGenericRule);
  const deleteGenericRule = useAppStore((s) => s.deleteGenericRule);
  const setActiveSection = useAppStore((s) => s.setActiveSection);

  const index = useAggregateIndex(project?.events ?? []);

  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState<number>(800);
  const [showRulesDrawer, setShowRulesDrawer] = useState(false);
  const [ruleDraft, setRuleDraft] = useState({ ...EMPTY_RULE_DRAFT });
  const [ruleErrors, setRuleErrors] = useState<string[]>([]);

  const activeAggregateId =
    selectedAggregateId && index.byAggregate.has(selectedAggregateId)
      ? selectedAggregateId
      : index.summaries[0]?.aggregateId ?? '';

  const aggregateEvents = useMemo(
    () => (activeAggregateId ? index.byAggregate.get(activeAggregateId) ?? [] : []),
    [activeAggregateId, index]
  );

  // Execute the real deterministic replay engine
  const replayResult = useMemo(() => {
    if (!project || !activeAggregateId) return null;
    return replayAggregateStream(activeAggregateId, aggregateEvents, {
      mode: replayMode,
      rules: project.rules,
      orderingStrategy: 'sequence',
      startSequence: replayStartSequence,
      endSequence: replayEndSequence,
      checkpoints: project.checkpoints,
      forceFullReplay: replayForceFull,
    });
  }, [
    project,
    activeAggregateId,
    aggregateEvents,
    replayMode,
    replayStartSequence,
    replayEndSequence,
    replayForceFull,
  ]);

  const totalSteps = replayResult?.steps.length ?? 0;
  const activeStepIdx =
    totalSteps === 0
      ? -1
      : selectedStepIndex === null
      ? totalSteps - 1
      : Math.max(0, Math.min(selectedStepIndex, totalSteps - 1));

  const activeStep =
    replayResult && activeStepIdx >= 0 ? replayResult.steps[activeStepIdx] : null;

  const activeEventRecord = useMemo(() => {
    if (!activeStep) return null;
    return aggregateEvents.find((e) => e.recordKey === activeStep.recordKey) ?? null;
  }, [activeStep, aggregateEvents]);

  // Animated time-travel playback timer
  useEffect(() => {
    if (!isPlaying || totalSteps === 0) return;
    const timer = window.setInterval(() => {
      const current = useAppStore.getState().replaySelectedStepIndex;
      const idx = current === null ? 0 : current;
      if (idx >= totalSteps - 1) {
        setIsPlaying(false);
      } else {
        setSelectedStepIndex(idx + 1);
      }
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, speedMs, totalSteps, setSelectedStepIndex]);

  const handlePlayToggle = () => {
    if (totalSteps === 0) return;
    if (!isPlaying && activeStepIdx >= totalSteps - 1) {
      setSelectedStepIndex(0);
    }
    setIsPlaying((v) => !v);
  };

  const handleSaveCheckpointAtCurrent = async () => {
    if (!project || !activeAggregateId || !activeStep || !activeStep.stateAfter) return;
    const cp = createCheckpointFromReplay(
      activeAggregateId,
      activeStep.sequence,
      activeStep.stateAfter,
      replayMode,
      project.rules
    );
    await saveCheckpoint(cp);
  };

  const handleSaveRuleForm = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsedDefault: unknown = undefined;
    if (ruleDraft.defaultValueText.trim()) {
      try {
        parsedDefault = JSON.parse(ruleDraft.defaultValueText);
      } catch {
        parsedDefault = ruleDraft.defaultValueText;
      }
    }

    const candidate: GenericReducerRule = {
      id: ruleDraft.id || generateId('rule'),
      name: ruleDraft.name.trim() || undefined,
      eventType: ruleDraft.eventType.trim(),
      targetPath: ruleDraft.targetPath.trim(),
      operation: ruleDraft.operation,
      sourcePath: ruleDraft.sourcePath.trim(),
      ...(parsedDefault !== undefined ? { defaultValue: parsedDefault } : {}),
      ...(ruleDraft.operation === 'removeById'
        ? { idField: ruleDraft.idField.trim() || 'id' }
        : {}),
    };

    const validation = validateGenericRule(candidate);
    if (!validation.valid) {
      setRuleErrors(validation.errors);
      return;
    }
    setRuleErrors([]);
    const ok = await saveGenericRule(candidate);
    if (ok) {
      setRuleDraft({ ...EMPTY_RULE_DRAFT });
    }
  };

  if (!project || index.summaries.length === 0) {
    return (
      <div className="text-xs text-slate-500 dark:text-slate-400">
        No aggregates available. Import an event stream to use Replay Studio.
      </div>
    );
  }

  const progressPct =
    totalSteps === 0 ? 0 : Math.round(((activeStepIdx + 1) / totalSteps) * 100);

  return (
    <div className="max-w-[1600px] mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Replay Studio
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Deterministic event replay and time-travel debugging. Select any event to inspect reconstructed state at that exact point in history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRulesDrawer((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] whitespace-nowrap"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Generic Reducer Rules ({project.rules.length})
          </button>
          <button
            type="button"
            disabled={!activeStep?.stateAfter}
            onClick={() => void handleSaveCheckpointAtCurrent()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-white dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1b2130] disabled:opacity-40 whitespace-nowrap"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            Save Checkpoint {activeStep ? `(#${activeStep.sequence})` : ''}
          </button>
        </div>
      </div>

      {/* Configuration Bar */}
      <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>Aggregate</span>
            <select
              value={activeAggregateId}
              onChange={(e) => {
                setIsPlaying(false);
                setSelectedAggregateId(e.target.value);
              }}
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-[#e6edf3]"
            >
              {index.summaries.slice(0, 500).map((s) => (
                <option key={s.aggregateId} value={s.aggregateId}>
                  {s.aggregateId} (#{s.minSequence}–#{s.maxSequence})
                </option>
              ))}
            </select>
          </label>

          {/* Mode Toggle */}
          <div className="inline-flex items-center rounded border border-slate-200 dark:border-[#252c3b] bg-slate-100 dark:bg-[#0d1017] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setReplayMode('order');
              }}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                replayMode === 'order'
                  ? 'bg-white dark:bg-[#1d2433] text-slate-900 dark:text-[#f0f6fc] shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Built-in Order Reducer
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setReplayMode('generic');
              }}
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                replayMode === 'generic'
                  ? 'bg-white dark:bg-[#1d2433] text-slate-900 dark:text-[#f0f6fc] shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Generic JSON Rules
            </button>
          </div>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span>Start Seq</span>
            <input
              type="number"
              min={1}
              value={replayStartSequence ?? ''}
              onChange={(e) => {
                setIsPlaying(false);
                const val = e.target.value ? Number(e.target.value) : undefined;
                setReplayRange(val, replayEndSequence);
              }}
              placeholder="1"
              className="w-20 rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2 py-1 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
            />
          </label>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span>End Seq</span>
            <input
              type="number"
              min={1}
              value={replayEndSequence ?? ''}
              onChange={(e) => {
                setIsPlaying(false);
                const val = e.target.value ? Number(e.target.value) : undefined;
                setReplayRange(replayStartSequence, val);
              }}
              placeholder="Latest"
              className="w-20 rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2 py-1 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
            />
          </label>

          {(replayStartSequence !== undefined || replayEndSequence !== undefined) && (
            <button
              type="button"
              onClick={() => setReplayRange(undefined, undefined)}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
              Full Range
            </button>
          )}

          <label className="ml-auto inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={replayForceFull}
              onChange={(e) => setReplayForceFull(e.target.checked)}
              className="accent-blue-600"
            />
            <span>Force full replay (bypass checkpoints)</span>
          </label>
        </div>

        {/* Transport Controls & Live Metrics */}
        {replayResult && (
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 dark:border-[#1f2430] pt-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={totalSteps === 0}
                onClick={() => {
                  setIsPlaying(false);
                  setSelectedStepIndex(0);
                }}
                title="Jump to beginning"
                aria-label="Jump to beginning"
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={activeStepIdx <= 0}
                onClick={() => {
                  setIsPlaying(false);
                  setSelectedStepIndex(Math.max(0, activeStepIdx - 1));
                }}
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={totalSteps === 0}
                onClick={handlePlayToggle}
                className="inline-flex items-center gap-1.5 rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-white transition-colors"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                disabled={activeStepIdx >= totalSteps - 1}
                onClick={() => {
                  setIsPlaying(false);
                  setSelectedStepIndex(Math.min(totalSteps - 1, activeStepIdx + 1));
                }}
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
              >
                Next
              </button>
              <button
                type="button"
                disabled={totalSteps === 0}
                onClick={() => {
                  setIsPlaying(false);
                  setSelectedStepIndex(totalSteps - 1);
                }}
                title="Jump to end"
                aria-label="Jump to end"
                className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2333] disabled:opacity-40"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>

              {activeStep && (
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setReplayRange(activeStep.sequence, replayEndSequence);
                  }}
                  className="ml-1 inline-flex items-center gap-1 rounded border border-slate-200 dark:border-[#252c3b] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2333] whitespace-nowrap"
                >
                  <FastForward className="h-3.5 w-3.5" />
                  Replay from #{activeStep.sequence}
                </button>
              )}

              <select
                value={speedMs}
                onChange={(e) => setSpeedMs(Number(e.target.value))}
                aria-label="Replay playback speed"
                className="ml-1 rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-300"
              >
                <option value={1500}>0.5x</option>
                <option value={800}>1x</option>
                <option value={400}>2x</option>
                <option value={180}>4x</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span>
                Step {totalSteps === 0 ? 0 : activeStepIdx + 1} / {totalSteps}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600 dark:text-emerald-400">
                Applied: {replayResult.appliedCount}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  replayResult.failedCount > 0 ? 'text-rose-600 dark:text-rose-400' : ''
                }
              >
                Failed: {replayResult.failedCount}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-700 dark:text-slate-300">
                {replayResult.usedCheckpoint
                  ? `Checkpoint used (from seq #${replayResult.checkpointSequence})`
                  : 'Started from beginning'}
              </span>
            </div>
          </div>
        )}

        {/* Scrub Bar */}
        {totalSteps > 0 && (
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={Math.max(0, totalSteps - 1)}
              value={Math.max(0, activeStepIdx)}
              onChange={(e) => {
                setIsPlaying(false);
                setSelectedStepIndex(Number(e.target.value));
              }}
              aria-label="Time travel event scrubber"
              className="flex-1 accent-blue-600 cursor-pointer"
            />
            <span className="w-10 text-right font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {progressPct}%
            </span>
          </div>
        )}
      </div>

      {/* Generic Reducer Rules Management Panel */}
      {showRulesDrawer && (
        <div className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1f2430] pb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
                Declarative Generic JSON State Reducer Rules
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Safe path-validated rules (set, increment, decrement, append, removeById, merge). No arbitrary code execution.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRulesDrawer(false)}
              className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label="Close generic rules editor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSaveRuleForm} className="grid grid-cols-1 md:grid-cols-6 gap-2.5">
            <input
              type="text"
              value={ruleDraft.eventType}
              onChange={(e) => setRuleDraft((d) => ({ ...d, eventType: e.target.value }))}
              placeholder="Event Type (e.g. BalanceUpdated)"
              required
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
            <select
              value={ruleDraft.operation}
              onChange={(e) =>
                setRuleDraft((d) => ({ ...d, operation: e.target.value as ReducerOperation }))
              }
              aria-label="Rule operation"
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
            >
              {SUPPORTED_REDUCER_OPERATIONS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={ruleDraft.targetPath}
              onChange={(e) => setRuleDraft((d) => ({ ...d, targetPath: e.target.value }))}
              placeholder="Target Path (profile.balance)"
              required
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={ruleDraft.sourcePath}
              onChange={(e) => setRuleDraft((d) => ({ ...d, sourcePath: e.target.value }))}
              placeholder="Source Path (payload.newBalance)"
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
            <input
              type="text"
              value={
                ruleDraft.operation === 'removeById'
                  ? ruleDraft.idField
                  : ruleDraft.defaultValueText
              }
              onChange={(e) =>
                setRuleDraft((d) =>
                  d.operation === 'removeById'
                    ? { ...d, idField: e.target.value }
                    : { ...d, defaultValueText: e.target.value }
                )
              }
              placeholder={
                ruleDraft.operation === 'removeById'
                  ? 'ID field (default: id)'
                  : 'Default value (optional JSON)'
              }
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              {ruleDraft.id ? 'Update Rule' : 'Add Rule'}
            </button>
          </form>

          {ruleErrors.length > 0 && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {ruleErrors.join(' · ')}
            </div>
          )}

          <div className="overflow-x-auto rounded border border-slate-200 dark:border-[#232836]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2 font-medium">Event Type</th>
                  <th className="px-3 py-2 font-medium">Operation</th>
                  <th className="px-3 py-2 font-medium">Target Path</th>
                  <th className="px-3 py-2 font-medium">Source Path</th>
                  <th className="px-3 py-2 font-medium">Default / ID Field</th>
                  <th className="px-3 py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#1c212d] font-mono">
                {project.rules.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-[#151a25]">
                    <td className="px-3 py-2 text-slate-900 dark:text-slate-200">{r.eventType}</td>
                    <td className="px-3 py-2 text-blue-600 dark:text-blue-400">{r.operation}</td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{r.targetPath}</td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-400">
                      {r.sourcePath || '—'}
                    </td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400">
                      {r.operation === 'removeById'
                        ? `idField: ${r.idField || 'id'}`
                        : r.defaultValue !== undefined
                        ? JSON.stringify(r.defaultValue)
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-sans">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setRuleDraft({
                              id: r.id,
                              name: r.name ?? '',
                              eventType: r.eventType,
                              targetPath: r.targetPath,
                              operation: r.operation,
                              sourcePath: r.sourcePath,
                              defaultValueText:
                                r.defaultValue !== undefined ? JSON.stringify(r.defaultValue) : '',
                              idField: r.idField ?? 'id',
                            })
                          }
                          className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteGenericRule(r.id)}
                          className="text-rose-500 hover:text-rose-400"
                          aria-label={`Delete rule ${r.eventType}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Three-Pane Time Travel Workbench: Event Steps | Current Event & Transition | Reconstructed State */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Step List */}
        <section className="lg:col-span-4 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-[#1f2430] px-4 py-2.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Event Sequence ({totalSteps})
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Click step to inspect
            </span>
          </div>
          <div className="max-h-[540px] overflow-y-auto divide-y divide-slate-200 dark:divide-[#1b202c]">
            {!replayResult || replayResult.steps.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
                No events executed in this sequence range.
                {replayResult?.usedCheckpoint &&
                  ' Final state was restored directly from a matching checkpoint.'}
              </div>
            ) : (
              replayResult.steps.map((step, i) => {
                const isSelected = i === activeStepIdx;
                return (
                  <button
                    key={`${step.recordKey}_${i}`}
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setSelectedStepIndex(i);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left transition-colors flex items-start justify-between gap-2 ${
                      isSelected
                        ? 'bg-blue-500/12 dark:bg-blue-500/18'
                        : 'hover:bg-slate-50 dark:hover:bg-[#151a25]'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 font-mono text-xs">
                        <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                          #{step.sequence}
                        </span>
                        <span className="font-medium text-slate-900 dark:text-[#e6edf3] truncate">
                          {step.eventType}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {step.eventId || '(missing id)'}
                      </div>
                    </div>
                    <div className="shrink-0 flex items-center gap-1 text-[11px] font-medium">
                      {step.applied ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Applied
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                          <AlertCircle className="h-3.5 w-3.5" />
                          Rejected
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Current Event Payload & Transition Diagnostics */}
        <section className="lg:col-span-4 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1f2430] pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Current Event Payload
            </h2>
            {activeStep && (
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                seq #{activeStep.sequence}
              </span>
            )}
          </div>

          {activeStep?.error && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 space-y-1">
              <div className="font-semibold font-mono">{activeStep.error.code}</div>
              <div>{activeStep.error.message}</div>
            </div>
          )}

          {activeStep && activeStep.warnings.length > 0 && (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              {activeStep.warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          )}

          <JsonTreeView
            data={activeEventRecord?.normalized.payload ?? null}
            emptyLabel="Select a replay step to inspect its event payload."
            defaultExpandDepth={4}
            maxHeightClass="max-h-[430px]"
          />
        </section>

        {/* Reconstructed Aggregate State */}
        <section className="lg:col-span-4 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#1f2430] pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
              Reconstructed State
            </h2>
            <button
              type="button"
              onClick={() => setActiveSection('inspector')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Open State Diff →
            </button>
          </div>

          <JsonTreeView
            data={activeStep ? activeStep.stateAfter : replayResult?.finalState ?? null}
            emptyLabel="State is null (aggregate not yet initialized)."
            defaultExpandDepth={4}
            maxHeightClass="max-h-[470px]"
          />
        </section>
      </div>
    </div>
  );
};
