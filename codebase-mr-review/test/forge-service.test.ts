import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import ForgeService from '@deepseek-ai/dsh-experimental-forge'
import { createCodebaseProvider } from '../src/provider.ts'
import { createBytedcli, type Bytedcli } from '../src/bytedcli.ts'

const missing: Bytedcli = {
  json: async () => ({ ok: false, failure: { code: 'missing', message: 'stub', unknown: false } }),
  raw: async () => ({ ok: false, failure: { code: 'missing', message: 'stub', unknown: false } }),
}

test('the real Forge registry accepts the Codebase provider and exposes its viewer capability', async () => {
  const ctx = new Context()
  const fiber = ctx.plugin(ForgeService, {})
  await new Promise(resolve => setTimeout(resolve, 0))
  try {
    const provider = createCodebaseProvider({ cli: missing, maxViewerItems: 100 })
    ctx.forge.register(provider)

    const sources = ctx.forge.viewer.sources()
    assert.equal(sources.length, 1)
    assert.equal(sources[0]?.forge, 'codebase')
    assert.deepEqual(sources[0]?.hosts, ['code.byted.org'])
    assert.deepEqual([...sources[0]!.filters], ['review-requested', 'authored'])
    assert.equal(sources[0]?.maxItems, 100)

    assert.equal(ctx.forge.describe('codebase')?.label, 'Codebase')
    assert.equal(ctx.forge.describe('codebase')?.changeRequestNoun, 'merge-request')
    const ref = ctx.forge.changeRequestFromUrl('https://code.byted.org/team/app/merge_requests/42')
    assert.equal(ref?.number, 42)
    assert.equal(ref === undefined ? '' : ctx.forge.changeRequestUrl(ref), 'https://code.byted.org/team/app/merge_requests/42')
  } finally {
    await fiber.dispose()
  }
})

test('disposing a provider registration aborts its outstanding read and withdraws the viewer', async () => {
  const ctx = new Context()
  const fiber = ctx.plugin(ForgeService, {})
  await new Promise(resolve => setTimeout(resolve, 0))
  let started: (() => void) | undefined
  const ready = new Promise<void>(resolve => { started = resolve })
  let aborted = false
  const cli = createBytedcli({
    command: 'bytedcli', timeoutMs: 30_000, maxOutputBytes: 100_000,
    run: async (_args, signal) => {
      started?.()
      return await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted by disposal')) }, { once: true })
      })
    },
  })
  try {
    const provider = createCodebaseProvider({ cli, maxViewerItems: 100 })
    const dispose = ctx.forge.register(provider)
    const repository = { forge: 'codebase', host: 'code.byted.org', owner: 'team', name: 'app' }
    const pending = ctx.forge.readiness(repository, new AbortController().signal)
    await ready
    await dispose()
    await Promise.allSettled([pending])
    assert.equal(aborted, true)
    assert.deepEqual(ctx.forge.viewer.sources(), [])
  } finally {
    await fiber.dispose()
  }
})
