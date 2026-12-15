import assert from 'node:assert/strict';
import test from 'node:test';
import { clampZoom, fitZoom, wheelZoom, zoomPercent } from '../src/zoom.js';

test('manual zoom preserves in-range values and clamps to 10%-800%', () => {
  for (const [value, expected] of [[0.05, 0.1], [0.1, 0.1], [1, 1], [8, 8], [10, 8]]) {
    assert.equal(clampZoom(value), expected);
  }
});

test('fit chooses the limiting dimension with 32px reserved for padding', () => {
  const size = { width: 100, height: 50 };
  assert.equal(fitZoom(size, { width: 232, height: 232 }), 2);
  assert.equal(fitZoom(size, { width: 1032, height: 132 }), 2);
  assert.equal(fitZoom(size, { width: 82, height: 132 }), 0.5);
});

test('fit caps enlargement but can shrink below the manual minimum', () => {
  assert.equal(fitZoom({ width: 1, height: 1 }, { width: 1000, height: 1000 }), 8);
  assert.equal(fitZoom({ width: 10000, height: 10000 }, { width: 132, height: 132 }), 0.01);
});

test('wheel respects the direction at tiny fit scales and the percentage is never zero', () => {
  const fit = fitZoom({ width: 100, height: 50000 }, { width: 132, height: 132 });
  assert.equal(zoomPercent(fit), '<1%');
  assert.equal(zoomPercent(.01), '1%');
  assert.equal(zoomPercent(1), '100%');
  assert.equal(wheelZoom(fit, 80), fit);
  assert.equal(wheelZoom(fit, 0), fit);
  assert.equal(wheelZoom(fit, -20), .1);
  assert.ok(wheelZoom(1, 20) < 1);
  assert.ok(wheelZoom(1, -20) > 1);
  assert.equal(wheelZoom(8, -20), 8);
});

test('fit handles an unloaded image and a viewport too small for its padding', () => {
  assert.equal(fitZoom(null, { width: 800, height: 600 }), 1);
  assert.equal(fitZoom({ width: 100, height: 100 }, { width: 20, height: 20 }), 0.01);
});
