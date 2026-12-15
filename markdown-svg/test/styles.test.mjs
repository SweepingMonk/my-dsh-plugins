import assert from 'node:assert/strict';
import test from 'node:test';
import { safeCss, safeValue } from '../src/styles.js';

test('static rules serialize class, ID, type and short descendant/child selectors with local paint', () => {
  const css = safeCss(`/* illustration */ .bar, #axes > path.tick { fill: url('#g.1:blue'); stroke: #03af; }
    .series text { font-family: 'PingFang SC', 微软雅黑, sans-serif; text-anchor: middle; }
    stop { stop-color: rgb(12 23 34 / 50%); stop-opacity: 0.5 }`);
  assert.equal(css, '.bar,#axes>path.tick{fill:url(#g.1:blue);stroke:#03af}.series text{font-family:"PingFang SC",微软雅黑,sans-serif;text-anchor:middle}stop{stop-color:rgb(12 23 34/50%);stop-opacity:0.5}');
  assert.equal(safeCss(css), css);
});

test('inline declarations and SVG presentation values accept common drawing syntax', () => {
  const css = safeCss(' stroke: URL("#_gradient"); stroke-width: 2px; stroke-dasharray: 5, 2; fill: hsl(20deg, 50%, 70%);', true);
  assert.equal(css, 'stroke:url(#_gradient);stroke-width:2px;stroke-dasharray:5,2;fill:hsl(20deg,50%,70%)');
  assert.equal(safeValue('matrix(1, 0, 0, 1, 2, -3) rotate(20 5 6)'), 'matrix(1,0,0,1,2,-3) rotate(20 5 6)');
  for (const value of ['none', 'currentColor', '10% 5%', '2em', '1e-4', '#12345678', 'rgba(1,2,3,.5)', '"Open Sans",Arial', 'url(#blue)']) {
    assert.equal(safeValue(value), value);
  }
});

test('URL policy applies at every entry point, including mixed and disguised values', () => {
  for (const value of [
    'URL(https://example.invalid/a)', 'url("//example.invalid/a")', 'url(data:image/png;base64,AA)',
    'url(./local.svg#id)', 'url("#a%20b")', 'url(#a/b)', 'url(#1)', 'url(#)', 'url()',
    'url(#good) url(#other)', 'url(#good) url(https://example.invalid/)',
    'u\\72l(#a)', 'url("\\23a")', 'u/**/rl(#a)', 'url(\0#ok)', 'url("#good" junk)',
    'var(--paint)', 'env(foo)', 'attr(data-color)', 'image-set("a" 1x)', 'expression(1)', 'paint(worklet)',
    'rgb(var(--r), 0, 0)', 'calc(12px + 8px)', 'matrix(1,2,url(#id),4,5,6)',
  ]) {
    assert.throws(() => safeValue(value), Error, value);
    assert.throws(() => safeCss(`fill:${value}`, true), Error, value);
    assert.throws(() => safeCss(`.a{stroke:${value}}`), Error, value);
  }
  assert.throws(() => safeValue('url(#part) red; stroke: blue'), Error);
});

test('rejects resource properties, animations, custom declarations, at-rules and non-static selectors', () => {
  for (const decl of ['--x:red', 'animation:pulse 2s', 'transition:all', 'behavior:url(#id)', 'cursor:url(#id)',
    'background:url(#id)', 'filter:url(#id)', 'mask:url(#id)', 'marker:url(#id)', 'clip-path:url(#id)',
    'font-family:url(#font)', 'stroke-width:url(#id)', 'fill:red!important', 'fill:', 'stroke']) {
    assert.throws(() => safeCss(`fill:red;${decl}`, true), Error, decl);
    assert.throws(() => safeCss(`path{${decl}}`), Error, decl);
  }
  for (const css of ['@import "file.css";', '@font-face{font-family:foo;src:url(#f)}', '@keyframes foo{}',
    '@media print{path{fill:red}}', '.a{.b{fill:red}}', 'a:visited{}', ':is(.a,.b){}', '[href]{}',
    '*{}', '.a~.b{}', 'svg|text{}', '.a .b .c .d{}', '.a > {}', 'p{fill:red', '/* unfinished']) {
    assert.throws(() => safeCss(css), Error, css);
  }
});

test('refuses implicit closing and caps parser depth, selectors, declarations and value complexity', () => {
  for (const value of ['url(#abc', 'url("#abc"', 'rgb(10,20,30', '"Arial', 'red/*', '1e500px', '1f00',
    'f('.repeat(1000), 'red '.repeat(257), 'scale(1) '.repeat(17), '1'.repeat(4097)]) {
    assert.throws(() => safeValue(value), Error, value.slice(0, 40));
  }
  assert.throws(() => safeCss('.a{}'.repeat(129)), Error);
  assert.throws(() => safeCss('fill:red;'.repeat(65), true), Error);
  assert.throws(() => safeCss(' '.repeat(32769)), Error);
});
