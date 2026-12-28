import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createPreview, previewInput, previewStatus } from '../src/preview.ts';
import type { PreviewStatus } from '../src/preview.ts';
import { MAX_CHARS } from '../src/image.ts';
import type { SvgImage } from '../src/image.ts';
import { errorSnapshot, readySnapshot } from './helpers.ts';

const a = '<svg><circle r="10"/></svg>';
const b = '<svg><rect width="10" height="10"/></svg>';

interface ControlledCall {
  code: string;
  signal: AbortSignal;
  image: SvgImage;
  succeed: () => void;
  reject: (reason?: unknown) => void;
}

function fixture(t: TestContext) {
  const calls: ControlledCall[] = [], released: string[] = [];
  const owner = createPreview((code, signal) => {
    const { promise, resolve, reject } = Promise.withResolvers<SvgImage>();
    const image: SvgImage = {
      url: `blob:${calls.length}`, width: 48, height: 32, dispose: () => released.push(image.url),
    };
    calls.push({ code, signal, image, succeed: () => resolve(image), reject });
    return promise;
  });
  t.after(() => owner.dispose());
  return { owner, calls, released };
}

test('streaming skips predictable fragments, not all candidates; limits include whitespace', () => {
  for (let n = 0; n < a.length; n++) assert.equal(previewInput(a.slice(0, n), true), '');
  for (const code of [a, '<svg />', '<svg></svg  >', `${a}<!-- note -->`, '<svg><!-- </svg>']) {
    assert.equal(previewInput(code, true), code);
  }
  const large = a + ' '.repeat(MAX_CHARS);
  assert.equal(previewInput(large, true), '');
  assert.equal(previewInput(large, false), large);
  assert.equal(previewInput(' '.repeat(MAX_CHARS + 1), false), '');
  assert.equal(previewInput('<svg>', false), '<svg>');
});

test('ready image survives whitespace and settlement; partial edits hide it before the effect', async t => {
  const { owner, calls, released } = fixture(t);
  const pending = owner.update(previewInput(a, true));
  assert.equal(previewStatus(owner.getSnapshot(), a, true), 'source');
  assert.equal(previewStatus(owner.getSnapshot(), a, false), 'loading');
  await Promise.resolve();
  calls[0].succeed();
  await pending;
  const ready = owner.getSnapshot();
  for (const streaming of [true, false]) {
    const input = previewInput(`${a}\n`, streaming);
    await owner.update(input);
    assert.equal(owner.getSnapshot(), ready);
    assert.equal(previewStatus(ready, input, streaming), 'ready');
  }
  assert.equal(calls.length, 1);
  assert.equal(previewStatus(ready, b, false), 'loading');
  const partial = previewInput('<svg><path', true);
  assert.equal(previewStatus(ready, partial, true), 'source');
  await owner.update(partial);
  assert.deepEqual(released, ['blob:0']);
});

test('A → B → A before loading coalesces; stale display errors cannot revoke a replacement', async t => {
  const { owner, calls, released } = fixture(t);
  const pending = [owner.update(a), owner.update(b), owner.update(a)];
  await Promise.resolve();
  assert.equal(calls.length, 1);
  calls[0].succeed();
  await Promise.all(pending);
  const next = owner.update(b);
  await Promise.resolve();
  calls[1].succeed();
  await next;
  owner.failImage(calls[0].image);
  assert.equal(readySnapshot(owner).image, calls[1].image);
  owner.failImage(calls[1].image);
  assert.equal(previewStatus(owner.getSnapshot(), b, true), 'source');
  assert.equal(previewStatus(owner.getSnapshot(), b, false), 'error');
  owner.dispose(); owner.dispose();
  assert.deepEqual(released, ['blob:0', 'blob:1']);
});

test('in-flight A → B → A discards late successes and errors by request identity', async t => {
  const { owner, calls, released } = fixture(t);
  const first = owner.update(a);
  await Promise.resolve();
  const second = owner.update(b);
  await Promise.resolve();
  const third = owner.update(a);
  await Promise.resolve();
  assert.deepEqual(calls.map(c => c.signal.aborted), [true, true, false]);
  calls[2].succeed();
  await third;
  calls[0].succeed();
  calls[1].reject(new Error('late'));
  await Promise.all([first, second]);
  assert.equal(readySnapshot(owner).image, calls[2].image);
  assert.deepEqual(released, ['blob:0']);
  owner.dispose();
  assert.deepEqual(released, ['blob:0', 'blob:2']);
});

test('failure waits for settlement without retry and later valid input recovers', async t => {
  const { owner, calls } = fixture(t);
  const pending = owner.update(a);
  await Promise.resolve();
  calls[0].reject(new Error('decode'));
  await pending;
  assert.equal(previewStatus(owner.getSnapshot(), a, true), 'source');
  await owner.update(a);
  assert.equal(previewStatus(owner.getSnapshot(), a, false), 'error');
  assert.equal(errorSnapshot(owner).reason, 'image');
  const next = owner.update(b);
  await Promise.resolve();
  calls[1].succeed();
  await next;
  assert.equal(owner.getSnapshot().status, 'ready');
  const preview = createPreview();
  t.after(() => preview.dispose());
  await preview.update(previewInput(a + ' '.repeat(MAX_CHARS), false));
  assert.equal(errorSnapshot(preview).reason, 'limit');
});

test('dispose before and during loading stops publication and cleans up late handoff', async t => {
  for (const started of [false, true]) {
    const { owner, calls, released } = fixture(t);
    const events: PreviewStatus[] = [];
    owner.subscribe(() => events.push(owner.getSnapshot().status));
    const pending = owner.update(a);
    if (started) await Promise.resolve();
    owner.dispose();
    if (started) {
      assert.equal(calls[0].signal.aborted, true);
      calls[0].succeed();
    }
    await pending;
    await owner.update(b);
    assert.equal(calls.length, Number(started));
    assert.deepEqual(events, ['loading']);
    assert.deepEqual(released, started ? ['blob:0'] : []);
  }
});
