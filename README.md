# EventFold — Event Sourcing Debugger & Replay Engine

EventFold is a local-first debugging, validation, and deterministic replay workbench for event-sourced systems. It runs entirely in the browser using IndexedDB for local persistence and Web Workers for background parsing, anomaly detection, and replay tasks—never connecting to production brokers or modifying external databases.

## Core Capabilities

- **Multi-Format Event Importer**: 5-step import wizard supporting JSON arrays, JSONL/NDJSON, CSV (via PapaParse), and portable `.eventfold.json` project bundles. Includes automatic column/dot-path field mapping, normalization previews, import statistics, and rejected-record inspection/download. Raw imported records are preserved separately from normalized events and are never silently discarded.
- **Event Explorer**: High-density paginated event table with global search, filters (aggregate ID, event type, aggregate type, date range, schema version, validation status), sorting by timestamp or sequence, configurable column visibility, multi-row selection, and a split Event Inspector showing normalized data, original imported records, payload, metadata, and stream neighbors.
- **Event Timeline**: Visual per-aggregate timeline supporting Sequence, Timestamp, and Original Import ordering strategies with deterministic `eventId` tie-breaking. Never silently reorders events—explicitly warns when sequence numbers and timestamps disagree.
- **Deterministic Replay Studio & Time-Travel Debugging**:
  - **Built-in Order Aggregate Reducer**: Enforces domain transition invariants across `OrderCreated`, `ItemAdded`, `ItemRemoved`, `ShippingAddressUpdated`, `OrderSubmitted`, `PaymentCaptured`, and `OrderCancelled`.
  - **Generic Declarative JSON State Reducer**: Path-safe declarative rules (`set`, `increment`, `decrement`, `append`, `removeById`, `merge`) validated with Zod—zero arbitrary code execution or `eval`.
  - **Time-Travel & Checkpoints**: Play, pause, step forward/backward, scrub to any sequence, replay from a selected sequence, and accelerate replay with configuration-fingerprinted checkpoints that invalidate automatically when reducer rules change.
- **State Inspector & Diff Engine**: Collapsible syntax-highlighted JSON tree with key search and a recursive state-diff engine comparing any two historical states to list added, removed, and modified paths across nested objects and arrays.
- **Snapshot Comparison**: Import and validate saved JSON state snapshots, compare them strictly against matching aggregates at the snapshot sequence, and inspect matching fields, missing fields, extra fields, value drift, and sequence mismatches.
- **Anomaly Analysis**: Deterministic anomaly detector covering 14 structural, temporal, schema, referential, and state-transition checks (duplicate IDs, missing required fields, duplicate sequences, sequence gaps, invalid/out-of-order timestamps, timestamp-sequence disagreement, unsupported event types, schema version mismatches, invalid payloads, unknown aggregate references, and invalid transitions). Supports severity/category filtering, review tracking, and direct navigation to affected events.
- **Export Center**: Export all events, filtered explorer results, single aggregates, or sequence ranges as normalized JSON, JSONL, or RFC 4180 escaped CSV (preserving metadata and schema versions), alongside reconstructed state JSON, state diff JSON, anomaly reports (JSON/CSV), replay summaries, and full project bundles.
- **Local Project Management**: Create, rename, duplicate, delete, and bundle projects stored locally in browser IndexedDB with explicit quota/storage error reporting, plus a built-in synthetic benchmark generator (10,000 / 50,000 events).

## Sample Datasets

EventFold ships with two distinct sample projects loaded on first launch:

1. **E-Commerce Event Stream**: 8 aggregates and 53 events demonstrating valid order lifecycles, saved matching and drifted snapshots, a replay checkpoint, and realistic production anomalies (clock skew, sequence gap, duplicate redelivery, invalid transitions, unsupported event type, and malformed records).
2. **Clean Order Replay Demo**: A separate, zero-anomaly event stream dedicated to clean deterministic replay, time-travel inspection, and verified snapshot comparison.

## Normalized Event Schema

```json
{
  "eventId": "evt_001",
  "aggregateId": "order_101",
  "aggregateType": "Order",
  "eventType": "OrderCreated",
  "sequence": 1,
  "timestamp": "2026-01-01T10:00:00.000Z",
  "payload": {
    "customerId": "user_01",
    "status": "draft"
  },
  "metadata": {
    "source": "checkout-service"
  },
  "schemaVersion": 1
}
```

## Snapshot Schema

```json
{
  "aggregateId": "order_101",
  "capturedAt": "2026-01-01T12:00:00.000Z",
  "sequence": 8,
  "state": {
    "status": "submitted"
  }
}
```

## Tech Stack

- **UI & Build**: React 19, TypeScript (strict), Vite, Tailwind CSS v4, Lucide React
- **State & Validation**: Zustand, Zod, PapaParse
- **Execution & Storage**: Web Workers (with task cancellation and stale-result guards), browser IndexedDB
- **Testing**: Vitest, `fake-indexeddb`

## Project Structure

```text
src/
  components/       # Reusable UI (ImportModal, JsonTreeView, ConfirmDialog)
  hooks/            # Memoized active-project, aggregate-index, and explorer filter hooks
  layouts/          # Persistent AppShell (sidebar, top toolbar, theme toggle)
  modules/
    anomalies/      # 14-category deterministic anomaly detection engine
    diff/           # Recursive JSON state diff engine
    events/         # Zod schemas, prototype-safe path accessors, O(N) aggregate indexing
    exporters/      # JSON, JSONL, RFC 4180 CSV, diff, anomaly, and bundle exporters
    importer/       # Format detection, parsing, field mapping, and normalization
    projects/       # IndexedDB persistence layer and demo/benchmark data generators
    reducers/       # Built-in Order reducer and declarative Generic JSON reducer
    replay/         # Deterministic replay engine and checkpoint compatibility matching
    snapshots/      # Snapshot JSON validator and snapshot-vs-replay comparator
  pages/            # 9 workspace views (Dashboard through Settings)
  stores/           # Zustand store coordinating IndexedDB and worker tasks
  tests/            # 60 Vitest unit tests (including 100k-event indexing/replay test)
  types/            # Strict domain TypeScript interfaces
  utils/            # Deterministic FNV-1a hashing, config fingerprinting, CSV escaping
  workers/          # Module Web Worker and cancellable worker client
```

## Getting Started

```bash
# Install dependencies
npm install

# Start development server (port 3000)
npm run dev

# Run strict TypeScript type-checking
npm run lint

# Run all 60 unit tests
npm test

# Build for production
npm run build
```
