import {
  Copy,
  Database,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useActiveProject } from '../hooks/useActiveProject';
import {
  exportProjectBundleAsJson,
  triggerFileDownload,
} from '../modules/exporters/exporter';
import { parseProjectBundleJson } from '../modules/projects/persistence';
import { useAppStore } from '../stores/useAppStore';
import { formatShortTimestamp } from '../utils/hash';

export const SettingsPage: React.FC = () => {
  const projects = useAppStore((s) => s.projects);
  const activeProject = useActiveProject();
  const selectProject = useAppStore((s) => s.selectProject);
  const createProject = useAppStore((s) => s.createProject);
  const renameProject = useAppStore((s) => s.renameProject);
  const duplicateProject = useAppStore((s) => s.duplicateProject);
  const deleteProject = useAppStore((s) => s.deleteProject);
  const importProjectBundle = useAppStore((s) => s.importProjectBundle);
  const deleteCheckpoint = useAppStore((s) => s.deleteCheckpoint);
  const clearCheckpoints = useAppStore((s) => s.clearCheckpoints);
  const resetDemoProjects = useAppStore((s) => s.resetDemoProjects);
  const loadBenchmarkDataset = useAppStore((s) => s.loadBenchmarkDataset);
  const notify = useAppStore((s) => s.notify);

  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [confirmClearCheckpoints, setConfirmClearCheckpoints] = useState(false);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    const created = await createProject(newProjectName, newProjectDesc);
    if (created) {
      setNewProjectName('');
      setNewProjectDesc('');
    }
  };

  const handleBundleUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = parseProjectBundleJson(text);
      if (res.error || !res.bundle) {
        notify('error', res.error || 'Invalid EventFold project bundle.');
        return;
      }
      await importProjectBundle(res.bundle.project);
    };
    reader.readAsText(file);
  };

  return (
    <div className="max-w-[1400px] mx-auto space-y-6">
      <div className="border-b border-slate-200 dark:border-[#1f2430] pb-4">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-[#f0f6fc]">
          Project Management &amp; Local Storage Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          All projects, event streams, custom reducer rules, snapshots, and checkpoints are stored locally in browser IndexedDB.
        </p>
      </div>

      {/* Create & Import Project */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleCreateProject}
          className="lg:col-span-7 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3"
        >
          <div className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Create New Project
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="Project name (e.g. Payments Ledger Audit)"
              required
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
            <input
              type="text"
              value={newProjectDesc}
              onChange={(e) => setNewProjectDesc(e.target.value)}
              placeholder="Optional description"
              className="rounded border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#0d1017] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Project
          </button>
        </form>

        <div className="lg:col-span-5 rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
          <div className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Project Bundles &amp; Demo Datasets
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Import a previously exported <span className="font-mono">.eventfold.json</span> archive or restore built-in sample streams.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              ref={bundleInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleBundleUpload(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => bundleInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Bundle
            </button>
            <button
              type="button"
              onClick={() => void resetDemoProjects()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restore Sample Projects
            </button>
          </div>
        </div>
      </div>

      {/* Stored Projects Table */}
      <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-[#1f2430] px-4 py-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
            Local Projects ({projects.length})
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            IndexedDB Store: eventfold_local_db
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-medium">Project Name</th>
                <th className="px-3 py-2.5 font-medium text-right">Events</th>
                <th className="px-3 py-2.5 font-medium text-right">Snapshots</th>
                <th className="px-3 py-2.5 font-medium text-right">Checkpoints</th>
                <th className="px-3 py-2.5 font-medium">Updated</th>
                <th className="px-4 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#1b202c]">
              {projects.map((p) => {
                const isActive = activeProject?.id === p.id;
                const isRenaming = renamingId === p.id;
                return (
                  <tr
                    key={p.id}
                    className={
                      isActive
                        ? 'bg-blue-500/8 dark:bg-blue-500/12'
                        : 'hover:bg-slate-50 dark:hover:bg-[#151a25]'
                    }
                  >
                    <td className="px-4 py-2.5">
                      {isRenaming ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            className="rounded border border-blue-500 bg-white dark:bg-[#0b0e14] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await renameProject(p.id, renameDraft);
                              if (ok) setRenamingId(null);
                            }}
                            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingId(null)}
                            className="text-xs text-slate-500 hover:underline"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => selectProject(p.id)}
                          className="text-left font-medium text-slate-900 dark:text-[#e6edf3] hover:text-blue-600 dark:hover:text-blue-400"
                        >
                          {p.name}
                          {isActive && (
                            <span className="ml-2 font-mono text-[11px] text-blue-600 dark:text-blue-400">
                              Active
                            </span>
                          )}
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {p.events.length.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {p.snapshots.length}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {p.checkpoints.length}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatShortTimestamp(p.updatedAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(p.id);
                            setRenameDraft(p.name);
                          }}
                          title="Rename project"
                          aria-label={`Rename ${p.name}`}
                          className="rounded p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void duplicateProject(p.id)}
                          title="Duplicate project"
                          aria-label={`Duplicate ${p.name}`}
                          className="rounded p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerFileDownload(
                              exportProjectBundleAsJson(p),
                              `${p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.eventfold.json`,
                              'application/json'
                            )
                          }
                          title="Export project bundle"
                          aria-label={`Export ${p.name}`}
                          className="rounded p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget({ id: p.id, name: p.name })}
                          title="Delete project"
                          aria-label={`Delete ${p.name}`}
                          className="rounded p-1 text-slate-500 hover:text-rose-500 dark:text-slate-400 dark:hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Project Replay Checkpoints */}
      {activeProject && (
        <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] overflow-hidden">
          <div className="border-b border-slate-200 dark:border-[#1f2430] px-4 py-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
                Replay Checkpoints ({activeProject.checkpoints.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Checkpoints accelerate replay only when their replay configuration fingerprint matches the active reducer rules.
              </p>
            </div>
            {activeProject.checkpoints.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearCheckpoints(true)}
                className="rounded border border-rose-500/40 px-2.5 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap"
              >
                Clear All Checkpoints
              </button>
            )}
          </div>

          {activeProject.checkpoints.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400 text-center">
              No replay checkpoints saved in &quot;{activeProject.name}&quot;. Save one from Replay Studio.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-[#1f2430] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2 font-medium">Aggregate ID</th>
                    <th className="px-3 py-2 font-medium text-right">Last Sequence</th>
                    <th className="px-3 py-2 font-medium">Mode</th>
                    <th className="px-3 py-2 font-medium">Config Fingerprint</th>
                    <th className="px-3 py-2 font-medium">Created</th>
                    <th className="px-4 py-2 font-medium text-right">Delete</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-[#1b202c] font-mono">
                  {activeProject.checkpoints.map((cp) => (
                    <tr key={cp.id}>
                      <td className="px-4 py-2 text-slate-900 dark:text-[#e6edf3]">
                        {cp.aggregateId}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        #{cp.lastAppliedSequence}
                      </td>
                      <td className="px-3 py-2 font-sans text-slate-600 dark:text-slate-400 capitalize">
                        {cp.replayMode}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {cp.configFingerprint}
                      </td>
                      <td className="px-3 py-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {formatShortTimestamp(cp.createdAt)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void deleteCheckpoint(cp.id)}
                          className="rounded p-1 text-slate-400 hover:text-rose-500"
                          aria-label={`Delete checkpoint ${cp.id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Local Performance Benchmark Generator */}
      <section className="rounded-md border border-slate-200 dark:border-[#1f2430] bg-white dark:bg-[#11151e] p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-[#f0f6fc]">
          <Database className="h-4 w-4 text-slate-400" />
          High-Volume Stress Benchmark
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Generate a local synthetic dataset to test O(N) aggregate indexing, paginated Event Explorer filtering, Web Worker anomaly scans, and IndexedDB persistence.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void loadBenchmarkDataset(10000)}
            className="rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
          >
            Generate 10,000 Events
          </button>
          <button
            type="button"
            onClick={() => void loadBenchmarkDataset(50000)}
            className="rounded-md border border-slate-200 dark:border-[#252c3b] bg-slate-50 dark:bg-[#141822] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1c2333]"
          >
            Generate 50,000 Events
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete project "${deleteTarget?.name ?? ''}"?`}
        description="This permanently removes the project, its imported events, snapshots, checkpoints, and anomaly review state from browser IndexedDB."
        confirmLabel="Delete Project"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteProject(deleteTarget.id);
          }
          setDeleteTarget(null);
        }}
      />

      <ConfirmDialog
        open={confirmClearCheckpoints}
        title="Clear all replay checkpoints?"
        description="Subsequent replays will compute aggregate state from sequence #1 until new checkpoints are saved."
        confirmLabel="Clear Checkpoints"
        destructive
        onCancel={() => setConfirmClearCheckpoints(false)}
        onConfirm={async () => {
          await clearCheckpoints();
          setConfirmClearCheckpoints(false);
        }}
      />
    </div>
  );
};
