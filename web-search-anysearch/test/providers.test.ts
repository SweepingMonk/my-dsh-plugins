import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test, { type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { WebError, WebRuntime } from '@deepseek-ai/dsh-web'
import * as plugin from '../src/index.ts'

const searchProvider = 'anysearch-search'
const fetchProvider = 'anysearch-fetch'
const url = 'https://example.org/article'
const ok = (data: unknown) => Response.json({ code: 0, data })
const code = (expected: string) => (error: unknown) => error instanceof WebError && error.code === expected

async function setup(t: TestContext, config = {}, selection = { searchProvider, fetchProvider }) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  const credentials = { resolve: async (_ref: string): Promise<{ value: string } | undefined> => undefined }
  ctx.provide('credentials', credentials as unknown as Context['credentials'])
  await ctx.plugin(WebRuntime, selection)
  const requests: Request[] = []
  const http = { respond: async (_request: Request): Promise<Response> => ok({ results: [] }) }
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const request = new Request(input, init)
    requests.push(request)
    return http.respond(request)
  })
  const mount = () => ctx.plugin(plugin, config)
  const fiber = mount()
  await fiber
  return { ctx, web: ctx.web, credentials, requests, http, fiber, mount }
}

test('bundle only inserts its own plugin and does not select a provider', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.doesNotMatch(patch, /searchProvider|fetchProvider|\bid:\s*['"]?web['"]?\s*$/m)
  assert.match(patch, /- insert:/)
})

test('registration and removal leave explicitly selected backends alone', async t => {
  const { web, requests, fiber } = await setup(t, {}, { searchProvider: 'existing', fetchProvider: 'http' })
  web.registerSearchProvider({ id: 'existing', available: () => true, search: async () => ({ sources: [], content: 'existing', truncated: false }) })
  web.registerFetchProvider({ id: 'http', available: () => true, fetch: async () => ({ url, statusCode: 204, body: { kind: 'text', content: '' }, truncated: false }) })
  assert.deepEqual(web.listProviders().search.map(p => p.id), [searchProvider, 'existing'])
  assert.deepEqual(web.listProviders().fetch.map(p => p.id), [fetchProvider, 'http'])
  assert.equal((await web.search({ query: 'hello' })).content, 'existing')
  assert.equal((await web.fetch({ url })).statusCode, 204)
  assert.equal(requests.length, 0)
  await fiber.dispose()
  assert.deepEqual(web.listProviders(), { search: [{ id: 'existing' }], fetch: [{ id: 'http' }] })
})

test('anonymous search limits results, filters unusable URLs and preserves citations', async t => {
  const { web, requests, http } = await setup(t, { searchMaxSnippetChars: 2 })
  http.respond = async () => ok({ results: [
    { content: 'no URL' }, { url: 'file:///tmp/test' },
    { url, title: ' A ', snippet: ' ', content: '中🌐文', published_at: '2026-12-21' },
    { url, snippet: 'Hi', published_at: '3 hours ago' }, { url },
  ] })
  assert.deepEqual(await web.search({ query: ' test ', maxResults: 2 }), {
    sources: [{ url, title: 'A', snippet: '中🌐', publishedAt: '2026-12-21' }, { url, snippet: 'Hi' }], truncated: true,
  })
  const req = requests[0]
  assert.equal(req.url, 'https://api.anysearch.com/v1/search')
  assert.equal(req.method, 'POST')
  assert.equal(req.redirect, 'error')
  assert.equal(req.headers.has('authorization'), false)
  assert.deepEqual(await req.json(), { query: 'test', max_results: 2 })
  http.respond = async () => ok({ results: [] })
  assert.deepEqual(await web.search({ query: 'empty', maxResults: 20 }), { sources: [], truncated: false })
  assert.deepEqual(await requests[1].json(), { query: 'empty', max_results: 8 })
})

test('extract sends only the URL, caps Unicode text and observes rotated credentials', async t => {
  const { web, requests, http, credentials } = await setup(t, { fetchMaxCharacters: 2, apiKeyEnv: 'MY_KEY' })
  credentials.resolve = async ref => { assert.equal(ref, 'MY_KEY'); return { value: 'first' } }
  http.respond = async () => ok({ url, content: '🌐文本' })
  assert.deepEqual(await web.fetch({ url }), { url, statusCode: 200, body: { kind: 'text', content: '🌐文' }, truncated: true })
  assert.equal(requests[0].url, 'https://api.anysearch.com/v1/extract')
  assert.deepEqual(await requests[0].json(), { url })
  credentials.resolve = async () => ({ value: 'second' })
  http.respond = async () => ok({ results: [] })
  await web.search({ query: 'test' })
  assert.deepEqual(requests.map(r => r.headers.get('authorization')), ['Bearer first', 'Bearer second'])
})

test('rejects invalid input or failed credential lookup before HTTP', async t => {
  const { web, requests, credentials } = await setup(t)
  for (const url of ['file:///a', 'https://user:pass@example.com', 'https://example.org/' + '大'.repeat(6000)]) {
    await assert.rejects(web.fetch({ url }), code('WEB_INVALID_URL'))
  }
  await assert.rejects(web.search({ query: ' ' }), code('WEB_PROVIDER_ERROR'))
  await assert.rejects(web.search({ query: 'q', maxResults: 0 }), code('WEB_PROVIDER_ERROR'))
  credentials.resolve = async () => { throw new Error('unavailable') }
  await assert.rejects(web.fetch({ url }), code('WEB_PROVIDER_ERROR'))
  assert.equal(requests.length, 0)
})

test('auth failure blocks both operations until credential update; no anonymous retries or key disclosure', async t => {
  const { ctx, web, credentials, http, requests } = await setup(t)
  credentials.resolve = async () => ({ value: 'secret-test' })
  http.respond = async () => Response.json({ message: 'secret-test' }, { status: 401 })
  await assert.rejects(web.search({ query: 'test' }), e => e instanceof WebError && /401/.test(e.message) && !e.message.includes('secret-test'))
  ctx.emit('credentials/reference-updated', credentialRef('UNRELATED'))
  await assert.rejects(web.fetch({ url }), code('WEB_PROVIDER_CONFIGURED_UNAVAILABLE'))
  assert.equal(requests.length, 1)
  ctx.emit('credentials/reference-updated', credentialRef('ANYSEARCH_API_KEY'))
  http.respond = async () => ok({ url, content: 'ok' })
  assert.equal((await web.fetch({ url })).body.content, 'ok')
})

test('late 403 for a replaced key does not disable the new key', async t => {
  const { ctx, web, credentials, http } = await setup(t)
  credentials.resolve = async () => ({ value: 'old' })
  const started = Promise.withResolvers<void>()
  const first = Promise.withResolvers<Response>()
  http.respond = async () => { started.resolve(); return first.promise }
  const search = web.search({ query: 'test' })
  await started.promise
  credentials.resolve = async () => ({ value: 'new' })
  ctx.emit('credentials/reference-updated', credentialRef('ANYSEARCH_API_KEY'))
  first.resolve(new Response(null, { status: 403 }))
  await assert.rejects(search, code('WEB_PROVIDER_ERROR'))
  http.respond = async () => ok({ results: [] })
  await web.search({ query: 'new' })
})

test('invalid payloads, oversized bodies, upstream limits and blocked extraction fail explicitly', async t => {
  const { web, http } = await setup(t)
  for (const response of [new Response('{'), ok({}), Response.json({ code: -1, data: { results: [] } }),
    ok({ results: [], extra: 'x'.repeat(4 * 1024 * 1024) })]) {
    http.respond = async () => response
    await assert.rejects(web.search({ query: 'q' }), code('WEB_PROVIDER_ERROR'))
  }
  for (const status of [402, 429]) {
    http.respond = async () => new Response('error', { status })
    await assert.rejects(web.search({ query: 'q' }), new RegExp(`HTTP ${status}`))
  }
  http.respond = async () => ok({ url, content: '' })
  await assert.rejects(web.fetch({ url }), code('WEB_PROVIDER_ERROR'))
  http.respond = async () => Response.json({ error_code: 'extract_target_blocked' }, { status: 422 })
  await assert.rejects(web.fetch({ url }), code('WEB_BLOCKED_URL'))
})

test('pre-cancelled and cancelled credential lookups never send a request', async t => {
  const { web, requests, credentials } = await setup(t)
  await assert.rejects(web.fetch({ url }, AbortSignal.abort()), code('WEB_ABORTED'))
  const pending = Promise.withResolvers<undefined>()
  const started = Promise.withResolvers<void>()
  credentials.resolve = () => { started.resolve(); return pending.promise }
  const caller = new AbortController()
  const result = web.fetch({ url }, caller.signal)
  await started.promise
  caller.abort()
  await assert.rejects(result, code('WEB_ABORTED'))
  pending.resolve(undefined)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(requests.length, 0)
})

test('caller cancellation is isolated from a parallel extraction on the same client', async t => {
  const { web, http } = await setup(t)
  const caller = new AbortController()
  const searchStarted = Promise.withResolvers<AbortSignal>()
  const fetchStarted = Promise.withResolvers<AbortSignal>()
  const late = Promise.withResolvers<Response>()
  const page = Promise.withResolvers<Response>()
  http.respond = async req => {
    if (req.url.endsWith('/search')) {
      searchStarted.resolve(req.signal)
      return late.promise
    }
    fetchStarted.resolve(req.signal)
    return page.promise
  }
  const search = web.search({ query: 'q' }, caller.signal)
  const extract = web.fetch({ url })
  const [searchSignal, fetchSignal] = await Promise.all([searchStarted.promise, fetchStarted.promise])
  caller.abort()
  await assert.rejects(search, code('WEB_ABORTED'))
  assert.ok(searchSignal.aborted)
  assert.equal(fetchSignal.aborted, false)
  late.resolve(ok({ results: [] }))
  page.resolve(ok({ url, content: 'visible...(content truncated)' }))
  assert.equal((await extract).truncated, true)
})

test('timeout aborts HTTP and discards a late result', async t => {
  const { web, http } = await setup(t, { fetchTimeoutMs: 100 })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const started = Promise.withResolvers<AbortSignal>()
  const late = Promise.withResolvers<Response>()
  http.respond = async req => { started.resolve(req.signal); return late.promise }
  const result = web.fetch({ url })
  const signal = await started.promise
  t.mock.timers.tick(100)
  await assert.rejects(result, code('WEB_FETCH_TIMEOUT'))
  assert.ok(signal.aborted)
  late.resolve(ok({ url, content: 'late' }))
})

test('unloading cancels active HTTP, unregisters providers and allows clean replacement', async t => {
  const { web, http, fiber, mount } = await setup(t)
  const started = Promise.withResolvers<AbortSignal>()
  const late = Promise.withResolvers<Response>()
  http.respond = async req => { started.resolve(req.signal); return late.promise }
  const result = assert.rejects(web.search({ query: 'q' }), code('WEB_ABORTED'))
  const signal = await started.promise
  await fiber.dispose()
  await result
  assert.ok(signal.aborted)
  await assert.rejects(web.fetch({ url }), code('WEB_PROVIDER_CONFIGURED_MISSING'))
  await mount()
  late.resolve(new Response(null, { status: 401 }))
  http.respond = async () => ok({ results: [] })
  await web.search({ query: 'new' })
})
