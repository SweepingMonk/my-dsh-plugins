import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createDiagramEnvironment, type DiagramEnvironmentSnapshot } from '../src/diagram-environment.ts';
import { createDiagramRenderer } from '../src/diagram-renderer.ts';
import { createDiagramSession, type DiagramInput } from '../src/diagram-session.ts';
import { snapshotOf } from './helpers.ts';

interface ThemeFixture {
  active: { colorScheme: string; tokens: Record<string, string> };
  fontFamilies: { text: string; code: string; terminal: string };
  fontSizes: { text: number; code: number; terminal: number };
  revision: number;
}

function fixture(t: TestContext) {
  const theme: ThemeFixture = {
    active: { colorScheme: 'light', tokens: {} },
    fontFamilies: { text: 'sans', code: '', terminal: '' },
    fontSizes: { text: 14, code: 11, terminal: 13 },
    revision: 1,
  };
  const subscriptions = new Set<(theme: ThemeFixture) => void>();
  const environment = createDiagramEnvironment({
    getSnapshot: () => theme,
    subscribe(notify) { subscriptions.add(notify); return () => subscriptions.delete(notify); },
  });
  t.after(environment.dispose);
  return {
    theme, environment, subscriptions,
    change() {
      theme.revision++;
      for (const notify of subscriptions) notify(theme);
    },
  };
}

test('one shared subscription ignores unrelated settings and detaches on disposal', t => {
  const { environment, change, theme, subscriptions } = fixture(t);
  const initial = environment.getSnapshot();
  assert.ok(Object.isFrozen(initial));
  assert.equal(initial.fontFamily, 'sans');
  let count = 0;
  const stops = Array.from({ length: 100 }, () => environment.subscribe(() => count++));
  assert.equal(subscriptions.size, 1);
  theme.fontFamilies.terminal = 'mono';
  theme.fontFamilies.code = 'code';
  theme.fontSizes.text++;
  theme.active = { ...theme.active, tokens: { '--dsw-alias-unrelated': 'blue' } };
  change();
  assert.equal(count, 0);
  assert.strictEqual(environment.getSnapshot(), initial);
  stops[0]();
  theme.fontFamilies.text = 'serif';
  change();
  assert.equal(count, 99);
  assert.notStrictEqual(environment.getSnapshot(), initial);
  assert.equal(environment.getSnapshot().fontFamily, 'serif');
  assert.equal(initial.revision, 0);
  environment.dispose();
  assert.equal(subscriptions.size, 0);
  change();
  assert.equal(count, 99);
});

test('light/dark invalidates while host color token overrides no longer do', t => {
  const { environment, theme, change } = fixture(t);
  const snapshots: DiagramEnvironmentSnapshot[] = [];
  environment.subscribe(() => snapshots.push(environment.getSnapshot()));
  theme.active.colorScheme = 'dark';
  change();
  change();
  for (const key of ['--dsw-alias-bg-layer-1', '--dsw-alias-label-primary', '--dsw-alias-border-l2']) {
    theme.active.tokens[key] = 'red';
    change();
    delete theme.active.tokens[key];
    change();
  }
  assert.deepEqual(snapshots.map(s => s.revision), [1]);
  assert.ok(snapshots.every(s => s.dark));
});

test('snapshot falls back to the built-in font when no host font list is available', t => {
  const { environment, theme, change } = fixture(t);
  theme.fontFamilies.text = '';
  change();
  assert.equal(environment.getSnapshot().fontFamily, 'sans-serif');
  delete (theme as Partial<ThemeFixture>).fontFamilies;
  change();
  assert.equal(environment.getSnapshot().fontFamily, 'sans-serif');
});

test('environment replacement revokes the old candidate before its decode rejects', async t => {
  const { environment, theme, change } = fixture(t);
  const started = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const revoked: string[] = [];
  const renderer = createDiagramRenderer<DiagramInput<DiagramEnvironmentSnapshot>>({
    renderSvg: input => String(input.environmentKey.revision),
    createImageUrl: n => `blob:${n}`,
    revokeImageUrl: url => revoked.push(url),
    decodeImage(url) {
      if (url === 'blob:0') {
        started.resolve();
        return gate.promise;
      }
    },
  });
  const session = createDiagramSession({ renderer });
  const submit = () => session.update({ code: 'a', streaming: true, environmentKey: environment.getSnapshot() });
  const stop = environment.subscribe(submit);
  const old = submit();
  await started.promise;
  theme.fontFamilies.text = 'mono';
  change();
  await old;
  assert.deepEqual(revoked, ['blob:0']);
  await submit();
  gate.reject(new Error('late decode failure'));
  await gate.promise.catch(() => {});
  assert.equal(snapshotOf(session).artifact.value, 'blob:1');
  stop();
  session.dispose();
  assert.deepEqual(revoked, ['blob:0', 'blob:1']);
});
