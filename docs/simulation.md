# Simulation and shadow evaluation

## Scope and isolation

The browser reads local observations through the ordinary history API. It passes primitive copies to a pure TypeScript evaluator. The evaluator has no device provider, network imports, wall clock, plug-in hooks or path to a live command API. A virtual write updates a private registry. Named scenarios persist in the active environment's SQLite settings. A saved scenario retains inputs or a time range and source identifiers. History remains subject to event retention. Rerunning the same captured samples and parameters is deterministic. A stored date range can return different records after retention or late arrivals.

## Execution

- Integer UTC milliseconds drive a stable min heap. Input order resolves simultaneous external samples. Inputs at a deadline take precedence over queued actions. Immediate writes and triggered rules run breadth first within that event.
- A repeated external value retriggers a rule. Idempotent internal writes do not. Named timers can be retained, replaced or cancelled. A simulated restart drops outstanding timers and retains registry values. This is a declared model assumption.
- Comparisons are typed. Missing values are unknown. All and any use three-valued logic. An unknown condition follows the explicit error branch when supplied. Wall clock ranges use local minutes in Europe/Stockholm including both occurrences of a repeated hour. No implicit clock ticks are synthesized.
- A rule invocation can be immediate or delayed. The step budget covers events, rule visits and actions. Runaway cycles stop with a visible limit entry. The interactive copy uses 60,000 steps. The lux evaluator allows up to one million.
- The API accepts restart inputs, guards that run at the deadline, nested rules, explicit unsupported operations, and independent synthetic variable, presence, motion, temperature, text and numeric inputs. The editor exposes a narrower subset.

## Virtual Flow copy

Choose a standard or Advanced Flow in Simulation Lab. Edit its JSON copy, initial state and synthetic trigger events, or select 24 hours of local trigger history. Changing Flow or reloading the original discards unsaved edits. Synthetic input uses a JSON array such as `[{"minute":0,"value":16},{"minute":3,"restart":true}]`. Only one input stream is replayed. Other conditions depend on the explicit initial state or virtual writes. Null means unknown. The trace and final state are simulated. The card count measures structural recognition, never confirmation of Homey behavior.

The experimental translator covers selected device change and motion triggers, variable changes, simple logic comparisons, true and false paths, fixed delay cards, literal variable writes, on/off and dim for light-class devices only. Each imported delay runs independently. No arbitrary code executes. Unsupported branches stop at the unknown card. Complex condition groups, application cards, duration semantics, error wiring, Homey ANY/ALL synchronization, sunrise and sunset, native nested Flows and unsupported trigger formats need further validation. Editable copies are capped at 500 cards and stored configurations at 200,000 characters.

## Lux model

The independent engineering model compares a baseline of 40/100 lux with 40/80, 30/60, 20/50 and an editable candidate. The selected candidate replaces its matching preset. A reading strictly below the lower limit starts an on timer when off. A reading strictly above the upper limit starts an off timer when on. Default waits are five and fifteen minutes. Crossing back to the boundary cancels the corresponding wait. Repeated qualifying readings retain the original deadline. This cancellation policy is an assumed strategy, distinct from independent delays in the copy editor.

Synthetic daylight uses an explicit seed, a fixed winter date, two-minute samples and simulated cloud cover. A local sensor can supply recent history. Measurements are held until expiration, by default 60 minutes. Missing inputs cancel waits. The virtual light retains its last state over gaps. Runtime and energy exclude gaps. All scenarios use the same starting state and assumed constant lamp power. Energy in kWh equals known operating hours times watts divided by 1000. Short cycles count completed on intervals under five minutes. Darkness while off is a possible comfort signal. Sparse samples, aggregation, observer effects, unknown manual overrides and sensor feedback can invalidate a prediction.

## Shadow comparison

The evaluator compares virtual state against recorded on/off transitions over the intersection of usable intervals. An observed binary state is assumed to persist until a different or unknown value arrives. Before the first such observation comparison is unavailable. Divergences are maximal contiguous intervals where states differ in the same direction. They cannot establish real decisions or causes. Negative savings mean increased consumption. Experiments never deploy changes.

## Verification

Run `node --import tsx tests/simulation.test.ts`. Tests exercise the requested fifteen cases, fixed-seed reproducibility, virtual copy isolation, a safety-sensitive output exclusion and shadow interval accounting. Tests use synthetic inputs. Real hardware execution timing and card semantics remain unverified.
