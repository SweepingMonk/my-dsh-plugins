import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePatch } from 'diff'
import { buildPatch } from '../src/patch.ts'

const HUNK = '@@ -1,2 +1,3 @@\n line\n-old\n+new\n+extra'

test('builds a unified patch the official diff parser accepts', () => {
  const result = buildPatch({
    files: [
      { Path: 'src/a.ts', FromPath: 'src/a.ts', ToPath: 'src/a.ts', ChangeType: 'modified', RawPatch: HUNK },
    ],
  })
  assert.equal(result.kind, 'patch')
  if (result.kind !== 'patch') return
  assert.equal(result.files, 1)
  assert.match(result.patch, /^diff --git a\/src\/a\.ts b\/src\/a\.ts\n--- a\/src\/a\.ts\n\+\+\+ b\/src\/a\.ts\n/)
  const parsed = parsePatch(result.patch)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0]?.oldFileName, 'a/src/a.ts')
  assert.equal(parsed[0]?.newFileName, 'b/src/a.ts')
  assert.equal(parsed[0]?.hunks.length, 1)
})

test('covers added, deleted, renamed and binary files', () => {
  const result = buildPatch({
    files: [
      { Path: 'new.ts', FromPath: 'new.ts', ToPath: 'new.ts', ChangeType: 'added', RawPatch: '@@ -0,0 +1,1 @@\n+hi' },
      { Path: 'gone.ts', FromPath: 'gone.ts', ToPath: 'gone.ts', ChangeType: 'deleted', RawPatch: '@@ -1,1 +0,0 @@\n-hi' },
      { Path: 'to.ts', FromPath: 'from.ts', ToPath: 'to.ts', ChangeType: 'renamed', RawPatch: '' },
      { Path: 'blob.bin', FromPath: 'blob.bin', ToPath: 'blob.bin', ChangeType: 'modified', IsBinary: true, RawPatch: null },
    ],
  })
  assert.equal(result.kind, 'patch')
  if (result.kind !== 'patch') return
  assert.equal(result.files, 4)
  const parsed = parsePatch(result.patch)
  assert.equal(parsed.length, 4)
  assert.equal(parsed[0]?.isCreate, true)
  assert.equal(parsed[1]?.isDelete, true)
  assert.equal(parsed[2]?.isRename, true)
  assert.equal(parsed[2]?.oldFileName, 'a/from.ts')
  assert.equal(parsed[2]?.newFileName, 'b/to.ts')
  assert.equal(parsed[3]?.isBinary, true)
})

test('refuses partial diffs when bytedcli truncated a file', () => {
  const tooLarge = buildPatch({ files: [{ Path: 'a', FromPath: 'a', ToPath: 'a', TooLarge: true }] })
  assert.equal(tooLarge.kind, 'failure')
  assert.equal(tooLarge.kind === 'failure' && tooLarge.reason, 'too-large')
  const truncated = buildPatch({ files: [{ Path: 'a', FromPath: 'a', ToPath: 'a', Truncated: true }] })
  assert.equal(truncated.kind === 'failure' && truncated.reason, 'too-large')
  const invalid = buildPatch({ files: null })
  assert.equal(invalid.kind === 'failure' && invalid.reason, 'invalid')
})

test('keeps executable, mode-only and binary file metadata', () => {
  const result = buildPatch({ files: [
    { Path: 'run.sh', FromPath: 'run.sh', ToPath: 'run.sh', FromMode: 33188, ToMode: 33261, ChangeType: 'modified', RawPatch: '' },
    { Path: 'new.png', FromPath: 'new.png', ToPath: 'new.png', ToMode: 33188, ChangeType: 'added', IsBinary: true },
  ] })
  assert.equal(result.kind, 'patch')
  if (result.kind !== 'patch') return
  assert.match(result.patch, /old mode 100644\nnew mode 100755/)
  assert.match(result.patch, /new file mode 100644\nBinary files a\/new\.png and b\/new\.png differ/)
  assert.equal(parsePatch(result.patch).length, 2)
})
