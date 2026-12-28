// Build smoke test only: this does not mount React or prove UI behavior.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const bundle = readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('built client registers the expected lazy module and contains the chat contract', () => {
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
  for (const value of ['conversation.chat.markdown.fence', '@local/markdown-mermaid/fence/mermaid', pkg.version]) {
    assert.ok(bundle.includes(value), `build must contain ${value}; rebuild after source changes`);
  }
});
