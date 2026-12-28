# Home intelligence

All views read the selected environment's local history and inventory. No module sends a device command or contacts an external energy, occupancy or AI provider. The display language follows the application setting. Times use Europe/Stockholm. Historical selections span the last 1, 7 or 30 times 24 hours. Refresh advances the interval. Calendar days in the tariff calculations respect daylight saving changes.

The local preferences API persists tariff assumptions, labelled examples, light calibration observations, cleaning confirmations and experiment definitions in the selected database. These records may contain sensitive details about a household. Event retention can shorten coverage. The event query allows at most 50,000 raw readings per series. Choose a shorter interval for high-rate sensors.

## Power and tariff

Select a device exposing `measure_power`. A meter with current channels is preferred. Homey capabilities are the only required input. No Tibber credentials or operator-specific pricing assumptions are embedded.

Energy is a rectangular integral of signed net power in W. Each sample holds until the next sample or a maximum of 15 minutes. A missing value ends the preceding interval. Positive power counts as import. Negative power counts as export. Missing intervals contribute to neither energy nor priced duration. The daily table gives known hours. Base load is the sample tenth percentile. Phase imbalance is the largest absolute deviation from the mean of three currents, divided by the mean. Different phase timestamps can distort the comparison. The fuse value only highlights observed current above a configured rating.

The default JSON is illustrative. Edit and save the complete object to model a contract. Rules apply to partial periods and provisional peak charges can differ from invoices. Fixed charges, meter-specific rounding, tiering, dedicated export counters and kWh-register resets remain outside this model.

| Field | Meaning |
| --- | --- |
| validFrom, validUntil | Inclusive local dates, or null for unbounded validity |
| windowMinutes | 15 or 60, aligned to UTC quarter or hour boundaries |
| peakCount, separateDays | Highest complete windows per local month with optional one per day |
| peakHours | Local start inclusive, end exclusive, both whole hours |
| peakMonths | Eligible month numbers |
| weekdaysOnly, excludedDates | Optional weekend exclusion and explicit local holiday dates |
| energy, tax, export | Import unit price and tax before VAT, export credit after tax, in SEK/kWh |
| prices | Override energy for individual UTC quarter starts, for example `{"2026-01-05T13:15:00Z":0.65}` |
| vatPercent | Percentage applied to import plus tax and peak demand |
| peakRate, seasonalRates | SEK/kW before VAT with overrides keyed by month number, for example `{"1":75}` |
| fuse | Nominal current in A |

Complete demand windows average the imported kW over the interval. The charge uses the mean of the selected peaks in each month, even when fewer windows qualify than requested. The table shows every selected peak. Missing readings, excluded windows and partial coverage can bias all estimates. Signed net power cannot reconstruct simultaneous import and export.

Experimental load signatures require a median sample spacing of at most 60 seconds. Positive steps of 100 W or more within 60 seconds can be labelled. The nearest local example uses similarity `max(0, 1 - abs(step - example) / example)`. Training examples can match themselves. This score measures relative wattage proximity only. Independent appliance validation and a multivariate three-phase classifier remain unavailable.

## Climate

Room references use the median of available sensor values updated within one hour. Deviations over 2 °C and jumps of 3 °C or more in 15 minutes are review prompts. Dew point uses the Magnus approximation for readings within 15 minutes of one another, between −45 and 60 °C and relative humidity above zero up to 100%.

Heating and cooling estimates are the medians of nonzero consecutive rates sampled one minute to one hour apart. Measurements are unweighted for placement and sensor precision. A linear least squares fit to up to 90 minutes of uninterrupted observations forecasts time to a target when at least four readings span 30 minutes. Forecasts are limited to six hours in the direction of change at a slope of at least 0.1 °C/h. They start at the last reading. Weather, heating state and thermal inertia remain unmodelled.

## Lighting

Operating duration assumes a known binary state holds until superseded or invalidated. Counting begins at the first event in the period. Short intervals are switches within two minutes. Response time pairs switch-ons with the preceding motion signal from one same-room sensor within two minutes. This is a timing correlation. Manual overrides are inferred from variable names.

For each selected lamp and lux sensor, enter measured contributions at 50% and 100% brightness. Piecewise linear interpolation starts at zero. Estimated daylight subtracts all calibrated lamp contributions from measured lux with a floor of zero. Unknown states of calibrated lamps prevent an estimate. Uncalibrated lights, overlapping contributions and nonsynchronous readings create uncertainty. The interface never moves a physical dimmer.

## Presence and cleaning

The views use up to 5,000 recent motion events mapped to current device zones. Activity lasts 15 minutes after each positive signal. Overlaps within a room count once. Presence is likely for five minutes and possible for 15 minutes. Later states are unknown. Signals from different rooms within five minutes are candidate movement only. Stationary occupants, pets and cleaning robots can invalidate this heuristic. No coordinate provider or identity tracking is active.

Cleaning priority uses two points per motion event up to 40, four per occupied hour up to 20, six per day since manual confirmation up to 30 and ten for an active guest-mode variable inferred from its name. Activity before the last confirmation is excluded. Without activity or a confirmation the score is unknown. A score gives ordering guidance. Rooms represent planning areas. Selectable robot areas, commands and successful completion are separate concepts. Only a manual confirmation updates the recorded cleaning time. Confirmations store the last timestamp per room. The first detected robot's inventory and up to 100 recent events are shown.

## Shadow mode

Choose a history window or begin a forward experiment. Definitions persist separately for each environment. Reports derive from ordinary stored observations when opened or refreshed, so historic input is subject to retention. Up to 50 simultaneous definitions can be stored. The scheduler does not independently record decision results. See [simulation](simulation.md) for common-coverage accounting, gap handling and limitations.

The lux experiment uses editable thresholds and delays. The motion experiment turns a virtual lamp on with motion and off after continuous absence for the specified delay. Motion signals expire after 24 hours, lux after one hour. Savings compare known on-duration at fixed assumed lamp power. The success target is in kWh. A positive or negative outcome remains provisional. Physical lighting can itself alter sensor readings. Real decision causality and feedback effects are unknown.

## Tests

Run `node --import tsx tests/intelligence.test.ts` for arithmetic, missingness, daylight saving, temperature, calibration and activity cases. The Playwright suite in `e2e/intelligence.spec.ts` exercises both Simulation Lab and the six intelligence views against synthetic inventory. No result validates a real tariff, appliance classification, indoor climate model or hardware.
