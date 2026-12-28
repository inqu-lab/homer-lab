# Flow intelligence

Flow Explorer reads the stored Flow configuration and draws the card graph locally. The source of truth is the imported configuration. Selecting a card exposes the input and outputs, parsed references and original arguments. Searching dims unrelated cards. Automatic layout is temporary. Pan, zoom, minimap and fullscreen never edit Homey.

## Interpretation

The parser follows the published [homey-api package](https://www.npmjs.com/package/homey-api/v/3.21.3), specifically the generated declarations in `assets/types/homey-api.d.ts` and the V3 `ManagerFlow/Flow.js` and `ManagerFlow/AdvancedFlow.js` implementations. Athom types Advanced Flow cards as an object and describes triggers, actions, conditions, local tokens, droptokens and global token references. More detailed card semantics and wire names are not guaranteed by this contract.

- Advanced Flow positions and recognized outputSuccess, outputTrue, outputFalse and outputError fields are read directly. Unknown cards and fields stay in raw configuration. Unsupported wiring may cause false positives for unreachable cards.
- Standard Flow order and links are derived from the lists. Groups and else actions are schematic, including how a group fails. This graph cannot reconstruct actual execution.
- References use owner URIs, selected typed argument keys, and global token prefixes. Unresolved references may reflect incomplete permissions. Third-party argument schemas, schedules and dynamically generated IDs are only partially recognized.
- The dependency graph points along possible impact. Selecting a resource allows incoming, outgoing, one-hop, transitive and whole-system views. The grouping selector organizes the index by type or device location or application. Counts in the index are edge counts. The virtual removal view lists downstream resources with minimum hop distances, including disabled Flows. It never mutates the inventory. JSON and SVG export the visible selection, with labels shortened in SVG.

## Findings

Open Flow Analyzer to inspect the available evidence. Diagnostics also lists unavailable devices and reported batteries at or below 15 percent. An acknowledgment is scoped to the current database. Its identifier incorporates relevant Flow configurations, so an edited Flow may need fresh review.

Shared control alone is informational. A potential conflict requires enabled Flows, matching trigger ID, token and arguments, compatible recognized conditions, and different literal writes to the same device capability. Checks cover on/off and dim, simple equality, supported numeric comparisons, negation, true and false branches, and delays. Comparisons assume stable values at the guard, exclude unsupported semantics and report an illustrative group of conflicting paths per device. Delays can change the order of effects. Execution, timing and a causal relationship remain unproven.

Variable findings check known references, read/write balance and whether all known assignments set true. These suggest initialization, reset and restart checks. They do not prove a variable is unused. Similar logic compares recognized card fields and links. Resource-level cycles use strongly connected components over trigger and write edges, independently of exact capability, timing or device state. Path checks include missing targets, disconnected or orphaned cards, cycles, impossible or redundant simple predicates, and long chains.

Path expansion is bounded to 64 cards and 4096 work items per Flow. Pair comparisons are bounded to 10,000 per device. Unsupported or excessive paths can hide issues. The UI shows inferred graph structure and possible impacts, without execution or control access. Tests in `tests/flows.test.ts` cover synthetic cases including mutual exclusion, a three-way TV lamp conflict, legacy owners, graph reachability and a 10,000-node cycle. Physical installations and cross-version wire formats remain unverified.
