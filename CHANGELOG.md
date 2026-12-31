# Changelog

## 1.0.0 — 2026-12-31

First release.

- Completion chime (rising E5→B5 sine pair) when a session's work finishes,
  debounced 600 ms and cancelled when work resumes or an interaction lands.
- Attention chime (triple D5 pulse) when a session starts waiting for an
  answer, tool approval, or plan review.
- Reads the same Session status table that drives the sidebar's built-in
  state dots (green = completed, amber = needs attention), so sound and
  dots stay in sync.
- Live-synced volatile configuration: `completionChime`, `attentionChime`,
  `volume`.
- Web Audio synthesis with no audio assets; a chime blocked by the
  autoplay policy replays right after the next user gesture.
- Smoke tests for transition detection, debounce cancellation, subagent
  aggregation, config gating, suspended-context unlock, and disposal.