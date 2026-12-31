/**
 * Task chime browser half.
 *
 * Watches the unified Session status table published by
 * `@deepseek-ai/dsh-client-ui-session-status` and plays a synthesized chime
 * when a top-level session finishes its work (completion chime) or starts
 * waiting on the user (attention chime: a question, a tool approval, or a
 * plan review).
 *
 * It also renders a status dot into the `sidebar.session.row.leading` slot,
 * colored like the host's own state dots (green = completed, amber = waiting,
 * red = failed, spinner = working). The stock workspace browser mounts that
 * slot only for idle rows, where this component renders nothing, so the
 * built-in dots are never duplicated; a browser that mounts the slot for
 * every row (for example a replaced workspace region) gains the dots. The
 * component reads the status table through its own subscription, so no
 * assumption is made about the row renderer's internals.
 */
window.__ModuleLoader__.load({
  id: '@local/task-chime',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Settings used when the synced Config is absent or a field is unset. */
    const DEFAULTS = { completionChime: true, attentionChime: true, volume: 0.5 }

    /** Milliseconds a completion chime waits before firing, so a runner that
     * restarts (or a pending interaction that lands) can cancel it. */
    const COMPLETION_DEBOUNCE_MS = 600

    /** Locale namespace for the dot's accessible label. */
    const LOCALE_NS = 'taskChime'

    /** Dot label dictionaries for the locales this plugin ships. */
    const dictionaries = {
      zh: {
        'status.ongoing': '进行中',
        'status.warning': '等待处理',
        'status.done': '已完成',
        'status.error': '完成但有错误',
      },
      en: {
        'status.ongoing': 'Working',
        'status.warning': 'Waiting for you',
        'status.done': 'Finished',
        'status.error': 'Finished with errors',
      },
    }

    /** English fallback for a renderer that passes no locale seat. */
    const enLabels = dictionaries.en

    /** Theme-token colors, matching the host StateDot palette. */
    const DOT_COLORS = {
      done: 'var(--dsw-alias-state-success-primary)',
      warning: 'var(--dsw-alias-state-warn-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
    }

    /** Spinner styles for the working state; names carry this plugin's prefix. */
    const ONGOING_CSS = [
      '.task-chime-spinner { display: inline-block; width: 8px; height: 8px; border: 1.5px solid var(--dsw-alias-label-tertiary); border-right-color: transparent; border-bottom-color: transparent; border-left-color: transparent; border-radius: 50%; animation: task-chime-spin 0.9s linear infinite; }',
      '@keyframes task-chime-spin { to { transform: rotate(360deg); } }',
      '@media (prefers-reduced-motion: reduce) { .task-chime-spinner { animation: none; } }',
    ].join('\n')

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
    let unlockBound = false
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
      if (unlockBound) return
      unlockBound = true
      const unlock = () => {
        unlockBound = false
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
      window.addEventListener('pointerdown', unlock, true)
      window.addEventListener('keydown', unlock, true)
    }

    function disposeAudio() {
      parkedSound = null
      if (audioContext === null) return
      const closing = audioContext
      audioContext = null
      void closing.close().catch(() => {})
    }

    /* ------------------------------------------------------------------ *
     * Status watching: transition detection over the status snapshot,    *
     * plus a derived per-row dot state for the leading slot component.   *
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
     * Activate the chime engine and the leading-slot status dot on one page.
     * @param ctx - Client plugin context carrying `uiSession.sessionStatus`,
     *   the Session Controller's `sessions` catalog, and the locale service.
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

      /* ---- Derived dot state store, read by the slot component. ---- */

      /** Current dot state by top-level session id; absent means no dot. */
      let dotSnapshot = new Map()
      const dotListeners = new Set()
      const dotStore = {
        getSnapshot: () => dotSnapshot,
        subscribe(listener) {
          dotListeners.add(listener)
          return () => { dotListeners.delete(listener) }
        },
      }

      function publishDots(next) {
        if (next.size === dotSnapshot.size) {
          let same = true
          for (const [id, state] of next) {
            if (dotSnapshot.get(id) !== state) { same = false; break }
          }
          if (same) return
        }
        dotSnapshot = next
        for (const listener of [...dotListeners]) listener()
      }

      /**
       * The row's status dot, mirroring the host's priority: a pending
       * interaction outranks live work, which outranks the unread reminder.
       * Rendered for idle-free rows; returns nothing for idle rows so the
       * stock browser's own leading decorations stay untouched.
       */
      function TaskChimeDot({ sessionId, t }) {
        const states = React.useSyncExternalStore(dotStore.subscribe, dotStore.getSnapshot)
        const state = states.get(sessionId)
        if (state === undefined) return null
        const label = typeof t === 'function' ? t('status.' + state) : enLabels['status.' + state]
        if (state === 'ongoing') {
          return h(React.Fragment, null,
            h('style', null, ONGOING_CSS),
            h('span', {
              style: { display: 'inline-flex', flex: 'none', alignItems: 'center', justifyContent: 'center', width: '16px', height: '14px' },
            },
              h('span', { className: 'task-chime-spinner', role: 'img', 'aria-label': label, title: label })))
        }
        return h('span', {
          style: {
            display: 'inline-flex', flex: 'none', alignItems: 'center', justifyContent: 'center',
            width: '16px', height: '14px', color: DOT_COLORS[state],
          },
        },
          h('span', {
            style: { width: '6px', height: '6px', borderRadius: '50%', background: 'currentColor' },
            role: 'img', 'aria-label': label, title: label,
          }))
      }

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

        /* Dots follow the same priority the host rows use, so the dot beside
         * a row and the chime for that row never disagree. */
        const dots = new Map()
        for (const [id, facts] of snapshot) {
          if (rootSessionOf(id, byId) !== id) continue
          if (facts.pendingInteraction !== undefined) { dots.set(id, 'warning'); continue }
          if (busyRoots.has(id)) { dots.set(id, 'ongoing'); continue }
          if (facts.completionUnread === true) dots.set(id, facts.completionFailed === true ? 'error' : 'done')
        }
        publishDots(dots)

        if (!primed) {
          primed = true
          return
        }

        for (const rootId of busyRoots) cancelTimer(rootId)
        for (const rootId of pendingRoots) cancelTimer(rootId)
        for (const rootId of finishedRoots) scheduleCompletion(rootId)
        if (newAttention) play(config, 'attention')
      }

      /* The leading decoration of one session row: stock browsers mount it
       * only while the row is idle (this component then renders nothing); a
       * replaced browser that mounts it for every row shows the dot. */
      ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register({
        name: 'sidebar.session.row.leading', id: 'task-chime', order: 50, locale: LOCALE_NS,
      }, TaskChimeDot))

      return ctx.effect(() => {
        const disposeLocale = ctx.locale.register(LOCALE_NS, dictionaries)
        const unsubscribeStatus = statusTable.subscribe(reconcile)
        const unsubscribeList = listSubscribe === undefined ? undefined : listSubscribe(reconcile)
        reconcile()
        return () => {
          disposed = true
          disposeLocale?.()
          unsubscribeStatus()
          unsubscribeList?.()
          for (const timer of timers.values()) clearTimeout(timer)
          timers.clear()
          dotListeners.clear()
          disposeAudio()
        }
      }, 'task-chime: session status watch')
    }

    return {
      inject: ['uiSession', 'uiSession:sessionStatus', 'sessions', 'locale', 'slots'],
      apply,
    }
  },
})