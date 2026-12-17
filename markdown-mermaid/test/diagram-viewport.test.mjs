import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer } from '../src/diagram-renderer.js';
import { withDiagramWorkspace } from '../src/diagram-workspace.js';
import { createDiagramSession } from '../src/diagram-session.js';
import { createDiagramViewport } from '../src/diagram-viewport.js';

// Supply observer records and frame boundaries, never emulate DOM geometry.
function viewport() {
  const observers = [];
  const frames = new Set();
  const observe = createDiagramViewport({
    innerHeight: 800,
    IntersectionObserver: class {
      targets = new Set();
      constructor(deliver, options) {
        this.deliver = deliver;
        this.options = options;
        observers.push(this);
      }
      observe(target) { this.targets.add(target); }
      unobserve(target) { this.targets.delete(target); }
      disconnect() { this.disconnected = true; }
      report(isIntersecting, ...targets) {
        this.deliver(targets.map(target => ({ target, isIntersecting })));
      }
    },
    requestAnimationFrame(callback) { frames.add(callback); return callback; },
    cancelAnimationFrame(callback) { frames.delete(callback); },
  });
  return {
    observe, observers, frames,
    flush() {
      for (const callback of [...frames]) {
        frames.delete(callback);
        callback();
      }
    },
  };
}

function engine(renderSvg) {
  return createDiagramRenderer({ renderSvg, createImageUrl: svg => `image:${svg}`, revokeImageUrl() {} });
}

function history(renderer, code) {
  const target = {};
  const session = createDiagramSession({ renderer });
  const input = { code, streaming: false, environmentKey: 1 };
  session.update(input, 'deferred');
  return { session, input, target, completion: () => session.update(input, 'deferred') };
}

test('100 mounted fences: only visible and nearby sources render after scroll restoration, in that order', async t => {
  const { observe, observers, flush, frames } = viewport();
  const calls = [];
  const mounts = [];
  let current;
  const renderer = engine(({ code }, active, signal) => withDiagramWorkspace(ticket => {
    if (ticket) {
      assert.equal(current, undefined);
      mounts.push(code);
      current = ticket;
      ticket.ref({});
    } else {
      current.ref(null);
      current = undefined;
    }
  }, signal, () => { calls.push(code); return code; }));
  const entries = Array.from({ length: 100 }, (_, i) => {
    const entry = history(renderer, String(i));
    const stop = observe(entry.target, entry.session.setVisibility);
    t.after(() => { stop(); entry.session.dispose(); });
    return entry;
  });
  assert.equal(observers.length, 2);
  const [visible, nearby] = observers;
  const target = i => entries[i].target;
  visible.report(true, target(0));
  visible.report(false, target(0));
  nearby.report(true, target(97), target(98), target(99));
  visible.report(true, target(99), target(98));
  assert.equal(frames.size, 1);
  assert.ok(entries.every(({ session }) => session.getSnapshot().status === 'deferred'));
  assert.equal(mounts.length, 0);
  flush();
  await Promise.all(entries.map(entry => entry.completion()));
  assert.deepEqual(calls, ['98', '99', '97']);
  assert.deepEqual(mounts, calls);
  assert.equal(current, undefined);
  assert.equal(entries.filter(({ session }) => session.getSnapshot().status === 'deferred').length, 97);
  visible.report(false, target(98));
  nearby.report(false, target(98));
  flush();
  visible.report(true, target(98), target(15));
  flush();
  await entries[15].completion();
  assert.deepEqual(calls, ['98', '99', '97', '15']);
  assert.deepEqual(mounts, calls);
});

test('a viewport update promotes queued history without resubmitting or waiting for live finalization', async () => {
  const { observe, observers, flush } = viewport();
  const calls = [];
  const renderer = engine(({ code }) => { calls.push(code); return code; });
  const a = history(renderer, 'a');
  const b = history(renderer, 'b');
  const live = history(renderer, 'live');
  const stops = [a, b].map(({ session, target }) => observe(target, session.setVisibility));
  const [visible, nearby] = observers;
  nearby.report(true, a.target, b.target);
  visible.report(true, a.target);
  flush();
  const original = b.completion();
  visible.report(false, a.target);
  visible.report(true, b.target);
  flush();
  assert.strictEqual(b.completion(), original);
  const first = live.session.update({ ...live.input, streaming: true }, 'deferred');
  const final = live.session.update(live.input, 'deferred');
  assert.strictEqual(first, final);
  await Promise.all([a.completion(), original, final]);
  assert.deepEqual(calls, ['live', 'b', 'a']);
  for (const stop of stops) stop();
  for (const { session } of [a, b, live]) session.dispose();
});

test('scroll cancels waiting history, preserves started work and allows immediate re-entry; unmount skips old work', async () => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const renderer = engine(({ code }) => {
    calls.push(code);
    if (code !== 'active') return code;
    started.resolve();
    return gate.promise;
  });
  const active = history(renderer, 'active');
  const next = history(renderer, 'next');
  const old = history(renderer, 'old');
  active.session.setVisibility('visible');
  next.session.setVisibility('nearby');
  old.session.setVisibility('nearby');
  await started.promise;
  const obsolete = next.completion();
  next.session.setVisibility('deferred');
  assert.equal(next.session.getSnapshot().status, 'deferred');
  next.session.setVisibility('visible');
  active.session.setVisibility('deferred');
  old.session.dispose();
  await obsolete;
  assert.equal(active.session.getSnapshot().status, 'loading');
  assert.equal(next.session.getSnapshot().status, 'loading');
  gate.resolve('a');
  await next.completion();
  assert.deepEqual(calls, ['active', 'next']);
  assert.equal(active.session.getSnapshot().artifact.value, 'image:a');
  assert.equal(next.session.getSnapshot().artifact.value, 'image:next');
  active.session.dispose();
  next.session.dispose();
});

test('live finalization bypasses observation, while a theme change defers the old history again', async () => {
  const calls = [];
  const renderer = engine(({ code }) => { calls.push(code); return code; });
  const { session, input } = history(renderer, 'first');
  const live = { ...input, streaming: true };
  await session.update(live, 'deferred');
  const final = { ...input, code: 'first final' };
  const done = session.update(final, 'deferred');
  session.setVisibility('deferred');
  await done;
  assert.equal(session.getSnapshot().artifact.value, 'image:first final');
  const dark = { ...final, environmentKey: 2 };
  await session.update(dark, 'deferred');
  assert.equal(session.getSnapshot().status, 'deferred');
  assert.deepEqual(calls, ['first', 'first final']);
  session.setVisibility('visible');
  await session.update(dark, 'deferred');
  assert.deepEqual(calls, ['first', 'first final', 'first final']);
  session.dispose();
});

test('observer cleanup ignores late records, cancels frame and disconnects when empty', () => {
  const { observe, observers, frames, flush } = viewport();
  const target = {};
  const stop = observe(target, () => assert.fail('detached'));
  observers[0].report(true, target);
  stop();
  stop();
  assert.equal(frames.size, 0);
  assert.ok(observers.every(item => item.disconnected && !item.targets.size));
  const again = observe(target, () => assert.fail('stale observer'));
  observers[0].report(true, target);
  flush();
  again();
});

test('without IntersectionObserver the native fallback activates immediately', () => {
  const zones = [];
  const stop = createDiagramViewport({})({}, zone => zones.push(zone));
  assert.deepEqual(zones, ['visible']);
  stop();
});
