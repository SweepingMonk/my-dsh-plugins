import assert from 'node:assert/strict';
import test from 'node:test';
import { createDiagramRenderer, type DiagramTask } from '../src/diagram-renderer.ts';
import { createDiagramSession } from '../src/diagram-session.ts';
import { withDiagramWorkspace, type DiagramWorkspaceTicket } from '../src/diagram-workspace.ts';

// Acknowledge React's commit and ref cleanup explicitly. No DOM geometry or timers.
type TestNode = Record<string, never>;

function fence() {
  const requested = Promise.withResolvers<DiagramWorkspaceTicket<TestNode>>();
  const closing = Promise.withResolvers<void>();
  const node: TestNode = {};
  return {
    node, requested: requested.promise, closing: closing.promise,
    mount(ticket: DiagramWorkspaceTicket<TestNode> | null) {
      if (ticket) requested.resolve(ticket);
      else closing.resolve();
    },
  };
}

function queue(
  render: (node: TestNode) => string | Promise<string>,
  decodeImage?: (url: string) => Promise<unknown> | void,
) {
  return createDiagramRenderer<{ mount: (ticket: DiagramWorkspaceTicket<TestNode> | null) => void }>({
    renderSvg: (request, active, signal) => withDiagramWorkspace(request.mount, signal, render),
    createImageUrl: svg => `blob:${svg}`, revokeImageUrl() {}, decodeImage,
  });
}

async function readyArtifact(task: DiagramTask) {
  const result = await task.result;
  assert.equal(result.status, 'ready');
  return result.artifact;
}

test('unmount before ref commit unblocks the next fence and ignores a late attach', async () => {
  const a = fence(), b = fence();
  const calls: TestNode[] = [];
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
  const artifact = await readyArtifact(next);
  assert.equal(artifact.value, 'blob:b');
  assert.equal(calls.length, 1);
  assert.strictEqual(calls[0], b.node);
  artifact.release();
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
  const running = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<string>();
  const order: string[] = [];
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
  (await readyArtifact(next)).release();
});

test('wait for ref cleanup before decode or admitting another workspace, including on failure', async () => {
  const a = fence(), b = fence();
  const order: string[] = [];
  const renderer = queue(node => {
    if (node === a.node) throw new Error('bad diagram');
    return 'b';
  }, () => { order.push('decode b'); });
  const first = renderer.submit(a);
  const next = renderer.submit(b);
  const ticket = await a.requested;
  ticket.ref(a.node);
  await a.closing;
  assert.equal(next.cancelIfQueued(), true);
  ticket.ref(null);
  const failed = await first.result;
  assert.equal(failed.status, 'error');
  assert.ok(failed.error instanceof Error);
  assert.equal(failed.error.message, 'bad diagram');
  const retry = renderer.submit(b);
  const second = await b.requested;
  second.ref(b.node);
  await b.closing;
  assert.deepEqual(order, []);
  second.ref(null);
  (await readyArtifact(retry)).release();
  assert.deepEqual(order, ['decode b']);
});
