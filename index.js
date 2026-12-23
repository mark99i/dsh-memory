import path from 'node:path'
import z from '@deepseek-ai/schemastery'
import {
  COMMAND_NAME,
  createMemoryToggleProjection,
  parseCommandInput,
} from './projection.js'
import {
  ACTIVE_CONTEXT_NAME,
  ACTIVE_CONTEXT_ORDER,
  INDEX_CONTEXT_NAME,
  INDEX_CONTEXT_ORDER,
  MemoryContext,
} from './context.js'
import { MemoryError, MemoryStore } from './store.js'
import { MEMORY_TOOL_NAMES, MemoryTools } from './tools.js'

export {
  ACTIVE_CONTEXT_NAME,
  ACTIVE_CONTEXT_ORDER,
  COMMAND_NAME,
  INDEX_CONTEXT_NAME,
  INDEX_CONTEXT_ORDER,
  MemoryContext,
  MemoryError,
  MemoryStore,
  MemoryTools,
  MEMORY_TOOL_NAMES,
}

export const inject = [
  'tools',
  'systemPrompt',
  'workingDirectory',
  'agents',
  'sessionProjections',
  'subagents',
]

/** Plugin configuration. */
export const Config = z.object({
  defaultEnabled: z.boolean().default(true).description('Whether memory tools and runtime-context blocks are available in sessions without an explicit /memory on|off pin. Default true.'),
})

/** Localized /memory command result text by primary language subtag. */
const COMMAND_TEXT = {
  en: {
    status: (state) => `Memory: ${state}. Use "memory on", "memory off", or "memory toggle".`,
    changed: (state) => `Memory ${state} for this session.`,
    unknownArgument: (argument) => `unknown argument "${argument}": use on, off, or toggle`,
    enabled: 'enabled',
    disabled: 'disabled',
  },
  ru: {
    status: (state) => `Память: ${state}. Используйте "memory on", "memory off" или "memory toggle".`,
    changed: (state) => `Память ${state} для этой сессии.`,
    unknownArgument: (argument) => `неизвестный аргумент "${argument}": используйте on, off или toggle`,
    enabled: 'включена',
    disabled: 'выключена',
  },
}

/** Pick the session carried by an assembly or tool context. */
function sessionOf(context) {
  return context?.session ?? context?.agent?.session
}

/**
 * Mount workspace memory, the seven tools, the per-session switch,
 * and the runtime-context blocks.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {{ defaultEnabled?: boolean }} config - live settings.
 * @returns {Promise<() => void>} plugin unload disposer.
 */
export async function apply(ctx, config = {}) {
  const stores = new Map()
  const restrictionBook = new Map()
  let projectionHandle = undefined
  let disposed = false

  const defaultEnabled = () => config.defaultEnabled !== false

  const storeForWorkspace = (workspace) => {
    const key = path.resolve(workspace)
    let store = stores.get(key)
    if (store === undefined) {
      store = new MemoryStore(key)
      stores.set(key, store)
    }
    return store
  }

  const workspaceOf = (session) => session === undefined
    ? ctx.workingDirectory.defaultDirectory
    : ctx.workingDirectory.get(session)
  const storeForSession = (session) => storeForWorkspace(workspaceOf(session))
  const storeForAgent = (agent) => storeForSession(agent?.session)

  const turnOf = (session) => {
    if (typeof ctx.agents?.turnBoundaryOf !== 'function') return null
    const boundary = ctx.agents.turnBoundaryOf(session)
    if (boundary?.openTurnStartSeq === null || boundary?.openTurnStartSeq === undefined) return null
    return Number.isInteger(boundary.lastTurn) ? boundary.lastTurn : null
  }

  const stateOf = (session) => {
    if (projectionHandle === undefined || session === undefined) return undefined
    try {
      return projectionHandle.stateOf(session)
    } catch {
      return undefined
    }
  }

  const rootOf = (agent) => {
    try {
      return ctx.subagents.rootOf(agent)
    } catch {
      return agent
    }
  }

  /** Effective availability: own pin, else the tree root's pin, else the default. */
  const effectiveEnabledOf = (agent) => {
    if (agent === undefined) return defaultEnabled()
    const own = stateOf(agent.session)?.selection
    if (own !== undefined) return own
    const root = rootOf(agent)
    if (root !== agent) {
      const inherited = stateOf(root.session)?.selection
      if (inherited !== undefined) return inherited
    }
    return defaultEnabled()
  }

  const agentOfSession = (session) => {
    if (session === undefined) return undefined
    try {
      return ctx.agents.list().find((agent) => agent?.session === session
        || (session?.id !== undefined && agent?.session?.id === session.id))
    } catch {
      return undefined
    }
  }

  const effectiveEnabledForSession = (session) => {
    const agent = agentOfSession(session)
    if (agent !== undefined) return effectiveEnabledOf(agent)
    return stateOf(session)?.selection ?? defaultEnabled()
  }

  const memoryContext = new MemoryContext({ storeForSession, turnOf, logger: ctx.logger })
  const memoryTools = new MemoryTools({ storeFor: storeForAgent })

  ctx.effect(() => () => {
    stores.clear()
  }, 'memory: stores')

  ctx.effect(() => memoryTools.register(ctx.tools), 'memory: tools')

  ctx.effect(() => ctx.systemPrompt.context({
    name: ACTIVE_CONTEXT_NAME,
    order: ACTIVE_CONTEXT_ORDER,
    required: true,
    interpolate: false,
    text: (context) => {
      const session = sessionOf(context)
      return session === undefined || !effectiveEnabledForSession(session) ? '' : memoryContext.activeText(session)
    },
  }), 'memory: active runtime context')

  ctx.effect(() => ctx.systemPrompt.context({
    name: INDEX_CONTEXT_NAME,
    order: INDEX_CONTEXT_ORDER,
    required: true,
    interpolate: false,
    text: (context) => {
      const session = sessionOf(context)
      return session === undefined || !effectiveEnabledForSession(session) ? '' : memoryContext.indexText(session)
    },
  }), 'memory: memory index runtime context')

  const unregisterProjection = await ctx.sessionProjections.register(createMemoryToggleProjection({ defaultEnabled }))
  projectionHandle = unregisterProjection

  /** Run a disposer, swallowing a second teardown. */
  const safeDispose = (dispose) => {
    try {
      dispose()
    } catch (error) {
      ctx.logger?.warn?.(`memory: restriction teardown failed: ${String(error)}`)
    }
  }

  /** Names the restriction denies; adapts to the running tool registry API. */
  const memoryDenyNames = () => {
    if (typeof ctx.tools.getAll === 'function') return [...MEMORY_TOOL_NAMES].sort()
    const live = new Set()
    for (const definition of ctx.tools.definitions?.() ?? []) {
      if (typeof definition?.name === 'string' && MEMORY_TOOL_NAMES.includes(definition.name)) {
        live.add(definition.name)
      }
    }
    return [...live].sort()
  }

  /** Reconcile one agent's restriction; idempotent while unchanged. */
  const syncAgentInner = (agent) => {
    let deny
    try {
      deny = !effectiveEnabledOf(agent)
    } catch (error) {
      ctx.logger?.warn?.(`memory: could not compute the memory restriction for agent "${agent?.id}": ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    const entry = restrictionBook.get(agent.id)
    if (!deny) {
      if (entry !== undefined) {
        restrictionBook.delete(agent.id)
        safeDispose(entry.dispose)
      }
      return
    }
    if (entry !== undefined && entry.agent === agent) return
    if (entry !== undefined) safeDispose(entry.dispose)
    try {
      const names = memoryDenyNames()
      if (names.length === 0) return
      const dispose = agent.ctx.tools.restrict({ deny: names })
      restrictionBook.set(agent.id, { dispose, agent })
    } catch (error) {
      restrictionBook.delete(agent.id)
      ctx.logger?.warn?.(`memory: could not restrict memory tools for agent "${agent.id}": ${String(error)}`)
    }
  }

  const syncAllInner = () => {
    const live = new Set()
    for (const agent of ctx.agents.list()) {
      live.add(agent.id)
      syncAgentInner(agent)
    }
    for (const id of [...restrictionBook.keys()]) {
      if (!live.has(id)) {
        const entry = restrictionBook.get(id)
        restrictionBook.delete(id)
        safeDispose(entry.dispose)
      }
    }
  }

  /** Re-entrancy latch: our own restrict()/dispose() emit tools/change synchronously. */
  let reconciling = false
  const reconcile = (operation) => {
    if (disposed || projectionHandle === undefined || reconciling) return
    reconciling = true
    try {
      operation()
    } finally {
      reconciling = false
    }
  }

  const syncAgent = (agent) => reconcile(() => syncAgentInner(agent))
  const syncAll = () => reconcile(() => syncAllInner())

  /** Install the scoped pre-step re-check that heals a rebuilt agent scope. */
  const installPreStepHealing = (agent) => {
    try {
      agent.ctx?.on?.('agent/pre-step', async (payload, next) => {
        const decision = await next()
        if (payload?.agent !== undefined) syncAgent(payload.agent)
        return decision
      })
    } catch {
      // A scope that rejects listeners is disposed or foreign.
    }
  }

  const offAgentCreated = ctx.on('agent/created', (payload) => {
    if (payload?.agent !== undefined) {
      syncAgent(payload.agent)
      installPreStepHealing(payload.agent)
    }
  })
  const offAgentDisposed = ctx.on('agent/disposed', ({ agent }) => {
    const entry = restrictionBook.get(agent?.id)
    if (entry !== undefined) {
      restrictionBook.delete(agent.id)
      safeDispose(entry.dispose)
    }
  })
  const offToolsChange = ctx.on('tools/change', () => { syncAll() })
  const offViewChange = ctx.sessionProjections.onEventChanged((session, changes) => {
    if (!changes.some((change) => change.key === 'memoryTools')) return
    syncAll()
  })

  const commandTextOf = () => {
    try {
      const settings = typeof ctx.get === 'function' ? ctx.get('settings') : undefined
      const preference = typeof settings?.describe === 'function'
        ? settings.describe().find((row) => row?.ns === 'locale')?.value?.preference
        : undefined
      const primary = typeof preference === 'string' ? preference.split('-')[0]?.toLowerCase() : undefined
      if (primary !== undefined && Object.prototype.hasOwnProperty.call(COMMAND_TEXT, primary)) {
        return COMMAND_TEXT[primary]
      }
    } catch {
      // Fall through to English.
    }
    return COMMAND_TEXT.en
  }

  /** The /memory command: the single writer of the durable pin. */
  const commandsFiber = ctx.inject(['commands'], (commandCtx) => {
    const unregisterCommand = commandCtx.commands.register({
      definitionId: 'dsh-memory',
      name: COMMAND_NAME,
      description: 'Control memory tool availability for this session: on, off, toggle, or empty for status',
      input: { hint: '<on|off|toggle>' },
      handler: async ({ agent, commandId, rawInput }) => {
        const text = commandTextOf()
        const parsed = parseCommandInput(rawInput)
        if (parsed.kind === 'status') {
          return {
            kind: 'success',
            text: text.status(effectiveEnabledOf(agent) ? text.enabled : text.disabled),
          }
        }
        if (parsed.kind === 'invalid') {
          return { kind: 'error', text: text.unknownArgument(parsed.argument) }
        }
        const flip = stateOf(agent?.session)?.flip
        const effective = flip !== undefined && flip.commandId === commandId
          ? flip.to
          : effectiveEnabledOf(agent)
        return {
          kind: 'success',
          text: text.changed(effective ? text.enabled : text.disabled),
        }
      },
    })
    return () => {
      unregisterCommand()
    }
  })

  syncAll()
  for (const agent of ctx.agents.list()) installPreStepHealing(agent)

  return async () => {
    disposed = true
    offAgentCreated()
    offAgentDisposed()
    offToolsChange()
    offViewChange()
    for (const entry of restrictionBook.values()) safeDispose(entry.dispose)
    restrictionBook.clear()
    if (commandsFiber !== undefined) await commandsFiber.dispose?.()
    await unregisterProjection.dispose?.()
    stores.clear()
  }
}
