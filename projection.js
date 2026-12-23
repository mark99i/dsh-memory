/**
 * Pure projection unit for the memory tool toggle: folds stock session events
 * into the per-session selection pin (no new event types).
 * @module dsh-memory/projection
 */

import { z } from 'zod'

/** The `/` command name this plugin registers. */
export const COMMAND_NAME = 'memory'

/**
 * Parse one raw command input; keywords match case-insensitively.
 * @returns {{ kind: 'status' }} | {{ kind: 'toggle' }} |
 * {{ kind: 'set', value: boolean }} | {{ kind: 'invalid', argument: string }}
 */
export function parseCommandInput(rawInput) {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (trimmed === '') return { kind: 'status' }
  const lower = trimmed.toLowerCase()
  if (lower === 'on') return { kind: 'set', value: true }
  if (lower === 'off') return { kind: 'set', value: false }
  if (lower === 'toggle') return { kind: 'toggle' }
  return { kind: 'invalid', argument: trimmed }
}

/** One effective-value change caused by an explicit `/memory` invocation. */
const flipSchema = z.object({
  from: z.boolean().nullable(),
  to: z.boolean(),
  commandId: z.string().min(1),
}).strict()

const stateSchema = z.object({
  sessionId: z.string().min(1),
  inheritedEventCount: z.number().int().nonnegative(),
  selection: z.boolean().optional(),
  flip: flipSchema.optional(),
}).strict()

const viewSchema = z.object({
  enabled: z.boolean(),
  pinned: z.boolean(),
}).strict()

/**
 * Build the event fold for one host instance.
 * @param {() => boolean} defaultEnabled - the unpinned default value.
 * @returns the pure, synchronous `apply(state, event)` fold.
 */
export function createMemoryToggleFold(defaultEnabled = () => true) {
  return function applyMemoryToggleEvent(state, event) {
    if (event.type !== 'command/run') return state
    // A forked-in prefix belongs to the parent chat; the fork starts unpinned.
    if (typeof event.seq === 'number' && event.seq < state.inheritedEventCount) return state
    const data = event.data
    if (data?.name !== COMMAND_NAME) return state
    const parsed = parseCommandInput(typeof data.args === 'string' ? data.args : '')
    if (parsed.kind === 'status' || parsed.kind === 'invalid') return state
    const next = parsed.kind === 'toggle'
      ? !(state.selection ?? defaultEnabled())
      : parsed.value
    if (state.selection === next) return state
    const commandId = typeof data?.commandId === 'string' && data.commandId !== ''
      ? data.commandId
      : undefined
    const flip = commandId !== undefined
      ? { from: state.selection ?? null, to: next, commandId }
      : state.flip
    return { ...state, selection: next, ...(flip === undefined ? {} : { flip }) }
  }
}

/**
 * Build the projection definition for the host plugin.
 * @param {object} host - live configuration callbacks: `defaultEnabled`.
 * @returns the projection definition to pass to `ctx.sessionProjections.register`.
 */
export function createMemoryToggleProjection(host) {
  const apply = createMemoryToggleFold(host.defaultEnabled)
  /** Single-slot view cache: the drive compares views with `Object.is`. */
  let cachedKey = ''
  let cachedView = undefined
  return {
    key: 'memoryTools',
    stateVersion: 1,
    stateSchema,
    init(header, inheritedEventCount = 0) {
      return { sessionId: header.id, inheritedEventCount }
    },
    apply,
    wire: {
      viewSchema,
      // Session-list summaries do not need this value; opened sessions keep it.
      summary: false,
      view(state) {
        const enabled = state.selection ?? host.defaultEnabled()
        const key = JSON.stringify([state.selection ?? null, enabled])
        if (key !== cachedKey || cachedView === undefined) {
          cachedView = { enabled, pinned: state.selection !== undefined }
          cachedKey = key
        }
        return cachedView
      },
    },
  }
}
