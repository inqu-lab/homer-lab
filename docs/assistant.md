# Local evidence assistant

This page works without a model. Each question is independent. A deterministic Swedish/English matcher normalizes resource names and Flow codes, selects an intent, inspects the current dependency graph or up to the latest 500 events, and links to supporting records. The interface shows at most 40 evidence rows and keeps eight answers in temporary component state. Neither prompts nor responses are written to the event store. Mention an exact name or a Flow code for better matching.

Possible queries include “Vilka Flows använder MörktBV?”, “Are there conflicts between AF03, AF15 and AF18?” and “What happens if Närvaro · Vardagsrum is unavailable?”. Clock times use Stockholm. Questions about a historical event cannot prove execution. The dependency list reflects the latest configuration and may have changed. The assistant does not perform unrestricted database queries or multi-turn reasoning.

For an optional next-step suggestion, install a trusted local model separately in Ollama, set OLLAMA_MODEL to its installed name, run the application on the same host with npm start, and select the Ollama checkbox. The fixed loopback endpoint uses port 11434. In the standard Docker deployment it cannot reach the host service. No auto-download, model installation or remote endpoint is configured by the application.

Only a category, language and count of matches accompany a fixed instruction to the model. Imported text, device names, occupancy records, coordinates, prompts and credentials stay out of its input. Responses are untrusted text with no action channel. Treat them as hypotheses. Redirects, malformed payloads and timeouts fall back to the local answer. Tests use a stubbed model interface. No actual model was evaluated.
