import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')

function readJson(file) {
  return JSON.parse(readFileSync(path.join(root, file), 'utf8'))
}

test('the manifest describes the Host and Client bundle with declared dependencies', () => {
  const manifest = readJson('package.json')
  assert.equal(manifest.name, 'dsh-memory')
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.client.immediately, true)
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-model-selection'))
  assert.equal(typeof manifest.dependencies.zod, 'string')
  assert.equal(typeof manifest.dependencies['@deepseek-ai/schemastery'], 'string')
  assert.deepEqual(manifest.engines, { dsh: '*' })
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./projection.js'], './projection.js')
  assert.equal(manifest.exports['./client'], './client.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
  for (const required of [
    'index.js',
    'store.js',
    'context.js',
    'tools.js',
    'projection.js',
    'client.js',
    'cordis.patch.yml',
    'locale/*.json',
    'docs',
    'icon.svg',
    'README.md',
    'README.ru.md',
    'LICENSE',
  ]) {
    assert.ok(manifest.files.includes(required), `package.json files lacks ${required}`)
  }
})

test('the patch inserts the memory row with the package name', () => {
  const patch = readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /- insert:/)
  assert.match(patch, /- id: memory\n\s+name: 'dsh-memory'/)
})

test('both locales carry display metadata and an existing detail document', () => {
  for (const [locale, detail] of [['en', 'docs/DETAIL.md'], ['ru', 'docs/DETAIL.ru.md']]) {
    const messages = readJson(`locale/${locale}.json`)
    assert.equal(typeof messages.meta.title, 'string')
    assert.ok(messages.meta.title.length > 0)
    assert.equal(typeof messages.meta.description, 'string')
    assert.ok(messages.meta.description.length > 100)
    assert.equal(messages.meta.detail, detail)
    const document = readFileSync(path.join(root, detail), 'utf8')
    assert.ok(document.length > 500)
  }
})

test('locales, READMEs, and licenses are present for English and Russian', () => {
  for (const file of ['README.md', 'README.ru.md', 'LICENSE', 'docs/DETAIL.md', 'docs/DETAIL.ru.md', 'client.js', 'projection.js']) {
    assert.equal(existsSync(path.join(root, file)), true, `${file} is missing`)
    assert.ok(statSync(path.join(root, file)).size > 0, `${file} is empty`)
  }
})

test('the icon is a small self-contained 36x36 SVG without text or raster elements', () => {
  const iconPath = path.join(root, 'icon.svg')
  assert.ok(statSync(iconPath).size <= 256 * 1024)
  const icon = readFileSync(iconPath, 'utf8')
  assert.match(icon, /<svg\b/)
  assert.match(icon, /width="36"/)
  assert.match(icon, /height="36"/)
  assert.match(icon, /viewBox="0 0 36 36"/)
  for (const forbidden of ['<style', '<text', '<image', '<script', '<foreignObject', 'onload=', 'onclick=']) {
    assert.equal(icon.includes(forbidden), false, `icon.svg must not contain ${forbidden}`)
  }
})

test('documentation does not advertise removed tools or version checks', () => {
  const files = ['README.md', 'README.ru.md', 'docs/DETAIL.md', 'docs/DETAIL.ru.md', 'index.js', 'tools.js']
  for (const file of files) {
    const content = readFileSync(path.join(root, file), 'utf8')
    assert.equal(content.includes('memory_create'), false, `${file} mentions memory_create`)
    assert.equal(content.includes('If-Match'), false, `${file} mentions If-Match`)
  }
})
