import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileUp,
  Upload,
  X,
  ArrowRight,
  ArrowLeft,
} from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import {
  exportRejectedRecordsAsCsv,
  exportRejectedRecordsAsJson,
  triggerFileDownload,
} from '../modules/exporters/exporter';
import {
  DEFAULT_FIELD_MAPPING,
  inferFieldMapping,
  parseSourceContent,
  type ParsedSourceResult,
} from '../modules/importer/parser';
import { useAppStore } from '../stores/useAppStore';
import type { FieldMapping, ImportFormat, ImportNormalizationResult } from '../types';
import { WorkerCancelledError, workerManager } from '../workers/workerClient';

const FIELD_DEFINITIONS: Array<{
  key: keyof FieldMapping;
  label: string;
  required: boolean;
  hint: string;
}> = [
  { key: 'eventId', label: 'Event ID', required: true, hint: 'Unique identifier per event' },
  { key: 'aggregateId', label: 'Aggregate ID', required: true, hint: 'Stream / entity identifier' },
  { key: 'aggregateType', label: 'Aggregate Type', required: false, hint: 'Defaults to "Order" if omitted' },
  { key: 'eventType', label: 'Event Type', required: true, hint: 'Domain event name' },
  { key: 'sequence', label: 'Sequence Number', required: true, hint: 'Monotonic integer >= 1' },
  { key: 'timestamp', label: 'Timestamp', required: true, hint: 'ISO-8601 UTC string' },
  { key: 'payload', label: 'Payload', required: false, hint: 'JSON object or JSON-encoded string' },
  { key: 'metadata', label: 'Metadata', required: false, hint: 'Optional tracing / source metadata' },
  { key: 'schemaVersion', label: 'Schema Version', required: false, hint: 'Defaults to 1 if omitted' },
];

const SAMPLE_IMPORT_SNIPPET = `[
  {
    "id": "imp_evt_01",
    "order_id": "order_701",
    "entity": "Order",
    "type": "OrderCreated",
    "version": 1,
    "occurred_at": "2026-04-01T10:00:00.000Z",
    "data": { "customerId": "cust_alex_77", "status": "draft" },
    "meta": { "source": "import-sample" },
    "schema_v": 1
  },
  {
    "id": "imp_evt_02",
    "order_id": "order_701",
    "entity": "Order",
    "type": "ItemAdded",
    "version": 2,
    "occurred_at": "2026-04-01T10:01:30.000Z",
    "data": { "productId": "sku_server_rack", "name": "12U Wall Rack", "quantity": 1, "unitPrice": 310.0 },
    "meta": { "source": "import-sample" },
    "schema_v": 1
  },
  {
    "id": "imp_evt_03",
    "order_id": "order_701",
    "entity": "Order",
    "type": "OrderSubmitted",
    "version": 3,
    "occurred_at": "2026-04-01T10:03:00.000Z",
    "data": { "status": "submitted" },
    "meta": { "source": "import-sample" },
    "schema_v": 1
  }
]`;

export const ImportModal: React.FC = () => {
  const open = useAppStore((s) => s.importModalOpen);
  const setOpen = useAppStore((s) => s.setImportModalOpen);
  const commitImportedEvents = useAppStore((s) => s.commitImportedEvents);
  const importProjectBundle = useAppStore((s) => s.importProjectBundle);
  const notify = useAppStore((s) => s.notify);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [fileName, setFileName] = useState<string>('');
  const [rawContent, setRawContent] = useState<string>('');
  const [forcedFormat, setForcedFormat] = useState<ImportFormat | ''>('');
  const [parsed, setParsed] = useState<ParsedSourceResult | null>(null);
  const [mapping, setMapping] = useState<FieldMapping>({ ...DEFAULT_FIELD_MAPPING });
  const [normalizedResult, setNormalizedResult] = useState<ImportNormalizationResult | null>(null);
  const [normalizing, setNormalizing] = useState(false);
  const [normProgress, setNormProgress] = useState(0);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [commitMode, setCommitMode] = useState<'replace' | 'append' | 'new_project'>('new_project');
  const [newProjectName, setNewProjectName] = useState('');
  const [showRejectedInspector, setShowRejectedInspector] = useState(false);

  const resetWizard = () => {
    if (activeTaskId) {
      workerManager.cancelTask(activeTaskId);
    }
    setStep(1);
    setFileName('');
    setRawContent('');
    setForcedFormat('');
    setParsed(null);
    setMapping({ ...DEFAULT_FIELD_MAPPING });
    setNormalizedResult(null);
    setNormalizing(false);
    setNormProgress(0);
    setActiveTaskId(null);
    setCommitMode('new_project');
    setNewProjectName('');
    setShowRejectedInspector(false);
  };

  const handleClose = () => {
    resetWizard();
    setOpen(false);
  };

  const handleFileUpload = (file: File) => {
    setFileName(file.name);
    setNewProjectName(file.name.replace(/\.[^.]+$/, ''));
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setRawContent(text);
    };
    reader.readAsText(file);
  };

  const handleAnalyzeStructure = () => {
    const res = parseSourceContent(
      rawContent,
      fileName || undefined,
      forcedFormat || undefined
    );
    setParsed(res);
    if (res.format !== 'project') {
      const inferred = inferFieldMapping(res.detectedKeys);
      setMapping(inferred);
    }
    setStep(2);
  };

  const handleImportProjectBundleDirectly = async () => {
    if (!parsed?.projectBundle) return;
    const ok = await importProjectBundle(parsed.projectBundle.project);
    if (ok) handleClose();
  };

  const runNormalizationPreview = async () => {
    if (!parsed) return;
    setNormalizing(true);
    setNormProgress(0);
    const { taskId, promise } = workerManager.normalizeImport(
      parsed.rows,
      mapping,
      0,
      (pct) => setNormProgress(pct)
    );
    setActiveTaskId(taskId);

    try {
      const result = await promise;
      setNormalizedResult(result);
      setNormalizing(false);
      setActiveTaskId(null);
      setStep(4);
    } catch (err) {
      setNormalizing(false);
      setActiveTaskId(null);
      if (!(err instanceof WorkerCancelledError)) {
        notify(
          'error',
          `Normalization failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  };

  const handleCancelNormalization = () => {
    if (activeTaskId) {
      workerManager.cancelTask(activeTaskId);
      setActiveTaskId(null);
      setNormalizing(false);
    }
  };

  const handleCommit = async () => {
    if (!normalizedResult) return;
    const ok = await commitImportedEvents(
      normalizedResult.records,
      normalizedResult.rejected,
      commitMode,
      newProjectName || fileName.replace(/\.[^.]+$/, '') || 'Imported Stream'
    );
    if (ok) handleClose();
  };

  const previewRows = useMemo(
    () => normalizedResult?.records.slice(0, 15) ?? [],
    [normalizedResult]
  );

  if (!open) return null;

  const stepLabels = [
    '1. Source',
    '2. Structure',
    '3. Field Mapping',
    '4. Preview',
    '5. Validate & Import',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-wizard-title"
    >
      <div className="flex flex-col w-full max-w-4xl max-h-[90vh] rounded-lg border border-slate-200 dark:border-[#232836] bg-white dark:bg-[#11151e] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#232836] px-6 py-4">
          <div>
            <h2
              id="import-wizard-title"
              className="text-base font-semibold text-slate-900 dark:text-[#e6edf3]"
            >
              Import Event Stream
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Supports JSON arrays, JSONL / NDJSON, CSV, and EventFold project bundles. All processing stays local.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1b2130] dark:hover:text-slate-200 transition-colors"
            aria-label="Close import modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-4 overflow-x-auto border-b border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#0d1017] px-6 py-2.5 text-xs">
          {stepLabels.map((label, idx) => {
            const num = (idx + 1) as 1 | 2 | 3 | 4 | 5;
            const active = step === num;
            const completed = step > num;
            return (
              <div
                key={label}
                className={`whitespace-nowrap shrink-0 font-medium ${
                  active
                    ? 'text-blue-600 dark:text-blue-400'
                    : completed
                    ? 'text-slate-700 dark:text-slate-300'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {label}
              </div>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* STEP 1: Upload / Paste */}
          {step === 1 && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f) handleFileUpload(f);
                }}
                className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-[#2e364a] bg-slate-50/70 dark:bg-[#0d1017] px-6 py-8 text-center"
              >
                <FileUp className="h-7 w-7 text-slate-400 dark:text-slate-500 mb-2.5" />
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  {fileName ? `Loaded: ${fileName}` : 'Drop an event file here or browse from disk'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  .json · .jsonl · .ndjson · .csv · .eventfold.json
                </p>
                <div className="mt-4 flex items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,.jsonl,.ndjson,.csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Choose File
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFileName('sample_custom_fields.json');
                      setNewProjectName('Custom Mapped Order Stream');
                      setRawContent(SAMPLE_IMPORT_SNIPPET);
                    }}
                    className="rounded-md border border-slate-200 dark:border-[#2a3142] bg-white dark:bg-[#171c27] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1e2433] transition-colors whitespace-nowrap"
                  >
                    Load Sample Payload
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="raw-import-textarea"
                    className="text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Or paste raw JSON / JSONL / CSV content
                  </label>
                  <select
                    value={forcedFormat}
                    onChange={(e) => setForcedFormat(e.target.value as ImportFormat | '')}
                    aria-label="Override detected format"
                    className="rounded border border-slate-200 dark:border-[#2a3142] bg-white dark:bg-[#161b26] px-2 py-1 text-xs text-slate-700 dark:text-slate-300"
                  >
                    <option value="">Auto-detect format</option>
                    <option value="json">JSON Array</option>
                    <option value="jsonl">JSONL / NDJSON</option>
                    <option value="csv">CSV</option>
                    <option value="project">EventFold Project Bundle</option>
                  </select>
                </div>
                <textarea
                  id="raw-import-textarea"
                  value={rawContent}
                  onChange={(e) => setRawContent(e.target.value)}
                  rows={8}
                  placeholder='[{"eventId":"evt_01","aggregateId":"order_101","eventType":"OrderCreated","sequence":1,"timestamp":"2026-01-01T10:00:00.000Z","payload":{"customerId":"u1"}}]'
                  className="w-full rounded-md border border-slate-200 dark:border-[#232836] bg-white dark:bg-[#0b0e14] p-3 font-mono text-xs text-slate-800 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* STEP 2: Detect Structure */}
          {step === 2 && parsed && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-md border border-slate-200 dark:border-[#232836] bg-slate-50/60 dark:bg-[#0d1017] p-4">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Detected Format</div>
                  <div className="mt-1 text-sm font-semibold font-mono text-slate-900 dark:text-[#e6edf3]">
                    {parsed.format.toUpperCase()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Parsed Rows</div>
                  <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-[#e6edf3]">
                    {parsed.format === 'project'
                      ? `${parsed.projectBundle?.project.events.length ?? 0} project events`
                      : parsed.rows.length.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Detected Columns / Keys</div>
                  <div className="mt-1 text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-[#e6edf3]">
                    {parsed.detectedKeys.length}
                  </div>
                </div>
              </div>

              {parsed.parseErrors.length > 0 && (
                <div className="rounded-md border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300 space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertCircle className="h-3.5 w-3.5" />
                    Parse Warnings ({parsed.parseErrors.length})
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5 font-mono">
                    {parsed.parseErrors.slice(0, 8).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                  {parsed.parseErrors.length > 8 && (
                    <p className="text-rose-600 dark:text-rose-400">
                      ...and {parsed.parseErrors.length - 8} more parse issues. Malformed rows will be preserved for inspection.
                    </p>
                  )}
                </div>
              )}

              {parsed.format === 'project' && parsed.projectBundle ? (
                <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Valid EventFold Project Bundle Detected
                  </div>
                  <div className="text-xs text-slate-700 dark:text-slate-300 space-y-1">
                    <div>Project Name: <span className="font-semibold">{parsed.projectBundle.project.name}</span></div>
                    <div>
                      Contents: {parsed.projectBundle.project.events.length} events ·{' '}
                      {parsed.projectBundle.project.snapshots.length} snapshots ·{' '}
                      {parsed.projectBundle.project.rules.length} reducer rules ·{' '}
                      {parsed.projectBundle.project.checkpoints.length} checkpoints
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Detected Source Keys ({parsed.detectedKeys.length})
                  </div>
                  <div className="rounded-md border border-slate-200 dark:border-[#232836] bg-white dark:bg-[#0d1017] p-3 font-mono text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {parsed.detectedKeys.length > 0
                      ? parsed.detectedKeys.join(' · ')
                      : 'No keys detected in source data.'}
                  </div>
                  {parsed.rows[0] && (
                    <div className="space-y-1">
                      <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        First Source Record Sample
                      </div>
                      <pre className="rounded-md border border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#0b0e14] p-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 overflow-x-auto max-h-48">
                        {JSON.stringify(parsed.rows[0], null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* STEP 3: Field Mapping */}
          {step === 3 && parsed && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Map source columns or nested dot-paths (e.g. <span className="font-mono">envelope.id</span>) to EventFold&apos;s normalized event schema.
                </p>
                <button
                  type="button"
                  onClick={() => setMapping(inferFieldMapping(parsed.detectedKeys))}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Auto-map fields
                </button>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-[#232836] rounded-md border border-slate-200 dark:border-[#232836]">
                {FIELD_DEFINITIONS.map((def) => (
                  <div
                    key={def.key}
                    className="grid grid-cols-1 sm:grid-cols-12 items-center gap-3 px-4 py-2.5 bg-white dark:bg-[#0f131c]"
                  >
                    <div className="sm:col-span-5">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-200">
                        {def.label}{' '}
                        {def.required && (
                          <span className="text-rose-500 font-normal">Required</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {def.hint}
                      </div>
                    </div>
                    <div className="sm:col-span-7 flex items-center gap-2">
                      <select
                        value={parsed.detectedKeys.includes(mapping[def.key]) ? mapping[def.key] : '__custom__'}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val !== '__custom__') {
                            setMapping((prev) => ({ ...prev, [def.key]: val }));
                          }
                        }}
                        aria-label={`Select source column for ${def.label}`}
                        className="w-44 rounded border border-slate-200 dark:border-[#2a3142] bg-slate-50 dark:bg-[#161b26] px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200"
                      >
                        <option value="">(unmapped)</option>
                        {parsed.detectedKeys.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                        {mapping[def.key] && !parsed.detectedKeys.includes(mapping[def.key]) && (
                          <option value="__custom__">Custom path...</option>
                        )}
                      </select>
                      <input
                        type="text"
                        value={mapping[def.key]}
                        onChange={(e) =>
                          setMapping((prev) => ({ ...prev, [def.key]: e.target.value }))
                        }
                        placeholder="Source key or dot.path"
                        className="flex-1 rounded border border-slate-200 dark:border-[#2a3142] bg-white dark:bg-[#0b0e14] px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>

              {normalizing && (
                <div className="rounded-md border border-blue-500/30 bg-blue-500/10 p-3 flex items-center justify-between gap-4">
                  <div className="flex-1 space-y-1">
                    <div className="text-xs font-medium text-blue-700 dark:text-blue-300">
                      Normalizing records in background worker... {normProgress}%
                    </div>
                    <div className="h-1.5 w-full rounded bg-slate-200 dark:bg-[#1f2636] overflow-hidden">
                      <div
                        className="h-full bg-blue-600 dark:bg-blue-400 transition-all duration-150"
                        style={{ width: `${normProgress}%` }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelNormalization}
                    className="rounded border border-slate-300 dark:border-[#2a3142] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230]"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: Preview Normalized Events */}
          {step === 4 && normalizedResult && (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span>
                  Showing first {previewRows.length} of{' '}
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-200">
                    {normalizedResult.records.length.toLocaleString()}
                  </span>{' '}
                  normalized records
                </span>
                <span>
                  Valid: {normalizedResult.stats.normalizedCount.toLocaleString()} · Invalid:{' '}
                  {normalizedResult.stats.invalidCount.toLocaleString()}
                </span>
              </div>

              <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-[#232836]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#0d1017] text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Event ID</th>
                      <th className="px-3 py-2 font-medium">Aggregate</th>
                      <th className="px-3 py-2 font-medium">Event Type</th>
                      <th className="px-3 py-2 font-medium text-right">Seq</th>
                      <th className="px-3 py-2 font-medium">Timestamp</th>
                      <th className="px-3 py-2 font-medium text-right">Schema</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1e2433] font-mono">
                    {previewRows.map((rec) => (
                      <tr
                        key={rec.recordKey}
                        className="bg-white dark:bg-[#11151e] hover:bg-slate-50 dark:hover:bg-[#161b26]"
                      >
                        <td className="px-3 py-2 font-sans">
                          <span
                            className={
                              rec.isValid
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-rose-600 dark:text-rose-400 font-medium'
                            }
                          >
                            {rec.isValid ? 'Valid' : `Invalid (${rec.validationIssues.length})`}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-800 dark:text-slate-200">
                          {rec.normalized.eventId || '(missing)'}
                        </td>
                        <td className="px-3 py-2 text-slate-700 dark:text-slate-300">
                          {rec.normalized.aggregateId || '(missing)'}
                        </td>
                        <td className="px-3 py-2 text-slate-800 dark:text-slate-200">
                          {rec.normalized.eventType || '(missing)'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                          {rec.normalized.sequence}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-slate-600 dark:text-slate-400">
                          {rec.normalized.timestamp || '(missing)'}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                          v{rec.normalized.schemaVersion}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 5: Validate, Inspect Rejected & Commit */}
          {step === 5 && normalizedResult && (
            <div className="space-y-5">
              {/* Import Statistics */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { label: 'Total Records', val: normalizedResult.stats.totalRecords },
                  { label: 'Normalized', val: normalizedResult.stats.normalizedCount, tone: 'text-emerald-600 dark:text-emerald-400' },
                  { label: 'Invalid', val: normalizedResult.stats.invalidCount, tone: normalizedResult.stats.invalidCount > 0 ? 'text-rose-600 dark:text-rose-400' : '' },
                  { label: 'Missing Fields', val: normalizedResult.stats.missingFieldsCount, tone: normalizedResult.stats.missingFieldsCount > 0 ? 'text-amber-600 dark:text-amber-400' : '' },
                  { label: 'Duplicate IDs', val: normalizedResult.stats.duplicateIdsCount, tone: normalizedResult.stats.duplicateIdsCount > 0 ? 'text-rose-600 dark:text-rose-400' : '' },
                  { label: 'Warnings', val: normalizedResult.stats.warningsCount, tone: normalizedResult.stats.warningsCount > 0 ? 'text-amber-600 dark:text-amber-400' : '' },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-md border border-slate-200 dark:border-[#232836] bg-slate-50/70 dark:bg-[#0d1017] p-3"
                  >
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{stat.label}</div>
                    <div
                      className={`mt-1 text-lg font-semibold font-mono tabular-nums ${
                        stat.tone || 'text-slate-900 dark:text-[#e6edf3]'
                      }`}
                    >
                      {stat.val.toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>

              {/* Rejected Records Panel */}
              {normalizedResult.rejected.length > 0 && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/5 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                      {normalizedResult.rejected.length} invalid record(s) flagged — preserved for anomaly inspection, never silently discarded.
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowRejectedInspector((v) => !v)}
                        className="rounded border border-rose-400/40 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                      >
                        {showRejectedInspector ? 'Hide Rejected' : 'Inspect Rejected'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerFileDownload(
                            exportRejectedRecordsAsJson(normalizedResult.rejected),
                            'rejected-records.json',
                            'application/json'
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-[#2a3142] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230]"
                      >
                        <Download className="h-3 w-3" />
                        JSON
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerFileDownload(
                            exportRejectedRecordsAsCsv(normalizedResult.rejected),
                            'rejected-records.csv',
                            'text/csv'
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-[#2a3142] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1c2230]"
                      >
                        <Download className="h-3 w-3" />
                        CSV
                      </button>
                    </div>
                  </div>

                  {showRejectedInspector && (
                    <div className="max-h-48 overflow-y-auto divide-y divide-rose-500/20 rounded border border-rose-500/20 bg-white dark:bg-[#0b0e14]">
                      {normalizedResult.rejected.slice(0, 50).map((rej) => (
                        <div key={rej.rowIndex} className="p-2.5 text-xs space-y-1">
                          <div className="font-mono font-medium text-rose-700 dark:text-rose-300">
                            Row #{rej.rowIndex}: {rej.reasons.join(' · ')}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {JSON.stringify(rej.rawRecord)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Destination selection */}
              <div className="rounded-md border border-slate-200 dark:border-[#232836] bg-slate-50/60 dark:bg-[#0d1017] p-4 space-y-3">
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Import Destination
                </div>
                <div className="flex flex-wrap gap-3 text-xs">
                  {(
                    [
                      { id: 'new_project', label: 'Create new project' },
                      { id: 'replace', label: 'Replace active project events' },
                      { id: 'append', label: 'Append to active project' },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.id}
                      className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300"
                    >
                      <input
                        type="radio"
                        name="commit-mode"
                        checked={commitMode === opt.id}
                        onChange={() => setCommitMode(opt.id)}
                        className="accent-blue-600"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
                {commitMode === 'new_project' && (
                  <div>
                    <label
                      htmlFor="new-import-project-name"
                      className="block text-xs text-slate-500 dark:text-slate-400 mb-1"
                    >
                      New Project Name
                    </label>
                    <input
                      id="new-import-project-name"
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="e.g. Production Checkout Audit"
                      className="w-full max-w-sm rounded border border-slate-200 dark:border-[#2a3142] bg-white dark:bg-[#11151e] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#0d1017] px-6 py-3">
          <button
            type="button"
            onClick={() => {
              if (step === 1) handleClose();
              else setStep((prev) => (prev - 1) as 1 | 2 | 3 | 4 | 5);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-[#2a3142] bg-white dark:bg-[#161b26] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1e2433] transition-colors whitespace-nowrap"
          >
            {step > 1 && <ArrowLeft className="h-3.5 w-3.5" />}
            {step === 1 ? 'Cancel' : 'Back'}
          </button>

          <div className="flex items-center gap-2.5">
            {step === 1 && (
              <button
                type="button"
                disabled={!rawContent.trim()}
                onClick={handleAnalyzeStructure}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                Detect Structure
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}

            {step === 2 && parsed?.format === 'project' && parsed.projectBundle && (
              <button
                type="button"
                onClick={handleImportProjectBundleDirectly}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                Import Project Bundle
              </button>
            )}

            {step === 2 && parsed && parsed.format !== 'project' && (
              <button
                type="button"
                disabled={parsed.rows.length === 0}
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                Configure Mapping
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                disabled={normalizing}
                onClick={runNormalizationPreview}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                {normalizing ? 'Normalizing...' : 'Normalize & Preview'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}

            {step === 4 && (
              <button
                type="button"
                onClick={() => setStep(5)}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                Review Validation Summary
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}

            {step === 5 && (
              <button
                type="button"
                onClick={handleCommit}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-700 px-4 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
              >
                Import {normalizedResult?.records.length.toLocaleString()} Events
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
