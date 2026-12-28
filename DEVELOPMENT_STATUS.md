# Development status · 0.1.0

This is a functional local release spanning all five phases. It implements a subset of the full product specification. The only installation used for UI verification was the synthetic demo. No physical Homey, real credentials or household data were available. No live command or deployment was attempted.

## Verification record

- Node 24.22.3 on Linux x64. Strict TypeScript check and Vite browser and server production builds passed. Vite reports a large primary bundle and stripped library client directives. The browser does not use React Server Components.
- 77 tests passed in the integrated run. The suite covers database upgrades, retention boundaries, rollback, cold restart, late and duplicate events, session controls, sanitized payloads, complete demo generation, Flow interpretation, all fifteen requested simulator cases, analytics, floor geometry, local assistant and ZIP contents.
- 12 Playwright tests passed against an isolated demo server in Chromium. They exercise dashboard settings, switching datasets, searching, recording and comparing incidents, checkpoint coverage, timestamps and bookmarks, all navigation entries at 390, 820 and 1440 pixels, graphs, simulation, saved scenarios, shadow strategies, indoor analytics, historical plan playback, documentation, version archive and local evidence links. Desktop and mobile dashboard screenshots were also inspected. The width sweep checks overflow rather than every individual feature. Safari, Firefox, Windows and macOS have not been tested.
- The official Homey client exercised an HTTP and Socket.IO loopback fixture. Checks included V3Local reads, connection loss, permission loss, reconnection, capability updates and guarded Insights parsing. Physical firmware compatibility remains unverified. See [matrix](COMPATIBILITY.md).
- A file-backed SQLite benchmark passed with 500 devices, 500 Flows, 10,000 cards, 1,000 variables and 10 million events. [Results and conditions](docs/storage.md) cover storage, not a loaded multi-user web service. Broad searches, large layouts and bulk retention work can be expensive.
- A Linux AMD64 [Docker smoke test](docs/docker.md) verified container health, demo discovery, isolation, SQLite integrity and persistence on restart. The build used the environment's temporary public proxy CA. No ARM64 or NAS hardware test.

## Feature coverage

| Area | Usable now | Limits |
| --- | --- | --- |
| Foundation | Independent databases, local password sessions, rate limits, SSE updates, audit, retention, inventory and status | Single administrator. Environment-managed credentials. No managed vault. One live installation per data directory |
| Dashboard | Seven configurable sections, latest observations, power, phases, temperatures, counts and review links | Room list is a sample. House modes and overrides are name heuristics. Some source details are in tooltips or detail views. Optional denied inventories can appear empty |
| Monitoring | Search, filtering, grouping per page, pause, bookmarks, JSON and CSV per page, source navigation | Indexed time and resource filters plus substring search. No full-text index. Causality normally unknown |
| Automation | Flow and Advanced Flow diagrams, cards, branches, search, dependency impact, removal model, bounded findings and acknowledgments | Third-party semantics and branch reconstruction incomplete. No proof of runtime behavior. See [Flow intelligence](docs/flows.md) |
| History | Checkpoints plus incremental events, coverage visualization, previous configurations, comparisons, playback and incident windows | Last-known values only. Outages can hide transitions. Insights aggregates remain separate. Reports cap at 5,000 recent events |
| Simulation | Virtual clock, deterministic queue, editable copies, trace, delays, hysteresis, sensitivity comparisons, saved scenarios and shadow experiments | Only a safe subset of cards. Shadow results are recomputed from retained samples. No persistent VM process or deployment. [Simulator assumptions](docs/simulation.md) |
| Home intelligence | Configurable Swedish tariff model, power, temperature forecasts, manual lux calibration, room presence estimates and cleaning recommendations | Experimental estimates. Unknown and sparse data limit confidence. No verified appliance identification, real area completion feed or physical calibration. [Models](docs/intelligence.md) |
| Digital twin | Editable floors and polygons, plan images, positioning, layers, rotation, approximate coverage and historical playback | Generated positions are schematic. Current geometry only. No FP2 coordinates, radar retention or 3D |
| Documentation | Inventory, analysis, version records, stored notes, Markdown, HTML, JSON, CSV and browser print to PDF | Generated on view. Dependency lists in text. Interactive diagrams in graph views. Partial sanitized configuration only |
| Local assistance | Deterministic bilingual matching and linked evidence, optional local Ollama suggestions | No cloud provider. No real model tested. Recent event window and exact resource matching limit retrieval |
| Physical operations | None | No write adapter, Flow execution, deployment, restoration or automated experimentation on physical devices |

See the [roadmap](ROADMAP.md) for further engineering and validation. Experimental research topics without working implementations are explicitly outside this release.
