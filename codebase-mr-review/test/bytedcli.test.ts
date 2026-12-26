import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBytedcli, interpretOutcome, interpretRawOutcome, type CommandOutcome, type CommandRunner } from '../src/bytedcli.ts'

function outcome(partial: Partial<CommandOutcome>): CommandOutcome {
  return { exitCode: 0, stdout: '', stderr: '', ...partial }
}

function envelope(status: 'success' | 'error', data: unknown, error?: Record<string, unknown>): string {
  return JSON.stringify(status === 'success' ? { status, data } : { status, data: null, error })
}

test('successful envelope returns its data and prepends --json', async () => {
  const seen: string[][] = []
  const run: CommandRunner = async (argv) => {
    seen.push([...argv])
    return outcome({ stdout: envelope('success', { hello: 'world' }) })
  }
  const cli = createBytedcli({ command: 'bytedcli', timeoutMs: 1000, maxOutputBytes: 10000, run })
  const result = await cli.json<{ hello: string }>(['codebase', 'user', 'get', '@me'], new AbortController().signal)
  assert.deepEqual(result, { ok: true, value: { hello: 'world' } })
  assert.deepEqual(seen, [['bytedcli', '--json', 'codebase', 'user', 'get', '@me']])
})

test('failure envelopes classify auth, not-found, rate limit and generic errors', () => {
  const auth = interpretOutcome(outcome({ exitCode: 1, stdout: envelope('error', null, { code: 'Unauthorized', message: 'Please log in' }) }))
  assert.equal(auth.ok, false)
  assert.equal(!auth.ok && auth.failure.code, 'unauthenticated')
  const missing = interpretOutcome(outcome({ exitCode: 1, stdout: envelope('error', null, { code: 'NotFound.MergeRequest', message: 'not found' }) }))
  assert.equal(!missing.ok && missing.failure.code, 'not-found')
  const limited = interpretOutcome(outcome({ exitCode: 1, stdout: envelope('error', null, { code: 'RateLimited', message: 'too many requests' }) }))
  assert.equal(!limited.ok && limited.failure.code, 'rate-limited')
  const generic = interpretOutcome(outcome({ exitCode: 1, stdout: envelope('error', null, { code: 'Boom', message: 'something else' }) }))
  assert.equal(!generic.ok && generic.failure.code, 'unavailable')
})

test('timeouts and killed processes are marked as unknown outcomes', () => {
  const timeout = interpretOutcome(outcome({ exitCode: null, timedOut: true }))
  assert.equal(!timeout.ok && timeout.failure.code, 'timeout')
  assert.equal(!timeout.ok && timeout.failure.unknown, true)
  const killed = interpretOutcome(outcome({ exitCode: null, signal: 'SIGKILL' }))
  assert.equal(!killed.ok && killed.failure.unknown, true)
  const missing = interpretOutcome(outcome({ exitCode: null, spawnError: Object.assign(new Error('nope'), { code: 'ENOENT' }) }))
  assert.equal(!missing.ok && missing.failure.code, 'missing')
  const tooLarge = interpretOutcome(outcome({ exitCode: null, tooLarge: true }))
  assert.equal(!tooLarge.ok && tooLarge.failure.code, 'too-large')
})

test('invalid JSON is a failure, not a crash', () => {
  const invalid = interpretOutcome(outcome({ exitCode: 0, stdout: 'not json' }))
  assert.equal(invalid.ok, false)
  assert.equal(!invalid.ok && invalid.failure.code, 'unavailable')
})

test('caller cancellation rejects and does not look like a host failure', async () => {
  const controller = new AbortController()
  let called = false
  const run: CommandRunner = (_argv, signal) => new Promise((_resolve, reject) => {
    called = true
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
  const cli = createBytedcli({ command: 'bytedcli', timeoutMs: 1000, maxOutputBytes: 10000, run })
  const pending = cli.json(['codebase', 'user', 'get', '@me'], controller.signal)
  controller.abort(new Error('stop'))
  await assert.rejects(pending, /stop/)
  assert.equal(called, true)

  const alreadyAborted = new AbortController()
  alreadyAborted.abort(new Error('before'))
  let invoked = false
  const cli2 = createBytedcli({
    command: 'bytedcli', timeoutMs: 1000, maxOutputBytes: 10000,
    run: async () => { invoked = true; return outcome({ stdout: envelope('success', {}) }) },
  })
  await assert.rejects(cli2.json([], alreadyAborted.signal), /before/)
  assert.equal(invoked, false)
})

test('raw reads return the API body and reject an error inside HTTP 200', async () => {
  const seen: string[][] = []
  const cli = createBytedcli({ command: 'bytedcli', timeoutMs: 1000, maxOutputBytes: 10000,
    run: async argv => {
      seen.push([...argv])
      if (seen.length === 1) return outcome({ stdout: JSON.stringify({ Result: { Repository: { Id: '965346' } } }) })
      return outcome({ stdout: JSON.stringify({ ResponseMetadata: { Error: { Code: 'NotFound.Repository', Message: 'repository not found' } } }) })
    },
  })
  const signal = new AbortController().signal
  assert.deepEqual(await cli.raw(['GetRepository'], signal), { ok: true, value: { Result: { Repository: { Id: '965346' } } } })
  assert.deepEqual(seen.at(-1), ['bytedcli', '--json', 'codebase', 'api', 'GetRepository'])
  const error = await cli.raw(['GetRepository'], signal)
  assert.equal(error.ok, false)
  assert.equal(!error.ok && error.failure.code, 'not-found')
  assert.equal(interpretRawOutcome(outcome({ stdout: 'not json' })).ok, false)
})
