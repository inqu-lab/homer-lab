# Local HTTP API v1

The application and API share an origin. Routes and methods are listed at `GET /api/openapi.json`. This is a generated OpenAPI route catalogue. Request details follow below. Runtime validation lives in `apps/server/service.ts`. All times are UTC epoch milliseconds unless explicitly expressed as durations. The server stores no browser access token. When authentication is enabled, use the session cookie returned by the login request. POST requests require JSON and the header `X-Homey-Lab: 1`.

| Path | Method | Result or input |
| --- | --- | --- |
| /healthz | GET | Process liveness only |
| /api/session | GET | authenticated, protected, live flags. The last flag denotes configuration |
| /api/login | POST | password. Sets an HttpOnly session cookie when correct |
| /api/logout | POST | Invalidates the current cookie |

Use `/api/demo` or `/api/live` before each path in this table. Unconfigured live mode returns an empty inventory and rejects mutations. Only the server knows Homey credentials.

| Path | Method | Contract |
| --- | --- | --- |
| /overview | GET | Inventory including capabilities and projected Flow configurations, sync time, latest events, counts, health and preferences |
| /stream | GET | Server-sent invalidations. Each data line carries the latest store time. Fetch the relevant view again. A heartbeat or preference change may repeat a timestamp |
| /events | GET | Optional from, to, kind, id, key, q, bookmark=1, limit (1–5000, default 50) and offset. Inclusive times. Descending timestamp and sequence |
| /series | GET | id, key, from, to and optional bucket duration in ms. Raw samples are capped at 50,000. Positive buckets calculate the numeric mean in each occupied UTC bucket |
| /insights | GET | Live only. id and key of a known device capability. Returns status and optional aggregated samples |
| /coverage | GET | from and to. Returns missing or stale checkpoint intervals and the sync threshold |
| /state | GET | at. Returns the last applicable checkpoint time, inventory reconstructed through the requested time and version ID, or null when unavailable |
| /bookmark | POST | seq and boolean value. Only affects local retention |
| /incidents | GET | Saved intervals and notes in reverse time order |
| /incidents | POST | before and after in minutes (defaults 30 and 10), optional note. Supply seq and note to edit |
| /versions | GET | Up to 500 latest configuration headers |
| /versions | POST | Nonempty label creates a named local copy |
| /config | GET | seq. Returns a projected configuration or null |
| /settings | POST | Partial Preferences object. Supplied keys replace corresponding objects. Other keys survive. See packages/domain/index.ts |
| /assistant | POST | question (1–500 characters), language (sv or en) and optional useModel. Evidence, caveat and optional unverified interpretation |
| /health | GET | Provider status, permissions, SQLite quick check (cached for one minute), process memory, uptime and 50 latest administrative log entries |

A read-only demo query after starting the service is `curl 'http://127.0.0.1:3000/api/demo/events?kind=device&limit=3'`. Never use Homey credentials with these endpoints.

Treat null as unknown. Boolean false and numeric zero are real values. Each observation carries a source and quality. Homey manager updates cannot establish Flow causality. Errors return a short code. HTTP 400 indicates validation or range errors, 401 requires authentication, 403 indicates an invalid mutation header, 409 signals absent live configuration, and 429 indicates throttling. Failure of an optional Homey manager appears in provider permissions. Retry reads with backoff. Do not retry writes blindly.
