# Incident records

Use **Automation Black Box** to preserve an observation window. The default window starts thirty minutes before the request reaches the server and ends ten minutes after it. A new incident references the selected environment's local event store. Events continue to arrive during the post-incident period. Saving does not recover previously lost readings or query the home for additional evidence.

Open an incident to annotate it, inspect events in time order, export JSON or jump to Time Machine. The candidate list ranks enabled Flows by matching static device-control links to resources in the report. An identified link does not establish that the Flow ran. Manual actions, app behavior, missing events and other external causes remain possible. Native Homey execution history, pending timers and network packet traces are unavailable.

## Comparing incidents

With two or more saved incidents, choose a second record in the comparison selector. Each column identifies its own incident time, capture window, environment, event count, configuration version and historical checkpoint where available. Rows match resource type, original identifier and field key across snapshots, retaining different names after a rename. Amber marks different known values with matching units. The filter can restrict the table to these differences.

- A value comes from reconstruction at the incident time. A dash means unavailable. A missing checkpoint is never filled using a later event in the window. Capability timestamps, where available, appear in cell tooltips.
- The two counts below each value measure records in the entire window and records whose known previous and new values differ. They may include observations after the incident. Zero records only means no matching rows were returned. Missing samples, different durations and reporting frequencies can change both counts.
- The comparison includes fields with events, changed values, missing counterparts or unit changes. Unchanged fields without records are omitted. Each window uses the latest 5,000 local events at most. When the limit is reached, earlier records may be absent. Comparisons including an open window can change as observations arrive.
- The comparison JSON includes the two incident definitions, environment, limit flag and all compared rows, independent of the display filter. Keep these records private.

See [storage](storage.md) for retention and recovery behavior. Run `node --import tsx --test tests/incidents.test.ts` for the comparison rules.
