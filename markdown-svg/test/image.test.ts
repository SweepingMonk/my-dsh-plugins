import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadSvgImage, MAX_CHARS } from '../src/image.ts';
import { createPreview } from '../src/preview.ts';
import { readySnapshot } from './helpers.ts';

// Control only browser events, not the loading or resource handoff logic.
class FakeImage {
  source = '';
  detached = false;
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly images: FakeImage[];

  constructor(images: FakeImage[]) { this.images = images; }
  set src(value: string) { this.source = value; this.images.push(this); }
  removeAttribute(name: string) { if (name === 'src') this.detached = true; }
  loaded(width = 48, height = 32) {
    this.naturalWidth = width;
    this.naturalHeight = height;
    this.onload!();
  }
  failed() { this.onerror!(); }
}

function browser(t: TestContext) {
  const blobs: Blob[] = [], released: string[] = [], images: FakeImage[] = [];
  const globals = globalThis as unknown as { Image?: typeof Image };
  const previous = globals.Image;
  globals.Image = class extends FakeImage {
    constructor() { super(images); }
  } as unknown as typeof Image;
  t.after(() => {
    if (previous === undefined) delete globals.Image;
    else globals.Image = previous;
  });
  t.mock.method(URL, 'createObjectURL', (blob: Blob) => `blob:${blobs.push(blob)}`);
  t.mock.method(URL, 'revokeObjectURL', (url: string) => released.push(url));
  return { blobs, released, images };
}

test('only the fixed wrapper can be opened as a Blob document; preserve untrusted data verbatim', async t => {
  const { blobs, released, images } = browser(t);
  const controller = new AbortController();
  const code = '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><style>path{fill:var(--a)}</style>'
    + '<text>中文 &amp; # %22</text><script>test()</script></svg>';
  const pending = loadSvgImage(code, controller.signal);
  assert.equal(blobs.length, 0);
  assert.equal(decodeURIComponent(images[0].source.split(',')[1]), code);
  images[0].loaded();
  await Promise.resolve();
  assert.equal(images[1].source, 'blob:1');
  assert.equal(blobs.length, 1);
  assert.match(blobs[0].type, /^image\/svg\+xml/);
  const wrapper = await blobs[0].text();
  const match = wrapper.match(/href="(data:image\/svg\+xml;[^"&<>]+)"/);
  assert.ok(match);
  const data = match[1];
  assert.equal(data, images[0].source);
  assert.deepEqual(wrapper.match(/<[^ >]+/g), ['<svg', '<image', '</svg']);
  images[1].loaded();
  const resource = await pending;
  assert.equal(resource.width, 48);
  assert.equal(resource.height, 32);
  assert.equal(resource.url, 'blob:1');
  assert.ok(images.every(img => img.detached && !img.onload && !img.onerror));
  controller.abort();
  assert.deepEqual(released, []);
  resource.dispose(); resource.dispose();
  assert.deepEqual(released, ['blob:1']);
});

test('input length is checked before loading; add only missing conventional root namespace', async t => {
  const { images, blobs } = browser(t);
  const { signal } = new AbortController();
  await assert.rejects(loadSvgImage('<svg/>' + ' '.repeat(MAX_CHARS - 5), signal), RangeError);
  assert.equal(images.length, 0);
  for (const code of ['<svg/>' + ' '.repeat(MAX_CHARS - 6), '<?xml version="1.0"?>\n<svg viewBox="0 0 1 2"/>']) {
    const pending = loadSvgImage(code, signal);
    const img = images.at(-1)!;
    assert.match(decodeURIComponent(img.source), /<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    img.failed();
    await assert.rejects(pending, /image/);
  }
  assert.equal(blobs.length, 0);
});

test('reject zero or excessive intrinsic dimensions before creating the wrapper', async t => {
  const { images, blobs } = browser(t);
  const dimensions: [number, number, RegExp][] = [[0, 1, /image/], [16385, 1, /limit/], [8000, 4001, /limit/]];
  for (const [width, height, message] of dimensions) {
    const pending = loadSvgImage('<svg/>', new AbortController().signal);
    images.at(-1)!.loaded(width, height);
    await assert.rejects(pending, message);
  }
  assert.equal(blobs.length, 0);
});

test('abort during either load or between events and handoff, and wrapper failure, clean up once', async t => {
  const { images, released } = browser(t);
  for (const stage of ['before', 'inner', 'between', 'outer', 'handoff', 'error']) {
    const controller = new AbortController();
    if (stage === 'before') controller.abort();
    const pending = loadSvgImage('<svg/>', controller.signal);
    if (stage === 'before') assert.equal(images.length, 0);
    if (stage !== 'before' && stage !== 'inner') images.at(-1)!.loaded();
    if (['outer', 'handoff', 'error'].includes(stage)) await Promise.resolve();
    if (stage === 'handoff') images.at(-1)!.loaded();
    if (stage === 'error') images.at(-1)!.failed();
    else controller.abort();
    await assert.rejects(pending, stage === 'error' ? /image/ : { name: 'AbortError' });
    assert.ok(images.every(img => img.detached && !img.onload && !img.onerror));
  }
  assert.deepEqual(released, ['blob:1', 'blob:2', 'blob:3']);
});

test('real preview waits for both loads and releases on replacement and disposal', async t => {
  const { images, released } = browser(t);
  const owner = createPreview();
  t.after(() => owner.dispose());
  const first = owner.update('<svg/>');
  await Promise.resolve();
  images[0].loaded();
  await Promise.resolve();
  assert.equal(owner.getSnapshot().status, 'loading');
  const second = owner.update('<svg></svg>');
  await first;
  assert.deepEqual(released, ['blob:1']);
  images[2].loaded();
  await Promise.resolve();
  images[3].loaded();
  await second;
  assert.equal(readySnapshot(owner).image.url, 'blob:2');
  owner.dispose();
  assert.deepEqual(released, ['blob:1', 'blob:2']);
});
