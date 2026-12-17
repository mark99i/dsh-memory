import path from 'node:path'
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
  INDEX_CONTEXT_NAME,
  INDEX_CONTEXT_ORDER,
  MemoryContext,
  MemoryError,
  MemoryStore,
  MemoryTools,
  MEMORY_TOOL_NAMES,
}

export const inject = ['tools', 'systemPrompt', 'workingDirectory', 'agents']

/** Pick the session carried by an assembly or tool context. */
function sessionOf(context) {
  return context?.session ?? context?.agent?.session
}

/** Mount the workspace memory runtime context and six tools. */
export function apply(ctx) {
  const stores = new Map()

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
      return session === undefined ? '' : memoryContext.activeText(session)
    },
  }), 'memory: active runtime context')

  ctx.effect(() => ctx.systemPrompt.context({
    name: INDEX_CONTEXT_NAME,
    order: INDEX_CONTEXT_ORDER,
    required: true,
    interpolate: false,
    text: (context) => {
      const session = sessionOf(context)
      return session === undefined ? '' : memoryContext.indexText(session)
    },
  }), 'memory: memory index runtime context')

}
