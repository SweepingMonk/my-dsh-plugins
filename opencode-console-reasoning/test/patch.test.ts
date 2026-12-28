import assert from 'node:assert/strict'
import test from 'node:test'
import { createCatalogReader, type CatalogLookup } from '../src/catalog.ts'
import { findConsoleBlock, repairDocument } from '../src/patch.ts'

interface TestModel {
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  input: string[]
  reasoningEfforts?: Record<string, string | null>
  compat?: Record<string, unknown>
}

interface TestProvider {
  displayName: string
  api: string
  baseURL: string
  apiKeyEnv: string
  models: TestModel[]
  thinkingBudgets?: Record<string, number>
}

/** What the installed catalog knows about these console models. */
const CATALOG: Record<string, unknown> = {
  'opencode-go': {
    'anthropic-messages': {
      'chat:glm-5.3': {
        id: 'glm-5.3',
        reasoning: true,
        thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
        compat: { forceAdaptiveThinking: true },
      },
      'chat:minimax-m3': { id: 'minimax-m3', reasoning: true },
    },
  },
  opencode: {
    'anthropic-messages': {
      'chat:big-pickle': { id: 'big-pickle', reasoning: true },
      'chat:flint-40b-free': { id: 'flint-40b-free', reasoning: false },
    },
  },
}

/** The fallback ladder the plugin writes for models the catalog does not describe. */
const FALLBACK = { off: null, low: 'low', medium: 'medium', high: 'high' }

/**
 * Build the lookup the plugin uses, over the fixture catalog.
 * @returns `(route, id) => entry | undefined`.
 */
function lookupOf(): CatalogLookup {
  return createCatalogReader({
    roots: [{ kind: 'dir', path: '/virtual' }],
    readText: (_root, relativePath) => {
      const provider = relativePath.split('/').at(-1)!.replace(/\.json$/, '')
      const document = CATALOG[provider]
      if (document === undefined) throw new Error(`ENOENT ${relativePath}`)
      return JSON.stringify(document)
    },
  }).lookup()
}

/**
 * Build the document the console writes, plus the user rows around it.
 * @param providers Provider dict to embed.
 * @returns Complete patch document text.
 */
function documentWith(providers: unknown): string {
  return [
    '# a user row before the block',
    '- {"id":"custom-row","config":{"keep":true}}',
    '# opencode-console:start (written by `npx @opencode/console setup deepseek-harness`, which replaces this block on every sync; --remove takes it out)',
    `- ${JSON.stringify({ insert: [{ id: 'opencode-console', name: '/tmp/dsh-plugin.js', isolate: { credentials: 'opencode-console' } }] })}`,
    `- ${JSON.stringify({ id: 'llm-pi-ai', isolate: { credentials: 'opencode-console' }, config: { providers } })}`,
    `- ${JSON.stringify({ id: 'agent-default-model', config: { provider: 'opencode-go', model: 'opencode-go/glm-5.3' } })}`,
    '# opencode-console:end',
    '',
    '# a user row after the block',
    '- {"id":"another","config":{"n":2}}',
  ].join('\n')
}

/** Providers shaped exactly like the console writes them: no reasoning metadata. */
function consoleProviders(): Record<string, TestProvider> {
  return {
    opencode: {
      displayName: 'Personal / OpenCode',
      api: 'anthropic-messages',
      baseURL: 'https://opencode.ai/inference/anthropic',
      apiKeyEnv: 'OPENCODE_CONSOLE_TOKEN',
      models: [
        { id: 'big-pickle', name: 'Big Pickle', contextWindow: 200000, maxTokens: 32000, input: ['text'] },
        { id: 'flint-40b-free', name: 'Flint 40B Free', contextWindow: 262144, maxTokens: 65536, input: ['text'] },
        { id: 'seaglass-alpha-free', name: 'Seaglass Alpha Free', contextWindow: 1048576, maxTokens: 131072, input: ['text'] },
      ],
    },
    'opencode-go': {
      displayName: 'OpenCode Go',
      api: 'anthropic-messages',
      baseURL: 'https://opencode.ai/inference/anthropic',
      apiKeyEnv: 'OPENCODE_CONSOLE_TOKEN',
      models: [
        { id: 'opencode-go/glm-5.3', name: 'GLM-5.3', contextWindow: 1000000, maxTokens: 131072, input: ['text'] },
        { id: 'opencode-go/minimax-m3', name: 'MiniMax-M3', contextWindow: 1000000, maxTokens: 131072, input: ['text', 'image'] },
        { id: 'opencode-go/hy4', name: 'Hy4', contextWindow: 1048576, maxTokens: 65536, input: ['text', 'image'] },
      ],
    },
  }
}

/**
 * Read back the `llm-pi-ai` row of a document.
 * @param text Patch document text.
 * @returns The row's provider dict.
 */
function providersOf(text: string): Record<string, TestProvider> {
  const lines = text.split('\n')
  const block = findConsoleBlock(lines)!
  const row = lines.slice(block.start, block.end)
    .filter(line => line.trim().startsWith('- '))
    .map(line => JSON.parse(line.trim().slice(2)))
    .find(value => value.id === 'llm-pi-ai') as { config: { providers: Record<string, TestProvider> } } | undefined
  if (row === undefined) throw new Error('llm-pi-ai row missing from fixture')
  return row.config.providers
}

test('declared levels come from the catalog, keyed by the model it names', () => {
  const repaired = repairDocument({
    text: documentWith(consoleProviders()),
    lookup: lookupOf(),
    fallback: FALLBACK,
  })
  assert.equal(repaired.changed, true)
  const providers = providersOf(repaired.text)
  assert.deepEqual(providers['opencode-go'].models[0].reasoningEfforts, { low: 'low', high: 'high', max: 'max' })
  assert.deepEqual(providers['opencode-go'].models[0].compat, { forceAdaptiveThinking: true })
  assert.deepEqual(providers['opencode-go'].models[1].reasoningEfforts, {
    off: null,
    minimal: 'low',
    low: 'low',
    medium: 'medium',
    high: 'high',
  })
})

test('a known non-reasoning model is left alone, an unknown one gets the fallback', () => {
  const repaired = repairDocument({
    text: documentWith(consoleProviders()),
    lookup: lookupOf(),
    fallback: FALLBACK,
  })
  const providers = providersOf(repaired.text)
  assert.equal('reasoningEfforts' in providers.opencode.models[1], false)
  assert.deepEqual(providers.opencode.models[2].reasoningEfforts, FALLBACK)
  assert.deepEqual(providers['opencode-go'].models[2].reasoningEfforts, FALLBACK)
  assert.equal(repaired.summary.nonReasoning, 1)
  assert.equal(repaired.summary.unknown, 2)
  assert.deepEqual(repaired.summary.unknownModels, ['seaglass-alpha-free', 'opencode-go/hy4'])
})

test('the wire id the console gateway expects is never rewritten', () => {
  const repaired = repairDocument({
    text: documentWith(consoleProviders()),
    lookup: lookupOf(),
    fallback: FALLBACK,
  })
  const providers = providersOf(repaired.text)
  assert.equal(providers['opencode-go'].models[0].id, 'opencode-go/glm-5.3')
})

test('the fallback can be disabled', () => {
  const repaired = repairDocument({
    text: documentWith(consoleProviders()),
    lookup: lookupOf(),
    fallback: undefined,
  })
  const providers = providersOf(repaired.text)
  assert.equal('reasoningEfforts' in providers.opencode.models[2], false)
  assert.equal(repaired.summary.unknown, 2)
})

test('a second pass over repaired text changes nothing', () => {
  const once = repairDocument({ text: documentWith(consoleProviders()), lookup: lookupOf(), fallback: FALLBACK })
  const twice = repairDocument({ text: once.text, lookup: lookupOf(), fallback: FALLBACK })
  assert.equal(twice.changed, false)
  assert.equal(twice.text, once.text)
  assert.equal(twice.summary.patched, 0)
  // Five models declared an effort on the first pass (one catalog model is
  // known not to reason); the second pass keeps all five untouched.
  assert.equal(twice.summary.kept, 5)
})

test('text outside the block survives byte for byte', () => {
  const before = documentWith(consoleProviders())
  const repaired = repairDocument({ text: before, lookup: lookupOf(), fallback: FALLBACK })
  const lines = repaired.text.split('\n')
  const original = before.split('\n')
  assert.equal(lines[0], original[0])
  assert.equal(lines[1], original[1])
  assert.equal(lines.at(-3), original.at(-3))
  assert.equal(lines.at(-2), original.at(-2))
  assert.equal(lines.at(-1), original.at(-1))
})

test('rows the plugin does not own keep their exact bytes', () => {
  const repaired = repairDocument({ text: documentWith(consoleProviders()), lookup: lookupOf(), fallback: FALLBACK })
  assert.ok(repaired.text.includes('- {"id":"custom-row","config":{"keep":true}}'))
  assert.ok(repaired.text.includes('- {"id":"another","config":{"n":2}}'))
  assert.ok(repaired.text.includes('# opencode-console:start (written by `npx @opencode/console setup deepseek-harness`'))
  assert.ok(repaired.text.trimEnd().endsWith('# a user row after the block\n- {"id":"another","config":{"n":2}}'))
})

test('fill keeps a declaration the console already owns, refresh recomputes it', () => {
  const providers = consoleProviders()
  providers['opencode-go'].models[0].reasoningEfforts = { high: 'high' }
  const filled = repairDocument({ text: documentWith(providers), lookup: lookupOf(), fallback: FALLBACK })
  assert.deepEqual(providersOf(filled.text)['opencode-go'].models[0].reasoningEfforts, { high: 'high' })
  const refreshed = repairDocument({
    text: documentWith(providers),
    lookup: lookupOf(),
    fallback: FALLBACK,
    mode: 'refresh',
  })
  assert.deepEqual(providersOf(refreshed.text)['opencode-go'].models[0].reasoningEfforts, { low: 'low', high: 'high', max: 'max' })
})

test('a route-wide thinking budget is written when one is configured', () => {
  const repaired = repairDocument({
    text: documentWith(consoleProviders()),
    lookup: lookupOf(),
    fallback: FALLBACK,
    thinkingBudgets: { low: 4096, medium: 16384, high: 32768 },
  })
  assert.deepEqual(providersOf(repaired.text).opencode.thinkingBudgets, { low: 4096, medium: 16384, high: 32768 })
})

test('a document without the block, without the row, or without providers is left alone', () => {
  const noBlock = repairDocument({ text: '- {"id":"llm-pi-ai","config":{"providers":{}}}', lookup: lookupOf(), fallback: FALLBACK })
  assert.equal(noBlock.changed, false)
  assert.equal(noBlock.reason, 'no-console-block')

  const noRow = repairDocument({
    text: '# opencode-console:start\n- {"id":"other","config":{}}\n# opencode-console:end',
    lookup: lookupOf(),
    fallback: FALLBACK,
  })
  assert.equal(noRow.changed, false)
  assert.equal(noRow.reason, 'no-route-row')

  const noProviders = repairDocument({
    text: '# opencode-console:start\n- {"id":"llm-pi-ai","config":{}}\n# opencode-console:end',
    lookup: lookupOf(),
    fallback: FALLBACK,
  })
  assert.equal(noProviders.changed, false)
  assert.equal(noProviders.reason, 'no-providers')
})

test('an unparsable row inside the block does not stop the repair', () => {
  const text = documentWith(consoleProviders()).replace(
    '# opencode-console:end',
    '- not json at all\n# opencode-console:end',
  )
  const repaired = repairDocument({ text, lookup: lookupOf(), fallback: FALLBACK })
  assert.equal(repaired.changed, true)
  assert.ok(repaired.text.includes('- not json at all'))
})
