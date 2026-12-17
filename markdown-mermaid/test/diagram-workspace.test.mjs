import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer } from '../src/diagram-renderer.js';
import { createDiagramSession } from '../src/diagram-session.js';
import { withDiagramWorkspace } from '../src/diagram-workspace.js';

// Acknowledge React's commit and ref cleanup explicitly. No DOM geometry or timers.
function fence() {
  const requested = Promise.withResolvers();
  const closing = Promise.withResolvers();
  const node = {};
  return {
    node, requested: requested.promise, closing: closing.promise,
    mount(ticket) {
      if (ticket) requested.resolve(ticket);
      else closing.resolve();
    },
  };
}

function queue(render, decodeImage) {
  return createDiagramRenderer({
    renderSvg: (request, active, signal) => withDiagramWorkspace(request.mount, signal, render),
    createImageUrl: svg => `blob:${svg}`, revokeImageUrl() {}, decodeImage,
  });
}

test('unmount before ref commit unblocks the next fence and ignores a late attach', async () => {
  const a = fence(), b = fence();
  const calls = [];
  const renderer = queue(node => { calls.push(node); return 'b'; });
  const session = createDiagramSession({ renderer: {
    submit: (input, priority) => renderer.submit({ ...input, mount: a.mount }, priority),
  } });
  const done = session.update({ code: 'a', streaming: true, environmentKey: 1 });
  const first = await a.requested;
  const next = renderer.submit(b);
  session.dispose();
  await done;
  await a.closing;
  const second = await b.requested;
  first.ref(a.node);
  first.ref(null);
  second.ref(b.node);
  await b.closing;
  second.ref(null);
  const result = await next.result;
  assert.equal(result.artifact.value, 'blob:b');
  assert.equal(calls.length, 1);
  assert.strictEqual(calls[0], b.node);
  result.artifact.release();
});

test('cancel after commit but before engine entry never runs the engine', async () => {
  const a = fence();
  const controller = new AbortController();
  const result = withDiagramWorkspace(a.mount, controller.signal, () => assert.fail('cancelled'));
  const ticket = await a.requested;
  ticket.ref(a.node);
  controller.abort();
  await a.closing;
  ticket.ref(null);
  await result;
});

test('unmount during a render releases its consumer but not the running engine slot', async () => {
  const a = fence(), b = fence();
  const running = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const order = [];
  const renderer = queue(node => {
    if (node === b.node) return 'b';
    running.resolve();
    return gate.promise;
  });
  const task = renderer.submit(a);
  const first = await a.requested;
  first.ref(a.node);
  await running.promise;
  b.requested.then(() => order.push('mount b'));
  const next = renderer.submit(b);
  task.cancel();
  first.ref(null);
  assert.equal((await task.result).status, 'cancelled');
  order.push('finish a');
  gate.resolve('obsolete');
  const second = await b.requested;
  assert.deepEqual(order, ['finish a', 'mount b']);
  second.ref(b.node);
  await b.closing;
  second.ref(null);
  (await next.result).artifact.release();
});

test('wait for ref cleanup before decode or admitting another workspace, including on failure', async () => {
  const a = fence(), b = fence();
  const order = [];
  const renderer = queue(node => {
    if (node === a.node) throw new Error('bad diagram');
    return 'b';
  }, () => order.push('decode b'));
  const first = renderer.submit(a);
  const next = renderer.submit(b);
  const ticket = await a.requested;
  ticket.ref(a.node);
  await a.closing;
  assert.equal(next.cancelIfQueued(), true);
  ticket.ref(null);
  assert.equal((await first.result).error.message, 'bad diagram');
  const retry = renderer.submit(b);
  const second = await b.requested;
  second.ref(b.node);
  await b.closing;
  assert.deepEqual(order, []);
  second.ref(null);
  (await retry.result).artifact.release();
  assert.deepEqual(order, ['decode b']);
});
