import assert from 'node:assert/strict'
import test from 'node:test'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  ACTIVE_MEMORY_FILE,
  MemoryError,
  MemoryStore,
  appendText,
  applyReplaceLines,
  normalizeEntryName,
  parseReplaceLines,
  readLineRange,
  splitLines,
} from '../store.js'
import { makeTempDir, removeTempDir } from './helpers.mjs'

let workspace
let store

test.beforeEach(() => {
  workspace = makeTempDir('dsh-memory-store-')
  store = new MemoryStore(workspace)
})

test.afterEach(() => {
  try {
    chmodSync(path.join(workspace, '.memory'), 0o700)
  } catch {
    // The directory may not exist or already be writable.
  }
  removeTempDir(workspace)
})

function memoryDir() {
  return path.join(workspace, '.memory')
}

function memoryFile(name) {
  return path.join(memoryDir(), name)
}

function writeMemoryFile(name, content) {
  mkdirSync(memoryDir(), { recursive: true })
  writeFileSync(memoryFile(name), content, 'utf8')
}

test('splitLines treats an empty document as zero lines', () => {
  assert.deepEqual(splitLines(''), [])
  assert.deepEqual(splitLines('one'), ['one'])
  assert.deepEqual(splitLines('one\n'), ['one', ''])
  assert.deepEqual(splitLines('one\ntwo'), ['one', 'two'])
})

test('normalizeEntryName appends .md and rejects unsafe names', () => {
  assert.equal(normalizeEntryName('facts'), 'facts.md')
  assert.equal(normalizeEntryName('facts.md'), 'facts.md')
  assert.equal(normalizeEntryName('my.facts'), 'my.facts.md')
  assert.equal(normalizeEntryName('with space'), 'with space.md')
  for (const bad of ['', '   ', '.active', '.active.md', '.hidden', 'dir/entry', 'dir\\entry', 'bad\u0000name', 'bad\nname', 'bad\u0085name', '..']) {
    assert.throws(() => normalizeEntryName(bad), MemoryError, `expected ${JSON.stringify(bad)} to fail`)
  }
  assert.throws(() => normalizeEntryName('', 'new_name'), /"new_name"/)
  assert.throws(() => normalizeEntryName('.active', 'new_name'), /reserved active memory/)
})

test('parseReplaceLines validates the range against the current line count', () => {
  assert.deepEqual(parseReplaceLines('2', 3), { from: 2, to: 2 })
  assert.deepEqual(parseReplaceLines(' 2-3 ', 3), { from: 2, to: 3 })
  assert.throws(() => parseReplaceLines('', 3), /must be "N" or "N-M"/)
  assert.throws(() => parseReplaceLines('   ', 3), /must be "N" or "N-M"/)
  assert.throws(() => parseReplaceLines('0', 3), /current content has 3 lines/)
  assert.throws(() => parseReplaceLines('3-2', 3), /N >= 1 and M >= N/)
  assert.throws(() => parseReplaceLines('4', 3), /current content has 3 lines/)
  assert.throws(() => parseReplaceLines('1-2-3', 3), /must be "N" or "N-M"/)
  assert.throws(() => parseReplaceLines('one', 1), /current content has 1 line/)
  assert.throws(() => parseReplaceLines(2, 3), /must be a string/)
})

test('applyReplaceLines replaces a range and reports the shift', () => {
  assert.deepEqual(applyReplaceLines('a\nb\nc', 'B', '2'), {
    text: 'a\nB\nc',
    linesReplaced: { from: 2, to: 2, withLines: 1, delta: 0, totalLines: 3 },
  })
  assert.deepEqual(applyReplaceLines('a\nb\nc', 'B1\nB2', '2'), {
    text: 'a\nB1\nB2\nc',
    linesReplaced: { from: 2, to: 2, withLines: 2, delta: 1, totalLines: 4 },
  })
  assert.deepEqual(applyReplaceLines('a\nb\nc', '', '2'), {
    text: 'a\nc',
    linesReplaced: { from: 2, to: 2, withLines: 0, delta: -1, totalLines: 2 },
  })
  assert.deepEqual(applyReplaceLines('a\nb\nc', 'x', '2-3'), {
    text: 'a\nx',
    linesReplaced: { from: 2, to: 3, withLines: 1, delta: -1, totalLines: 2 },
  })
  assert.deepEqual(applyReplaceLines('a\nb\nc', 'x', undefined), { text: 'x', linesReplaced: null })
  assert.deepEqual(applyReplaceLines('a\nb\nc', '', null), { text: '', linesReplaced: null })
})

test('appendText inserts a newline only when the existing text lacks one', () => {
  assert.deepEqual(appendText('one', 'two'), {
    text: 'one\ntwo',
    linesReplaced: null,
    appended: { lines: 1, newlineInserted: true, totalLines: 2 },
  })
  assert.deepEqual(appendText('one\n', 'two'), {
    text: 'one\ntwo',
    linesReplaced: null,
    appended: { lines: 1, newlineInserted: false, totalLines: 2 },
  })
  assert.deepEqual(appendText('', 'two'), {
    text: 'two',
    linesReplaced: null,
    appended: { lines: 1, newlineInserted: false, totalLines: 1 },
  })
  assert.deepEqual(appendText('one', 'two\nthree'), {
    text: 'one\ntwo\nthree',
    linesReplaced: null,
    appended: { lines: 2, newlineInserted: true, totalLines: 3 },
  })
  assert.throws(() => appendText('one', ''), /must not be empty/)
})

test('readLineRange clamps the offset and marks truncated ranges', () => {
  assert.deepEqual(readLineRange('a\nb\nc\nd\ne', 2, 2), {
    offset: 2,
    totalLines: 5,
    truncated: true,
    lines: [{ number: 2, text: 'b' }, { number: 3, text: 'c' }],
  })
  assert.deepEqual(readLineRange('a\nb\nc', 5, 10), {
    offset: 4,
    totalLines: 3,
    truncated: false,
    lines: [],
  })
  assert.deepEqual(readLineRange('', 1, 10), {
    offset: 1,
    totalLines: 0,
    truncated: false,
    lines: [],
  })
  assert.throws(() => readLineRange('a', 0, 10), /"offset" must be a positive integer/)
  assert.throws(() => readLineRange('a', 1, 0), /"limit" must be a positive integer/)
})

test('active memory read is empty and read-only when the file is absent', () => {
  assert.equal(store.readActiveMemoryText(), '')
  assert.deepEqual(store.readActiveMemory(), {
    exists: false,
    offset: 1,
    totalLines: 0,
    truncated: false,
    lines: [],
  })
  assert.equal(existsSync(memoryDir()), false)
})

test('active memory edit creates, updates, replaces lines, and clears', async () => {
  const created = await store.editActiveMemory('hello\nworld')
  assert.equal(created.created, true)
  assert.equal('linesReplaced' in created, false)
  assert.equal(new Date(created.modified).toISOString(), created.modified)
  assert.equal(store.readActiveMemoryText(), 'hello\nworld')

  const read = store.readActiveMemory(2, 1)
  assert.equal(read.exists, true)
  assert.equal(read.modified, created.modified)
  assert.equal(read.offset, 2)
  assert.equal(read.totalLines, 2)
  assert.equal(read.truncated, false)
  assert.deepEqual(read.lines, [{ number: 2, text: 'world' }])

  const replaced = await store.editActiveMemory('HELLO', '1')
  assert.equal(replaced.created, false)
  assert.deepEqual(replaced.linesReplaced, { from: 1, to: 1, withLines: 1, delta: 0, totalLines: 2 })
  assert.equal(store.readActiveMemoryText(), 'HELLO\nworld')

  const shifted = await store.editActiveMemory('A\nB\nC', '2')
  assert.deepEqual(shifted.linesReplaced, { from: 2, to: 2, withLines: 3, delta: 2, totalLines: 4 })
  assert.equal(store.readActiveMemoryText(), 'HELLO\nA\nB\nC')

  const cleared = await store.editActiveMemory('')
  assert.equal(cleared.created, false)
  assert.equal(store.readActiveMemoryText(), '')
  const emptyRead = store.readActiveMemory()
  assert.equal(emptyRead.exists, true)
  assert.equal(emptyRead.totalLines, 0)
  assert.deepEqual(emptyRead.lines, [])
})

test('active memory replaceLines requires an existing file and valid range', async () => {
  await assert.rejects(store.editActiveMemory('x', '1'), /active memory does not exist/)
  assert.equal(existsSync(memoryFile(ACTIVE_MEMORY_FILE)), false)

  await store.editActiveMemory('one')
  await assert.rejects(store.editActiveMemory('changed', ''), /must be "N" or "N-M"/)
  assert.equal(store.readActiveMemoryText(), 'one')
  await assert.rejects(store.editActiveMemory('x', '2'), /current content has 1 line/)
  await assert.rejects(store.editActiveMemory('x', 'bad'), /must be "N" or "N-M"/)
  await assert.rejects(store.editActiveMemory(undefined), /"content" is required/)
  await assert.rejects(store.editActiveMemory('x', 2), /"replaceLines" must be a string/)
  assert.equal(store.readActiveMemoryText(), 'one')
})

test('active memory append adds a newline when needed and creates when absent', async () => {
  const created = await store.editActiveMemory('one', undefined, true)
  assert.equal(created.created, true)
  assert.equal('appended' in created, false)
  assert.equal(store.readActiveMemoryText(), 'one')

  const appended = await store.editActiveMemory('two', undefined, true)
  assert.equal(appended.created, false)
  assert.deepEqual(appended.appended, { lines: 1, newlineInserted: true, totalLines: 2 })
  assert.equal(store.readActiveMemoryText(), 'one\ntwo')

  const noNewline = await store.editActiveMemory('three\nfour', undefined, true)
  assert.deepEqual(noNewline.appended, { lines: 2, newlineInserted: true, totalLines: 4 })
  assert.equal(store.readActiveMemoryText(), 'one\ntwo\nthree\nfour')

  await store.editActiveMemory('one\n')
  const afterTrailingNewline = await store.editActiveMemory('two', undefined, true)
  assert.deepEqual(afterTrailingNewline.appended, { lines: 1, newlineInserted: false, totalLines: 2 })
  assert.equal(store.readActiveMemoryText(), 'one\ntwo')

  await store.editActiveMemory('')
  const fromEmpty = await store.editActiveMemory('fresh', undefined, true)
  assert.deepEqual(fromEmpty.appended, { lines: 1, newlineInserted: false, totalLines: 1 })
  assert.equal(store.readActiveMemoryText(), 'fresh')

  await assert.rejects(store.editActiveMemory('x', '1', true), /cannot be combined/)
  await assert.rejects(store.editActiveMemory('', undefined, true), /must not be empty/)
  await assert.rejects(store.editActiveMemory('x', undefined, 'yes'), /"append" must be a boolean/)
  assert.equal(store.readActiveMemoryText(), 'fresh')
})

test('memory entries support create, full update, line replacement, rename, and delete', async () => {
  const created = await store.writeEntry('facts', 'one\ntwo')
  assert.equal(created.created, true)
  assert.equal(created.name, 'facts.md')
  assert.equal('linesReplaced' in created, false)
  assert.equal(new Date(created.modified).toISOString(), created.modified)
  assert.equal(readFileSync(memoryFile('facts.md'), 'utf8'), 'one\ntwo')

  const updated = await store.writeEntry('facts.md', 'three')
  assert.equal(updated.created, false)
  assert.equal(updated.name, 'facts.md')
  assert.equal('linesReplaced' in updated, false)
  assert.equal(readFileSync(memoryFile('facts.md'), 'utf8'), 'three')

  const renamed = await store.writeEntry('facts', 'THREE\nFOUR', '1', 'renamed')
  assert.equal(renamed.created, false)
  assert.equal(renamed.name, 'renamed.md')
  assert.deepEqual(renamed.linesReplaced, { from: 1, to: 1, withLines: 2, delta: 1, totalLines: 2 })
  assert.equal(readFileSync(memoryFile('renamed.md'), 'utf8'), 'THREE\nFOUR')
  assert.equal(existsSync(memoryFile('facts.md')), false)

  const sameName = await store.writeEntry('renamed', 'SAME', undefined, 'renamed.md')
  assert.equal(sameName.created, false)
  assert.equal(sameName.name, 'renamed.md')
  assert.equal(readFileSync(memoryFile('renamed.md'), 'utf8'), 'SAME')

  await store.writeEntry('empty-source', 'keep')
  const emptied = await store.writeEntry('empty-source', '', undefined, 'empty-target')
  assert.equal(emptied.created, false)
  assert.equal(emptied.name, 'empty-target.md')
  assert.equal('linesReplaced' in emptied, false)
  assert.equal(readFileSync(memoryFile('empty-target.md'), 'utf8'), '')
  assert.equal(existsSync(memoryFile('empty-source.md')), false)
  assert.deepEqual(await store.deleteEntry('empty-target'), { deleted: 'empty-target.md' })

  const deleted = await store.deleteEntry('renamed')
  assert.deepEqual(deleted, { deleted: 'renamed.md' })
  assert.equal(existsSync(memoryFile('renamed.md')), false)
})

test('memory entry append adds a newline when needed and can create when absent', async () => {
  const created = await store.writeEntry('facts', 'one', undefined, undefined, true)
  assert.equal(created.created, true)
  assert.equal('appended' in created, false)
  assert.equal(readFileSync(memoryFile('facts.md'), 'utf8'), 'one')

  const appended = await store.writeEntry('facts', 'two', undefined, undefined, true)
  assert.equal(appended.created, false)
  assert.equal(appended.name, 'facts.md')
  assert.equal('linesReplaced' in appended, false)
  assert.deepEqual(appended.appended, { lines: 1, newlineInserted: true, totalLines: 2 })
  assert.equal(readFileSync(memoryFile('facts.md'), 'utf8'), 'one\ntwo')

  await store.writeEntry('trail', 'x\n')
  const trailAppend = await store.writeEntry('trail', 'y', undefined, undefined, true)
  assert.deepEqual(trailAppend.appended, { lines: 1, newlineInserted: false, totalLines: 2 })
  assert.equal(readFileSync(memoryFile('trail.md'), 'utf8'), 'x\ny')

  await assert.rejects(store.writeEntry('facts', 'x', '1', undefined, true), /cannot be combined/)
  await assert.rejects(store.writeEntry('facts', 'x', undefined, 'renamed', true), /cannot be combined/)
  await assert.rejects(store.writeEntry('facts', '', undefined, undefined, true), /must not be empty/)
  await assert.rejects(store.writeEntry('facts', 'x', undefined, undefined, 'yes'), /"append" must be a boolean/)
  assert.equal(readFileSync(memoryFile('facts.md'), 'utf8'), 'one\ntwo')
})

test('memory search finds literal case-insensitive lines and respects limit', async () => {
  await store.writeEntry('facts', 'One\nTwo needle\nthree')
  await store.writeEntry('other', 'needle again\nNEEDLE')
  await store.writeEntry('literal', 'a.b axb [x]')
  await store.editActiveMemory('needle in active memory')

  const all = store.searchEntries('  NeEdLe  ')
  assert.equal(all.query, 'NeEdLe')
  assert.equal(all.limit, 20)
  assert.equal(all.totalMatches, 3)
  assert.equal(all.truncated, false)
  assert.deepEqual(all.entries, [
    { name: 'facts.md', modified: all.entries[0].modified, matches: [{ line: 2, text: 'Two needle' }] },
    {
      name: 'other.md',
      modified: all.entries[1].modified,
      matches: [{ line: 1, text: 'needle again' }, { line: 2, text: 'NEEDLE' }],
    },
  ])
  assert.equal(new Date(all.entries[0].modified).toISOString(), all.entries[0].modified)

  const literal = store.searchEntries('a.b')
  assert.deepEqual(literal.entries, [
    { name: 'literal.md', modified: literal.entries[0].modified, matches: [{ line: 1, text: 'a.b axb [x]' }] },
  ])

  const limited = store.searchEntries('needle', 1)
  assert.equal(limited.totalMatches, 3)
  assert.equal(limited.truncated, true)
  assert.deepEqual(limited.entries, [
    { name: 'facts.md', modified: limited.entries[0].modified, matches: [{ line: 2, text: 'Two needle' }] },
  ])
  assert.deepEqual(store.searchEntries('absent'), {
    query: 'absent',
    limit: 20,
    totalMatches: 0,
    truncated: false,
    entries: [],
  })
  assert.throws(() => store.searchEntries(''), /non-empty string/)
  assert.throws(() => store.searchEntries('   '), /non-empty string/)
  assert.throws(() => store.searchEntries(42), /non-empty string/)
  assert.throws(() => store.searchEntries('needle', 0), /positive integer/)
  assert.throws(() => store.searchEntries('needle', 1.5), /positive integer/)

  const emptyWorkspace = makeTempDir('dsh-memory-search-')
  try {
    const emptyStore = new MemoryStore(emptyWorkspace)
    assert.deepEqual(emptyStore.searchEntries('anything'), {
      query: 'anything',
      limit: 20,
      totalMatches: 0,
      truncated: false,
      entries: [],
    })
    assert.equal(existsSync(path.join(emptyWorkspace, '.memory')), false)
  } finally {
    removeTempDir(emptyWorkspace)
  }
})

test('memory entries reject missing targets, rename conflicts, and bad ranges', async () => {
  assert.throws(() => store.readEntry('missing'), /does not exist/)
  await assert.rejects(store.deleteEntry('missing'), /does not exist/)
  await assert.rejects(store.writeEntry('missing', 'x', '1'), /does not exist/)
  await assert.rejects(store.writeEntry('missing', 'x', undefined, 'target'), /does not exist/)
  await assert.rejects(
    store.writeEntry('missing', 'x', '1', 'target'),
    /replaceLines and new_name require an existing memory entry; omit both to create it/,
  )
  assert.equal(existsSync(memoryFile('missing.md')), false)
  assert.equal(existsSync(memoryFile('target.md')), false)

  await store.writeEntry('first', 'a\nb')
  await store.writeEntry('second', 'other')
  await assert.rejects(store.writeEntry('first', 'x', undefined, 'second'), /already exists/)
  assert.equal(readFileSync(memoryFile('first.md'), 'utf8'), 'a\nb')
  assert.equal(readFileSync(memoryFile('second.md'), 'utf8'), 'other')

  await assert.rejects(store.writeEntry('first', 'x', '3'), /current content has 2 lines/)
  await assert.rejects(store.writeEntry('first', 'changed', ''), /must be "N" or "N-M"/)
  assert.equal(readFileSync(memoryFile('first.md'), 'utf8'), 'a\nb')
  await assert.rejects(store.writeEntry('first', 'x', undefined, '.active'), /reserved active memory/)
  await assert.rejects(store.writeEntry('first', undefined), /"content" is required/)
  assert.equal(readFileSync(memoryFile('first.md'), 'utf8'), 'a\nb')
})

test('memory entries read returns canonical names, line numbers, and truncation', async () => {
  await store.writeEntry('facts', 'a\nb\nc\nd')
  const read = store.readEntry('facts', 2, 2)
  assert.equal(read.name, 'facts.md')
  assert.equal(new Date(read.modified).toISOString(), read.modified)
  assert.equal(read.offset, 2)
  assert.equal(read.totalLines, 4)
  assert.equal(read.truncated, true)
  assert.deepEqual(read.lines, [{ number: 2, text: 'b' }, { number: 3, text: 'c' }])

  const end = store.readEntry('facts.md', 4, 10)
  assert.equal(end.truncated, false)
  assert.deepEqual(end.lines, [{ number: 4, text: 'd' }])
  assert.throws(() => store.readEntry('facts', 0, 10), /"offset" must be a positive integer/)
})

test('listing returns only regular non-hidden Markdown memory entries sorted by name', async () => {
  assert.deepEqual(store.listEntries(), [])
  assert.deepEqual(store.listEntryNames(), [])

  writeMemoryFile('.active.md', 'active')
  writeMemoryFile('facts.md', 'fact')
  writeMemoryFile('people.md', 'people')
  writeMemoryFile('.hidden.md', 'hidden')
  writeMemoryFile('readme.txt', 'not markdown')
  mkdirSync(path.join(memoryDir(), 'sub'), { recursive: true })
  writeFileSync(path.join(memoryDir(), 'sub', 'nested.md'), 'nested')
  writeMemoryFile('target.md', 'target')
  symlinkSync(memoryFile('target.md'), memoryFile('link.md'))

  const files = store.listEntries()
  assert.deepEqual(files.map((file) => file.name), ['facts.md', 'people.md', 'target.md'])
  assert.deepEqual(store.listEntryNames(), ['facts.md', 'people.md', 'target.md'])
  for (const file of files) assert.equal(new Date(file.modified).toISOString(), file.modified)

  assert.throws(() => store.readEntry('link'), MemoryError)
  await assert.rejects(store.writeEntry('link', 'x'), /not a regular file/)
  await assert.rejects(store.deleteEntry('sub'), /not a regular file|does not exist/)
})

test('missing memory entry names are rejected on read and write', async () => {
  assert.throws(() => store.readEntry(''), /non-empty memory entry file name/)
  assert.throws(() => store.readEntry('a/b'), /must not contain/)
  await assert.rejects(store.writeEntry('.hidden', 'x'), /must not start with/)
  await assert.rejects(store.deleteEntry(undefined), /must be a string/)
})

test('concurrent mutations are serialized and leave no temporary files', async () => {
  await Promise.all([
    store.writeEntry('a', 'first'),
    store.writeEntry('b', 'second'),
    store.writeEntry('a', 'third'),
    store.editActiveMemory('active'),
  ])
  assert.equal(readFileSync(memoryFile('a.md'), 'utf8'), 'third')
  assert.equal(readFileSync(memoryFile('b.md'), 'utf8'), 'second')
  assert.equal(readFileSync(memoryFile(ACTIVE_MEMORY_FILE), 'utf8'), 'active')
  assert.deepEqual(
    readdirSync(memoryDir()).filter((name) => name.endsWith('.tmp')),
    [],
  )
})

test('a failed write leaves the original memory entry and no temporary file', {
  skip: typeof process.getuid === 'function' && process.getuid() === 0,
}, async () => {
  writeMemoryFile('facts.md', 'original')
  chmodSync(memoryDir(), 0o500)
  try {
    await assert.rejects(store.writeEntry('facts', 'changed'), /failed to write/)
    assert.equal(readFileSync(memoryFile('facts.md'), 'utf8'), 'original')
    assert.deepEqual(
      readdirSync(memoryDir()).filter((name) => name.endsWith('.tmp')),
      [],
    )
  } finally {
    chmodSync(memoryDir(), 0o700)
  }
})

test('a directory where a memory entry belongs is reported instead of overwritten', async () => {
  mkdirSync(path.join(memoryDir(), 'blocked.md'), { recursive: true })
  await assert.rejects(store.writeEntry('blocked', 'x'), /not a regular file/)
  assert.equal(existsSync(path.join(memoryDir(), 'blocked.md')), true)
})

test('a symlinked memory directory is rejected instead of followed', async () => {
  const outside = makeTempDir('dsh-memory-outside-')
  try {
    symlinkSync(outside, memoryDir())
    assert.throws(() => store.listEntries(), /not a real directory/)
    assert.throws(() => store.readActiveMemory(), /not a real directory/)
    await assert.rejects(store.writeEntry('facts', 'x'), /not a real directory/)
    await assert.rejects(store.editActiveMemory('x'), /not a real directory/)
    assert.deepEqual(readdirSync(outside), [])
  } finally {
    removeTempDir(outside)
  }
})
