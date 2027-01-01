/**
 * Smoke tests for the Task chime browser half.
 *
 * Runs the real client.js in Node with a stubbed module loader, a stubbed
 * Cordis context (status table + session list + effect), and a stubbed
 * AudioContext that records every scheduled tone. The plugin renders no UI,
 * so no React, locale, or slot stub is needed.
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
  return {
    ctx: {
      effect(fn) {
        const dispose = fn()
        effectDisposers.push(dispose)
        return dispose
      },
      sessions: { list: { getSnapshot: () => ({ byId }) } },
      uiSession: { sessionStatus: statusTable },
    },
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

/** Instantiate the registered factory; the browser half requires no modules. */
function loadPlugin() {
  assert.ok(loadedModule, 'client.js registers a module')
  return loadedModule.factory((name) => {
    throw new Error('the browser half requires no module: ' + name)
  })
}

test('module registers and activates without pulling any module or UI service', async () => {
  resetEngine()
  await import('../client.js')
  const plugin = loadPlugin()
  assert.equal(loadedModule.id, '@local/task-chime')
  assert.deepEqual(plugin.inject, ['uiSession', 'uiSession:sessionStatus', 'sessions'])
  assert.equal(typeof plugin.apply, 'function')
})

test('a finished runner plays the completion chime after the debounce', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadPlugin().apply(ctx, makeConfig())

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
  loadPlugin().apply(ctx, makeConfig())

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
  loadPlugin().apply(ctx, makeConfig())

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
  loadPlugin().apply(ctx, makeConfig())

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

test('the attentionChime toggle mutes only the attention chime', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadPlugin().apply(ctx, makeConfig({ attentionChime: false, volume: 0.5 }))

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'question' } }]])
  assert.equal(attentionTones().length, 0, 'attention chime muted')
  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined }]])
  await sleep(750)
  assert.equal(completionTones().length, 2, 'completion chime still plays')
})

test('the completionChime toggle mutes only the completion chime', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadPlugin().apply(ctx, makeConfig({ completionChime: false, volume: 0.5 }))

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined }]])
  await sleep(750)
  assert.equal(completionTones().length, 0, 'completion chime muted')
  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'plan-review' } }]])
  assert.equal(attentionTones().length, 3, 'attention chime still plays')
})

test('zero volume mutes both chimes', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadPlugin().apply(ctx, makeConfig({ volume: 0 }))

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'approval' } }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: false, pendingInteraction: undefined }]])
  await sleep(750)
  assert.equal(playedTones.length, 0, 'both chimes muted')
})

test('a suspended AudioContext parks the sound until the next gesture', async () => {
  resetEngine()
  audioState = 'suspended'
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const { ctx } = makeContext(statusTable, byId)
  loadPlugin().apply(ctx, makeConfig())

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
  loadPlugin().apply(harness.ctx, makeConfig())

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

test('disposal removes a pending autoplay-unlock listener', async () => {
  resetEngine()
  audioState = 'suspended'
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const harness = makeContext(statusTable, byId)
  loadPlugin().apply(harness.ctx, makeConfig())

  statusTable.publish([['s1', { running: true, pendingInteraction: undefined }]])
  statusTable.publish([['s1', { running: true, pendingInteraction: { kind: 'question' } }]])
  assert.equal((windowListeners.get('pointerdown') ?? []).length, 1, 'unlock listener parked')
  harness.disposeAll()
  assert.equal((windowListeners.get('pointerdown') ?? []).length, 0, 'unlock listener removed')
  assert.equal((windowListeners.get('keydown') ?? []).length, 0, 'unlock listener removed')
  fireWindowEvent('pointerdown')
  await sleep(30)
  assert.equal(resumeCount, 0, 'no resume attempt after disposal')
  assert.equal(attentionTones().length, 0, 'no parked sound after disposal')
})

test('every ctx service read during the lifecycle is declared in inject', async () => {
  resetEngine()
  const statusTable = new FakeStatusTable()
  const byId = { s1: { id: 's1', parentId: undefined, origin: 'root' } }
  const harness = makeContext(statusTable, byId)
  const plugin = loadPlugin()
  const accessed = new Set()
  const auditedCtx = new Proxy(harness.ctx, {
    get(target, prop, receiver) {
      if (typeof prop === 'string') accessed.add(prop)
      return Reflect.get(target, prop, receiver)
    },
  })
  plugin.apply(auditedCtx, makeConfig())
  /* Service names Cordis resolves through the context proxy. */
  const serviceReads = [...accessed].filter(name => ['uiSession', 'sessions', 'locale', 'slots'].includes(name))
  assert.deepEqual(serviceReads.sort(), ['sessions', 'uiSession'])
  for (const name of serviceReads) {
    assert.ok(plugin.inject.includes(name), `ctx.${name} is read but not declared in inject`)
  }
  assert.equal(plugin.inject.includes('slots'), false, 'the sound-only half registers no slot')
  assert.equal(plugin.inject.includes('locale'), false, 'the sound-only half renders no localized text')
})
