/**
 * Host half of Task chime.
 *
 * The browser half (./client.js) owns the sound engine: it subscribes to the
 * unified Session status table (`uiSession:sessionStatus`) and plays a chime
 * when a task completes or when the Session needs the user's answer, tool
 * approval, or plan review. This half only declares the row's Config schema;
 * every field is `.volatile()` so the values sync live to the browser face
 * through SyncedConfig refs (read with `config.<field>.get()`).
 */
import Schema from '@deepseek-ai/schemastery'

/**
 * Tunable chime settings.
 *
 * Users override these in the bundle row of `cordis.patch.yml` (Plugins page
 * configuration editing also writes there). Volatile fields update the
 * browser face in place without restarting the plugin.
 */
export const Config = Schema.object({
  /** Play a rising two-note chime when a session's work finishes. */
  completionChime: Schema.boolean().default(true).volatile(),
  /** Play a triple pulse when a session waits for an answer, approval, or plan review. */
  attentionChime: Schema.boolean().default(true).volatile(),
  /** Master volume for both chimes, 0 (silent) through 1 (loudest). */
  volume: Schema.number().min(0).max(1).step(0.05).default(0.5).volatile(),
})

/**
 * No Host behavior: sounds play inside the Web page through Web Audio.
 * @param _ctx - Host plugin context; unused.
 * @param _config - validated Config; consumed by the browser face.
 */
export function apply(_ctx, _config) {}