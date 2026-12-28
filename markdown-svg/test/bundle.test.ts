import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('the built client registers a lazy module matching the installed package', () => {
  const bundle = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  interface Registration {
    id: string;
    factory: (...args: unknown[]) => unknown;
  }
  const registrations: Registration[] = [];
  runInNewContext(bundle, {
    window: { __ModuleLoader__: { load: (registration: Registration) => registrations.push(registration) } },
  }, { timeout: 3000 });
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].id, pkg.name);
  assert.equal(typeof registrations[0].factory, 'function');
  for (const key of ['conversation.chat.markdown.fence', '@local/markdown-svg/fence/svg', pkg.version]) {
    assert.ok(bundle.includes(key));
  }
});
