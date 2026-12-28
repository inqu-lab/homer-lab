# Local storage, replay and scale

## On-disk format

Homey Lab owns one SQLite database per environment under the configured data directory. Each process assumes exclusive responsibility for its files. Use local storage with SQLite-compatible locking and WAL support. Avoid simultaneous writers or mounting the files directly over a network share. Protect the directory, journals and any copies as sensitive household records. The SQLite files are unencrypted. Use host or volume encryption when required.

The server uses Node's built-in `node:sqlite`. The current database schema is revision 4. Revision 4 indexes checkpoint coverage. Startup reads `PRAGMA user_version` and applies each missing migration inside a transaction. An application encountering a newer revision refuses to open it. Revision 2 adds incident and version indexes. Revision 3 records the source sync time, a sequence boundary for events arriving at the same millisecond as a state, and an optional validity limit for preserved history. Older snapshots assume events already present at their exact timestamp were included in that state.

| Table | Contents | Retention |
| --- | --- | --- |
| `events` | Internal sequence, UTC millisecond time, original resource ID, name, zone, field, previous and current JSON scalar, source, quality, optional source identifier, correlation and Flow ID | Configured days, except bookmarks and incident windows |
| `states` | State checkpoint, source sync time, last included event sequence and configuration version | Configured window and protected incident windows with a baseline for each |
| `versions` | Partial configuration copies and optional user labels | No automatic expiry |
| `incidents` | UTC interval and user notes | No automatic expiry |
| `preferences` | Dashboard choices, notes and experiment settings for this environment | Latest value |
| `audit` | Administrative and connection status entries | Configured days |

The default event retention is 90 days. Cleanup runs on startup and hourly. Reducing retention can permanently remove unprotected records on the next cleanup. Extending retention cannot recover them. Bookmarks preserve individual events. Incident windows preserve replay context. Deleting rows allows SQLite to reuse pages and does not guarantee immediate file shrinkage or secure erasure.

## Consistency and replay

An inventory sync writes a configuration version when its projected content changes and always writes the associated state checkpoint, together in one transaction. Reading-only updates are excluded from the projection. A named snapshot copies the currently known configuration without moving the last successful source sync. Comparisons use serialised projections, so changes to resource ordering can produce extra versions. Full Homey backups require separate tooling.

Event batches commit before updating memory. Uniqueness is enforced for non-null event UIDs. Device capability notifications with a source time get a deterministic UID. Manager notifications without source IDs remain separate. The application cannot prove that two notifications without a stable identifier represent the same change.

Replay starts with the latest applicable checkpoint and applies the remaining events in timestamp and sequence order. A later arrival with an earlier timestamp is persisted for historical queries. Per-field timestamps prevent it from replacing newer in-memory state. Restart reconstructs these timestamps during replay. Previous values on late events remain unknown. The store does not retroactively edit authoritative snapshots, previous-value records or resource names when delayed observations arrive. Names reflect the inventory at ingestion.

Before expired data is removed the store reconstructs a baseline at each retained interval boundary. The baseline preserves the source sync time. Expired incidents have bounded checkpoint validity, so replay across a pruned gap returns no result. A recorded value is the last known state at that observation, with no interpolation. No automatic reconstruction of unobserved transitions during outages is possible. Separate Insights queries never become observed events.

Write-ahead logging uses `synchronous=NORMAL`. Unexpected power loss can discard the most recent committed transactions. Graceful shutdown flushes pending event batches. A crash can lose changes still waiting for ingestion. For a consistent file-level copy, stop the application cleanly and copy the data directory including any WAL and SHM sidecars. Restore to a new directory, start a compatible build and check database integrity and recent records before using that copy. For online backups use SQLite's backup API. Never copy just the main file during ongoing writes.

## Reproducible benchmark

Run from the repository root with dependencies installed.

```sh
node --import tsx tests/benchmark.ts 100000
node --import tsx tests/benchmark.ts 10000000
```

The benchmark uses a fresh temporary database under `data/`, validates results and removes the benchmark files on normal completion. Ensure several GiB are free before the larger run. The fixture has 500 synthetic devices, 500 Advanced Flows with 20 cards each and 1,000 variables. Deterministic power events rotate across devices, with one indexed numeric capability per device, monotonically increasing times, distinct event UIDs and batches of 5,000. It writes another full state checkpoint every 100,000 events. The final replay and reopen therefore process up to 100,000 events since the most recent checkpoint.

The benchmark covers SQLite ingestion and retrieval on one Linux x64 development machine. It does not measure real device throughput, concurrent browser clients, ARM64 storage, measured durability after power loss, graph rendering or performance with every combination of fields and text filters. Results vary with CPU, storage latency, page cache, message size and insertion order. Do not extrapolate directly to NAS or Raspberry Pi deployments. The server uses synchronous database calls. Wide substring searches, unrestricted replay intervals and large cleanup operations can block request handling. Series queries without aggregation are capped at 50,000 rows. Inspect resource usage under local load before extending retention.

### Measured development results

One run per row on Linux x64 with Node 24.22.3 and file-backed SQLite produced the following results. Ingestion time includes checkpoint writes. Page time covers the latest 100 events. Series time covers the full numeric history for one device, 200 samples and 20,000 samples respectively. Replay and reopen checks verified the expected device value. Database size was measured after close and resident memory after reopen. These single observations are neither latency percentiles nor peak memory measurements.

| Events | Ingestion | Events/s | Page | Series | Replay | Reopen | DB bytes | Final RSS bytes |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 1.49 s | 67,238 | 1.01 ms | 0.90 ms | 509.81 ms | 556.07 ms | 29,904,896 | 165,605,376 |
| 10,000,000 | 330.37 s | 30,269 | 1.33 ms | 120.73 ms | 592.43 ms | 451.84 ms | 2,953,723,904 | 242,855,936 |
