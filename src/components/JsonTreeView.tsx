import { ChevronDown, ChevronRight, Copy, Check } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { DiffChangeType } from '../types';

interface JsonTreeViewProps {
  data: unknown;
  searchQuery?: string;
  diffHighlights?: Map<string, DiffChangeType>;
  defaultExpandDepth?: number;
  emptyLabel?: string;
  maxHeightClass?: string;
}

interface TreeNodeProps {
  label?: string;
  value: unknown;
  path: string;
  depth: number;
  defaultExpandDepth: number;
  forceExpandState: 'none' | 'expand' | 'collapse';
  searchLower: string;
  diffHighlights?: Map<string, DiffChangeType>;
}

function matchesSearchRecursive(label: string | undefined, value: unknown, q: string): boolean {
  if (!q) return false;
  if (label && label.toLowerCase().includes(q)) return true;
  if (value === null || value === undefined) return String(value).toLowerCase().includes(q);
  if (typeof value !== 'object') return String(value).toLowerCase().includes(q);
  if (Array.isArray(value)) {
    return value.some((item, idx) => matchesSearchRecursive(String(idx), item, q));
  }
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    matchesSearchRecursive(k, v, q)
  );
}

const TreeNode: React.FC<TreeNodeProps> = ({
  label,
  value,
  path,
  depth,
  defaultExpandDepth,
  forceExpandState,
  searchLower,
  diffHighlights,
}) => {
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object' && !isArray;
  const isExpandable = isArray || isObject;

  const hasChildMatch = useMemo(() => {
    if (!searchLower || !isExpandable) return false;
    return matchesSearchRecursive(undefined, value, searchLower);
  }, [searchLower, isExpandable, value]);

  const [localExpanded, setLocalExpanded] = useState<boolean>(depth < defaultExpandDepth);

  const isExpanded =
    hasChildMatch
      ? true
      : forceExpandState === 'expand'
      ? true
      : forceExpandState === 'collapse'
      ? depth === 0
      : localExpanded;

  const diffType = diffHighlights?.get(path);
  const labelMatches = Boolean(searchLower && label && label.toLowerCase().includes(searchLower));
  const primitiveMatches = Boolean(
    searchLower && !isExpandable && String(value).toLowerCase().includes(searchLower)
  );

  const rowBg =
    diffType === 'added'
      ? 'bg-emerald-500/10'
      : diffType === 'removed'
      ? 'bg-rose-500/10'
      : diffType === 'modified'
      ? 'bg-amber-500/10'
      : labelMatches || primitiveMatches
      ? 'bg-blue-500/15'
      : '';

  const renderPrimitive = (val: unknown) => {
    if (val === null) {
      return <span className="text-slate-400 dark:text-slate-500 italic">null</span>;
    }
    if (val === undefined) {
      return <span className="text-slate-400 dark:text-slate-500 italic">undefined</span>;
    }
    if (typeof val === 'string') {
      return (
        <span className="text-emerald-700 dark:text-emerald-400 break-all">
          "{val}"
        </span>
      );
    }
    if (typeof val === 'number') {
      return (
        <span className="text-blue-700 dark:text-sky-400 tabular-nums">{String(val)}</span>
      );
    }
    if (typeof val === 'boolean') {
      return (
        <span className="text-amber-700 dark:text-amber-400">{val ? 'true' : 'false'}</span>
      );
    }
    return <span className="text-slate-600 dark:text-slate-300">{String(val)}</span>;
  };

  if (!isExpandable) {
    return (
      <div
        className={`flex items-baseline gap-1.5 py-0.5 px-1.5 rounded text-xs font-mono leading-5 ${rowBg}`}
      >
        {label !== undefined && (
          <>
            <span className="text-slate-700 dark:text-slate-300 shrink-0">{label}</span>
            <span className="text-slate-400 dark:text-slate-600">:</span>
          </>
        )}
        {renderPrimitive(value)}
        {diffType && (
          <span
            className={`ml-auto text-[11px] font-sans font-medium ${
              diffType === 'added'
                ? 'text-emerald-600 dark:text-emerald-400'
                : diffType === 'removed'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {diffType}
          </span>
        )}
      </div>
    );
  }

  const entries: Array<[string, unknown]> = isArray
    ? (value as unknown[]).map((item, idx) => [String(idx), item])
    : Object.entries(value as Record<string, unknown>);

  const openChar = isArray ? '[' : '{';
  const closeChar = isArray ? ']' : '}';
  const summaryText = isArray
    ? `${entries.length} ${entries.length === 1 ? 'item' : 'items'}`
    : `${entries.length} ${entries.length === 1 ? 'key' : 'keys'}`;

  return (
    <div className="text-xs font-mono leading-5">
      <button
        type="button"
        onClick={() => setLocalExpanded(!isExpanded)}
        className={`w-full flex items-center gap-1 py-0.5 px-1.5 rounded text-left hover:bg-slate-100 dark:hover:bg-[#1a1f2c] transition-colors ${rowBg}`}
      >
        {isExpanded ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        )}
        {label !== undefined && (
          <>
            <span className="text-slate-700 dark:text-slate-300">{label}</span>
            <span className="text-slate-400 dark:text-slate-600 mr-1">:</span>
          </>
        )}
        <span className="text-slate-500 dark:text-slate-500">{openChar}</span>
        {!isExpanded && (
          <>
            <span className="text-slate-400 dark:text-slate-500 text-[11px] px-1">
              {summaryText}
            </span>
            <span className="text-slate-500 dark:text-slate-500">{closeChar}</span>
          </>
        )}
        {diffType && (
          <span
            className={`ml-auto text-[11px] font-sans font-medium ${
              diffType === 'added'
                ? 'text-emerald-600 dark:text-emerald-400'
                : diffType === 'removed'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {diffType}
          </span>
        )}
      </button>

      {isExpanded && (
        <div className="ml-4 pl-2 border-l border-slate-200/80 dark:border-[#232836]">
          {entries.length === 0 ? (
            <div className="py-0.5 px-1.5 text-slate-400 dark:text-slate-600 italic">empty</div>
          ) : (
            entries.map(([k, v]) => {
              const childPath = isArray
                ? `${path}[${k}]`
                : path
                ? `${path}.${k}`
                : k;
              return (
                <TreeNode
                  key={childPath}
                  label={k}
                  value={v}
                  path={childPath}
                  depth={depth + 1}
                  defaultExpandDepth={defaultExpandDepth}
                  forceExpandState={forceExpandState}
                  searchLower={searchLower}
                  diffHighlights={diffHighlights}
                />
              );
            })
          )}
          <div className="py-0.5 px-1.5 text-slate-500 dark:text-slate-500">{closeChar}</div>
        </div>
      )}
    </div>
  );
};

export const JsonTreeView: React.FC<JsonTreeViewProps> = ({
  data,
  searchQuery = '',
  diffHighlights,
  defaultExpandDepth = 3,
  emptyLabel = 'No state data available.',
  maxHeightClass = 'max-h-[480px]',
}) => {
  const [expandMode, setExpandMode] = useState<'none' | 'expand' | 'collapse'>('none');
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be restricted in some sandboxes
    }
  };

  if (data === null || data === undefined) {
    return (
      <div className="rounded-md border border-slate-200 dark:border-[#232836] bg-slate-50/50 dark:bg-[#0d1017] p-4 text-xs text-slate-500 dark:text-slate-400 font-mono">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-slate-200 dark:border-[#232836] bg-white dark:bg-[#0d1017] overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-[#232836] bg-slate-50 dark:bg-[#12161f] px-3 py-1.5">
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={() => setExpandMode('expand')}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap"
          >
            Expand all
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setExpandMode('collapse')}
            className="hover:text-slate-900 dark:hover:text-slate-200 transition-colors whitespace-nowrap"
          >
            Collapse
          </button>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 transition-colors whitespace-nowrap"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'Copied' : 'Copy JSON'}</span>
        </button>
      </div>
      <div className={`overflow-auto p-2.5 ${maxHeightClass}`}>
        <TreeNode
          value={data}
          path=""
          depth={0}
          defaultExpandDepth={defaultExpandDepth}
          forceExpandState={expandMode}
          searchLower={searchQuery.trim().toLowerCase()}
          diffHighlights={diffHighlights}
        />
      </div>
    </div>
  );
};
