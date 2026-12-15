import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { MAX_CHARS, parseSvg } from '../src/svg.js';

test('viewBox-only input gains an SVG namespace and intrinsic size without changing its colors', () => {
  const { svg, title } = parseSvg(`<svg viewBox="-1 2 640 320" width="100%">
    <title>Sun &amp; moon</title><path d="M1 2 L4 8" stroke="#1473bd" fill="none"/>
    <text x="4" y="36">A &amp; B <![CDATA[<literal>]]></text></svg>`);
  assert.equal(title, 'Sun & moon');
  assert.match(svg, /width="640"/);
  assert.match(svg, /height="320"/);
  assert.match(svg, /stroke="#1473bd"/);
  assert.match(svg, /A &amp; B &lt;literal&gt;/);
  assert.ok(parseSvg(svg).svg);
});

test('tiny coordinate spaces retain their aspect ratio without changing explicit dimensions', () => {
  assert.match(parseSvg('<svg viewBox="0 0 1 2"/>').svg, /width="120" height="240"/);
  assert.match(parseSvg('<svg width="24" viewBox="0 0 1 2"/>').svg, /height="48"/);
});

test('gradients, clipping, style, local xlink and UTF-8 text survive the parser', () => {
  const input = `<?xml version="1.0" encoding="UTF-8"?>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="160px" viewBox="0 0 80 40">
      <defs><linearGradient id="sun"><stop offset="0%" stop-color="gold"/></linearGradient>
        <clipPath id="crop"><rect width="40" height="20"/></clipPath>
        <g id="part"><circle r="5" fill="url(#sun)"/></g></defs>
      <style>.label { font-size: 12px; fill: #123; }</style>
      <use xlink:href="#part" clip-path="url(#crop)"/>
      <text class="label" style="font-weight: bold">中文</text></svg>`;
  const { svg } = parseSvg(input);
  assert.match(svg, /height="80"/);
  assert.match(svg, /href="#part"/);
  assert.match(svg, /中文/);
  assert.match(svg, /#sun/);
  assert.match(svg, /#crop/);
  assert.ok(parseSvg(svg).svg);
});

test('malformed, multiple, non-SVG and wrong-namespace roots fail closed', () => {
  for (const input of ['<svg>', '<svg><g></svg>', '<svg/><svg/>', '<html/>', '<svg xmlns="urn:other"/>',
    '<svg width="0"/>', '<svg viewBox="0 0 -2 10"/>', '<svg><use href="#missing"/></svg>']) {
    assert.ok(parseSvg(input).reason, input);
  }
});

test('active markup, external resources, XML indirection and unsafe CSS never produce an image', () => {
  for (const input of [
    '<svg onload="run()"/>', '<svg><script/></svg>', '<svg><foreignObject/></svg>',
    '<svg><image href="data:image/png;base64,AA"/></svg>', '<svg><animate/></svg>',
    '<svg><use href="https://example.invalid/a.svg#x"/></svg>', '<svg xml:base="https://example.invalid/"/>',
    '<?xml-stylesheet href="file:///no"?><svg/>', '<!DOCTYPE svg><svg/>',
    '<svg><style>@import "https://example.invalid";</style></svg>',
    '<svg><style>g{fill:u<![CDATA[rl(https://example.invalid/)]]>}</style></svg>',
    '<svg><path fill="url(&#x68;ttps://example.invalid/)"/></svg>',
    '<svg><rect style="background-image:url(https://example.invalid/)"/></svg>',
    '<svg><g xmlns="http://www.w3.org/1999/xhtml"/></svg>',
  ]) {
    const result = parseSvg(input);
    assert.ok(result.reason && !result.svg, input);
  }
});

test('bounds cover actual length, nesting, dimensions, element count and reference expansion', () => {
  const exact = `<svg>${' '.repeat(MAX_CHARS - 11)}</svg>`;
  assert.ok(parseSvg(exact).svg);
  for (const input of [exact + ' ', '<svg width="16385"/>', '<svg width="8000" height="8000"/>',
    `<svg>${'<g>'.repeat(48)}${'</g>'.repeat(48)}</svg>`, `<svg>${'<g/>'.repeat(2000)}</svg>`,
    `<svg><g id="part">${'<rect/>'.repeat(150)}</g>${'<use href="#part"/>'.repeat(100)}</svg>`]) {
    assert.equal(parseSvg(input).reason, 'limit');
  }
  assert.equal(parseSvg('<svg><g id="cycle"><use href="#cycle"/></g></svg>').reason, 'invalid');
  assert.equal(parseSvg('<svg><marker id="m"><path marker-end="url(#m)"/></marker></svg>').reason, 'invalid');
  assert.ok(parseSvg('<svg><marker id="m"><path d="M0 0L1 1"/></marker><path marker-end="url(#m)"/></svg>').svg);
});

test('plugin icon and documentation example use the supported static subset', () => {
  const icon = readFileSync(new URL('../icon.svg', import.meta.url), 'utf8');
  const example = readFileSync(new URL('../README.md', import.meta.url), 'utf8').match(/```svg\n([^`]+)```/)[1];
  assert.ok(parseSvg(icon).svg);
  assert.ok(parseSvg(example).svg);
});
