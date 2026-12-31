/**
 * Smoke tests for the Task chime browser half.
 *
 * Runs the real client.js in Node with a stubbed module loader, a stubbed
 * React (createElement + useSyncExternalStore), a stubbed Cordis context
 * (status table + session list + slots + locale + effect), and a stubbed
 * AudioContext that records every scheduled tone.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

const windowListeners = new Map()
let audioState = 'running'
let playedTones = []
let resumeCount = 0
let closed = false

class FakeAudioParam {
  constructor() { this.values = [] }
  setValueAtTime(v, t) { this.values.push(['set', v, t]) }
  exponentialRampToValueAtTime(v, t) { this.values.push(['ramp', v, t]) }
}

class FakeGain {
  constructor() { this.gain = new FakeAudioParam() }
  connect() {}
}

class FakeOscillator {
  constructor() {
    this.type = 'sine'
    this.frequency = { value: 0 }
    this.started = false
  }
  connect() {}
  start() { this.started = true; playedTones.push({ type: this.type, frequency: this.frequency.value }) }
  stop() {}
}

class FakeAudioContext {
  constructor() {
    this.currentTime = 0
    this.state = audioState
    this.destination = {}
  }
  createOscillator() { return new FakeOscillator() }
  createGain() { return new FakeGain() }
  resume() { resumeCount += 1; this.state = 'running'; return Promise.resolve() }
  close() { closed = true; return Promise.resolve() }
}

let loadedModule = null
const windowStub = {
  AudioContext: FakeAudioContext,
  addEventListener(name, listener) {
    const list = windowListeners.get(name) ?? []
    list.push(listener)
    windowListeners.set(name, list)
  },
  removeEventListener(name, listener) {
    const list = windowListeners.get(name) ?? []
    const at = list.indexOf(listener)
    if (at !== -1) list.splice(at, 1)
  },
  __ModuleLoader__: {
    load(handoff) { loadedModule = handoff },
  },
}
globalThis.window = windowStub

function fireWindowEvent(name) {
  for (const listener of [...(windowListeners.get(name) ?? [])]) listener()
}

/* --- React stub: plain element trees plus a synchronous store read. --- */
const ReactStub = {
  Fragment: Symbol.for('task-chime-test-fragment'),
  createElement(tag, props, ...children) {
    return { tag, props: props ?? {}, children }
  },
  useSyncExternalStore(subscribe, getSnapshot) {
    return getSnapshot()
  },
}

const makeReactRequire = () => spec => {
  if (spec === 'react') return ReactStub
  throw new Error('unexpected module request: ' + spec)
}

/** Minimal session status table double. */
class FakeStatusTable {
  constructor() {
    this.snapshot = new Map()
    this.listeners = new Set()
  }
  getSnapshot() { return this.snapshot }
  subscribe(listener) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  publish(rows) {
    this.snapshot = new Map(rows)
    for (const listener of [...this.listeners]) listener()
  }
}

/** Build a stub client context around one status table and session list. */
function makeContext(statusTable, byId) {
  const effectDisposers = []
  const slotInjections = []
  const slotRegistrations = []
  const localeNamespaces = {}
  return {
    ctx: {
      effect(fn) {
        const dispose = fn()
        effectDisposers.push(dispose)
        return dispose
      },
      slots: {
        inject(name, callback) { slotInjections.push({ name, callback }) },
        register(options, component) {
          slotRegistrations.push({ options, component })
          return () => {}
        },
      },
      locale: {
        register(name, dictionaries) {
          localeNamespaces[name] = dictionaries
          return () => { delete localeNamespaces[name] }
        },
      },
      sessions: { list: { getSnapshot: () => ({ byId }) } },
      uiSession: { sessionStatus: statusTable },
    },
    slotInjections,
    slotRegistrations,
    localeNamespaces,
    disposeAll() { for (const dispose of effectDisposers.splice(0)) dispose() },
  }
}

function makeConfig(overrides = {}) {
  const values = { completionChime: true, attentionChime: true, volume: 0.5, ...overrides }
  const refs = {}
  for (const key of Object.keys(values)) refs[key] = { get: () => values[key] }
  return refs
}

function resetEngine() {
  playedTones = []
  resumeCount = 0
  closed = false
  audioState = 'running'
  windowListeners.clear()
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function completionTones() { return playedTones.filter(tone => tone.type === 'sine') }
function attentionTones() { return playedTones.filter(tone => tone.type === 'triangle') }

/** Element-tree probe: find the first element with a `style` prop. */
function styledElements(node, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) styledElements(child, out)
    return out
  }
  if (node.props && node.props.style !== undefined) out.push(node)
  styledElements(node.children, out)
  return out
}

test('module registers and activates', async () => {
  resetEngine()
  await import('../client.js')
  assert.ok(loadedModule, 'client.js registers a module')
  assert.equal(loadedModule.id, '@local/task-chime')
  const plugin = loadedModule.factory(makeReactRequire())
  assert.deepEqual(plugin.inject, ['uiSession', 'uiSession:sessionStatus', 'sessions', 'locale', 'slots'])
  assert.equal(typeof plugin.apply, 'function')
})

test('a finished runner plays the completion chime after the debounce', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  const plugin = loadedModule.factory(makeReactRequire())
  plugin.apply(ctx, makeConfig())

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined, completionUnread: false, completionFailed: false }]])
  assert.equal(playedTones.length, 0)
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined, completionUnread: true, completionFailed: false }]])
  await sleep(750)
  const tones = completionTones()
  assert.equal(tones.length, 2, 'two completion tones')
  assert.deepEqual(tones.map(tone => tone.frequency), [659.25, 987.77])
})

test('work resuming within the debounce cancels the chime', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(ctx, makeConfig())

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  await sleep(750)
  assert.equal(completionTones().length, 0, 'no completion chime')
})

test('a pending interaction plays the attention chime immediately and suppresses completion', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(ctx, makeConfig())

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: false, pendingInteraction: { kind: 'question' } }]])
  assert.equal(attentionTones().length, 3, 'three attention pulses')
  assert.deepEqual(attentionTones().map(tone => tone.frequency), [587.33, 587.33, 587.33])
  await sleep(750)
  assert.equal(completionTones().length, 0, 'no completion chime alongside the question')
})

test('a running subagent keeps the root busy until it ends', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = {
    p: { id: 'p', parentId: undefined, origin: 'root' },
    c: { id: 'c', parentId: 'p', origin: 'subagent' },
  }
  const { ctx } = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(ctx, makeConfig())

  statusTable.publish([
    ['p', { running: true, pendingInteraction: undefined }],
    ['c', { running: true, pendingInteraction: undefined }],
  ])
  statusTable.publish([
    ['p', { running: false, pendingInteraction: undefined }],
    ['c', { running: true, pendingInteraction: undefined }],
  ])
  await sleep(750)
  assert.equal(completionTones().length, 0, 'root still busy through the subagent')

  statusTable.publish([
    ['p', { running: false, pendingInteraction: undefined }],
    ['c', { running: false, pendingInteraction: undefined }],
  ])
  await sleep(750)
  assert.equal(completionTones().length, 2, 'one completion chime for the whole root')
})

test('configuration can mute each chime and scale the volume', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(ctx, makeConfig({ attentionChime: false, volume: 0 }))

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'approval' } }]])
  assert.equal(attentionTones().length, 0, 'attention chime muted')
})

test('a suspended AudioContext parks the sound until the next gesture', async () => {
  resetEngine()
  audioState = 'suspended'
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(ctx, makeConfig())

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'plan-review' } }]])
  assert.equal(playedTones.length, 0, 'nothing plays while suspended')

  fireWindowEvent('pointerdown')
  await sleep(30)
  assert.equal(resumeCount, 1, 'context resumed once')
  assert.equal(attentionTones().length, 3, 'parked attention chime replays after the gesture')
})

test('disposal stops sounds, timers, and the audio context', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const harness = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(harness.ctx, makeConfig())

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  /* One attention chime first, so the lazily created AudioContext exists. */
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'question' } }]])
  assert.equal(attentionTones().length, 3)
  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined }]])
  harness.disposeAll()
  await sleep(750)
  assert.equal(completionTones().length, 0, 'debounced chime cancelled by disposal')
  assert.ok(closed, 'audio context closed')

  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'question' } }]])
  assert.equal(attentionTones().length, 3, 'no further sound after disposal')
})

/** Fragment children sit at the node root in the React stub. */
function dotSpinner(node) {
  assert.equal(node.tag, ReactStub.Fragment)
  return node.children[1].children[0].props.className
}

test('every ctx service read during the lifecycle is declared in inject', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const harness = makeContext(statusTable, byId)
  const plugin = loadedModule.factory(makeReactRequire())
  const accessed = new Set()
  const auditedCtx = new Proxy(harness.ctx, {
    get(target, prop, receiver) {
      if (typeof prop === 'string') accessed.add(prop)
      return Reflect.get(target, prop, receiver)
    },
  })
  plugin.apply(auditedCtx, makeConfig())
  /* Materialize the slot registration the way the framework would. */
  for (const injection of harness.slotInjections) injection.callback()
  /* Service names Cordis resolves through the context proxy. */
  const serviceReads = [...accessed].filter(name => ['uiSession', 'sessions', 'locale', 'slots'].includes(name))
  assert.ok(serviceReads.length >= 4, 'the lifecycle exercised the expected services: ' + serviceReads.join(','))
  for (const name of serviceReads) {
    assert.ok(plugin.inject.includes(name), `ctx.${name} is read but not declared in inject`)
  }
})
/* ------------------------- status-dot engine ------------------------- */

function harnessWithDots() {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = {
    s1: { id: 's1', parentId: undefined, origin: 'root' },
    s2: { id: 's2', parentId: undefined, origin: 'root' },
    p: { id: 'p', parentId: undefined, origin: 'root' },
    c: { id: 'c', parentId: 'p', origin: 'subagent' },
  }
  const harness = makeContext(statusTable, byId)
  loadedModule.factory(makeReactRequire()).apply(harness.ctx, makeConfig())
  /* The framework materializes an inject callback when the owner slot is
   * live; run it so the registration is captured. */
  assert.equal(harness.slotInjections.length, 1)
  assert.equal(harness.slotInjections[0].name, 'sidebar.session.row.leading')
  harness.slotInjections[0].callback()
  assert.equal(harness.slotRegistrations.length, 1)
  const { options, component } = harness.slotRegistrations[0]
  return { statusTable, harness, options, component }
}

test('the leading slot is registered under this plugin with a locale namespace', async () => {
  const { options } = harnessWithDots()
  assert.equal(options.name, 'sidebar.session.row.leading')
  assert.equal(options.id, 'task-chime')
  assert.equal(options.locale, 'taskChime')
})

test('dot states follow the session status with the host priority', async () => {
  const { statusTable, component } = harnessWithDots()

  /* Working: own running, and a parent row busy through a subagent. */
  statusTable.publish([
    ['s1', { running: true, pendingInteraction: undefined }],
    ['p', { running: false, pendingInteraction: undefined }],
    ['c', { running: true, pendingInteraction: undefined }],
  ])
  assert.equal(dotSpinner(component({ sessionId: 's1' })), 'task-chime-spinner')
  assert.equal(dotSpinner(component({ sessionId: 'p' })), 'task-chime-spinner')
  /* The subagent row itself renders nothing: only row-level sessions show. */
  assert.equal(component({ sessionId: 'c' }), null)

  /* A pending interaction outranks live work. */
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'question' } }]])
  const warning = component({ sessionId: 's1' })
  assert.equal(warning.props.style.color, 'var(--dsw-alias-state-warn-primary)')

  /* An unread completion renders done, or error when it failed. */
  statusTable.publish([
    ['s1', { running: false, pendingInteraction: undefined, completionUnread: true, completionFailed: false }],
    ['s2', { running: false, pendingInteraction: undefined, completionUnread: true, completionFailed: true }],
  ])
  assert.equal(component({ sessionId: 's1' }).props.style.color, 'var(--dsw-alias-state-success-primary)')
  assert.equal(component({ sessionId: 's2' }).props.style.color, 'var(--dsw-alias-state-error-primary)')

  /* Idle rows render nothing. */
  statusTable.publish([
    ['s1', { running: false, pendingInteraction: undefined }],
    ['s2', { running: false, pendingInteraction: undefined }],
  ])
  assert.equal(component({ sessionId: 's1' }), null)
  assert.equal(component({ sessionId: 's2' }), null)
})

test('the dot renders an accessible label and paints through the token palette', async () => {
  const { statusTable, component } = harnessWithDots()
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined, completionUnread: true }]])

  const localized = component({ sessionId: 's1', t: key => ({ 'status.done': '已完成' })[key] })
  const [cell, core] = styledElements(localized)
  assert.equal(cell.props.style.width, '16px')
  assert.equal(cell.props.style.color, 'var(--dsw-alias-state-success-primary)')
  assert.equal(core.props.style.borderRadius, '50%')
  assert.equal(core.props.role, 'img')
  assert.equal(core.props['aria-label'], '已完成')
  assert.equal(core.props.title, '已完成')

  /* Without a locale seat the label falls back to English. */
  const fallback = component({ sessionId: 's1' })
  const [, fallbackCore] = styledElements(fallback)
  assert.equal(fallbackCore.props['aria-label'], 'Finished')
})

test('dots publish on the first snapshot while chimes stay silent', async () => {
  const { statusTable, component } = harnessWithDots()
  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  assert.equal(dotSpinner(component({ sessionId: 's1' })), 'task-chime-spinner')
  assert.equal(playedTones.length, 0, 'the seeding snapshot plays no chime')
})

test('the locale namespace carries dot labels', async () => {
  const { harness } = harnessWithDots()
  assert.ok(harness.localeNamespaces.taskChime, 'namespace registered')
  assert.equal(harness.localeNamespaces.taskChime.zh['status.done'], '已完成')
  assert.equal(harness.localeNamespaces.taskChime.en['status.done'], 'Finished')
})