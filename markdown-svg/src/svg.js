import { SaxesParser } from 'saxes';
import { safeCss, safeValue } from './styles.js';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
export const MAX_CHARS = 100_000;
const words = text => new Set(text.trim().split(/\s+/));
const elements = words(`svg g defs symbol use title desc style path rect circle ellipse line
  polyline polygon text tspan textPath linearGradient radialGradient stop clipPath marker`);
const geometry = words(`x y x1 y1 x2 y2 cx cy r rx ry fx fy fr width height d points dx dy
  viewBox preserveAspectRatio pathLength textLength lengthAdjust rotate startOffset
  gradientUnits gradientTransform spreadMethod offset clipPathUnits markerUnits
  markerWidth markerHeight orient refX refY transform`);
const presentation = words(`color fill fill-opacity fill-rule stroke stroke-width stroke-linecap
  stroke-linejoin stroke-opacity stroke-miterlimit stroke-dasharray stroke-dashoffset opacity
  clip-path clip-rule display visibility vector-effect paint-order stop-color stop-opacity
  font-family font-size font-weight font-style font-variant font-stretch text-anchor
  dominant-baseline alignment-baseline baseline-shift letter-spacing word-spacing
  text-decoration text-rendering shape-rendering marker-start marker-mid marker-end`);
const withHref = words('use textPath linearGradient radialGradient');
const localId = /^[a-zA-Z_][a-zA-Z0-9_.:-]*$/;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

class Rejected extends Error {}
function reject(reason) { throw new Rejected(reason); }

// Blob images have no containing SVG viewport. Resolve percentages against
// the viewBox, preserving intrinsic proportions for both inline and zoom views.
function setDimensions(attrs) {
  const box = attrs.viewBox?.trim().split(/[\s,]+/);
  if (box && (box.length !== 4 || box.some(x => !decimal.test(x) || !Number.isFinite(+x))
    || +box[2] <= 0 || +box[3] <= 0)) reject('invalid');
  function pixels(value) {
    if (value === undefined || value.trim() === '100%') return undefined;
    const number = value.trim().replace(/px$/, '');
    if (!decimal.test(number)) reject('unsupported');
    if (+number <= 0) reject('invalid');
    return +number;
  }
  let width = pixels(attrs.width);
  let height = pixels(attrs.height);
  if (box) {
    if (width === undefined && height === undefined) {
      const longest = Math.max(+box[2], +box[3]);
      if (longest < 240) width = 240 * (+box[2] / longest);
    }
    width ??= height ? height * +box[2] / +box[3] : +box[2];
    height ??= width * (+box[3] / +box[2]);
  }
  width ??= 300;
  height ??= 150;
  if (!(width >= 1 && height >= 1 && width <= 16384 && height <= 16384 && width * height <= 32_000_000)) reject('limit');
  attrs.width = String(width);
  attrs.height = String(height);
}

function attribute(tag, attr, attrs) {
  const { name, value } = attr;
  if (name === 'xmlns' && value === SVG || name === 'xmlns:xlink' && value === XLINK) return;
  if (/^on/i.test(attr.local) || name === 'xml:base' || name === 'src') reject('unsafe');
  if (name === 'href' || name === 'xlink:href') {
    if (!withHref.has(tag) || !value.startsWith('#') || !localId.test(value.slice(1))) reject('unsafe');
    if (attrs.href && attrs.href !== value) reject('invalid');
    attrs.href = value;
  } else if (name === 'style' || presentation.has(name)) {
    try { attrs[name] = name === 'style' ? safeCss(value, true) : safeValue(value); }
    catch { reject('unsafe'); }
  } else if (name === 'id') {
    if (!localId.test(value)) reject('unsupported');
    attrs.id = value;
  } else if (name === 'type' && tag === 'style' && value === 'text/css') {
    return; // CSS is the only permitted stylesheet language.
  } else if (geometry.has(name) || ['class', 'version', 'xml:space', 'lang', 'xml:lang', 'role', 'focusable'].includes(name)
    || /^aria-[a-z-]+$/.test(name)) {
    attrs[name] = value;
  } else reject('unsupported');
}

// Bound the expanded work of local <use>, clip, marker and gradient chains, not just the
// size of their definitions. Reject cycles and missing targets before decoding.
function checkReferences(root, ids) {
  let remaining = 10_000;
  const path = new Set();
  function visit(node) {
    if (path.has(node)) reject('invalid');
    if (--remaining < 0 || path.size >= 64) reject('limit');
    path.add(node);
    for (const ref of node.refs) {
      const target = ids.get(ref);
      if (!target) reject('invalid');
      visit(target);
    }
    for (const child of node.children) visit(child);
    path.delete(node);
  }
  visit(root);
}

/** Parse as XML, never HTML. Emit a new SVG from allowed tokens only. */
export function parseSvg(code) {
  if (code.length > MAX_CHARS) return { reason: 'limit' };
  const parser = new SaxesParser({ xmlns: true });
  const stack = [], output = [], ids = new Map();
  let root, title = '', count = 0;
  parser.on('doctype', () => reject('unsafe'));
  parser.on('processinginstruction', () => reject('unsafe'));
  parser.on('opentag', tag => {
    if (++count > 2000 || stack.length >= 48) reject('limit');
    if (tag.prefix || (tag.uri && tag.uri !== SVG)) reject('unsafe');
    const name = tag.local;
    if (!stack.length && name !== 'svg') reject('invalid');
    if (stack.at(-1)?.name === 'style') reject('unsafe');
    if (!elements.has(name)) reject(/^(script|foreignObject|animate.*|set|image|a)$/i.test(name) ? 'unsafe' : 'unsupported');
    const attrs = Object.create(null);
    for (const attr of Object.values(tag.attributes)) attribute(name, attr, attrs);
    const refs = attrs.href ? [attrs.href.slice(1)] : [];
    for (const key of ['marker-start', 'marker-mid', 'marker-end', 'clip-path']) {
      const value = attrs[key];
      if (value && value !== 'none') {
        const match = /^url\(#([A-Za-z_][A-Za-z0-9_.:-]*)\)$/.exec(value);
        if (!match) reject('unsupported');
        refs.push(match[1]);
      }
    }
    const node = { name, children: [], refs, text: '' };
    if (attrs.id) {
      if (ids.has(attrs.id)) reject('invalid');
      ids.set(attrs.id, node);
    }
    if (stack.length) stack.at(-1).children.push(node);
    else {
      root = node;
      attrs.xmlns = SVG;
      setDimensions(attrs);
    }
    stack.push(node);
    output.push(`<${name}`);
    for (const [key, value] of Object.entries(attrs)) output.push(` ${key}="${escape(value)}"`);
    output.push('>');
  });
  const text = value => {
    const node = stack.at(-1);
    if (!node) return;
    if (node.name === 'style') node.text += value;
    else {
      if (node.name === 'title' && stack.length === 2) title += value;
      output.push(escape(value));
    }
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', () => {
    const node = stack.pop();
    if (node.name === 'style') {
      try { output.push(escape(safeCss(node.text))); }
      catch { reject('unsafe'); }
    }
    output.push(`</${node.name}>`);
  });
  try {
    parser.write(code.trim()).close();
    checkReferences(root, ids);
    return { svg: output.join(''), title: title.trim().slice(0, 160) };
  } catch (error) {
    return { reason: error instanceof Rejected ? error.message : 'invalid' };
  }
}
