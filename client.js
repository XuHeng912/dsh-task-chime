/**
 * Task chime browser half.
 *
 * Watches the unified Session status table published by
 * `@deepseek-ai/dsh-client-ui-session-status` and plays a synthesized chime
 * when a top-level session finishes its work (completion chime) or starts
 * waiting on the user (attention chime: a question, a tool approval, or a
 * plan review).
 *
 * This half renders no UI. It reads only the standard Session status table
 * (the same table the sidebar's built-in status dots read) and the Session
 * catalog, so it works beside the stock sidebar and beside any plugin that
 * replaces the sidebar region, without depending on either. Each sidebar owns
 * its own status dots: the stock browser draws them natively, and a
 * replacement browser draws its own from the same status table.
 */
window.__ModuleLoader__.load({
  id: '@local/task-chime',
  factory() {
    /** Settings used when the synced Config is absent or a field is unset. */
    const DEFAULTS = { completionChime: true, attentionChime: true, volume: 0.5 }

    /** Milliseconds a completion chime waits before firing, so a runner that
     * restarts (or a pending interaction that lands) can cancel it. */
    const COMPLETION_DEBOUNCE_MS = 600

    /** Read one live setting from the synced Config refs. */
    function setting(config, key) {
      try {
        const ref = config == null ? undefined : config[key]
        if (ref != null && typeof ref.get === 'function') {
          const value = ref.get()
          if (value !== undefined && value !== null) return value
        }
      } catch { /* A failed read falls back to the default. */ }
      return DEFAULTS[key]
    }

    /* ------------------------------------------------------------------ *
     * Web Audio engine: synthesized tones, no audio assets. A suspended  *
     * AudioContext (autoplay policy before the first gesture) parks the  *
     * sound and replays it right after the next pointer/key interaction. *
     * ------------------------------------------------------------------ */

    let audioContext = null
    let unlockHandler = null
    let parkedSound = null

    function ensureAudio() {
      if (audioContext !== null) return audioContext
      const Ctor = window.AudioContext || window.webkitAudioContext
      if (typeof Ctor !== 'function') return null
      try { audioContext = new Ctor() } catch { return null }
      return audioContext
    }

    /** Current volume between 0 and 1; a non-positive value mutes. */
    function masterVolume(config) {
      const raw = setting(config, 'volume')
      const value = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(value)) return DEFAULTS.volume
      return Math.min(1, Math.max(0, value))
    }

    /** One soft tone with a fast attack and an exponential decay. */
    function tone(ac, frequency, start, duration, type, peak) {
      const oscillator = ac.createOscillator()
      const gain = ac.createGain()
      oscillator.type = type
      oscillator.frequency.value = frequency
      const envelope = gain.gain
      const safePeak = Math.max(peak, 0.0011)
      envelope.setValueAtTime(0.0001, start)
      envelope.exponentialRampToValueAtTime(safePeak, start + 0.012)
      envelope.exponentialRampToValueAtTime(0.0001, start + duration)
      oscillator.connect(gain)
      gain.connect(ac.destination)
      oscillator.start(start)
      oscillator.stop(start + duration + 0.05)
    }

    /**
     * Emit one chime.
     * @param kind 'completion' (rising E5→B5 sine pair) or 'attention'
     *   (three short D5 pulses).
     * @param volume master volume, 0 through 1.
     */
    function emitChime(ac, kind, volume) {
      const now = ac.currentTime + 0.02
      if (kind === 'completion') {
        tone(ac, 659.25, now, 0.18, 'sine', 0.5 * volume) /* E5 */
        tone(ac, 987.77, now + 0.14, 0.42, 'sine', 0.38 * volume) /* B5 */
      } else {
        for (let index = 0; index < 3; index += 1) {
          tone(ac, 587.33, now + index * 0.16, 0.09, 'triangle', 0.55 * volume) /* D5 */
        }
      }
    }

    /** Try to play now; park the sound when the context awaits a gesture. */
    function play(config, kind) {
      const flag = kind === 'completion' ? 'completionChime' : 'attentionChime'
      if (!setting(config, flag)) return
      const volume = masterVolume(config)
      if (volume <= 0) return
      const ac = ensureAudio()
      if (ac === null) return
      if (ac.state === 'suspended') {
        parkedSound = kind
        attachUnlock(config, ac)
        return
      }
      emitChime(ac, kind, volume)
    }

    /** Resume the context on the next gesture, then replay the parked sound. */
    function attachUnlock(config, ac) {
      if (unlockHandler !== null) return
      const unlock = () => {
        unlockHandler = null
        window.removeEventListener('pointerdown', unlock, true)
        window.removeEventListener('keydown', unlock, true)
        void ac.resume().then(() => {
          const kind = parkedSound
          parkedSound = null
          if (kind !== undefined && kind !== null && ac.state === 'running') {
            emitChime(ac, kind, masterVolume(config))
          }
        }).catch(() => { parkedSound = null })
      }
      unlockHandler = unlock
      window.addEventListener('pointerdown', unlock, true)
      window.addEventListener('keydown', unlock, true)
    }

    function disposeAudio() {
      parkedSound = null
      if (unlockHandler !== null) {
        window.removeEventListener('pointerdown', unlockHandler, true)
        window.removeEventListener('keydown', unlockHandler, true)
        unlockHandler = null
      }
      if (audioContext === null) return
      const closing = audioContext
      audioContext = null
      void closing.close().catch(() => {})
    }

    /* ------------------------------------------------------------------ *
     * Status watching: transition detection over the status snapshot.    *
     * ------------------------------------------------------------------ */

    /**
     * Top-level ancestor of one session: the sidebar row that represents it.
     * Subagent and side sessions walk up `parentId` until the parent is
     * unknown or absent; a cycle stops at the last known session.
     * @param id - session identity from the status table.
     * @param byId - current session list rows.
     * @returns the row-level session id for `id`.
     */
    function rootSessionOf(id, byId) {
      const seen = new Set()
      let current = id
      while (!seen.has(current)) {
        seen.add(current)
        const row = byId[current]
        const parent = row == null ? undefined : row.parentId
        if (typeof parent !== 'string' || parent === '' || byId[parent] === undefined) break
        current = parent
      }
      return current
    }

    /**
     * Activate the chime engine on one page.
     * @param ctx - Client plugin context carrying `uiSession.sessionStatus`
     *   and the Session Controller's `sessions` catalog.
     * @param config - synced Config refs (volatile fields) or an empty object.
     * @returns the disposer registered by the effect.
     */
    function apply(ctx, config) {
      const statusTable = ctx.uiSession.sessionStatus
      const sessionList = ctx.sessions.list
      const listSubscribe = typeof sessionList.subscribe === 'function' ? sessionList.subscribe : undefined

      /** Previous status facts by session id, for transition detection. */
      const previous = new Map()
      /** Pending completion timers by root session id. */
      const timers = new Map()
      /** False until the first snapshot has seeded `previous` silently. */
      let primed = false
      let disposed = false

      function cancelTimer(rootId) {
        const timer = timers.get(rootId)
        if (timer === undefined) return
        clearTimeout(timer)
        timers.delete(rootId)
      }

      /** Whether the root session is idle right now (nothing running, nothing pending). */
      function rootStillIdle(rootId) {
        const snapshot = statusTable.getSnapshot()
        const byId = sessionList.getSnapshot()?.byId ?? {}
        for (const [id, facts] of snapshot) {
          if (facts.running !== true && facts.pendingInteraction === undefined) continue
          if (rootSessionOf(id, byId) === rootId) return false
        }
        return true
      }

      function scheduleCompletion(rootId) {
        if (disposed || timers.has(rootId)) return
        const timer = setTimeout(() => {
          timers.delete(rootId)
          if (disposed || !rootStillIdle(rootId)) return
          play(config, 'completion')
        }, COMPLETION_DEBOUNCE_MS)
        timers.set(rootId, timer)
      }

      function reconcile() {
        if (disposed) return
        const snapshot = statusTable.getSnapshot()
        const byId = sessionList.getSnapshot()?.byId ?? {}

        const busyRoots = new Set()
        const pendingRoots = new Set()
        for (const [id, facts] of snapshot) {
          const rootId = rootSessionOf(id, byId)
          if (facts.running === true) busyRoots.add(rootId)
          if (facts.pendingInteraction !== undefined) pendingRoots.add(rootId)
        }

        let newAttention = false
        const finishedRoots = new Set()
        for (const [id, facts] of snapshot) {
          const before = previous.get(id)
          if (before !== undefined) {
            if (!before.pending && facts.pendingInteraction !== undefined) newAttention = true
            if (before.running === true && facts.running !== true) {
              const rootId = rootSessionOf(id, byId)
              /* A runner that stopped while work of the same root session is
               * still live (for example a subagent) is not a completion, and a
               * pending interaction outranks the completion chime. */
              if (!busyRoots.has(rootId) && !pendingRoots.has(rootId)) finishedRoots.add(rootId)
            }
          }
          previous.set(id, { running: facts.running, pending: facts.pendingInteraction !== undefined })
        }

        for (const id of [...previous.keys()]) {
          if (snapshot.has(id)) continue
          previous.delete(id)
          cancelTimer(rootSessionOf(id, byId))
        }

        if (!primed) {
          primed = true
          return
        }

        for (const rootId of busyRoots) cancelTimer(rootId)
        for (const rootId of pendingRoots) cancelTimer(rootId)
        for (const rootId of finishedRoots) scheduleCompletion(rootId)
        if (newAttention) play(config, 'attention')
      }

      return ctx.effect(() => {
        const unsubscribeStatus = statusTable.subscribe(reconcile)
        const unsubscribeList = listSubscribe === undefined ? undefined : listSubscribe(reconcile)
        reconcile()
        return () => {
          disposed = true
          unsubscribeStatus()
          unsubscribeList?.()
          for (const timer of timers.values()) clearTimeout(timer)
          timers.clear()
          disposeAudio()
        }
      }, 'task-chime: session status watch')
    }

    return {
      inject: ['uiSession', 'uiSession:sessionStatus', 'sessions'],
      apply,
    }
  },
})
