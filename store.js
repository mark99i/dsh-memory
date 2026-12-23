import { randomBytes } from 'node:crypto'
import {
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

export const ACTIVE_MEMORY_FILE = '.active.md'

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/

export class MemoryError extends Error {
  /** @param {string} message - model-facing explanation. */
  constructor(message, options) {
    super(message, options)
    this.name = 'MemoryError'
  }
}

/** Split Markdown text into lines; an empty document has zero lines. */
export function splitLines(text) {
  return text === '' ? [] : text.split('\n')
}

/** Validate a memory entry name and append `.md` when the extension is missing. */
export function normalizeEntryName(name, field = 'name') {
  if (typeof name !== 'string') throw new MemoryError(`"${field}" must be a string memory entry file name`)
  if (name.length === 0 || name.trim() === '') {
    throw new MemoryError(`"${field}" must be a non-empty memory entry file name`)
  }
  const fileName = name.endsWith('.md') ? name : `${name}.md`
  if (fileName === ACTIVE_MEMORY_FILE || name === '.active') {
    throw new MemoryError(`"${field}" uses the reserved active memory name ".active"; choose another memory entry name`)
  }
  if (fileName.startsWith('.')) {
    throw new MemoryError(`invalid memory entry name for "${field}": a memory entry name must not start with "."; choose another name`)
  }
  if (fileName.includes('/') || fileName.includes('\\')) {
    throw new MemoryError(`invalid memory entry name for "${field}": a memory entry name must not contain "/" or "\\"; choose a flat memory entry name`)
  }
  if (CONTROL_CHARACTERS.test(fileName)) {
    throw new MemoryError(`invalid memory entry name for "${field}": a memory entry name must not contain control characters; choose another name`)
  }
  return fileName
}

/** Return the trimmed range string, or undefined when the option is omitted. */
export function normalizeReplaceLines(replaceLines) {
  if (replaceLines === undefined || replaceLines === null) return undefined
  if (typeof replaceLines !== 'string') {
    throw new MemoryError('"replaceLines" must be a string: "N" or "N-M" (1-based, inclusive line numbers)')
  }
  return replaceLines.trim()
}

/** Validate and trim a non-empty literal search query. */
export function normalizeSearchQuery(query) {
  if (typeof query !== 'string' || query.trim() === '') {
    throw new MemoryError('"query" must be a non-empty string')
  }
  return query.trim()
}

/** Parse and validate `N` or `N-M` against the current line count. */
export function parseReplaceLines(replaceLines, totalLines) {
  const raw = normalizeReplaceLines(replaceLines)
  if (raw === undefined) return undefined
  const match = /^(\d+)(?:-(\d+))?$/.exec(raw)
  const count = `${totalLines} line${totalLines === 1 ? '' : 's'}`
  if (match === null) {
    throw new MemoryError(`"replaceLines" must be "N" or "N-M" (1-based, inclusive line numbers); the current content has ${count}`)
  }
  const from = Number(match[1])
  const to = match[2] === undefined ? from : Number(match[2])
  if (from < 1 || to < from) {
    throw new MemoryError(`"replaceLines" must be "N" or "N-M" with N >= 1 and M >= N; the current content has ${count}`)
  }
  if (to > totalLines) {
    throw new MemoryError(`cannot replace lines ${from}-${to}: the current content has ${count}; read the current lines and adjust the range`)
  }
  return { from, to }
}

/** Replace all content or one 1-based inclusive line range and report the line shift. */
export function applyReplaceLines(oldText, content, replaceLines) {
  if (typeof oldText !== 'string') throw new MemoryError('the current content must be a string')
  if (typeof content !== 'string') throw new MemoryError('"content" is required and must be a string')
  const range = normalizeReplaceLines(replaceLines)
  if (range === undefined) return { text: content, linesReplaced: null }
  const oldLines = splitLines(oldText)
  const { from, to } = parseReplaceLines(range, oldLines.length)
  const replacement = splitLines(content)
  const next = [...oldLines.slice(0, from - 1), ...replacement, ...oldLines.slice(to)]
  return {
    text: next.join('\n'),
    linesReplaced: {
      from,
      to,
      withLines: replacement.length,
      delta: next.length - oldLines.length,
      totalLines: next.length,
    },
  }
}

/** Validate the optional append boolean. */
export function normalizeAppend(append) {
  if (append === undefined || append === null) return false
  if (typeof append !== 'boolean') {
    throw new MemoryError('"append" must be a boolean')
  }
  return append
}

/** Append content, inserting a newline first when the current text does not end with one. */
export function appendText(oldText, content) {
  if (typeof oldText !== 'string') throw new MemoryError('the current content must be a string')
  const text = requireContent(content)
  if (text === '') {
    throw new MemoryError('"content" must not be empty when "append" is true')
  }
  const newlineInserted = oldText !== '' && !oldText.endsWith('\n')
  const next = oldText + (newlineInserted ? '\n' : '') + text
  return {
    text: next,
    linesReplaced: null,
    appended: {
      lines: splitLines(text).length,
      newlineInserted,
      totalLines: splitLines(next).length,
    },
  }
}

/** Read a 1-based line range with an explicit truncation flag. */
export function readLineRange(text, offset = 1, limit = 2000) {
  const startOffset = positiveInteger(offset, 'offset', 1)
  const maxLines = positiveInteger(limit, 'limit', 2000)
  const all = splitLines(text)
  const start = Math.min(startOffset, all.length + 1)
  const slice = all.slice(start - 1, start - 1 + maxLines)
  return {
    offset: start,
    totalLines: all.length,
    truncated: start - 1 + slice.length < all.length,
    lines: slice.map((line, index) => ({ number: start + index, text: line })),
  }
}

/** Validate a positive integer option, applying its default when omitted. */
function positiveInteger(value, field, fallback) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 1) {
    throw new MemoryError(`"${field}" must be a positive integer`)
  }
  return value
}

/** Require string content, allowing an empty string. */
function requireContent(content) {
  if (typeof content !== 'string') {
    throw new MemoryError('"content" is required and must be a string (it may be empty)')
  }
  return content
}

class Mutex {
  #tail = Promise.resolve()

  /** Run `task` after every previously queued store mutation. */
  runExclusive(task) {
    const run = this.#tail.then(task)
    this.#tail = run.then(() => undefined, () => undefined)
    return run
  }
}

export class MemoryStore {
  #workspace
  #dir
  #activeFile
  #mutex = new Mutex()

  /** @param {string} workspace - absolute workspace directory that owns `.memory/`. */
  constructor(workspace) {
    if (typeof workspace !== 'string' || workspace.trim() === '') {
      throw new MemoryError('workspace must be a non-empty directory path')
    }
    this.#workspace = path.resolve(workspace)
    this.#dir = path.join(this.#workspace, '.memory')
    this.#activeFile = path.join(this.#dir, ACTIVE_MEMORY_FILE)
  }

  get workspace() {
    return this.#workspace
  }

  /** Absolute hidden directory that holds active memory and memory entries. */
  get directory() {
    return this.#dir
  }

  /** List memory entry summaries sorted by file name, without content. */
  listEntries() {
    return this.#entryFiles().map(({ name, file }) => ({
      name,
      modified: this.#modifiedOf(file, name),
    }))
  }

  /** List canonical memory entry file names sorted by name. */
  listEntryNames() {
    return this.#entryFiles().map(({ name }) => name)
  }

  /** Find literal, case-insensitive matches in memory entry lines, grouped by entry. */
  searchEntries(query, limit) {
    const needle = normalizeSearchQuery(query)
    const max = positiveInteger(limit, 'limit', 20)
    const lower = needle.toLowerCase()
    let totalMatches = 0
    const entries = []
    for (const { name, file } of this.#entryFiles()) {
      const matches = []
      const lines = splitLines(this.#readText(file, name))
      for (let index = 0; index < lines.length; index += 1) {
        if (!lines[index].toLowerCase().includes(lower)) continue
        totalMatches += 1
        if (totalMatches <= max) matches.push({ line: index + 1, text: lines[index] })
      }
      if (matches.length > 0) {
        entries.push({ name, modified: this.#modifiedOf(file, name), matches })
      }
    }
    return { query: needle, limit: max, totalMatches, truncated: totalMatches > max, entries }
  }

  /** Read one memory entry; a missing entry is an error. */
  readEntry(name, offset = 1, limit = 2000) {
    const fileName = normalizeEntryName(name, 'name')
    const file = this.#resolveEntry(fileName, 'name')
    const { exists } = this.#inspect(file, fileName)
    if (!exists) {
      throw new MemoryError(`memory entry "${fileName}" does not exist; call memory_list to see available memory entries`)
    }
    const text = this.#readText(file, fileName)
    const range = readLineRange(text, offset, limit)
    return {
      name: fileName,
      modified: this.#modifiedOf(file, fileName),
      ...range,
    }
  }

  /** Create, update, append to, or rename one memory entry; the operation is serialized and atomic. */
  async writeEntry(name, content, replaceLines, newName, append) {
    const fileName = normalizeEntryName(name, 'name')
    const targetFileName = newName === undefined || newName === null
      ? undefined
      : normalizeEntryName(newName, 'new_name')
    const text = requireContent(content)
    const rangeRaw = normalizeReplaceLines(replaceLines)
    const shouldAppend = normalizeAppend(append)
    if (shouldAppend && targetFileName !== undefined) {
      throw new MemoryError('"append" and "new_name" cannot be combined; append and rename in separate calls')
    }
    if (shouldAppend && rangeRaw !== undefined) {
      throw new MemoryError('"append" and "replaceLines" cannot be combined; choose one mode')
    }
    if (shouldAppend && text === '') {
      throw new MemoryError('"content" must not be empty when "append" is true')
    }
    return this.#mutex.runExclusive(() => {
      const file = this.#resolveEntry(fileName, 'name')
      const { exists } = this.#inspect(file, fileName)
      if (!exists) {
        if (rangeRaw !== undefined || targetFileName !== undefined) {
          const fields = []
          if (rangeRaw !== undefined) fields.push('replaceLines')
          if (targetFileName !== undefined) fields.push('new_name')
          const verb = fields.length > 1 ? 'require' : 'requires'
          const omit = fields.length > 1 ? 'omit both' : 'omit it'
          throw new MemoryError(`memory entry "${fileName}" does not exist: ${fields.join(' and ')} ${verb} an existing memory entry; ${omit} to create it`)
        }
        this.#atomicWrite(file, text, fileName)
        return { created: true, name: fileName, modified: this.#modifiedOf(file, fileName) }
      }
      const next = shouldAppend
        ? appendText(this.#readText(file, fileName), text)
        : rangeRaw === undefined
          ? { text, linesReplaced: null }
          : applyReplaceLines(this.#readText(file, fileName), text, rangeRaw)
      let target = file
      let targetName = fileName
      if (targetFileName !== undefined) {
        target = this.#resolveEntry(targetFileName, 'new_name')
        targetName = path.basename(target)
        if (target !== file && this.#lstat(target) !== undefined) {
          throw new MemoryError(`memory entry "${targetName}" already exists: choose another name for the rename`)
        }
      }
      this.#atomicWrite(target, next.text, targetName)
      if (target !== file) {
        try {
          unlinkSync(file)
        } catch (error) {
          try {
            unlinkSync(target)
          } catch {
            // The original memory entry still exists; a failed rollback leaves a harmless extra copy.
          }
          throw new MemoryError(`failed to rename "${fileName}" to "${targetName}": ${error.message}`, { cause: error })
        }
      }
      return {
        created: false,
        name: targetName,
        modified: this.#modifiedOf(target, targetName),
        ...(next.linesReplaced === null ? {} : { linesReplaced: next.linesReplaced }),
        ...(next.appended === undefined ? {} : { appended: next.appended }),
      }
    })
  }

  /** Delete one memory entry; a missing entry is an error. */
  async deleteEntry(name) {
    const fileName = normalizeEntryName(name, 'name')
    return this.#mutex.runExclusive(() => {
      const file = this.#resolveEntry(fileName, 'name')
      const { exists } = this.#inspect(file, fileName)
      if (!exists) {
        throw new MemoryError(`memory entry "${fileName}" does not exist; call memory_list to see available memory entries`)
      }
      try {
        unlinkSync(file)
      } catch (error) {
        throw new MemoryError(`failed to delete "${fileName}": ${error.message}`, { cause: error })
      }
      return { deleted: fileName }
    })
  }

  /** Read the active memory text; a missing file is an empty string. */
  readActiveMemoryText() {
    const { exists } = this.#inspect(this.#activeFile, ACTIVE_MEMORY_FILE)
    return exists ? this.#readText(this.#activeFile, ACTIVE_MEMORY_FILE) : ''
  }

  /** Read the active memory as a line range; a missing file is not an error. */
  readActiveMemory(offset = 1, limit = 2000) {
    const { exists } = this.#inspect(this.#activeFile, ACTIVE_MEMORY_FILE)
    const text = exists ? this.#readText(this.#activeFile, ACTIVE_MEMORY_FILE) : ''
    const range = readLineRange(text, offset, limit)
    return {
      exists,
      ...(exists ? { modified: this.#modifiedOf(this.#activeFile, ACTIVE_MEMORY_FILE) } : {}),
      ...range,
    }
  }

  /** Create or update active memory; `replaceLines` requires an existing file. */
  async editActiveMemory(content, replaceLines, append) {
    const text = requireContent(content)
    const rangeRaw = normalizeReplaceLines(replaceLines)
    const shouldAppend = normalizeAppend(append)
    if (shouldAppend && rangeRaw !== undefined) {
      throw new MemoryError('"append" and "replaceLines" cannot be combined; choose one mode')
    }
    if (shouldAppend && text === '') {
      throw new MemoryError('"content" must not be empty when "append" is true')
    }
    return this.#mutex.runExclusive(() => {
      const { exists } = this.#inspect(this.#activeFile, ACTIVE_MEMORY_FILE)
      if (!exists) {
        if (rangeRaw !== undefined) {
          throw new MemoryError('active memory does not exist: omit replaceLines to create it')
        }
        this.#atomicWrite(this.#activeFile, text, ACTIVE_MEMORY_FILE)
        return { created: true, modified: this.#modifiedOf(this.#activeFile, ACTIVE_MEMORY_FILE) }
      }
      if (shouldAppend) {
        const next = appendText(this.#readText(this.#activeFile, ACTIVE_MEMORY_FILE), text)
        this.#atomicWrite(this.#activeFile, next.text, ACTIVE_MEMORY_FILE)
        return {
          created: false,
          modified: this.#modifiedOf(this.#activeFile, ACTIVE_MEMORY_FILE),
          appended: next.appended,
        }
      }
      const next = rangeRaw === undefined
        ? { text, linesReplaced: null }
        : applyReplaceLines(this.#readText(this.#activeFile, ACTIVE_MEMORY_FILE), text, rangeRaw)
      this.#atomicWrite(this.#activeFile, next.text, ACTIVE_MEMORY_FILE)
      return {
        created: false,
        modified: this.#modifiedOf(this.#activeFile, ACTIVE_MEMORY_FILE),
        ...(next.linesReplaced === null ? {} : { linesReplaced: next.linesReplaced }),
      }
    })
  }

  /** Resolve a normalized memory entry file name and assert that it stays a direct child of `.memory/`. */
  #resolveEntry(fileName, field) {
    const normalized = normalizeEntryName(fileName, field)
    const resolved = path.resolve(this.#dir, normalized)
    if (path.dirname(resolved) !== this.#dir) {
      throw new MemoryError(`"${field}" resolves outside the memory directory; choose a plain memory entry file name`)
    }
    return resolved
  }

  /** List regular visible Markdown memory entry files sorted by name. */
  #entryFiles() {
    this.#assertMemoryDirectory()
    let dirents
    try {
      dirents = readdirSync(this.#dir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw new MemoryError(`failed to list the memory directory: ${error.message}`, { cause: error })
    }
    return dirents
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && !entry.name.startsWith('.'))
      .map((entry) => ({ name: entry.name, file: path.join(this.#dir, entry.name) }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /** lstat a path, mapping a missing path to undefined. */
  #lstat(file) {
    try {
      return lstatSync(file)
    } catch (error) {
      if (error?.code === 'ENOENT') return undefined
      throw new MemoryError(`failed to access "${path.basename(file)}": ${error.message}`, { cause: error })
    }
  }

  /** Return whether a path exists and is a regular file, rejecting other node types. */
  #inspect(file, displayName) {
    this.#assertMemoryDirectory()
    const stat = this.#lstat(file)
    if (stat === undefined) return { exists: false }
    if (!stat.isFile()) {
      throw new MemoryError(`"${displayName}" is not a regular file in the memory directory; remove the non-file entry at that path`)
    }
    return { exists: true }
  }

  /** Read UTF-8 text and wrap filesystem failures in a model-facing error. */
  #readText(file, displayName) {
    try {
      return readFileSync(file, 'utf8')
    } catch (error) {
      throw new MemoryError(`failed to read "${displayName}": ${error.message}`, { cause: error })
    }
  }

  /** Return the file's modification time as an ISO 8601 string. */
  #modifiedOf(file, displayName) {
    try {
      return statSync(file).mtime.toISOString()
    } catch (error) {
      throw new MemoryError(`failed to read the modification time of "${displayName}": ${error.message}`, { cause: error })
    }
  }

  /** Create the hidden memory directory when the first write needs it. */
  #ensureDirectory() {
    this.#assertMemoryDirectory()
    try {
      mkdirSync(this.#dir, { recursive: true })
    } catch (error) {
      throw new MemoryError(`failed to create the memory directory: ${error.message}`, { cause: error })
    }
  }

  /** Require `.memory` to be a real directory when it exists; a symlink or file cannot redirect memory. */
  #assertMemoryDirectory() {
    let stat
    try {
      stat = lstatSync(this.#dir)
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw new MemoryError(`failed to access the memory directory: ${error.message}`, { cause: error })
    }
    if (!stat.isDirectory()) {
      throw new MemoryError('the memory directory path is not a real directory; remove the non-directory entry at that path')
    }
  }

  /** Write through a same-directory temporary file, fsync, and rename into place. */
  #atomicWrite(file, text, displayName) {
    this.#ensureDirectory()
    const temp = path.join(
      this.#dir,
      `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
    )
    let fd
    try {
      fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o666)
      writeFileSync(fd, text, 'utf8')
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      renameSync(temp, file)
    } catch (error) {
      if (fd !== undefined) {
        try {
          closeSync(fd)
        } catch {
          // The descriptor is already unusable; the temporary file is removed below.
        }
      }
      try {
        unlinkSync(temp)
      } catch {
        // The temporary file may not exist when creation failed.
      }
      throw new MemoryError(`failed to write "${displayName}": ${error.message}`, { cause: error })
    }
  }
}
