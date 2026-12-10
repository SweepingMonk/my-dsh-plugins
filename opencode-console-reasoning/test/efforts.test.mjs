import assert from 'node:assert/strict'
import test from 'node:test'
import { effortsFromCatalogModel, fallbackEfforts, THINKING_LEVELS } from '../src/efforts.js'

test('covering every level is legal and ordered', () => {
  assert.deepEqual(THINKING_LEVELS, ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
})

test('an absent map offers the base levels and pins xhigh/max unsupported', () => {
  assert.deepEqual(effortsFromCatalogModel({ reasoning: true }), {
    off: null,
    minimal: 'low',
    low: 'low',
    medium: 'medium',
    high: 'high',
  })
})

test('a catalog map decides every level explicitly', () => {
  assert.deepEqual(
    effortsFromCatalogModel({
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
    }),
    { low: 'low', high: 'high', max: 'max' },
  )
})

test('a mapped optional level becomes selectable, an unmapped one does not', () => {
  assert.deepEqual(
    effortsFromCatalogModel({ reasoning: true, thinkingLevelMap: { xhigh: 'xhigh', max: 'max' } }),
    { off: null, minimal: 'low', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
  )
})

test('a level mapped to a custom wire spelling keeps that spelling', () => {
  assert.deepEqual(
    effortsFromCatalogModel({ reasoning: true, thinkingLevelMap: { off: 'none', high: 'HIGH', minimal: 'minimal' } }),
    { off: 'none', minimal: 'minimal', low: 'low', medium: 'medium', high: 'HIGH' },
  )
})

test('a model with only one effort still yields that effort', () => {
  assert.deepEqual(
    effortsFromCatalogModel({
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: 'max' },
    }),
    { max: 'max' },
  )
})

test('a non-reasoning catalog model is reported as false, not as an effort list', () => {
  assert.equal(effortsFromCatalogModel({ reasoning: false }), false)
})

test('an entry without a reasoning fact and one that offers nothing but off are unusable', () => {
  assert.equal(effortsFromCatalogModel({}), undefined)
  assert.equal(effortsFromCatalogModel({
    reasoning: true,
    thinkingLevelMap: { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: null },
  }), undefined)
  assert.equal(effortsFromCatalogModel(null), undefined)
})

test('pinning off as unsupported keeps every other level', () => {
  assert.deepEqual(effortsFromCatalogModel({ reasoning: true, thinkingLevelMap: { off: null } }), {
    minimal: 'low',
    low: 'low',
    medium: 'medium',
    high: 'high',
  })
})

test('the fallback ladder keeps off available', () => {
  assert.deepEqual(fallbackEfforts(undefined), { off: null, low: 'low', medium: 'medium', high: 'high' })
  assert.deepEqual(fallbackEfforts({ low: 'low' }), { low: 'low' })
  assert.equal(fallbackEfforts(false), undefined)
  assert.equal(fallbackEfforts({}), undefined)
})
