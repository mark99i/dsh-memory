import { MemoryError } from './store.js'

export const MEMORY_TOOL_NAMES = Object.freeze([
  'memory_list',
  'memory_search',
  'memory_read',
  'memory_edit',
  'memory_delete',
  'active_memory_read',
  'active_memory_edit',
])

const lineSchema = {
  type: 'object',
  properties: {
    number: { type: 'integer' },
    text: { type: 'string' },
  },
  required: ['number', 'text'],
  additionalProperties: false,
}

const linesSchema = {
  type: 'array',
  items: lineSchema,
}

const linesReplacedSchema = {
  type: 'object',
  properties: {
    from: { type: 'integer' },
    to: { type: 'integer' },
    withLines: { type: 'integer' },
    delta: { type: 'integer' },
    totalLines: { type: 'integer' },
  },
  required: ['from', 'to', 'withLines', 'delta', 'totalLines'],
  additionalProperties: false,
}

const appendedSchema = {
  type: 'object',
  properties: {
    lines: { type: 'integer' },
    newlineInserted: { type: 'boolean' },
    totalLines: { type: 'integer' },
  },
  required: ['lines', 'newlineInserted', 'totalLines'],
  additionalProperties: false,
}

const searchLineSchema = {
  type: 'object',
  properties: {
    line: { type: 'integer' },
    text: { type: 'string' },
  },
  required: ['line', 'text'],
  additionalProperties: false,
}

const searchEntrySchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    modified: { type: 'string' },
    matches: { type: 'array', items: searchLineSchema },
  },
  required: ['name', 'modified', 'matches'],
  additionalProperties: false,
}

const entrySummarySchema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    modified: { type: 'string' },
  },
  required: ['name', 'modified'],
  additionalProperties: false,
}

const MEMORY_ENTRY_NAME_DESCRIPTION = 'Memory entry name; ".md" is appended when missing; must not contain "/", "\\", or control characters and must not start with "." or be ".active".'

/** Build one text content block. */
function text(content) {
  return [{ type: 'text', text: content }]
}

/** Reject non-object or unknown tool arguments against the declared schema. */
function validateArguments(args, allowed) {
  const record = args === undefined ? {} : args
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw new MemoryError('arguments must be a JSON object')
  }
  const unknown = Object.keys(record).filter((key) => !allowed.includes(key))
  if (unknown.length > 0) {
    const allowedText = allowed.length === 0 ? '(none)' : allowed.join(', ')
    throw new MemoryError(`unknown argument${unknown.length === 1 ? '' : 's'} ${unknown.map((key) => `"${key}"`).join(', ')}; allowed arguments: ${allowedText}`)
  }
}

/** Throw when the caller has already cancelled the tool call. */
function throwIfAborted(exec) {
  exec?.signal?.throwIfAborted?.()
}

/** Format a line count with the correct English plural. */
function pluralLines(count) {
  return `${count} line${count === 1 ? '' : 's'}`
}

/** Describe the returned line range for the model. */
function describeRange(rows, offset, totalLines) {
  if (totalLines === 0) return '0 lines'
  const start = Number.isInteger(offset) ? offset : 1
  if (rows.length === 0) return `no lines at offset ${start} (${pluralLines(totalLines)} total)`
  return `lines ${rows[0].number}-${rows[rows.length - 1].number} of ${totalLines}`
}

/** Return the next offset for a truncation hint. */
function nextOffsetOf(rows, offset) {
  const start = Number.isInteger(offset) ? offset : 1
  return rows.length === 0 ? start : rows[rows.length - 1].number + 1
}

/** Render the line-shift suffix for edit results. */
function renderLinesReplaced(replaced, subject) {
  if (replaced === undefined || replaced === null) return ''
  const { from, to, withLines, delta, totalLines } = replaced
  const shift = delta === 0
    ? 'no line-number shift'
    : `later line numbers shift by ${delta > 0 ? `+${delta}` : `${delta}`}`
  return ` (lines ${from}-${to} replaced with ${pluralLines(withLines)}, ${shift}; ${subject} now has ${pluralLines(totalLines)})`
}

/** Render the append suffix for edit results. */
function renderAppended(appended, subject) {
  if (appended === undefined || appended === null) return ''
  const parts = [`${pluralLines(appended.lines)} appended`]
  if (appended.newlineInserted === true) parts.push('newline inserted before content')
  return ` (${parts.join(', ')}; ${subject} now has ${pluralLines(appended.totalLines)})`
}

/** Render a memory search result with matching lines grouped by entry. */
function renderSearch(value) {
  const query = typeof value?.query === 'string' ? value.query : ''
  const entries = Array.isArray(value?.entries) ? value.entries : []
  const total = Number(value?.totalMatches ?? 0)
  if (total === 0) return `memory search ${JSON.stringify(query)}: no matches in memory entries`
  const shown = entries.reduce(
    (count, entry) => count + (Array.isArray(entry.matches) ? entry.matches.length : 0),
    0,
  )
  const header = `memory search ${JSON.stringify(query)}: ${total} matching line${total === 1 ? '' : 's'}${value?.truncated === true ? ` (showing first ${shown})` : ''}`
  const blocks = entries.map((entry) => {
    const matches = Array.isArray(entry.matches) ? entry.matches : []
    const lines = matches.map((match) => `${match.line}: ${match.text}`).join('\n')
    return `${entry.name} (modified ${entry.modified}):\n${lines}`
  })
  const tail = value?.truncated === true ? '\n(truncated; increase limit or narrow the query to see more)' : ''
  return `${header}\n\n${blocks.join('\n\n')}${tail}`
}

/** Render a memory entry read result with numbered lines and a truncation hint. */
function renderEntryRead(value) {
  const rows = Array.isArray(value?.lines) ? value.lines : []
  const total = Number(value?.totalLines ?? 0)
  const modified = typeof value?.modified === 'string' ? `, modified ${value.modified}` : ''
  const head = `memory entry ${value?.name ?? ''}${modified}, ${describeRange(rows, value?.offset, total)}`
  const body = rows.map((line) => `${line.number}: ${line.text}`).join('\n')
  const tail = value?.truncated === true
    ? `\n(truncated; call memory_read with offset ${nextOffsetOf(rows, value?.offset)} for the next lines)`
    : ''
  return body === '' ? head : `${head}\n${body}${tail}`
}

/** Render an active-memory read result. */
function renderActiveMemoryRead(value) {
  if (value?.exists !== true) return 'active memory is empty (no .active.md file)'
  const rows = Array.isArray(value?.lines) ? value.lines : []
  const total = Number(value?.totalLines ?? 0)
  const modified = typeof value?.modified === 'string' ? `, modified ${value.modified}` : ''
  const head = `active memory${modified}, ${describeRange(rows, value?.offset, total)}`
  const body = rows.map((line) => `${line.number}: ${line.text}`).join('\n')
  const tail = value?.truncated === true
    ? `\n(truncated; call active_memory_read with offset ${nextOffsetOf(rows, value?.offset)} for the next lines)`
    : ''
  return body === '' ? head : `${head}\n${body}${tail}`
}

export class MemoryTools {
  #storeFor
  #definitions

  /** @param {{ storeFor: (agent: object | undefined) => object }} options */
  constructor({ storeFor }) {
    if (typeof storeFor !== 'function') throw new TypeError('MemoryTools requires a storeFor(agent) function')
    this.#storeFor = storeFor
    this.#definitions = this.#createDefinitions()
  }

  get definitions() {
    return this.#definitions
  }

  /** Register all seven tools and return one disposer that removes them. */
  register(toolsService) {
    const disposers = []
    try {
      for (const definition of this.#definitions) {
        disposers.push(toolsService.register(definition))
      }
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    return () => {
      for (const dispose of disposers.reverse()) dispose()
    }
  }

  /** Build the seven tool definitions bound to this instance's store resolver. */
  #createDefinitions() {
    return [
      {
        name: 'memory_list',
        description: 'List memory entries: Markdown files, as names with last-modified times, sorted by name. Content is omitted; the list is live during a run. Use memory_read with a name to read a memory entry, and memory_edit to create or change one.',
        parameters: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              type: { type: 'string' },
              files: { type: 'array', items: entrySummarySchema },
            },
            required: ['type', 'files'],
            additionalProperties: false,
          },
          render: (_args, value) => text(JSON.stringify(value)),
        },
        isConcurrencySafe: () => true,
        execute: async (args, exec) => {
          validateArguments(args, [])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return { type: 'memory_list', files: store.listEntries() }
        },
      },
      {
        name: 'memory_search',
        description: 'Search memory entry contents for a literal, case-insensitive substring and return matching lines with entry names and line numbers. Active memory is not searched. The query is trimmed and must be non-empty; results are grouped by entry. limit caps returned matching lines (default 20); truncated is true when more matches exist.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Literal case-insensitive text to find in memory entries; leading and trailing whitespace is trimmed; must be non-empty.' },
            limit: { type: 'integer', description: 'Maximum number of matching lines to return. Defaults to 20.' },
          },
          required: ['query'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              type: { type: 'string' },
              query: { type: 'string' },
              limit: { type: 'integer' },
              totalMatches: { type: 'integer' },
              truncated: { type: 'boolean' },
              entries: { type: 'array', items: searchEntrySchema },
            },
            required: ['type', 'query', 'limit', 'totalMatches', 'truncated', 'entries'],
            additionalProperties: false,
          },
          render: (_args, value) => text(renderSearch(value)),
        },
        isConcurrencySafe: () => true,
        execute: async (args, exec) => {
          validateArguments(args, ['query', 'limit'])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return { type: 'memory_search', ...store.searchEntries(args?.query, args?.limit) }
        },
      },
      {
        name: 'memory_read',
        description: 'Read one memory entry by name: line-numbered Markdown with the entry\'s canonical name, modified time, total line count, and a truncation hint when more lines remain. Use offset and limit to read a line range.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: MEMORY_ENTRY_NAME_DESCRIPTION },
            offset: { type: 'integer', description: '1-based first line to return. Defaults to 1.' },
            limit: { type: 'integer', description: 'Maximum number of lines to return. Defaults to 2000.' },
          },
          required: ['name'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              modified: { type: 'string' },
              offset: { type: 'integer' },
              totalLines: { type: 'integer' },
              truncated: { type: 'boolean' },
              lines: linesSchema,
            },
            required: ['name', 'modified', 'offset', 'totalLines', 'truncated', 'lines'],
            additionalProperties: false,
          },
          render: (_args, value) => text(renderEntryRead(value)),
        },
        isConcurrencySafe: () => true,
        execute: async (args, exec) => {
          validateArguments(args, ['name', 'offset', 'limit'])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return store.readEntry(args?.name, args?.offset, args?.limit)
        },
      },
      {
        name: 'memory_edit',
        description: 'Create or update a memory entry in Markdown. Without replaceLines, append, or new_name: creates the entry when absent, otherwise replaces the whole content. On an existing memory entry, replaceLines replaces exactly the selected lines (it never inserts) and reports the new line count and shift; new_name renames it in the same edit. With append: true, appends content as new lines; if the existing text does not end with a newline, one newline is inserted before content. append: true cannot be combined with replaceLines or new_name. Use when the user shares durable preferences or project facts, and say what you saved. Ask the user before saving sensitive personal data and before overwriting existing content.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: MEMORY_ENTRY_NAME_DESCRIPTION },
            content: { type: 'string', description: 'The full new Markdown content, the replacement for the lines in replaceLines, or the text to append when append is true. Empty without replaceLines or append clears the entry (even when new_name is set); empty with replaceLines deletes those lines; empty with append is rejected.' },
            replaceLines: { type: 'string', description: 'Replace only these 1-based lines: "N" or "N-M" (inclusive). Exactly these lines are replaced by content; lines not repeated in content are removed. Requires an existing memory entry; read it first. Cannot be combined with append: true. A blank string is invalid.' },
            new_name: { type: 'string', description: 'Rename the existing memory entry to this name (".md" is appended when missing). Requires an existing entry. Fails if another entry already uses the name. Cannot be combined with append: true. The name must not contain "/", "\\", or control characters and must not start with "." or be ".active".' },
            append: { type: 'boolean', description: 'Append content as new lines instead of replacing. If the existing text does not end with a newline, one newline is inserted before content. Cannot be combined with replaceLines or new_name. On a missing entry, append creates it. Empty content is rejected.' },
          },
          required: ['name', 'content'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              created: { type: 'boolean' },
              name: { type: 'string' },
              modified: { type: 'string' },
              linesReplaced: linesReplacedSchema,
              appended: appendedSchema,
            },
            required: ['created', 'name', 'modified'],
            additionalProperties: false,
          },
          render: (_args, value) => text(
            `memory entry ${value?.created === true ? 'created' : value?.appended !== undefined ? 'appended' : 'updated'}: ${value?.name ?? ''}${renderAppended(value?.appended, 'the memory entry')}${renderLinesReplaced(value?.linesReplaced, 'the memory entry')}`,
          ),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          validateArguments(args, ['name', 'content', 'replaceLines', 'new_name', 'append'])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return store.writeEntry(args?.name, args?.content, args?.replaceLines, args?.new_name, args?.append)
        },
      },
      {
        name: 'memory_delete',
        description: 'Delete one memory entry by name. Ask the user before deleting existing content.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: MEMORY_ENTRY_NAME_DESCRIPTION },
          },
          required: ['name'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              deleted: { type: 'string' },
            },
            required: ['deleted'],
            additionalProperties: false,
          },
          render: (_args, value) => text(`memory entry deleted: ${value?.deleted ?? ''}`),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          validateArguments(args, ['name'])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return store.deleteEntry(args?.name)
        },
      },
      {
        name: 'active_memory_read',
        description: 'Read active memory as line-numbered Markdown with its existence, modified time, total line count, and a truncation hint when more lines remain. Use offset and limit for a line range. The runtime-context block may be stale until the next run.',
        parameters: {
          type: 'object',
          properties: {
            offset: { type: 'integer', description: '1-based first line to return. Defaults to 1.' },
            limit: { type: 'integer', description: 'Maximum number of lines to return. Defaults to 2000.' },
          },
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              exists: { type: 'boolean' },
              modified: { type: 'string' },
              offset: { type: 'integer' },
              totalLines: { type: 'integer' },
              truncated: { type: 'boolean' },
              lines: linesSchema,
            },
            required: ['exists', 'offset', 'totalLines', 'truncated', 'lines'],
            additionalProperties: false,
          },
          render: (_args, value) => text(renderActiveMemoryRead(value)),
        },
        isConcurrencySafe: () => true,
        execute: async (args, exec) => {
          validateArguments(args, ['offset', 'limit'])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return store.readActiveMemory(args?.offset, args?.limit)
        },
      },
      {
        name: 'active_memory_edit',
        description: 'Create or update active memory. Without replaceLines or append: creates active memory when empty, otherwise replaces the whole text. On existing active memory, replaceLines replaces exactly the selected lines (it never inserts) and reports the new line count and shift. With append: true, appends content as new lines; if the existing text does not end with a newline, one newline is inserted before content. append: true and replaceLines cannot be combined. Active memory is included in runtime context at the start of each run; an edit during this run becomes visible in the next run. Keep it short: stable facts, preferences, and an index of memory entries. Do not add a top-level heading such as "# Active memory": the runtime-context <active_memory> block already labels it. Use when the user shares durable preferences or project facts, and say what you saved. Ask the user before saving sensitive personal data and before overwriting existing content.',
        parameters: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'The full new Markdown text, the replacement for the lines in replaceLines, or the text to append when append is true. Empty without replaceLines or append clears active memory; empty with replaceLines deletes those lines; empty with append is rejected. Do not include a top-level heading such as "# Active memory".' },
            replaceLines: { type: 'string', description: 'Replace only these 1-based lines: "N" or "N-M" (inclusive). Exactly these lines are replaced by content; lines not repeated in content are removed. Requires an existing file; read it first with active_memory_read. Cannot be combined with append: true. A blank string is invalid.' },
            append: { type: 'boolean', description: 'Append content as new lines instead of replacing. If the existing text does not end with a newline, one newline is inserted before content. Cannot be combined with replaceLines. On missing active memory, append creates it. Empty content is rejected.' },
          },
          required: ['content'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              created: { type: 'boolean' },
              modified: { type: 'string' },
              linesReplaced: linesReplacedSchema,
              appended: appendedSchema,
            },
            required: ['created', 'modified'],
            additionalProperties: false,
          },
          render: (_args, value) => text(
            `active memory ${value?.created === true ? 'created' : value?.appended !== undefined ? 'appended' : 'updated'}${renderAppended(value?.appended, 'active memory')}${renderLinesReplaced(value?.linesReplaced, 'active memory')}`,
          ),
        },
        isConcurrencySafe: () => false,
        execute: async (args, exec) => {
          validateArguments(args, ['content', 'replaceLines', 'append'])
          throwIfAborted(exec)
          const store = this.#storeFor(exec?.agent)
          return store.editActiveMemory(args?.content, args?.replaceLines, args?.append)
        },
      },
    ]
  }
}
