# Homey Lab

A local-first engineering workstation for Homey Pro. The initial release includes a working Swedish and English application, a synthetic home and a read-only Homey adapter. Real Homey hardware compatibility is pending. See [verified scope](DEVELOPMENT_STATUS.md) and [access requirements](COMPATIBILITY.md).

## Quick start

From the repository root with Docker Compose v2, run `docker compose up -d --build` and visit [http://127.0.0.1:3000](http://127.0.0.1:3000) **on the host**. The first run creates a private SQLite volume with seven days of synthetic observations. No Homey or cloud account is necessary. For LAN deployment and authenticated read-only discovery, follow the [Swedish installation guide](docs/installation-sv.md).

For development use Node.js 24.14+ on the 24.x line and npm. Run these commands from the repository root.

```sh
npm ci
npm run typecheck
npm run build
npm start
```

`npm run dev` builds the frontend once and runs the TypeScript server directly. Restart after editing. Vite compiles the browser application, Fastify serves it together with the API. Default database files live under `data/`. Shut down with Ctrl+C. On Windows use PowerShell or a terminal with npm enabled. Chromium is only needed for browser tests.

## Explore the demo

1. Switch the dashboard between one hour, one day and one week. Inspect a room or follow an event to its exact recorded time.
2. Open **Flow-analys** to compare paths for the TV lamp. Inspect **Beroendegraf** to model removal of a sensor.
3. In **Simuleringslabb**, compare lux thresholds or edit an isolated Flow copy. Use **Skuggläge** to compare virtual decisions against stored readings.
4. Save an incident in **Svarta lådan**. Open **Tidsmaskin** to reconstruct a previous state or see it on the **Digital tvilling** floor plan.
5. The environment selector switches databases. **Inställningar** changes language and retention. Ctrl+K or Cmd+K opens the palette.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run e2e
node --import tsx tests/benchmark.ts 100000
```

Skip the Chromium installation when `/usr/bin/chromium` exists or set `CHROMIUM` to an installed executable. Playwright launches a separate demo server on loopback port 3101. Tests use synthetic data, isolated databases and local network fixtures. They do not use your Homey credentials. See [storage](docs/storage.md) before running the 10-million-event workload.

## Reference

- [Installation och felsökning på svenska](docs/installation-sv.md)
- [Docker verification](docs/docker.md), [architecture](ARCHITECTURE.md), [storage and migrations](docs/storage.md), [HTTP API](docs/api.md)
- [Flow analysis](docs/flows.md), [simulation](docs/simulation.md), [home intelligence](docs/intelligence.md) and [digital twin](docs/twin.md)
- [Time Machine coverage](docs/coverage.md), [incident reports](docs/incidents.md), [versions](docs/versions.md) and [assistant](docs/assistant.md)
- [Compatibility and developer sources](COMPATIBILITY.md), [security](SECURITY.md)
- [Status and limitations](DEVELOPMENT_STATUS.md), [roadmap](ROADMAP.md) and [change log](CHANGELOG.md)

Homey Lab has no route for sending device commands, deploying Flows or restoring configurations. Exported configurations are partial records. Keep an independent backup of your installation.
