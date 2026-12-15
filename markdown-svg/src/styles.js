import parse from 'css-tree/parser';
import generate from 'css-tree/generator';
import { tokenize, tokenTypes as T } from 'css-tree/tokenizer';

// Static paint and typesetting only. In particular CSS must not add a second
// way to create filter, marker, clipping, mask or external resource graphs.
const properties = new Set(`
  color color-interpolation color-rendering opacity display visibility
  fill fill-opacity fill-rule clip-rule stroke stroke-width stroke-opacity
  stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset
  paint-order vector-effect shape-rendering stop-color stop-opacity
  font font-family font-size font-style font-weight font-variant font-stretch
  letter-spacing word-spacing text-anchor text-decoration text-rendering
  dominant-baseline alignment-baseline baseline-shift direction writing-mode
  transform transform-origin transform-box
`.trim().split(/\s+/));
const functions = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'matrix', 'translate', 'translatex', 'translatey',
  'scale', 'scalex', 'scaley', 'rotate', 'skew', 'skewx', 'skewy',
]);
const units = new Set(['px', 'pt', 'pc', 'cm', 'mm', 'in', 'em', 'ex', 'rem', 'ch', 'deg', 'rad', 'grad', 'turn']);
const identifier = /^-?[\p{L}_][\p{L}\p{M}\p{N}_-]*$/u;
const fragment = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;

function reject() {
  throw new Error('Unsupported or unsafe SVG style');
}

// Guard the parser itself against recursive nesting. CSS normally recovers
// from unfinished input at EOF; do not implicitly close it in a preview.
function read(text, context) {
  if (typeof text !== 'string' || text.length > (context === 'stylesheet' ? 32768 : 4096)
    || /[\\\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufeff]/u.test(text)) reject();
  let inRule = false;
  let inFunction = false;
  tokenize(text, (type, start, end) => {
    switch (type) {
      case T.AtKeyword: case T.BadUrl: case T.BadString: case T.CDO: case T.CDC:
      case T.LeftParenthesis: case T.LeftSquareBracket: case T.RightSquareBracket:
        reject(); break;
      case T.LeftCurlyBracket:
        if (inRule || inFunction || context !== 'stylesheet') reject();
        inRule = true; break;
      case T.RightCurlyBracket:
        if (!inRule || inFunction) reject();
        inRule = false; break;
      case T.Function:
        if (inFunction) reject();
        inFunction = true; break;
      case T.RightParenthesis:
        if (!inFunction) reject();
        inFunction = false; break;
      case T.Url:
        if (inFunction || text[end - 1] !== ')') reject();
        break;
      case T.String:
        if (end - start < 2 || text[start] !== text[end - 1]) reject();
        break;
      case T.Comment:
        if (end - start < 4 || !text.startsWith('*/', end - 2)) reject();
        break;
    }
  });
  if (inRule || inFunction) reject();
  return parse(text, { context, onParseError: reject });
}

function numeric(node) {
  if (node.type === 'Operator') return node.value === ',' || node.value === '/';
  if (node.type === 'Dimension' && !units.has(node.unit.toLowerCase())) return false;
  return (node.type === 'Number' || node.type === 'Percentage' || node.type === 'Dimension')
    && Math.abs(Number(node.value)) <= 1e6;
}

function checkValue(value, allowUrl) {
  if (value.type !== 'Value' || !value.children.size || value.children.size > 256) reject();
  let calls = 0;
  for (const node of value.children) {
    switch (node.type) {
      case 'Identifier':
        if (!identifier.test(node.name)) reject();
        break;
      case 'String':
        if (!/^[\p{L}\p{M}\p{N} ._-]+$/u.test(node.value)) reject();
        break;
      case 'Hash':
        if (![3, 4, 6, 8].includes(node.value.length) || !/^[a-f0-9]+$/i.test(node.value)) reject();
        break;
      case 'Url':
        if (!allowUrl || !fragment.test(node.value)) reject();
        allowUrl = false;
        break;
      case 'Function':
        if (++calls > 16 || !functions.has(node.name.toLowerCase())
          || !node.children.size || node.children.size > 11) reject();
        for (const token of node.children) if (!numeric(token)) reject();
        break;
      default:
        if (!numeric(node)) reject();
    }
  }
}

function checkDeclarations(list) {
  if (list.children.size > 64) reject();
  for (const declaration of list.children) {
    if (declaration.type !== 'Declaration' || declaration.important) reject();
    const name = declaration.property.toLowerCase();
    if (!properties.has(name)) reject();
    checkValue(declaration.value, name === 'fill' || name === 'stroke');
  }
}

function checkSelector(selector) {
  if (selector.type !== 'Selector' || selector.children.size > 10) reject();
  let combinators = 0;
  let needsTarget = true;
  for (const node of selector.children) {
    if (node.type === 'Combinator') {
      if (needsTarget || ++combinators > 2 || ![' ', '>'].includes(node.name)) reject();
      needsTarget = true;
    } else {
      if (!['TypeSelector', 'ClassSelector', 'IdSelector'].includes(node.type) || !identifier.test(node.name)) reject();
      needsTarget = false;
    }
  }
  if (needsTarget) reject();
}

/** For XML presentation attributes only; the caller owns the attribute allowlist. */
export function safeValue(text) {
  const value = read(text, 'value');
  checkValue(value, true);
  return generate(value);
}

/** Reject a whole style on failure. Never pass the original CSS through. */
export function safeCss(text, inline = false) {
  const ast = read(text, inline ? 'declarationList' : 'stylesheet');
  if (inline) checkDeclarations(ast);
  else {
    let selectors = 0;
    for (const rule of ast.children) {
      if (rule.type !== 'Rule' || rule.prelude?.type !== 'SelectorList' || rule.block.type !== 'Block') reject();
      for (const selector of rule.prelude.children) {
        if (++selectors > 128) reject();
        checkSelector(selector);
      }
      checkDeclarations(rule.block);
    }
  }
  return generate(ast);
}
