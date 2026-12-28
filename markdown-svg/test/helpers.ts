import assert from 'node:assert/strict';
import type { PreviewOwner } from '../src/preview.ts';

export function readySnapshot(owner: PreviewOwner) {
  const snapshot = owner.getSnapshot();
  assert.ok(snapshot.status === 'ready');
  return snapshot;
}

export function errorSnapshot(owner: PreviewOwner) {
  const snapshot = owner.getSnapshot();
  assert.ok(snapshot.status === 'error');
  return snapshot;
}
