# Homey compatibility

Target environment is Homey Pro with the V3Local Web API and personal access tokens. **No physical Homey has been tested.** In this matrix “Verified native support” means the current official developer reference documents the API on V3Local. The final column describes Homey Lab separately. Firmware, access grants, device drivers and actual event delivery must be checked on the target installation.

## Sources reviewed

- [Homey Developers](https://homey.app/en-us/developer/), [Web API overview and scopes](https://api.developer.homey.app/), [HTTP connection options](https://api.developer.homey.app/http-and-socket.io/http-specification) and [Socket.IO subscriptions and scope restrictions](https://api.developer.homey.app/http-and-socket.io/socket.io-specification).
- [Homey Apps SDK](https://apps.developer.homey.app/) applies to apps installed on Homey. This process runs separately using the Web API.
- [Official JavaScript client](https://athombv.github.io/node-homey-api/) and [local authentication](https://athombv.github.io/node-homey-api/HomeyAPI.html#.createLocalAPI). The [upstream repository link](https://github.com/athombv/node-homey-api) returned HTTP 404 in the development environment. The published client and generated reference were available.

## Read access

Set server-side `HOMEY_ADDRESS` to an HTTP or HTTPS origin on the trusted network, including scheme and optional port, for example `http://homey-example.local` or `https://<homey-host>`. Use `HOMEY_TOKEN` for a dedicated personal access token created in the Homey Web App. Never put it in a frontend build variable. Prefer a trusted HTTPS endpoint. HTTP sends the bearer token in cleartext over the LAN. Do not expose HTTP to untrusted networks. Limit the token to the read scopes needed below. The API does not require the application to have a cloud client ID for this connection route.

| Capability and official interface | Classification | Scope | Homey Lab coverage |
| --- | --- | --- | --- |
| [Devices](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerDevices.html) `getDevices` | Verified native support | `homey.device.readonly` | Required for discovery. Device IDs, class, availability, zone, capabilities and units. Settings and driver data omitted. |
| [Device](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerDevices.Device.html) `makeCapabilityInstance` | Verified native support | `homey.device.readonly` | Listen per reported capability. No writes. |
| [Zones](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerZones.html) `getZones` | Verified native support | `homey.zone.readonly` | Zone names and parents. |
| [Logic](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerLogic.html) `getVariables` | Verified native support | `homey.logic.readonly` | Definitions, scalar values, variable changes. |
| [Flow](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerFlow.html) `getFlows`, `getAdvancedFlows`, `getFlowFolders` | Verified native support | `homey.flow.readonly` | Definitions, folder IDs, triggers, conditions, actions, card maps and configuration changes as supplied. |
| Flow card catalog `getFlowCardTriggers`, `getFlowCardConditions`, `getFlowCardActions` | Verified native support | `homey.flow.readonly` | Definitions embedded in Flows only. Separate catalog lookup pending. |
| [Flow tokens](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerFlowToken.html) `getFlowTokens` | Verified native support | `homey.flow.readonly` | References in imported Flows only. No global token value collection. |
| [Apps](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerApps.html) `getApps` | Verified native support | `homey.app.readonly` | Identity and version. No settings or app logs. |
| [Insights](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerInsights.html) `getLogs`, `getLogEntries` | Requires additional permissions | `homey.insights.readonly` | Optional on-demand device log lookup via the official client. Parsing is experimental. Aggregates cannot establish exact trigger sequences. |
| [Presence](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerPresence.html) `getPresent`, `getAsleep` | Requires additional permissions | `homey.presence.readonly` | No user-level collection. Device and logic signals only. |
| [Dashboards](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerDashboards.html) `getDashboards` | Requires additional permissions | `homey.dashboard.readonly` | No dashboard import or restoration. |
| Schedule inventory | Unverified | `homey.schedule.readonly` for schedule events | [Cron](https://athombv.github.io/node-homey-api/HomeyAPIV3Local.ManagerCron.html) documents `getState` and cronjob events. No assumption of a portable list endpoint. |
| Manager change subscriptions | Verified native support | Corresponding read scope | [Manager](https://athombv.github.io/node-homey-api/HomeyAPIV3.Manager.html) subscriptions for inventory changes. A successful subscription alone does **not** prove read access. |
| Historical event stream and state reconstruction | Requires independent event collection | Read grants above | Local observations from initial connection onward. Interruptions can lose transitions. |
| Exact Flow execution history, causal IDs and pending delays | Unsupported | None assumed | No such general audit stream documented in ManagerFlow. Configuration events do not prove execution. |
| Configuration writes, Flow execution and actuation | Requires additional permissions | e.g. `homey.flow` for `updateFlow` | Excluded. No write surface, restoration or automated calibration. |
| FP2 radar coordinates | Requires an external integration | Unverified | No coordinate support or history collection. Use standard occupancy signals when available. |
| Homey Cloud OAuth, V2, V1 and legacy Pro firmware | Unverified | Varies | No fallback to cloud login or legacy endpoints. |

## Connection and data handling

Homey Lab uses `homey-api` 3.21.3. The server calls `HomeyAPI.createLocalAPI` and checks device read access first. An optional inventory request returning 403 or 404 is marked forbidden or unavailable. Such lists can be incomplete. Never infer that a referenced resource was deleted just because its scope is missing. A transport failure during a read discards that discovery attempt. Scope reductions detected in an active session stop it. A new session starts with the newly accessible inventory. Recheck access after firmware or token changes.

- Read scopes are verified by actual requests. This does not inspect the token for unwanted write grants. Create a least-privilege token yourself.
- The adapter reconciles authoritative reads approximately every five minutes and coalesces structural notifications for two seconds. It bypasses SDK caches for reconciliation using the published 3.21.3 Manager implementation. Re-test those options on SDK upgrades. A newly observed snapshot difference has the local observation time and source `Homey snapshot`. It cannot establish when a transition occurred or how many transitions were missed.
- `monitoring` means initial reads and subscription setup succeeded. `partial` signals missing optional reads or individual capability streams. A subscription acknowledgement does not establish that the driver publishes every change. `snapshot_only` means that discovery succeeded but stream setup failed. The session stops and retries. Transport retries start at two seconds and back off to five minutes. Permission and subscription failures start at one minute. After reconnection a fresh inventory replaces the previous state. No synthetic transitions cross the interruption.
- Capability updates use the SDK's last-changed time when available, otherwise receipt time. Manager events use receipt time. Device availability, variable updates, zone activity and Flow definition changes are distinct. No execution ID, actor or causal Flow is invented. Initial reads and manager/device subscription setup have a small race window. A later reconciliation only recovers the last visible value.
- Raw resources are **sanitised projections**. Device settings, pairing data and app author records are omitted. Raw Flow structure is kept with the configured token, URL strings, common authorisation headers and credential fields redacted. Driver-specific secrets embedded as arbitrary free text can still contain sensitive information. Treat databases, exports and browser access as private. Keep secrets out of resource names, logic variables and Flow arguments. Sensitive fields can be unavailable for analysis.

### Optional Insights lookup

A signed-in request for one known device capability can ask the live provider for Insights. The adapter checks `getLogs` for the device's exact owner URI and namespaced log ID, then calls `getLogEntries` using the ID returned by Homey. Unknown devices, sensitive keys, arbitrary log paths and unrelated logs are not queried. The SDK selects the default resolution and time window. The public reference returns `any` for entry payloads. The guarded parser currently recognises up to 50,000 entries shaped as `{ values: [{ t, v }] }` with an ISO timestamp including timezone or millisecond epoch and a finite number, boolean or null. Unknown formats return `unsupported`. This parser and the log ID format require verification with actual firmware. All non-null samples are conservatively tagged aggregated, null samples are unknown. Queries neither insert events nor overwrite the replay store.

### Verification

`tests/homey.test.ts` starts a loopback-only HTTP and Socket.IO fixture, exercises the installed official SDK with a generated temporary token, and checks discovery, grants, subscriptions, reconnection, cache bypass, redaction, Insights and shutdown. It asserts every HTTP method is GET. The fixture emulates the server side and is not evidence of physical hardware compatibility.

For a real installation, provide a dedicated read token and its trusted origin, enable local authentication, then check the live health panel for successful reads. Compare inventory counts and names to the Homey Web App. Observe a naturally occurring sensor transition, compare its timestamp and unit, then check the corresponding local timeline. Compare an optional Insights lookup to the same chart in Homey. Verify reconnect by restarting the monitoring service. No test requires commanding a device, changing a Flow or rebooting Homey.

## Aqara FP2 investigation

[Aqara Message Push Mode](https://opendoc.aqara.com/en/docs/developmanual/messagePush/messagePushMode.html) documents RocketMQ and HTTP delivery. [Message Push Format](https://opendoc.aqara.com/en/docs/developmanual/messagePush/messagePushFormat.html) describes authorised attribute subscriptions. These pages alone do not establish which coordinates an FP2 in a particular region, firmware or account will emit.

- [FHEM-AqaraFP2](https://github.com/MrStrategy/FHEM-AqaraFP2) reports coordinates and zone assignments via an Aqara Open Cloud project in the account's region and a RocketMQ bridge. This is the best candidate for a separate, optional provider with original firmware. No account, payload format or compatibility with a concurrent Homey pairing was verified.
- [fp2-companion](https://github.com/sfortis/fp2-companion) explicitly uses an undocumented private API. Excluded.
- [esphome_fp2](https://github.com/hansihe/esphome_fp2) requires experimental firmware. Excluded.

Future work requires device-specific verification with authorised test data, scale and orientation calibration, a separate opt-in for history and an expiry policy. A transient radar target ID cannot identify a person. Aqara cloud's own message retention must also be considered even if Homey Lab does not record positions.
