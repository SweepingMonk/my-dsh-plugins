/**
 * Minimal reader for the Electron asar archive that carries the running
 * DeepSeek Harness installation.
 *
 * `fs` reaches into an asar archive only inside Electron, and the Harness host
 * may be booted by a plain Node process (for example `dsh --profile web`).
 * Reading one packed JSON file therefore cannot rely on that patched `fs`, so
 * this module walks the archive header itself.
 *
 * Archive layout used here:
 *
 * - `uint32` at 0: byte size of the following size field (always 4);
 * - `uint32` at 4: byte size of the header pickle;
 * - `uint32` at 8: payload size, `headerPickle - 4`;
 * - `uint32` at 12: byte length of the JSON header;
 * - bytes at 16: the JSON header, whose `files` tree mirrors the archive;
 * - file data: at `8 + headerPickle + entry.offset`.
 *
 * @module @local/opencode-console-reasoning/asar
 */

import { closeSync, openSync, readSync, statSync } from 'node:fs'

/** Byte size of the fixed archive prefix preceding the JSON header. */
const HEADER_PREFIX_BYTES = 16

interface AsarEntry {
  files?: Record<string, AsarEntry>
  offset?: string
  size?: number
}

interface AsarHeader {
  header: AsarEntry
  dataOffset: number
}

type PackedAsarEntry = AsarEntry & { offset: string, size: number }

/**
 * Normalize an archive path: strip a leading slash and collapse duplicates.
 * @param path Entry path as written in the header, with or without a leading slash.
 * @returns Path segments split for tree traversal.
 */
function segmentsOf(path: string): string[] {
  return path.split('/').filter(segment => segment.length > 0)
}

/**
 * Read and parse an archive header.
 * @param fd Open descriptor for the archive file.
 * @returns The parsed header and the absolute byte offset of the file data region.
 */
function readHeader(fd: number): AsarHeader {
  const prefix = Buffer.alloc(HEADER_PREFIX_BYTES)
  readSync(fd, prefix, 0, HEADER_PREFIX_BYTES, 0)
  if (prefix.readUInt32LE(0) !== 4) {
    throw new Error('asar: unexpected header prefix; not an asar archive')
  }
  const pickleBytes = prefix.readUInt32LE(4)
  const jsonBytes = prefix.readUInt32LE(12)
  const json = Buffer.alloc(jsonBytes)
  readSync(fd, json, 0, jsonBytes, HEADER_PREFIX_BYTES)
  return {
    header: JSON.parse(json.toString('utf8')) as AsarEntry,
    dataOffset: 8 + pickleBytes,
  }
}

/**
 * Locate one entry in the archive header.
 * @param header Parsed archive header.
 * @param path Entry path.
 * @returns The entry node.
 */
function entryOf(header: AsarEntry, path: string): PackedAsarEntry {
  let node = header
  for (const segment of segmentsOf(path)) {
    const files = node.files
    if (files === null || typeof files !== 'object' || !Object.hasOwn(files, segment)) {
      throw new Error(`asar: no entry "${path}"`)
    }
    node = files[segment]
  }
  if (node.files !== undefined) throw new Error(`asar: "${path}" is a directory`)
  if (typeof node.offset !== 'string' || typeof node.size !== 'number') {
    throw new Error(`asar: "${path}" has no packed content`)
  }
  return node as PackedAsarEntry
}

/**
 * Read one packed file out of an asar archive.
 * @param archivePath Absolute archive path.
 * @param entryPath Entry path inside the archive.
 * @returns The entry bytes.
 */
export function readAsarFile(archivePath: string, entryPath: string): Buffer {
  const fd = openSync(archivePath, 'r')
  try {
    const { header, dataOffset } = readHeader(fd)
    const entry = entryOf(header, entryPath)
    const bytes = Buffer.alloc(entry.size)
    const entryOffset = dataOffset + Number(entry.offset)
    const read = readSync(fd, bytes, 0, entry.size, entryOffset)
    if (read !== entry.size) throw new Error(`asar: short read for "${entryPath}"`)
    return bytes
  } finally {
    closeSync(fd)
  }
}

/**
 * Read one packed file as UTF-8 text.
 * @param archivePath Absolute archive path.
 * @param entryPath Entry path inside the archive.
 * @returns The entry text.
 */
export function readAsarText(archivePath: string, entryPath: string): string {
  return readAsarFile(archivePath, entryPath).toString('utf8')
}

/**
 * List every packed entry path an archive contains, for diagnostics.
 * @param archivePath Absolute archive path.
 * @returns Entry paths, directories excluded.
 */
export function listAsarEntries(archivePath: string): string[] {
  const fd = openSync(archivePath, 'r')
  try {
    const { header } = readHeader(fd)
    const paths: string[] = []
    const walk = (node: AsarEntry, prefix: string): void => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const path = `${prefix}/${name}`
        if (child.files !== undefined) walk(child, path)
        else paths.push(path)
      }
    }
    walk(header, '')
    return paths
  } finally {
    closeSync(fd)
  }
}

/**
 * Whether a path is an existing regular file.
 * @param path Candidate path.
 * @returns Whether the file exists.
 */
export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}
