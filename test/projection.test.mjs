import assert from 'node:assert/strict'
import test from 'node:test'
import {
  COMMAND_NAME,
  createMemoryToggleFold,
  createMemoryToggleProjection,
  parseCommandInput,
} from '../projection.js'

test('memory command parsing and the toggle fold are pure and per-session', () => {
  assert.equal(COMMAND_NAME, 'memory')
  assert.deepEqual(parseCommandInput(''), { kind: 'status' })
  assert.deepEqual(parseCommandInput('   '), { kind: 'status' })
  assert.deepEqual(parseCommandInput(' on '), { kind: 'set', value: true })
  assert.deepEqual(parseCommandInput('OFF'), { kind: 'set', value: false })
  assert.deepEqual(parseCommandInput('Toggle'), { kind: 'toggle' })
  assert.deepEqual(parseCommandInput('maybe'), { kind: 'invalid', argument: 'maybe' })

  const apply = createMemoryToggleFold(() => true)
  const base = { sessionId: 's1', inheritedEventCount: 0 }
  assert.equal(apply(base, { type: 'model/selection' }), base)
  assert.equal(apply(base, { type: 'command/run', seq: 1, data: { name: 'notes', args: 'off', commandId: 'c0' } }), base)
  assert.equal(apply(base, { type: 'command/run', seq: 1, data: { name: 'memory', args: 'status', commandId: 'c1' } }), base)

  const off = apply(base, { type: 'command/run', seq: 1, data: { name: 'memory', args: ' off ', commandId: 'c2' } })
  assert.deepEqual(off, {
    sessionId: 's1',
    inheritedEventCount: 0,
    selection: false,
    flip: { from: null, to: false, commandId: 'c2' },
  })
  assert.equal(apply(off, { type: 'command/run', seq: 2, data: { name: 'memory', args: 'off', commandId: 'c3' } }), off)

  const on = apply(off, { type: 'command/run', seq: 3, data: { name: 'memory', args: 'on', commandId: 'c4' } })
  assert.equal(on.selection, true)
  assert.deepEqual(on.flip, { from: false, to: true, commandId: 'c4' })
  const toggled = apply(on, { type: 'command/run', seq: 4, data: { name: 'memory', args: 'toggle', commandId: 'c5' } })
  assert.equal(toggled.selection, false)

  const forked = { ...base, inheritedEventCount: 5 }
  assert.equal(apply(forked, { type: 'command/run', seq: 4, data: { name: 'memory', args: 'off', commandId: 'c6' } }), forked)
})

test('memory toggle projection defaults on and keeps cached views stable', () => {
  let defaultEnabled = true
  const projection = createMemoryToggleProjection({ defaultEnabled: () => defaultEnabled })
  assert.equal(projection.key, 'memoryTools')
  assert.equal(projection.wire.summary, false)

  const state = projection.init({ id: 's1' })
  const initial = projection.wire.view(state)
  assert.deepEqual(initial, { enabled: true, pinned: false })
  assert.equal(projection.wire.view(state), initial)

  const off = projection.apply(state, { type: 'command/run', seq: 1, data: { name: 'memory', args: 'off', commandId: 'c1' } })
  const offView = projection.wire.view(off)
  assert.deepEqual(offView, { enabled: false, pinned: true })
  assert.equal(projection.wire.view(off), offView)

  defaultEnabled = false
  assert.deepEqual(projection.wire.view(state), { enabled: false, pinned: false })
})
