import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer, type DiagramTask } from '../src/diagram-renderer.ts';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// These are real asynchronous engines, controlled through explicit start and
// completion signals. No browser, DOM emulation, timers, or microtask polling.
function controlledEngine<Request>(count: number) {
  const slots = Array.from({ length: count }, () => ({
    started: deferred<{ request: Request; isActive: () => boolean }>(),
    completion: deferred<string>(),
  }));
  const calls: Request[] = [];
  let running = 0;
  let maxRunning = 0;
  return {
    slots,
    calls,
    get running() { return running; },
    get maxRunning() { return maxRunning; },
    async renderSvg(request: Request, isActive: () => boolean) {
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

type ControlledEngine<Request> = ReturnType<typeof controlledEngine<Request>>;

function fixture<Request>(engine: ControlledEngine<Request>) {
  const created: string[] = [];
  const revoked: string[] = [];
  const renderer = createDiagramRenderer<Request>({
    renderSvg: engine.renderSvg,
    createImageUrl(svg) {
      created.push(svg);
      return `blob:diagram-${created.length}`;
    },
    revokeImageUrl(url) { revoked.push(url); },
  });
  return { renderer, created, revoked };
}

async function readyArtifact(task: DiagramTask) {
  const result = await task.result;
  assert.equal(result.status, 'ready');
  return result.artifact;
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
    assert.equal(lease.artifact.value, `blob:diagram-${index + 1}`);
    assert.equal(isActive(), false, 'adapter is inactive after outcome delivery');
    lease.artifact.release();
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
  (await readyArtifact(first)).release();
  await engine.slots[1].started.promise;
  assert.deepEqual(engine.calls, ['first', 'last']);
  engine.slots[1].completion.resolve('<svg>last</svg>');
  (await readyArtifact(last)).release();
  assert.deepEqual(created, ['<svg>first</svg>', '<svg>last</svg>']);
});

test('each yield precedes re-selection, including priority changes and cancellation during the pause', async () => {
  const pauses = Array.from({ length: 3 }, () => ({
    entered: deferred<void>(), resume: deferred<void>(),
  }));
  const calls: string[] = [];
  let yields = 0;
  const renderer = createDiagramRenderer<string>({
    renderSvg(request) { calls.push(request); return request; },
    createImageUrl: svg => svg, revokeImageUrl() {},
    yieldToMain() {
      const pause = pauses[yields++];
      pause.entered.resolve();
      return pause.resume.promise;
    },
  });
  const ahead = renderer.submit('ahead', 'nearby');
  const first = renderer.submit('first', 'visible');
  const behind = renderer.submit('behind', 'visible');
  const obsolete = renderer.submit('obsolete', 'nearby');
  await pauses[0].entered.promise;
  assert.deepEqual(calls, ['first']);
  assert.equal(first.cancelIfQueued(), false);
  assert.equal(obsolete.cancelIfQueued(), true);
  ahead.setPriority('visible');
  behind.setPriority('nearby');
  const live = renderer.submit('stream', 'live');
  pauses[0].resume.resolve();
  await pauses[1].entered.promise;
  assert.deepEqual(calls, ['first', 'stream']);
  pauses[1].resume.resolve();
  await pauses[2].entered.promise;
  assert.deepEqual(calls, ['first', 'stream', 'ahead']);
  pauses[2].resume.resolve();
  for (const task of [first, live, ahead, behind]) (await readyArtifact(task)).release();
  assert.equal((await obsolete.result).status, 'cancelled');
  assert.deepEqual(calls, ['first', 'stream', 'ahead', 'behind']);
  assert.equal(yields, 3);
});

test('a rejected browser yield does not poison the serial queue', async () => {
  const renderer = createDiagramRenderer<string>({
    renderSvg: request => request, createImageUrl: svg => svg, revokeImageUrl() {},
    yieldToMain: () => Promise.reject(new Error('aborted')),
  });
  const tasks = ['a', 'b'].map(code => renderer.submit(code));
  for (const task of tasks) (await readyArtifact(task)).release();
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
    lease.artifact.release();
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
  (await readyArtifact(barrier)).release();
  assert.deepEqual(revoked, ['blob:diagram-1']);
});

for (const failure of ['render sync throw', 'render async reject', 'create throw']) {
  test(`${failure} resolves an Error outcome and does not poison subsequent requests`, async () => {
    const expected = new Error(failure);
    const created: string[] = [];
    const revoked: string[] = [];
    const renderer = createDiagramRenderer<string>({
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
    lease.artifact.release();
    assert.deepEqual(created, ['good']);
    assert.deepEqual(revoked, ['blob:good']);
  });
}

test('a string rejection still resolves to an Error outcome', async () => {
  const renderer = createDiagramRenderer<unknown>({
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
  lease.artifact.release();
  lease.artifact.release();
  task.cancel();
  assert.deepEqual(revoked, ['blob:diagram-1']);
});

test('a slow first decode delays ready but not the next engine operation', async () => {
  const decoding = deferred<void>();
  const started = deferred<void>();
  const revoked: string[] = [];
  const renderer = createDiagramRenderer<string>({
    renderSvg: code => code,
    createImageUrl: svg => `blob:${svg}`,
    revokeImageUrl: url => revoked.push(url),
    decodeImage(url) {
      if (url === 'blob:a') {
        started.resolve();
        return decoding.promise;
      }
    },
  });
  const first = renderer.submit('a');
  const second = renderer.submit('b');
  const order: string[] = [];
  first.result.then(() => order.push('a'));
  await started.promise;
  const later = await second.result;
  assert.equal(later.status, 'ready');
  assert.equal(later.artifact.value, 'blob:b');
  assert.deepEqual(order, []);
  assert.equal(first.cancelIfQueued(), false);
  decoding.resolve();
  const earlier = await first.result;
  assert.equal(earlier.status, 'ready');
  assert.equal(earlier.artifact.value, 'blob:a');
  assert.deepEqual(revoked, []);
  earlier.artifact.release();
  later.artifact.release();
  assert.deepEqual(revoked, ['blob:a', 'blob:b']);
});

test('each ready lease owns its URL independently of later queued results', async () => {
  const engine = controlledEngine(2);
  const { renderer, revoked } = fixture(engine);
  const first = renderer.submit('first');
  const second = renderer.submit('second');
  await engine.slots[0].started.promise;
  engine.slots[0].completion.resolve('first');
  const firstLease = await first.result;
  assert.equal(firstLease.status, 'ready');
  await engine.slots[1].started.promise;
  assert.deepEqual(revoked, [], 'starting another render does not revoke existing leases');
  engine.slots[1].completion.resolve('second');
  const secondLease = await second.result;
  assert.equal(secondLease.status, 'ready');
  firstLease.artifact.release();
  assert.deepEqual(revoked, ['blob:diagram-1']);
  second.cancel();
  secondLease.artifact.release();
  assert.deepEqual(revoked, ['blob:diagram-1', 'blob:diagram-2']);
});
