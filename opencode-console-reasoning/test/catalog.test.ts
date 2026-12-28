import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogIdCandidates, catalogRoots, createCatalogReader, parseProviderData } from '../src/catalog.ts'

/** A provider data document shaped like the shipped pi-ai catalog. */
const OPENCODE_GO = {
  'anthropic-messages': {
    'chat:glm-5.3': {
      id: 'glm-5.3',
      api: 'anthropic-messages',
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
    },
    'chat:minimax-m3': { id: 'minimax-m3', api: 'anthropic-messages', reasoning: true },
  },
  'openai-completions': {
    'chat:glm-5.3': { id: 'glm-5.3', api: 'openai-completions', reasoning: false },
  },
}

/**
 * Build a reader over an in-memory installation.
 * @param documents Provider name mapped to its data document.
 * @returns Reader wired to the fake documents.
 */
function readerOf(documents: Record<string, unknown>) {
  return createCatalogReader({
    roots: [{ kind: 'dir', path: '/virtual' }],
    readText: (_root, relativePath) => {
      const provider = relativePath.split('/').at(-1)!.replace(/\.json$/, '')
      const document = documents[provider]
      if (document === undefined) throw new Error(`ENOENT ${relativePath}`)
      return JSON.stringify(document)
    },
  })
}

test('the provider prefix the console adds is only stripped for lookup', () => {
  assert.deepEqual(catalogIdCandidates('opencode-go', 'opencode-go/glm-5.3'), ['opencode-go/glm-5.3', 'glm-5.3'])
  assert.deepEqual(catalogIdCandidates('opencode', 'big-pickle'), ['big-pickle'])
})

test('entries are indexed by model id, first protocol winning', () => {
  const models = parseProviderData(OPENCODE_GO)
  assert.deepEqual([...models.keys()], ['glm-5.3', 'minimax-m3'])
  assert.equal(models.get('glm-5.3')!.reasoning, true)
  assert.equal(models.get('glm-5.3')!.api, 'anthropic-messages')
})

test('a prefixed console id resolves to the catalog entry of the same model', () => {
  const reader = readerOf({ 'opencode-go': OPENCODE_GO })
  const meta = reader.lookup()('opencode-go', 'opencode-go/glm-5.3')
  assert.equal(meta!.reasoning, true)
  assert.equal(meta!.thinkingLevelMap!.max, 'max')
})

test('a provider the catalog does not describe resolves to nothing', () => {
  const reader = readerOf({ 'opencode-go': OPENCODE_GO })
  assert.equal(reader.lookup()('custom-gateway', 'custom-gateway/glm-5.3'), undefined)
})

test('a repeated read of one provider is served from the cache', () => {
  let reads = 0
  const reader = createCatalogReader({
    roots: [{ kind: 'dir', path: '/virtual' }],
    readText: () => {
      reads++
      return JSON.stringify(OPENCODE_GO)
    },
  })
  reader.read('opencode-go')
  reader.read('opencode-go')
  assert.equal(reads, 1)
})

test('a missing installation is reported once and yields no models', () => {
  const warnings: string[] = []
  const reader = createCatalogReader({
    roots: [{ kind: 'dir', path: '/virtual' }],
    readText: () => {
      throw new Error('ENOENT')
    },
    log: message => warnings.push(message),
  })
  assert.equal(reader.read('opencode-go'), undefined)
  assert.equal(reader.read('opencode'), undefined)
  assert.equal(warnings.length, 1)
})

test('catalog roots put explicit and environment overrides first', () => {
  const roots = catalogRoots({ asarPath: '/tmp/explicit.asar', home: '/tmp/home' })
  assert.equal(roots[0].path, '/tmp/explicit.asar')
  assert.ok(roots.some(root => root.path === '/tmp/home'))
})
