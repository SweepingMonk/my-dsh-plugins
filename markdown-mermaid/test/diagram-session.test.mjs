import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer } from '../src/diagram-renderer.js';
import {
  createDiagramSession,
  MAX_DIAGRAM_CHARACTERS,
  sameDiagramInput,
  shouldShowSource,
} from '../src/diagram-session.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function input(overrides = {}) {
  return {
    code: 'graph TD; A-->B',
    streaming: false,
    theme: { dark: false, revision: 1 },
    fontFamily: 'sans-serif',
    // Identity only: deliberately no browser/DOM capabilities.
    container: Object.freeze({ name: 'opaque-container' }),
    ...overrides,
  };
}

function ready(url) {
  const lease = {
    status: 'ready',
    url,
    releases: 0,
    release() { lease.releases += 1; },
  };
  return lease;
}

function controlledSession(t) {
  const calls = [];
  const renderer = {
    submit(request) {
      const result = deferred();
      const call = {
        request,
        resolve: result.resolve,
        cancellations: 0,
        task: {
          result: result.promise,
          // Deliberately do not settle/suppress success on cancellation. This
          // exercises the session's own input-identity and stale-lease protection.
          cancel() { call.cancellations += 1; },
        },
      };
      calls.push(call);
      return call.task;
    },
  };
  const session = createDiagramSession({ renderer });
  t.after(() => session.dispose());
  return { session, calls };
}

test('source policy and input equality use rendering values and opaque container identity', () => {
  assert.equal(shouldShowSource(input({ streaming: true })), true);
  assert.equal(shouldShowSource(input({ code: ' \n\t' })), true);
  assert.equal(shouldShowSource(input()), false);
  const original = input();
  assert.equal(sameDiagramInput(null, original), false);
  assert.equal(sameDiagramInput(original, null), false);
  assert.equal(sameDiagramInput(original, { ...original, theme: { ...original.theme } }), true);
  for (const change of [
    { code: `${original.code}\n` },
    { streaming: true },
    { theme: { dark: true, revision: 1 } },
    { theme: { dark: false, revision: 2 } },
    { fontFamily: 'serif' },
    { container: { ...original.container } },
  ]) {
    assert.equal(sameDiagramInput(original, { ...original, ...change }), false);
  }
});

test('streaming and empty input never submit; ending a nonempty stream submits once', async t => {
  const { session, calls } = controlledSession(t);
  assert.deepEqual(session.getSnapshot(), { status: 'source', input: null });
  for (const next of [input({ streaming: true }), input({ code: '' }), input({ code: ' \n\t' })]) {
    const completion = session.update(next);
    assert.ok(completion instanceof Promise);
    await completion;
    assert.equal(session.getSnapshot().status, 'source');
    assert.equal(session.getSnapshot().input.code, next.code);
    assert.equal(calls.length, 0);
  }
  const streamed = input({ streaming: true });
  await session.update(streamed);
  const final = { ...streamed, streaming: false };
  const completion = session.update(final);
  assert.equal(calls.length, 1);
  assert.equal(session.getSnapshot().status, 'loading');
  calls[0].resolve(ready('image:finished'));
  await completion;
  assert.equal(session.getSnapshot().status, 'ready');
  assert.equal(session.getSnapshot().url, 'image:finished');
});

test('equivalent input deduplicates both an in-flight task and its ready state', async t => {
  const { session, calls } = controlledSession(t);
  const next = input();
  const completion = session.update(next);
  const loading = session.getSnapshot();
  assert.strictEqual(session.update({ ...next, theme: { ...next.theme } }), completion);
  assert.strictEqual(session.getSnapshot(), loading);
  assert.equal(calls.length, 1);
  const lease = ready('image:deduplicated');
  calls[0].resolve(lease);
  await completion;
  const snapshot = session.getSnapshot();
  assert.strictEqual(session.update({ ...next, theme: { ...next.theme } }), completion);
  assert.strictEqual(session.getSnapshot(), snapshot);
  assert.equal(calls.length, 1);
  assert.equal(lease.releases, 0);
});

test('source, theme darkness/revision, font and container changes each render a new input', async t => {
  const { session, calls } = controlledSession(t);
  let next = input();
  const revisions = [
    next,
    { ...next, code: 'graph LR; changed-->source' },
  ];
  next = revisions.at(-1);
  for (const change of [
    { theme: { dark: true, revision: 1 } },
    { theme: { dark: true, revision: 2 } },
    { fontFamily: 'monospace' },
    { container: Object.freeze({ name: 'new-opaque-container' }) },
  ]) {
    next = { ...next, ...change };
    revisions.push(next);
  }
  let previousLease;
  for (const [index, revision] of revisions.entries()) {
    const completion = session.update(revision);
    assert.equal(calls.length, index + 1);
    assert.deepEqual(calls[index].request, revision);
    assert.strictEqual(calls[index].request.container, revision.container);
    assert.equal(session.getSnapshot().status, 'loading');
    if (previousLease) assert.equal(previousLease.releases, 1);
    const lease = ready(`image:revision-${index}`);
    calls[index].resolve(lease);
    await completion;
    assert.equal(session.getSnapshot().url, lease.url);
    previousLease = lease;
  }
});

test('A to B to A never revives the first equivalent input task', async t => {
  const { session, calls } = controlledSession(t);
  const a = input();
  const first = session.update(a);
  const middle = session.update({ ...a, code: 'B' });
  const last = session.update(a);
  const current = ready('image:last-A');
  calls[2].resolve(current);
  await last;
  const snapshot = session.getSnapshot();
  const staleA = ready('image:first-A');
  const staleB = ready('image:B');
  calls[0].resolve(staleA);
  calls[1].resolve(staleB);
  await Promise.all([first, middle]);
  assert.strictEqual(session.getSnapshot(), snapshot);
  assert.equal(staleA.releases, 1);
  assert.equal(staleB.releases, 1);
  assert.equal(current.releases, 0);
});

test('a synchronous subscriber update does not replace the outer completion promise', async t => {
  const { session, calls } = controlledSession(t);
  const a = input();
  let nested;
  session.subscribe(() => {
    const snapshot = session.getSnapshot();
    if (snapshot.status === 'loading' && snapshot.input.code === a.code) {
      nested = session.update({ ...a, code: 'nested' });
    }
  });
  const outer = session.update(a);
  assert.notStrictEqual(outer, nested);
  const stale = ready('image:outer');
  calls[0].resolve(stale);
  await outer;
  assert.equal(stale.releases, 1);
  assert.equal(session.getSnapshot().status, 'loading');
  assert.equal(session.getSnapshot().input.code, 'nested');
  calls[1].resolve(ready('image:nested'));
  await nested;
  assert.equal(session.getSnapshot().url, 'image:nested');
});

test('late old errors cannot overwrite a newer ready snapshot', async t => {
  const { session, calls } = controlledSession(t);
  const first = input();
  const oldCompletion = session.update(first);
  const newCompletion = session.update({ ...first, code: 'new source' });
  calls[1].resolve(ready('image:current'));
  await newCompletion;
  const snapshot = session.getSnapshot();
  calls[0].resolve({ status: 'error', error: new Error('obsolete failure') });
  await oldCompletion;
  assert.strictEqual(session.getSnapshot(), snapshot);
});

test('switching pending work to source cancels it and releases late success without notification', async t => {
  const { session, calls } = controlledSession(t);
  let notifications = 0;
  session.subscribe(() => { notifications += 1; });
  const next = input();
  const pending = session.update(next);
  await session.update({ ...next, streaming: true });
  assert.equal(calls[0].cancellations, 1);
  const source = session.getSnapshot();
  const count = notifications;
  const stale = ready('image:no-longer-needed');
  calls[0].resolve(stale);
  await pending;
  assert.strictEqual(session.getSnapshot(), source);
  assert.equal(notifications, count);
  assert.equal(stale.releases, 1);
});

test('render errors retain complete original source and truncate only messages to 1000 characters', async t => {
  const { session, calls } = controlledSession(t);
  const code = `  graph TD;\n${'source'.repeat(400)}\n  `;
  for (const [index, error] of [new Error('E'.repeat(1001)), 'S'.repeat(1200), new Error('short')].entries()) {
    const next = input({ code, theme: { dark: false, revision: index } });
    const completion = session.update(next);
    calls[index].resolve({ status: 'error', error });
    await completion;
    const snapshot = session.getSnapshot();
    assert.equal(snapshot.status, 'error');
    assert.equal(snapshot.reason, 'render');
    assert.equal(snapshot.input.code, code);
    const message = error instanceof Error ? error.message : String(error);
    assert.equal(snapshot.message, message.slice(0, 1000));
    assert.equal(snapshot.message.length, Math.min(message.length, 1000));
  }
});

test('50000-character boundary submits exactly-at-limit source but rejects larger source intact', async t => {
  const { session, calls } = controlledSession(t);
  assert.equal(MAX_DIAGRAM_CHARACTERS, 50000);
  for (const length of [49999, 50000]) {
    const code = 'a'.repeat(length);
    const completion = session.update(input({ code }));
    const call = calls.at(-1);
    assert.equal(call.request.code.length, length);
    call.resolve(ready(`image:length-${length}`));
    await completion;
    assert.equal(session.getSnapshot().status, 'ready');
  }
  const tooLarge = 'a'.repeat(50001);
  await session.update(input({ code: tooLarge }));
  assert.equal(calls.length, 2);
  assert.deepEqual(session.getSnapshot(), {
    status: 'error', input: session.getSnapshot().input, reason: 'too-large', message: '',
  });
  assert.equal(session.getSnapshot().input.code, tooLarge);
  for (const next of [input({ code: tooLarge, streaming: true }), input({ code: ' '.repeat(50001) })]) {
    await session.update(next);
    assert.equal(session.getSnapshot().status, 'source');
  }
  assert.equal(calls.length, 2);
});

test('ready replacement, source transition and repeated disposal release every owned lease once', async t => {
  const { session, calls } = controlledSession(t);
  const first = input();
  const leaseA = ready('image:a');
  const completionA = session.update(first);
  calls[0].resolve(leaseA);
  await completionA;
  const completionB = session.update({ ...first, code: 'second' });
  assert.equal(leaseA.releases, 1);
  const leaseB = ready('image:b');
  calls[1].resolve(leaseB);
  await completionB;
  await session.update({ ...first, code: '' });
  assert.equal(leaseB.releases, 1);
  const completionC = session.update({ ...first, code: 'third' });
  const leaseC = ready('image:c');
  calls[2].resolve(leaseC);
  await completionC;
  session.dispose();
  session.dispose();
  assert.deepEqual([leaseA.releases, leaseB.releases, leaseC.releases], [1, 1, 1]);
  assert.deepEqual(calls.map(call => call.cancellations), [0, 0, 0]);
});

test('subscribe cleanup stops notifications and snapshots remain stable between publications', async t => {
  const { session, calls } = controlledSession(t);
  const statuses = [];
  const stop = session.subscribe(() => statuses.push(session.getSnapshot().status));
  assert.deepEqual(statuses, []);
  const initial = session.getSnapshot();
  assert.strictEqual(session.getSnapshot(), initial);
  assert.ok(Object.isFrozen(initial));
  const next = input();
  const completion = session.update(next);
  const loading = session.getSnapshot();
  assert.ok(Object.isFrozen(loading));
  assert.ok(Object.isFrozen(loading.input));
  assert.ok(Object.isFrozen(loading.input.theme));
  assert.strictEqual(session.getSnapshot(), loading);
  assert.deepEqual(statuses, ['loading']);
  stop();
  stop();
  calls[0].resolve(ready('image:unsubscribed'));
  await completion;
  assert.equal(session.getSnapshot().status, 'ready');
  await session.update({ ...next, streaming: true });
  assert.deepEqual(statuses, ['loading']);
});

test('image failures affect only the current ready URL and release its lease once', async t => {
  const { session, calls } = controlledSession(t);
  const next = input();
  session.failImage('image:unknown');
  const first = session.update(next);
  session.failImage('image:old');
  assert.equal(session.getSnapshot().status, 'loading');
  const old = ready('image:old');
  calls[0].resolve(old);
  await first;
  const second = session.update({ ...next, code: 'new' });
  const current = ready('image:current');
  calls[1].resolve(current);
  await second;
  let notifications = 0;
  session.subscribe(() => { notifications += 1; });
  const snapshot = session.getSnapshot();
  session.failImage('image:old');
  session.failImage('image:unknown');
  assert.strictEqual(session.getSnapshot(), snapshot);
  assert.equal(notifications, 0);
  session.failImage('image:current');
  assert.equal(session.getSnapshot().status, 'error');
  assert.equal(session.getSnapshot().reason, 'image-load');
  assert.equal(session.getSnapshot().message, '');
  assert.equal(session.getSnapshot().input.code, 'new');
  assert.equal(current.releases, 1);
  assert.equal(notifications, 1);
  session.failImage('image:current');
  session.dispose();
  assert.equal(current.releases, 1);
  assert.equal(old.releases, 1);
  assert.equal(notifications, 1);
});

test('dispose is terminal, cancels pending work, and late success releases without notifying', async t => {
  const { session, calls } = controlledSession(t);
  let notifications = 0;
  session.subscribe(() => { notifications += 1; });
  const pending = session.update(input());
  assert.equal(notifications, 1);
  session.dispose();
  const disposed = session.getSnapshot();
  assert.deepEqual(disposed, { status: 'disposed', input: null });
  assert.equal(calls[0].cancellations, 1);
  const stop = session.subscribe(() => { notifications += 100; });
  await session.update(input({ code: 'cannot restart' }));
  session.failImage('image:late');
  session.dispose();
  stop();
  const late = ready('image:late');
  calls[0].resolve(late);
  await pending;
  assert.equal(late.releases, 1);
  assert.equal(notifications, 1);
  assert.equal(calls.length, 1);
  assert.strictEqual(session.getSnapshot(), disposed);
});

test('caller theme mutation cannot change retained inputs and is detected by the next update', async t => {
  const { session, calls } = controlledSession(t);
  const theme = { dark: false, revision: 7 };
  const next = input({ theme });
  const first = session.update(next);
  const retained = session.getSnapshot().input;
  assert.notStrictEqual(retained.theme, theme);
  theme.dark = true;
  theme.revision = 8;
  assert.deepEqual(retained.theme, { dark: false, revision: 7 });
  assert.deepEqual(calls[0].request.theme, { dark: false, revision: 7 });
  calls[0].resolve(ready('image:original-theme'));
  await first;
  assert.strictEqual(session.getSnapshot().input, retained);
  const second = session.update(next);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].request.theme, { dark: true, revision: 8 });
  calls[1].resolve(ready('image:changed-theme'));
  await second;
  assert.deepEqual(retained.theme, { dark: false, revision: 7 });
});

test('real renderer integration cancels completion early but keeps the engine queue serialized', async t => {
  const startedA = deferred();
  const startedB = deferred();
  const engineA = deferred();
  const engineB = deferred();
  const engineCalls = [];
  const created = [];
  const revoked = [];
  const renderer = createDiagramRenderer({
    renderSvg(request, isActive) {
      engineCalls.push({ request, isActive });
      const first = engineCalls.length === 1;
      (first ? startedA : startedB).resolve();
      return (first ? engineA : engineB).promise;
    },
    createImageUrl(svg) { created.push(svg); return `image:${svg}`; },
    revokeImageUrl(url) { revoked.push(url); },
  });
  const session = createDiagramSession({ renderer });
  t.after(() => session.dispose());
  const next = input();
  const oldCompletion = session.update(next);
  await startedA.promise;
  const newCompletion = session.update({ ...next, code: 'second' });
  // No timer or polling: cancellation must settle even though engineA is unresolved.
  await oldCompletion;
  assert.equal(engineCalls.length, 1);
  assert.equal(engineCalls[0].isActive(), false);
  assert.equal(session.getSnapshot().status, 'loading');
  engineA.resolve('obsolete-svg');
  await startedB.promise;
  assert.equal(engineCalls.length, 2);
  assert.equal(engineCalls[1].request.code, 'second');
  assert.equal(engineCalls[1].isActive(), true);
  assert.deepEqual(created, []);
  engineB.resolve('current-svg');
  await newCompletion;
  assert.equal(session.getSnapshot().url, 'image:current-svg');
  assert.deepEqual(created, ['current-svg']);
  assert.deepEqual(revoked, []);
  session.failImage('image:current-svg');
  session.dispose();
  session.dispose();
  assert.deepEqual(revoked, ['image:current-svg']);
});

test('real renderer integration surfaces engine errors and recovers with owned image leases', async t => {
  const engines = [deferred(), deferred(), deferred()];
  const starts = [deferred(), deferred(), deferred()];
  const revoked = [];
  let renders = 0;
  const renderer = createDiagramRenderer({
    renderSvg() {
      const index = renders++;
      starts[index].resolve();
      return engines[index].promise;
    },
    createImageUrl: svg => `image:${svg}`,
    revokeImageUrl: url => revoked.push(url),
  });
  const session = createDiagramSession({ renderer });
  t.after(() => session.dispose());
  const next = input();
  const failed = session.update(next);
  await starts[0].promise;
  engines[0].reject(new Error('engine rejected'));
  await failed;
  assert.equal(session.getSnapshot().reason, 'render');
  assert.equal(session.getSnapshot().message, 'engine rejected');
  const recovered = session.update({ ...next, code: 'valid source' });
  await starts[1].promise;
  engines[1].resolve('recovered');
  await recovered;
  assert.equal(session.getSnapshot().url, 'image:recovered');
  const replaced = session.update({ ...next, code: 'another valid source' });
  assert.deepEqual(revoked, ['image:recovered']);
  await starts[2].promise;
  engines[2].resolve('replacement');
  await replaced;
  session.dispose();
  session.dispose();
  assert.deepEqual(revoked, ['image:recovered', 'image:replacement']);
});
