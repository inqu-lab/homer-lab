# Configuration comparison

Open Version Control to compare the two most recent local snapshots, or pick a pair. The first selector sets the source. Clicking an entry in the history sets the target. Swap the direction to preview reverting between those records. A preview compares stored data only. It does not validate deployment, restore resources, send commands or grant access to Homey.

A successful sync records changes to the configuration projection. A name or comment saves an additional local copy of the most recently known configuration, even if the current connection has been lost. Check the last successful synchronization timestamp before interpreting a version as current. Snapshots can omit inaccessible resources, device settings, dashboards, schedules, protected values and other vendor-specific state. Use Homey's backup tools separately.

## Interpreting changes

- The Advanced Flow selector lists Flows with changed card definitions. Expand a card to compare its two observed definitions, parsed parameters, references and tokens. Red and green mark source and target respectively. Outgoing connection additions and removals show their branch and target card ID. Unknown wiring may only appear in the raw JSON.
- The table includes the complete stored configuration difference, including ordinary Flows, metadata, card coordinates and unrecognized fields. The display loads 100 differences at a time. Paths are JSON Pointer-style with unique resource IDs replacing array indices in inventory collections. Nested lists retain index order. A dash means absent and a literal `null` means explicitly null. Whole additions or removals can appear as a single object.
- The history selector lists the 500 newest snapshots. Reordering inventory entries can cause another snapshot even when the comparison detects no material change. Missing resources or changed grants are insufficient evidence of deletion.
- The JSON button exports the target record, and Diff exports the comparison. ZIP includes `manifest.json`, `before.json`, `after.json` and `diff.json`. ZIP requires both version labels to be present in the history window. The browser builds the archive in memory. Large installations can cause a temporary pause. Protect exports because they contain household configuration.

Run `node --import tsx --test tests/versions.test.ts` to check card edits, token changes, branch rewiring, path escaping, ordering and archive contents.
