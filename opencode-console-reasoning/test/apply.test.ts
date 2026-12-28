import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply, type HostContext } from '../src/index.ts'
import { isFile } from '../src/asar.ts'

interface TestModel {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  input: string[]
  reasoningEfforts?: Record<string, string | null>
  compat?: Record<string, unknown>
}

type LogEntry = ['info' | 'warn' | 'debug', string]

/** The catalog shipped with the running Harness; absent on other machines. */
const ASAR = process.env.DSH_ASAR ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar'
const CATALOG_AVAILABLE = isFile(ASAR)

/**
 * Wait until a predicate holds, without assuming a fixed delay.
 * @param predicate Condition to poll.
 * @param timeoutMs Upper bound for the wait.
 * @returns Whether the predicate became true.
 */
async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  return predicate()
}

/**
 * Build the marked block `opencode-console` writes, without reasoning metadata.
 * @param models Provider models to list.
 * @returns Patch document text.
 */
function consoleDocument(models: TestModel[]): string {
  const providers = {
    'opencode-go': {
      displayName: 'OpenCode Go',
      api: 'anthropic-messages',
      baseURL: 'https://opencode.ai/inference/anthropic',
      apiKeyEnv: 'OPENCODE_CONSOLE_TOKEN',
      headers: { 'x-opencode-plugin': 'opencode-console/0.1.17' },
      models,
    },
  }
  return [
    '# opencode-console:start (written by `npx @opencode/console setup deepseek-harness`, which replaces this block on every sync; --remove takes it out)',
    `- ${JSON.stringify({ insert: [{ id: 'opencode-console', name: '/tmp/dsh-plugin.js', isolate: { credentials: 'opencode-console' } }] })}`,
    `- ${JSON.stringify({ id: 'llm-pi-ai', isolate: { credentials: 'opencode-console' }, config: { providers } })}`,
    `- ${JSON.stringify({ id: 'agent-default-model', config: { provider: 'opencode-go', model: 'opencode-go/glm-5.3' } })}`,
    '# opencode-console:end',
    '',
  ].join('\n')
}

/** The models the fixture lists: three the catalog describes, one it does not. */
const MODELS: TestModel[] = [
  { id: 'opencode-go/glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxTokens: 131072, input: ['text'] },
  { id: 'opencode-go/claude-haiku-5-5', name: 'Claude Haiku 5.5', contextWindow: 1000000, maxTokens: 128000, input: ['text', 'image'] },
  { id: 'opencode-go/kimi-k3', name: 'Kimi K3', contextWindow: 1048576, maxTokens: 1048576, input: ['text', 'image'] },
  { id: 'opencode-go/__dsh_reasoning_test_unknown__', name: 'Hy4', contextWindow: 1048576, maxTokens: 65536, input: ['text', 'image'] },
]

/**
 * Create a context stub carrying what the plugin uses.
 * @param home Directory holding the patch document.
 * @returns The stub, its log, and a disposer.
 */
function fakeContext(home: string) {
  const log: LogEntry[] = []
  let dispose: (() => void) | undefined
  const ctx: HostContext = {
    profileContext: { home },
    logger: {
      info: message => log.push(['info', message]),
      warn: message => log.push(['warn', message]),
      debug: message => log.push(['debug', message]),
    },
    effect(effect) {
      dispose = effect()
      return () => dispose?.()
    },
  }
  return { ctx, log, dispose: () => dispose?.() }
}

/**
 * Read the `llm-pi-ai` row's provider models out of a document.
 * @param text Patch document text.
 * @returns Models by route, in file order.
 */
function modelsOf(text: string): TestModel[] {
  const row = text.split('\n')
    .filter(line => line.startsWith('- ') && line.includes('"llm-pi-ai"'))
    .map(line => JSON.parse(line.slice(2)))
    .at(-1) as { config: { providers: Record<string, { models: TestModel[] }> } } | undefined
  if (row === undefined) throw new Error('llm-pi-ai row missing from fixture')
  return row.config.providers['opencode-go'].models
}

/**
 * Strip the fields the plugin writes, as a console sync would.
 * @param path Patch document path.
 */
function simulateConsoleSync(path: string): void {
  const rewritten = readFileSync(path, 'utf8').split('\n').map(line => {
    if (!line.startsWith('- ') || !line.includes('"llm-pi-ai"')) return line
    const row = JSON.parse(line.slice(2)) as { config: { providers: Record<string, { models: TestModel[] }> } }
    for (const profile of Object.values(row.config.providers)) {
      for (const model of profile.models) {
        delete model.reasoningEfforts
        delete model.compat
      }
    }
    return `- ${JSON.stringify(row)}`
  }).join('\n')
  writeFileSync(path, rewritten)
}

/**
 * One temporary home holding a single patch document.
 * @returns The document path and a cleanup callback.
 */
function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'opencode-reasoning-'))
  const path = join(home, 'cordis.patch.yml')
  writeFileSync(path, consoleDocument(structuredClone(MODELS)))
  return { home, path }
}

test('the plugin repairs a pristine console document on mount', { skip: !CATALOG_AVAILABLE }, async () => {
  const { home, path } = fixture()
  const harness = fakeContext(home)
  apply(harness.ctx, { asarPath: ASAR, intervalMs: 250 })
  try {
    assert.ok(await waitFor(() => modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts)), 'models were not repaired')
    const models = modelsOf(readFileSync(path, 'utf8'))
    // The catalog states these exact levels for glm-5.3.
    assert.deepEqual(models[0].reasoningEfforts, { low: 'low', high: 'high', max: 'max' })
    // The catalog marks this one as adaptive-thinking.
    assert.deepEqual(models[1].compat, { forceAdaptiveThinking: true })
    // Only `max` is selectable for this model in the installed catalog.
    assert.deepEqual(models[2].reasoningEfforts, { max: 'max' })
    // The catalog does not describe this one, so the fallback ladder applies.
    assert.deepEqual(models[3].reasoningEfforts, { off: null, low: 'low', medium: 'medium', high: 'high' })
    // The wire ids the console gateway expects survive untouched.
    assert.deepEqual(models.map(model => model.id), MODELS.map(model => model.id))
    assert.ok(harness.log.some(([level, message]) => level === 'info' && message.includes('reasoning efforts written')))
  } finally {
    harness.dispose()
  }
})

test('a repaired document is left alone on later ticks', { skip: !CATALOG_AVAILABLE }, async () => {
  const { home, path } = fixture()
  const harness = fakeContext(home)
  apply(harness.ctx, { asarPath: ASAR, intervalMs: 250 })
  try {
    assert.ok(await waitFor(() => modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts)))
    const settled = statSync(path).mtimeMs
    await new Promise(resolve => setTimeout(resolve, 700))
    assert.equal(statSync(path).mtimeMs, settled, 'a settled document was rewritten')
  } finally {
    harness.dispose()
  }
})

test('a console sync that drops the fields is repaired again', { skip: !CATALOG_AVAILABLE }, async () => {
  const { home, path } = fixture()
  const harness = fakeContext(home)
  apply(harness.ctx, { asarPath: ASAR, intervalMs: 250 })
  try {
    assert.ok(await waitFor(() => modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts)))
    simulateConsoleSync(path)
    assert.ok(modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts === undefined))
    assert.ok(
      await waitFor(() => modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts)),
      `fields were not restored; plugin log: ${JSON.stringify(harness.log.map(([level, message]) => `${level}: ${message}`))}`,
    )
    // Rows outside the block are still untouched.
    assert.ok(readFileSync(path, 'utf8').includes('- {"id":"agent-default-model"'))
  } finally {
    harness.dispose()
  }
})

test('disposing the plugin stops the repair loop', { skip: !CATALOG_AVAILABLE }, async () => {
  const { home, path } = fixture()
  const harness = fakeContext(home)
  apply(harness.ctx, { asarPath: ASAR, intervalMs: 250 })
  assert.ok(await waitFor(() => modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts)))
  harness.dispose()
  simulateConsoleSync(path)
  await new Promise(resolve => setTimeout(resolve, 700))
  assert.ok(modelsOf(readFileSync(path, 'utf8')).every(model => model.reasoningEfforts === undefined))
})

test('dryRun reports without touching the document', { skip: !CATALOG_AVAILABLE }, async () => {
  const { home, path } = fixture()
  const harness = fakeContext(home)
  const before = readFileSync(path, 'utf8')
  apply(harness.ctx, { asarPath: ASAR, intervalMs: 250, dryRun: true })
  try {
    assert.ok(await waitFor(() => harness.log.some(([level, message]) => level === 'info' && message.includes('would repair'))))
    assert.equal(readFileSync(path, 'utf8'), before)
  } finally {
    harness.dispose()
  }
})

test('a missing document is not an error', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opencode-reasoning-'))
  const harness = fakeContext(home)
  apply(harness.ctx, { asarPath: ASAR, intervalMs: 250 })
  await new Promise(resolve => setTimeout(resolve, 400))
  harness.dispose()
  assert.equal(harness.log.filter(([level]) => level === 'warn').length, 0)
})
