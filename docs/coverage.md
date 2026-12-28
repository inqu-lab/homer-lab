# Replay coverage

Time Machine shows a checkpoint coverage strip. Click the strip to seek or expand the gap list to inspect an interval. The adjacent date and range controls also work with the keyboard. Widths are proportional to elapsed UTC time with a two-pixel minimum for visible gaps. Labels use Stockholm time.

- Blue means a retained checkpoint has a source sync within the expected interval plus one minute of grace. The expected interval is five minutes for Homey and one hour for synthetic history.
- Amber means the latest sync exceeds the threshold. This suggests an interruption. Events may still have arrived, and replay can show last-known state.
- Stripes indicate there is no applicable checkpoint, including expired windows outside preserved incidents.

The strip estimates sync recency only. It cannot certify sensor continuity, permissions or event delivery. Check each observation timestamp separately. The grace period is a display assumption. The chart ends at the latest stored update.

The local GET coverage route takes inclusive from and to epoch milliseconds. The response includes intervalMs, graceMs and a list of inclusive gaps with kind stale or missing. The query reads state timestamps and validity bounds, including the preceding checkpoint. It never searches the event log or parses inventory JSON. A materialized retention baseline keeps its original source sync age.
