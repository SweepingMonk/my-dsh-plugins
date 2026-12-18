import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer, type DiagramRenderer } from '../src/diagram-renderer.ts';
import { withDiagramWorkspace, type DiagramWorkspaceTicket } from '../src/diagram-workspace.ts';
import { createDiagramSession, type DiagramInput } from '../src/diagram-session.ts';
import {
  createDiagramViewport,
  type DiagramVisibility,
  type DiagramViewportObserver,
  type DiagramViewportObserverOptions,
  type DiagramViewportRecord,
} from '../src/diagram-viewport.ts';
import { snapshotOf } from './helpers.ts';

// Supply observer records and frame boundaries, never emulate DOM geometry.
type TestTarget = Record<string, never>;

function viewport() {
  const observers: TestObserver[] = [];
  const frames = new Map<number, FrameRequestCallback>();
  let frameSerial = 0;

  class TestObserver implements DiagramViewportObserver {
    readonly targets = new Set<TestTarget>();
    readonly deliver: (entries: readonly DiagramViewportRecord[]) => void;
    readonly options: DiagramViewportObserverOptions | undefined;
    disconnected = false;
    constructor(
      deliver: (entries: readonly DiagramViewportRecord[]) => void,
      options?: DiagramViewportObserverOptions,
    ) {
      this.deliver = deliver;
      this.options = options;
      observers.push(this);
    }
    observe(target: object): void { this.targets.add(target as TestTarget); }
    unobserve(target: object): void { this.targets.delete(target as TestTarget); }
    disconnect(): void { this.disconnected = true; }
    report(isIntersecting: boolean, ...targets: TestTarget[]): void {
      this.deliver(targets.map(target => ({ target, isIntersecting })));
    }
  }

  const observe = createDiagramViewport({
    innerHeight: 800,
    IntersectionObserver: TestObserver,
    requestAnimationFrame(callback) {
      frameSerial += 1;
      frames.set(frameSerial, callback);
      return frameSerial;
    },
    cancelAnimationFrame(handle) { frames.delete(handle); },
  });
  return {
    observe, observers, frames,
    flush() {
      for (const [handle, callback] of [...frames]) {
        frames.delete(handle);
        callback(0);
      }
    },
  };
}

type TestRequest = DiagramInput<number>;

function engine(
  renderSvg: (
    request: TestRequest,
    isActive: () => boolean,
    signal: AbortSignal,
  ) => string | undefined | Promise<string | undefined>,
) {
  return createDiagramRenderer<TestRequest>({
    renderSvg, createImageUrl: svg => `image:${svg}`, revokeImageUrl() {},
  });
}

function history(renderer: DiagramRenderer<TestRequest>, code: string) {
  const target: TestTarget = {};
  const session = createDiagramSession({ renderer });
  const input: TestRequest = { code, streaming: false, environmentKey: 1 };
  session.update(input, 'deferred');
  return { session, input, target, completion: () => session.update(input, 'deferred') };
}

test('100 mounted fences: only visible and nearby sources render after scroll restoration, in that order', async t => {
  const { observe, observers, flush, frames } = viewport();
  const calls: string[] = [];
  const mounts: string[] = [];
  let current: DiagramWorkspaceTicket<TestTarget> | undefined;
  const renderer = engine(({ code }, active, signal) => withDiagramWorkspace<TestTarget, string>(ticket => {
    if (ticket) {
      assert.equal(current, undefined);
      mounts.push(code);
      current = ticket;
      ticket.ref({});
    } else {
      current?.ref(null);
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
  const target = (i: number) => entries[i].target;
  visible.report(true, target(0));
  visible.report(false, target(0));
  nearby.report(true, target(97), target(98), target(99));
  visible.report(true, target(99), target(98));
  assert.equal(frames.size, 1);
  assert.ok(entries.every(({ session }) => snapshotOf(session).status === 'deferred'));
  assert.equal(mounts.length, 0);
  flush();
  await Promise.all(entries.map(entry => entry.completion()));
  assert.deepEqual(calls, ['98', '99', '97']);
  assert.deepEqual(mounts, calls);
  assert.equal(current, undefined);
  assert.equal(entries.filter(({ session }) => snapshotOf(session).status === 'deferred').length, 97);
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
  const calls: string[] = [];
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
  const gate = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  const calls: string[] = [];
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
  assert.equal(snapshotOf(next.session).status, 'deferred');
  next.session.setVisibility('visible');
  active.session.setVisibility('deferred');
  old.session.dispose();
  await obsolete;
  assert.equal(snapshotOf(active.session).status, 'loading');
  assert.equal(snapshotOf(next.session).status, 'loading');
  gate.resolve('a');
  await next.completion();
  assert.deepEqual(calls, ['active', 'next']);
  assert.equal(snapshotOf(active.session).artifact.value, 'image:a');
  assert.equal(snapshotOf(next.session).artifact.value, 'image:next');
  active.session.dispose();
  next.session.dispose();
});

test('live finalization bypasses observation, while a theme change defers the old history again', async () => {
  const calls: string[] = [];
  const renderer = engine(({ code }) => { calls.push(code); return code; });
  const { session, input } = history(renderer, 'first');
  const live = { ...input, streaming: true };
  await session.update(live, 'deferred');
  const final = { ...input, code: 'first final' };
  const done = session.update(final, 'deferred');
  session.setVisibility('deferred');
  await done;
  assert.equal(snapshotOf(session).artifact.value, 'image:first final');
  const dark = { ...final, environmentKey: 2 };
  await session.update(dark, 'deferred');
  assert.equal(snapshotOf(session).status, 'deferred');
  assert.deepEqual(calls, ['first', 'first final']);
  session.setVisibility('visible');
  await session.update(dark, 'deferred');
  assert.deepEqual(calls, ['first', 'first final', 'first final']);
  session.dispose();
});

test('observer cleanup ignores late records, cancels frame and disconnects when empty', () => {
  const { observe, observers, frames, flush } = viewport();
  const target: TestTarget = {};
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
  const zones: DiagramVisibility[] = [];
  const stop = createDiagramViewport({
    innerHeight: 0,
    IntersectionObserver: undefined,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
  })({}, zone => zones.push(zone));
  assert.deepEqual(zones, ['visible']);
  stop();
});
