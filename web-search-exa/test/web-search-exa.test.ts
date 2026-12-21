import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test, { type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import {
  WebError,
  WebRuntime,
  type WebFetchProvider,
  type WebSearchProvider,
  type WebSearchSource,
} from '@deepseek-ai/dsh-web'
import * as plugin from '../src/index.ts'

const TEST_KEY = 'exa-test-key'

function configOf(overrides: Partial<plugin.ExaConfig> = {}): plugin.ExaConfig {
  return plugin.Config({ apiKey: TEST_KEY, ...overrides })
}

function registerPlugin(overrides: Partial<plugin.ExaConfig> = {}) {
  const config = configOf(overrides)
  let search: WebSearchProvider | undefined
  let fetch: WebFetchProvider | undefined
  const ctx = {
    web: {
      registerSearchProvider(provider: WebSearchProvider) {
        search = provider
        return () => {}
      },
      registerFetchProvider(provider: WebFetchProvider) {
        fetch = provider
        return () => {}
      },
    },
    get() {
      return undefined
    },
  } as unknown as Context

  plugin.apply(ctx, config)
  assert.ok(search)
  assert.ok(fetch)
  return { config, search, fetch }
}

interface FetchCall {
  url: string
  init: RequestInit
  body: unknown
}

function stubFetch(
  t: TestContext,
  respond: (call: FetchCall) => Response | Promise<Response>,
): FetchCall[] {
  const original = globalThis.fetch
  const calls: FetchCall[] = []
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined
    const call = { url, init, body }
    calls.push(call)
    return await respond(call)
  }) as typeof fetch
  t.after(() => {
    globalThis.fetch = original
  })
  return calls
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function hasCode(code: string) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof WebError, `expected a WebError, received ${String(error)}`)
    assert.equal(error.code, code)
    return true
  }
}

test('bundle inserts an enabled Exa plugin without configuring the host web row', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(patch, /- insert:/)
  assert.match(patch, /name:\s*dsh-plugin-web-search-exa/)
  assert.doesNotMatch(patch, /searchProvider|fetchProvider|\bid:\s*['"]?web['"]?\s*$|disabled:\s*true/m)
})

test('apply registers both providers under their public ids', () => {
  const { search, fetch } = registerPlugin()

  assert.equal(search.id, 'exa-search')
  assert.equal(fetch.id, 'exa-fetch')
  assert.equal(search.available(), true)
  assert.equal(fetch.available(), true)
})

test('mounting and unloading Exa preserves both explicit host choices', async (t) => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(WebRuntime, { searchProvider: 'existing', fetchProvider: 'http' })
  const { web } = ctx
  web.registerSearchProvider({
    id: 'existing', available: () => true,
    search: async () => ({ content: 'existing', sources: [], truncated: false }),
  })
  web.registerFetchProvider({
    id: 'http', available: () => true,
    fetch: async ({ url }) => ({ url, statusCode: 204, body: { kind: 'text', content: '' }, truncated: false }),
  })
  const before = web.listProviders()
  const calls = stubFetch(t, () => jsonResponse({ results: [] }))
  const fiber = ctx.plugin(plugin, { apiKey: TEST_KEY })
  await fiber
  const providers = web.listProviders()
  assert.equal(providers.search.find(p => p.id === 'exa-search')?.title, 'Exa Search')
  assert.equal(providers.fetch.find(p => p.id === 'exa-fetch')?.title, 'Exa Contents')
  assert.equal((await web.search({ query: 'test' })).content, 'existing')
  assert.equal((await web.fetch({ url: 'https://example.test/' })).statusCode, 204)
  assert.equal(calls.length, 0)
  await fiber.dispose()
  assert.deepEqual(web.listProviders(), before)
})

test('explicit Exa selections work until the plugin is unloaded', async (t) => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(WebRuntime, { searchProvider: 'exa-search', fetchProvider: 'exa-fetch' })
  const url = 'https://example.test/'
  stubFetch(t, () => jsonResponse({ results: [{ url, text: 'article' }] }))
  const fiber = ctx.plugin(plugin, { apiKey: TEST_KEY })
  await fiber
  assert.equal((await ctx.web.search({ query: 'test' })).sources[0].url, url)
  assert.equal((await ctx.web.fetch({ url })).body.content, 'article')
  await fiber.dispose()
  await assert.rejects(ctx.web.search({ query: 'test' }), hasCode('WEB_PROVIDER_CONFIGURED_MISSING'))
  await assert.rejects(ctx.web.fetch({ url }), hasCode('WEB_PROVIDER_CONFIGURED_MISSING'))
})

test('apply rejects an invalid baseURL, search type, or credential reference', () => {
  assert.throws(() => registerPlugin({ baseURL: 'not a url' }), /baseURL is not a valid URL/)
  assert.throws(() => registerPlugin({ searchType: 'made-up' }), /searchType must be one of/)
  assert.throws(() => registerPlugin({ apiKeyEnv: '1NOT-A-REF' }), /apiKeyEnv must be an environment variable name/)
})

test('search sends the configured Exa request and maps the returned sources', async (t) => {
  const { search } = registerPlugin({
    searchNumResults: 5,
    searchMaxSnippetChars: 30,
    searchSummaries: true,
    searchIncludeDomains: ['docs.example'],
    searchExcludeDomains: ['blocked.example'],
  })
  const calls = stubFetch(t, () => jsonResponse({
    results: [
      {
        url: 'https://one.example/page',
        title: '  First result  ',
        highlights: ['alpha   beta', ' gamma '],
        summary: '  A summary  ',
        publishedDate: '2026-11-30T12:00:00Z',
      },
      { url: 'https://one.example/page', title: 'Duplicate' },
      { url: 'ftp://not-http.example/file' },
      {
        url: 'https://two.example/page',
        text: '  plain   page text  ',
        summary: '   ',
      },
    ],
  }))

  const result = await search.search({ query: '  safe query  ', maxResults: 3 })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.exa.ai/search')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.redirect, 'error')
  assert.deepEqual(calls[0].body, {
    query: 'safe query',
    type: 'auto',
    numResults: 3,
    contents: { highlights: true, summary: { query: 'safe query' } },
    includeDomains: ['docs.example'],
    excludeDomains: ['blocked.example'],
  })
  const headers = new Headers(calls[0].init.headers)
  assert.equal(headers.get('x-api-key'), TEST_KEY)
  assert.equal(headers.get('content-type'), 'application/json')
  assert.match(headers.get('user-agent') ?? '', /^deepseek-harness-web-search-exa\//)
  assert.ok(calls[0].init.signal instanceof AbortSignal)

  const expected: WebSearchSource[] = [
    {
      url: 'https://one.example/page',
      title: 'First result',
      snippet: 'alpha beta … gamma',
      summary: 'A summary',
      publishedAt: '2026-11-30',
    },
    {
      url: 'https://two.example/page',
      snippet: 'plain page text',
    },
  ]
  assert.deepEqual(result, { sources: expected, truncated: false })
})

test('search omits disabled contents options and falls back to page text for snippets', async (t) => {
  const { search } = registerPlugin({ searchHighlights: false })
  const calls = stubFetch(t, () => jsonResponse({
    results: [{
      url: 'https://example.test/page',
      text: '  full   page  text ',
      summary: 'must not be returned',
    }],
  }))

  const result = await search.search({ query: 'query', maxResults: 2 })

  assert.deepEqual(calls[0].body, { query: 'query', type: 'auto', numResults: 2 })
  assert.deepEqual(result, {
    sources: [{ url: 'https://example.test/page', snippet: 'full page text' }],
    truncated: false,
  })
})

test('invalid search requests fail before making an HTTP request', async (t) => {
  const { search } = registerPlugin()
  const calls = stubFetch(t, () => jsonResponse({ results: [] }))

  await assert.rejects(search.search({ query: '   ' }), hasCode('WEB_PROVIDER_ERROR'))
  await assert.rejects(search.search({ query: 'query', maxResults: 0 }), hasCode('WEB_PROVIDER_ERROR'))
  assert.equal(calls.length, 0)
})

test('missing credentials and invalid fetch URLs fail before making an HTTP request', async (t) => {
  const { search, fetch } = registerPlugin({
    apiKey: '',
    apiKeyEnv: 'EXA_TEST_MISSING_KEY_FOR_WEB_SEARCH',
  })
  const calls = stubFetch(t, () => jsonResponse({ results: [] }))

  await assert.rejects(search.search({ query: 'query' }), hasCode('WEB_PROVIDER_CREDENTIAL_MISSING'))
  await assert.rejects(fetch.fetch({ url: 'not a url' }), hasCode('WEB_INVALID_URL'))
  assert.equal(calls.length, 0)
})

test('fetch requests extracted text and reports the returned URL and truncation state', async (t) => {
  const requested = 'https://requested.example/article'
  const { fetch } = registerPlugin({ fetchMaxCharacters: 10 })
  const calls = stubFetch(t, () => jsonResponse(calls.length === 1
    ? {
        results: [{ url: 'https://final.example/article', text: '# Extracted' }],
        statuses: [{ id: requested, status: 'success' }],
      }
    : {
        results: [
          { url: 'https://final.example/article', text: 'unrelated result' },
          { url: requested, text: '0123456789' },
        ],
        statuses: [{ id: requested, status: 'success' }],
      }))

  const first = await fetch.fetch({ url: `  ${requested}  ` })
  assert.deepEqual(calls[0].body, {
    ids: [requested],
    text: { maxCharacters: 10 },
    maxAgeHours: 0,
    livecrawlTimeout: 15000,
  })
  assert.equal(calls[0].url, 'https://api.exa.ai/contents')
  assert.deepEqual(first, {
    url: 'https://final.example/article',
    statusCode: 200,
    body: { kind: 'text', content: '# Extracted' },
    truncated: true,
  })

  const second = await fetch.fetch({ url: requested })
  assert.deepEqual(second, {
    url: requested,
    statusCode: 200,
    body: { kind: 'text', content: '0123456789' },
    truncated: true,
  })
})

test('fetch surfaces an Exa status failure as a provider error', async (t) => {
  const requested = 'https://requested.example/article'
  const { fetch } = registerPlugin()
  stubFetch(t, () => jsonResponse({
    results: [],
    statuses: [{ id: requested, status: 'error', error: '  blocked by site  ' }],
  }))

  await assert.rejects(
    fetch.fetch({ url: requested }),
    (error: unknown) => {
      assert.ok(error instanceof WebError)
      assert.equal(error.code, 'WEB_PROVIDER_ERROR')
      assert.match(error.message, /blocked by site/u)
      return true
    },
  )
})

test('fetch treats missing or empty extracted content as a provider error', async (t) => {
  const requested = 'https://requested.example/article'
  const { fetch } = registerPlugin()
  const responses = [
    jsonResponse({
      results: [{ url: requested, text: '   ' }],
      statuses: [{ id: requested, status: 'success' }],
    }),
    jsonResponse({ results: [], statuses: [] }),
  ]
  stubFetch(t, () => responses.shift() ?? new Response('unexpected request', { status: 500 }))

  await assert.rejects(fetch.fetch({ url: requested }), hasCode('WEB_PROVIDER_ERROR'))
  await assert.rejects(fetch.fetch({ url: requested }), hasCode('WEB_PROVIDER_ERROR'))
})

test('API errors and malformed JSON use stable web error codes', async (t) => {
  const { search } = registerPlugin()
  const responses = [
    jsonResponse({ error: 'bad credential' }, 401),
    new Response('{not json', { status: 200 }),
  ]
  stubFetch(t, () => responses.shift() ?? new Response('unexpected request', { status: 500 }))

  await assert.rejects(
    search.search({ query: 'query' }),
    (error: unknown) => {
      assert.ok(error instanceof WebError)
      assert.equal(error.code, 'WEB_PROVIDER_CREDENTIAL_MISSING')
      assert.match(error.message, /HTTP 401\): bad credential/u)
      return true
    },
  )
  await assert.rejects(search.search({ query: 'query' }), hasCode('WEB_PROVIDER_ERROR'))
})

test('a caller abort stops an in-flight request with WEB_ABORTED', async (t) => {
  const { search } = registerPlugin()
  const controller = new AbortController()
  const reason = new Error('caller cancelled')
  let started!: () => void
  const requestStarted = new Promise<void>((resolve) => { started = resolve })
  let seenSignal: AbortSignal | undefined

  stubFetch(t, ({ init }) => {
    seenSignal = init.signal ?? undefined
    started()
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason ?? new Error('aborted'))
      }, { once: true })
    })
  })

  const pending = search.search({ query: 'query' }, controller.signal)
  await requestStarted
  assert.equal(seenSignal?.aborted, false)
  controller.abort(reason)

  await assert.rejects(
    pending,
    (error: unknown) => {
      assert.ok(error instanceof WebError)
      assert.equal(error.code, 'WEB_ABORTED')
      assert.equal(error.cause, reason)
      return true
    },
  )
})

test('an already-aborted caller signal fails without starting a request', async (t) => {
  const { search } = registerPlugin()
  const calls = stubFetch(t, () => jsonResponse({ results: [] }))
  const reason = new Error('already cancelled')

  await assert.rejects(
    search.search({ query: 'query' }, AbortSignal.abort(reason)),
    (error: unknown) => {
      assert.ok(error instanceof WebError)
      assert.equal(error.code, 'WEB_ABORTED')
      assert.equal(error.cause, reason)
      return true
    },
  )
  assert.equal(calls.length, 0)
})
