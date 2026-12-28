# Homey Lab architecture

A Node 24 process serves a React/Vite application and a same-origin Fastify API. SQLite in WAL mode provides durable local storage without a database service. Time is UTC epoch milliseconds, rendered in Europe/Stockholm.

- A provider emits inventories, changes and connection health. Only the live provider imports the Homey SDK. Its server-only configuration is supplied by the operator.
- Demo and live use distinct stores and HTTP paths. The browser switches datasets explicitly. No live control endpoint exists.
- The domain model decouples resource identity from internal event sequence numbers. Preserve resource names and opaque IDs, sanitize raw configuration at the trust boundary.
- Pure flow analysis and simulation consume copies without provider dependencies. Replay reads stored snapshots and events. Shadow evaluation compares alternative outputs to local observations.
- A single application instance owns a data directory. Back up the entire database with SQLite backup tooling. Configuration exports are partial records.

## Modules and contracts

| Location | Responsibility |
| --- | --- |
| packages/domain | Shared resource, change, quality, preferences, provider and replay types |
| packages/homey | Official SDK, credential boundary, redaction, manager discovery and subscriptions |
| packages/demo | Generated inventory, time-based fixture and synthetic stream |
| packages/database | Migrations, transactions, indexes, out-of-order handling, snapshots, retention and audit |
| packages/flows | Parsing, references, dependency paths, predicates and bounded graph diagnostics |
| packages/simulation | Isolated evaluator, subset translator, lux strategy and shadow comparisons |
| packages/intelligence | Energy integration and tariff windows, climate and occupancy functions |
| packages/twin | Plan geometry and device overlays |
| packages/versions | Structured configuration diff, Advanced Flow edits and local ZIP assembly |
| packages/assistant | Evidence lookup and optional aggregate-only language adapter |
| apps/server | Session, HTTP and event-stream boundary, persistence lifecycle |
| apps/web | React navigation, bilingual strings, TanStack Query, ECharts, React Flow and local exports |

## Runtime decisions

Node 24 supplies node:sqlite. This keeps the database local and avoids a native add-on build per target architecture. The API remains experimental in some Node versions. The current schema is tracked by SQLite user_version. See [storage](docs/storage.md) for migration and recovery details. A state checkpoint stores normalized values and sanitized source projections. A configuration snapshot excludes volatile values. Resource IDs share no assumption about names or order. The scope of an ID includes its provider database and resource type.

The live adapter batches structural notifications and reconnects with capped exponential backoff. Fastify batches event writes for 150 ms. SSE carries invalidations rather than a second copy of household data. A reconnect always refreshes the client. Views with heavy calculation and graphs load as separate modules. Query reads are local, apart from explicit Insights queries. A single TypeScript workspace and plain CSS tokens avoid additional package coordination, styling runtimes and external font delivery.

The demo writes seven days of five-minute measurements, hourly checkpoints, a reference change, known gaps and synthetic transitions. The starting timestamp can be fixed in tests. It appends observations while running. The app does not generate missing events for downtime. Every sample is synthetic even if its presentation uses units found in a home. A different live installation should use a fresh data directory to prevent overlap with the previous installation.

The local HTTP interface uses schema version 1. See [API](docs/api.md). Providers push inventory, health and changes into callbacks. Engine packages receive values and configuration only. Adding another read provider requires explicit server registration, separate storage identity, permission review and fixture tests. No third-party program is loaded from Flow data.
