# Changelog

## 1.2.0 — 2026-12-31

Sound-only, low-coupling release.

- The plugin now only plays sounds. It reads the standard Session status table
  (`uiSession.sessionStatus`) and the Session catalog; it renders no UI, no
  longer injects `slots` or `locale`, and depends on neither the stock sidebar
  nor any sidebar-replacing plugin.
- Removed the `sidebar.session.row.leading` status-dot occupant added in
  1.1.0. On DSH 0.4.0-rc.2 that slot is mounted by the stock row only for idle
  rows (where there is no state to show), and a sidebar-replacing plugin cannot
  render it either: the slots framework gives `renderSlot` only to the entry
  that declared the child slots, and the stock ui-workspace already declares
  the row decoration slots, so a replacement registration cannot re-declare
  them. Sidebars therefore own their status dots. The stock sidebar draws them
  natively; the Conversation categories plugin 1.4.0+ draws the same primary
  dot from `useSessionStatus`.
- Fixed: `completionChime` and `attentionChime` were declared in Config but
  never read; only `volume` took effect. Both toggles are now honored.
- Disposal now removes a pending autoplay-unlock listener.

## 1.1.1 — 2026-12-31

Fixes a browser-side activation failure introduced in 1.1.0.

- Declares the `slots` service in the plugin's inject list. Without it,
  Cordis rejected the `ctx.slots` read ("cannot get property without
  inject"), so the plugin failed while activating: neither chimes nor
  status dots ran. The installer's profile application was unaffected,
  which is why the failure was not visible there.
- Adds a regression test that audits every `ctx` service read over the
  whole lifecycle and fails when one is missing from the inject list.

## 1.1.0 — 2026-12-31

Status dots in the sidebar's session rows (removed in 1.2.0).

- Renders a status dot into the standard `sidebar.session.row.leading` slot:
  green for a completed conversation, amber while it waits for your answer,
  approval, or plan review, red when the completion ended with an execution
  error, and a spinner while work (including subagents) is running.
- The dot reads the same Session status table as the chime, through its own
  subscription, so it works with any row renderer that mounts that slot —
  including sidebar browsers that replace the stock workspace region and
  therefore lose the built-in dots.
- In the stock workspace browser the slot only mounts for idle rows, where
  the dot renders nothing, so the built-in state dots are never duplicated.
- Accessible label and tooltip in English and Chinese through the Client
  locale service; colors come from the host theme tokens.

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
