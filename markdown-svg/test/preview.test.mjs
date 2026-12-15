import test from 'node:test';
import assert from 'node:assert/strict';
import { createPreview, previewInput, previewStatus } from '../src/preview.js';
import { MAX_CHARS } from '../src/svg.js';

const a = '<svg><title>First</title><circle r="10"/></svg>';
const b = '<svg><rect width="10" height="10"/></svg>';

function fixture(t) {
  const blobs = [], released = [];
  const owner = createPreview({
    createObjectURL(blob) { return `blob:${blobs.push(blob)}`; },
    revokeObjectURL(url) { released.push(url); },
  });
  t.after(() => owner.dispose());
  return { owner, blobs, released };
}

test('complete SVG renders before the reply ends and survives final whitespace and settlement', async t => {
  const { owner, blobs } = fixture(t);
  for (let length = 0; length < a.length; length++) {
    const partial = previewInput(a.slice(0, length), true);
    assert.equal(partial, '');
    assert.equal(previewStatus(owner.getSnapshot(), partial, true), 'source');
  }
  assert.equal(previewInput(' \n', false), '');
  assert.equal(previewInput(' '.repeat(MAX_CHARS + 1), false), '');
  const input = previewInput(a, true);
  const pending = owner.update(input);
  assert.equal(previewStatus(owner.getSnapshot(), input, true), 'source');
  await pending;
  const ready = owner.getSnapshot();
  assert.equal(previewStatus(ready, input, true), 'ready');
  for (const streaming of [true, false]) {
    const same = previewInput(`${a}\n`, streaming);
    await owner.update(same);
    assert.equal(owner.getSnapshot(), ready);
    assert.equal(previewStatus(ready, same, streaming), 'ready');
  }
  assert.equal(owner.getSnapshot().title, 'First');
  assert.equal(blobs.length, 1);
  assert.match(blobs[0].type, /^image\/svg\+xml/);
  assert.match(await blobs[0].text(), /xmlns="http:\/\/www.w3.org\/2000\/svg"/);
});

test('false endings and blocked candidates stay native until settlement; a later valid document recovers', async t => {
  const { owner, blobs } = fixture(t);
  for (const code of ['<svg><svg></svg>', '<svg><!-- </svg>', '<svg><script/></svg>',
    '<svg><text><![CDATA[</svg>', '<svg><g></svg>', '<svg onload="x"/>', '<svg><rect/>',
    a + ' '.repeat(MAX_CHARS)]) {
    const input = previewInput(code, true);
    await owner.update(input);
    assert.equal(previewStatus(owner.getSnapshot(), input, true), 'source');
    const final = previewInput(code, false);
    await owner.update(final);
    assert.equal(previewStatus(owner.getSnapshot(), final, false), 'error');
  }
  assert.equal(blobs.length, 0);
  for (const code of ['<svg><svg></svg></svg>', '<svg />', '<svg></svg  >', `${a}<!-- note -->`]) {
    const input = previewInput(code, true);
    await owner.update(input);
    assert.equal(previewStatus(owner.getSnapshot(), input, true), 'ready');
  }
});

test('partial edits immediately hide a previous image; image-load errors wait for stream end', async t => {
  const { owner, released } = fixture(t);
  await owner.update(previewInput(a, true));
  const partial = previewInput('<svg><path', true);
  assert.equal(previewStatus(owner.getSnapshot(), partial, true), 'source');
  await owner.update(partial);
  assert.deepEqual(released, ['blob:1']);
  await owner.update(previewInput(b, true));
  owner.failImage('blob:2');
  assert.equal(previewStatus(owner.getSnapshot(), b, true), 'source');
  await owner.update(previewInput(b, false));
  assert.equal(previewStatus(owner.getSnapshot(), b, false), 'error');
  assert.equal(owner.getSnapshot().reason, 'image');
  assert.deepEqual(released, ['blob:1', 'blob:2']);
});

test('A → B → A coalesces before parsing; stale decode errors cannot revoke a replacement', async t => {
  const { owner, blobs, released } = fixture(t);
  const pending = [owner.update(a), owner.update(b), owner.update(a)];
  assert.equal(owner.getSnapshot().status, 'loading');
  await Promise.all(pending);
  assert.equal(blobs.length, 1);
  await owner.update(b);
  owner.failImage('blob:1');
  assert.equal(owner.getSnapshot().url, 'blob:2');
  owner.failImage('blob:2');
  assert.deepEqual(owner.getSnapshot(), { status: 'error', code: b, reason: 'image' });
  owner.dispose();
  assert.deepEqual(released, ['blob:1', 'blob:2']);
});

test('invalid replacements preserve source and do not allocate a URL; recovery and disposal release once', async t => {
  const { owner, blobs, released } = fixture(t);
  await owner.update(a);
  const bad = '<svg onload="x"/>';
  await owner.update(bad);
  assert.deepEqual(owner.getSnapshot(), { status: 'error', code: bad, reason: 'unsafe' });
  assert.equal(blobs.length, 1);
  assert.deepEqual(released, ['blob:1']);
  await owner.update(b);
  owner.dispose(); owner.dispose();
  assert.deepEqual(released, ['blob:1', 'blob:2']);
});

test('disposal while pending stops publication and allocation', async t => {
  const { owner, blobs } = fixture(t);
  const events = [];
  owner.subscribe(() => events.push(owner.getSnapshot().status));
  const pending = owner.update(a);
  owner.dispose();
  await pending;
  await owner.update(b);
  assert.deepEqual(events, ['loading']);
  assert.equal(blobs.length, 0);
});
