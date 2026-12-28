import assert from 'node:assert/strict'
import test from 'node:test'
import { closeSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listAsarEntries, readAsarFile, readAsarText } from '../src/asar.ts'

interface TestAsarEntry {
  files?: Record<string, TestAsarEntry>
  offset?: string
  size?: number
}

/**
 * Build a packed asar archive whose header follows the layout the reader
 * documents: [`4`][pickle][payload][jsonLength][json][file data].
 * @param files Entry paths mapped to their contents.
 * @returns Absolute path of the written archive.
 */
function buildArchive(files: Record<string, string>): string {
  const header: TestAsarEntry = { files: {} }
  const payloads: Buffer[] = []
  let offset = 0
  for (const [path, content] of Object.entries(files)) {
    const bytes = Buffer.from(content)
    const segments = path.split('/')
    let node: TestAsarEntry = header
    for (const segment of segments.slice(0, -1)) {
      node.files![segment] ??= { files: {} }
      node = node.files![segment]
    }
    node.files![segments.at(-1)!] = { offset: String(offset), size: bytes.length }
    payloads.push(bytes)
    offset += bytes.length
  }
  const json = Buffer.from(JSON.stringify(header))
  const prefix = Buffer.alloc(16)
  prefix.writeUInt32LE(4, 0)
  prefix.writeUInt32LE(json.length + 8, 4)
  prefix.writeUInt32LE(json.length + 4, 8)
  prefix.writeUInt32LE(json.length, 12)
  const directory = mkdtempSync(join(tmpdir(), 'asar-fixture-'))
  const path = join(directory, 'app.asar')
  writeFileSync(path, Buffer.concat([prefix, json, ...payloads]))
  return path
}

test('reads a packed entry and its text', () => {
  const path = buildArchive({ 'dsh/a.json': '{"ok":true}', 'dsh/nested/b.txt': 'hello' })
  assert.deepEqual(JSON.parse(readAsarText(path, 'dsh/a.json')), { ok: true })
  assert.equal(readAsarText(path, 'dsh/nested/b.txt'), 'hello')
  assert.equal(readAsarFile(path, 'dsh/nested/b.txt').length, 5)
})

test('lists every packed entry', () => {
  const path = buildArchive({ 'dsh/a.json': '{}', 'dsh/nested/b.txt': 'x' })
  assert.deepEqual(listAsarEntries(path).sort(), ['/dsh/a.json', '/dsh/nested/b.txt'])
})

test('a missing entry and a directory both fail loudly', () => {
  const path = buildArchive({ 'dsh/a.json': '{}' })
  assert.throws(() => readAsarFile(path, 'dsh/missing.json'), /no entry/)
  assert.throws(() => readAsarFile(path, 'dsh'), /is a directory/)
})

test('a file that is not an archive is rejected', () => {
  const directory = mkdtempSync(join(tmpdir(), 'asar-fixture-'))
  const path = join(directory, 'plain.asar')
  writeFileSync(path, 'not an archive')
  assert.throws(() => readAsarFile(path, 'dsh/a.json'), /not an asar archive/)
})

test('a short archive is reported instead of returning a truncated entry', () => {
  const path = buildArchive({ 'dsh/a.json': '{"ok":true}' })
  const bytes = readFileSync(path)
  const fd = openSync(path, 'w')
  writeFileSync(path, bytes.subarray(0, bytes.length - 4))
  closeSync(fd)
  assert.throws(() => readAsarFile(path, 'dsh/a.json'), /short read/)
})
