import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer } from '../src/diagram-renderer.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// These are real asynchronous engines, controlled through explicit start and
// completion signals. No browser, DOM emulation, timers, or microtask polling.
function controlledEngine(count) {
  const slots = Array.from({ length: count }, () => ({
    started: deferred(),
    completion: deferred(),
  }));
  const calls = [];
  let running = 0;
  let maxRunning = 0;
  return {
    slots,
    calls,
    get running() { return running; },
    get maxRunning() { return maxRunning; },
    async renderSvg(request, isActive) {
      const slot = slots[calls.length];
      calls.push(request);
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      slot.started.resolve({ request, isActive });
      try {
        return await slot.completion.promise;
      } finally {
        running -= 1;
      }
    },
  };
}

function fixture(engine) {
  const created = [];
  const revoked = [];
  const renderer = createDiagramRenderer({
    renderSvg: engine.renderSvg,
    createImageUrl(svg) {
      created.push(svg);
      return `blob:diagram-${created.length}`;
    },
    revokeImageUrl(url) { revoked.push(url); },
  });
  return { renderer, created, revoked };
}

test('submissions run FIFO with one engine operation and pass requests by identity', async () => {
  const engine = controlledEngine(3);
  const { renderer, created, revoked } = fixture(engine);
  const requests = [{ code: 'a', theme: 'dark' }, { code: 'b' }, { code: 'c' }];
  const tasks = requests.map(request => renderer.submit(request));

  for (let index = 0; index < tasks.length; index += 1) {
    const { request, isActive } = await engine.slots[index].started.promise;
    assert.equal(request, requests[index]);
    assert.equal(isActive(), true);
    assert.equal(engine.calls.length, index + 1);
    assert.equal(engine.running, 1);
    engine.slots[index].completion.resolve(`<svg>${index}</svg>`);
    const lease = await tasks[index].result;
    assert.equal(lease.status, 'ready');
    assert.equal(lease.url, `blob:diagram-${index + 1}`);
    assert.equal(isActive(), false, 'adapter is inactive after outcome delivery');
    lease.release();
  }

  assert.equal(engine.maxRunning, 1);
  assert.deepEqual(created, ['<svg>0</svg>', '<svg>1</svg>', '<svg>2</svg>']);
  assert.deepEqual(revoked, ['blob:diagram-1', 'blob:diagram-2', 'blob:diagram-3']);
});

test('queued cancellation resolves without waiting and skips the engine entirely', async () => {
  const engine = controlledEngine(2);
  const { renderer, created } = fixture(engine);
  const first = renderer.submit('first');
  await engine.slots[0].started.promise;
  const skipped = renderer.submit('skip');
  const last = renderer.submit('last');
  skipped.cancel();
  skipped.cancel();
  assert.deepEqual(await skipped.result, { status: 'cancelled' });
  assert.deepEqual(engine.calls, ['first']);

  engine.slots[0].completion.resolve('<svg>first</svg>');
  (await first.result).release();
  await engine.slots[1].started.promise;
  assert.deepEqual(engine.calls, ['first', 'last']);
  engine.slots[1].completion.resolve('<svg>last</svg>');
  (await last.result).release();
  assert.deepEqual(created, ['<svg>first</svg>', '<svg>last</svg>']);
});

for (const completion of ['success', 'failure']) {
  test(`executing cancellation retains its queue slot until engine ${completion}`, async () => {
    const engine = controlledEngine(2);
    const { renderer, created, revoked } = fixture(engine);
    const old = renderer.submit('old');
    const { isActive } = await engine.slots[0].started.promise;
    const next = renderer.submit('next');
    old.cancel();
    old.cancel();
    assert.equal(isActive(), false);
    assert.deepEqual(await old.result, { status: 'cancelled' });
    assert.equal(engine.running, 1, 'cancel does not stop the engine');
    assert.deepEqual(engine.calls, ['old']);
    assert.deepEqual(created, []);

    if (completion === 'success') engine.slots[0].completion.resolve('<svg>stale</svg>');
    else engine.slots[0].completion.reject(new Error('late engine failure'));
    await engine.slots[1].started.promise;
    assert.equal(engine.maxRunning, 1, 'next cannot overlap even a cancelled engine');
    assert.deepEqual(created, [], 'stale success never allocates an image URL');
    engine.slots[1].completion.resolve('<svg>next</svg>');
    const lease = await next.result;
    assert.equal(lease.status, 'ready');
    lease.release();
    assert.deepEqual(await old.result, { status: 'cancelled' });
    assert.deepEqual(created, ['<svg>next</svg>']);
    assert.deepEqual(revoked, ['blob:diagram-1']);
  });
}

test('cancel after engine resolution but before its continuation never creates a URL', async () => {
  const engine = controlledEngine(2);
  const { renderer, created, revoked } = fixture(engine);
  const task = renderer.submit({ code: 'stale' });
  await engine.slots[0].started.promise;
  engine.slots[0].completion.resolve('<svg>stale</svg>');
  task.cancel();
  assert.deepEqual(await task.result, { status: 'cancelled' });
  // A queued cancelled sentinel's result alone would not prove the engine drained.
  // An actual next engine call provides that explicit completion barrier instead.
  const barrier = renderer.submit('barrier');
  await engine.slots[1].started.promise;
  assert.deepEqual(created, []);
  engine.slots[1].completion.resolve('<svg>barrier</svg>');
  (await barrier.result).release();
  assert.deepEqual(revoked, ['blob:diagram-1']);
});

for (const failure of ['render sync throw', 'render async reject', 'create throw']) {
  test(`${failure} resolves an Error outcome and does not poison subsequent requests`, async () => {
    const expected = new Error(failure);
    const created = [];
    const revoked = [];
    const renderer = createDiagramRenderer({
      renderSvg(request) {
        if (request === 'bad' && failure === 'render sync throw') throw expected;
        if (request === 'bad' && failure === 'render async reject') return Promise.reject(expected);
        return Promise.resolve(request);
      },
      createImageUrl(svg) {
        if (svg === 'bad') throw expected;
        created.push(svg);
        return `blob:${svg}`;
      },
      revokeImageUrl(url) { revoked.push(url); },
    });
    const bad = renderer.submit('bad');
    const good = renderer.submit('good');
    const outcome = await bad.result;
    assert.deepEqual(outcome, { status: 'error', error: expected });
    bad.cancel();
    assert.equal(await bad.result, outcome, 'cancel cannot rewrite an already delivered error');
    const lease = await good.result;
    assert.equal(lease.status, 'ready');
    lease.release();
    assert.deepEqual(created, ['good']);
    assert.deepEqual(revoked, ['blob:good']);
  });
}

test('a string rejection still resolves to an Error outcome', async () => {
  const renderer = createDiagramRenderer({
    renderSvg: () => Promise.reject('engine failed'),
    createImageUrl: () => assert.fail('failed render must not allocate a URL'),
    revokeImageUrl: () => {},
  });
  const outcome = await renderer.submit({}).result;
  assert.equal(outcome.status, 'error');
  assert.ok(outcome.error instanceof Error);
  assert.equal(outcome.error.message, 'engine failed');
});

test('ready transfers ownership: later repeated cancel never revokes, release does once', async () => {
  const engine = controlledEngine(1);
  const { renderer, revoked } = fixture(engine);
  const task = renderer.submit('ready');
  await engine.slots[0].started.promise;
  engine.slots[0].completion.resolve('<svg/>');
  const lease = await task.result;
  assert.equal(lease.status, 'ready');
  task.cancel();
  task.cancel();
  assert.equal(await task.result, lease);
  assert.deepEqual(revoked, []);
  lease.release();
  lease.release();
  task.cancel();
  assert.deepEqual(revoked, ['blob:diagram-1']);
});

test('each ready lease owns its URL independently of later queued results', async () => {
  const engine = controlledEngine(2);
  const { renderer, revoked } = fixture(engine);
  const first = renderer.submit('first');
  const second = renderer.submit('second');
  await engine.slots[0].started.promise;
  engine.slots[0].completion.resolve('first');
  const firstLease = await first.result;
  await engine.slots[1].started.promise;
  assert.deepEqual(revoked, [], 'starting another render does not revoke existing leases');
  engine.slots[1].completion.resolve('second');
  const secondLease = await second.result;
  firstLease.release();
  assert.deepEqual(revoked, ['blob:diagram-1']);
  second.cancel();
  secondLease.release();
  assert.deepEqual(revoked, ['blob:diagram-1', 'blob:diagram-2']);
});
