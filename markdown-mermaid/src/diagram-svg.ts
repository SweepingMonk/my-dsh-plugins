import { PRIMARY_STROKE, isFlowchart, isStyledDiagram, type DiagramConfig, type DiagramThemeVariables } from './diagram-theme.ts';

// Mermaid 13's Sankey renderer still uses d3's Tableau palette directly instead
// of theme variables. Map only those known defaults, leaving custom colors alone.
const SANKEY_DEFAULTS = [
  '#4e79a7', '#f28e2c', '#e15759', '#76b7b2', '#59a14f',
  '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ab',
];

function recolorSankey(root: Element, theme: DiagramThemeVariables): void {
  const fills = SANKEY_DEFAULTS.map((_, index) => theme[`cScale${index}`] as string | undefined);
  const lines = SANKEY_DEFAULTS.map((_, index) => theme[`cScalePeer${index}`] as string | undefined);
  if (!fills.every(Boolean) || !lines.every(Boolean)) return;
  const replacements = new Map<string, { rect: string; stop: string }>(
    SANKEY_DEFAULTS.map((color, index): [string, { rect: string; stop: string }] => [color, {
      rect: fills[index]!, stop: lines[index]!,
    }]),
  );
  for (const element of root.querySelectorAll<SVGElement>('rect, stop')) {
    const localName = element.localName;
    if (localName !== 'rect' && localName !== 'stop') continue;
    for (const name of ['fill', 'stop-color']) {
      const value = element.getAttribute(name);
      const replacement = value && replacements.get(value.trim().toLowerCase())?.[localName];
      if (replacement) element.setAttribute(name, replacement);
    }
  }
  if (theme.darkMode) {
    for (const link of root.querySelectorAll<SVGElement>('.links .link')) link.style.mixBlendMode = 'normal';
  }
}

// A v13 point arrowhead is a filled triangle drawn inline: `M<tip>L<base>L<base>Z`.
const POINT_ARROW = /^M\s*([-\d.]+)[,\s]+([-\d.]+)\s*L\s*([-\d.]+)[,\s]+([-\d.]+)\s*L\s*([-\d.]+)[,\s]+([-\d.]+)\s*Z\s*$/u;

/**
 * Mermaid 13 draws ordinary flowchart arrows as inline triangles. Replace only
 * those with the open chevron the plugin has always drawn; circle, cross and
 * edge-label markup is left alone. The tip stays at the first point.
 */
function openFlowArrows(root: Element): void {
  for (const marker of root.querySelectorAll<SVGElement>('g.edgePaths path.marker')) {
    const match = POINT_ARROW.exec(marker.getAttribute('d') ?? '');
    if (!match) continue;
    const fill = marker.getAttribute('fill');
    if (!fill || fill === 'none') continue;
    const [, tx, ty, ax, ay, bx, by] = match;
    marker.setAttribute('d', `M${ax},${ay}L${tx},${ty}L${bx},${by}`);
    marker.setAttribute('fill', 'none');
    marker.setAttribute('stroke', fill);
    marker.setAttribute('stroke-width', PRIMARY_STROKE);
    marker.setAttribute('stroke-linecap', 'round');
    marker.setAttribute('stroke-linejoin', 'round');
    marker.setAttribute('stroke-dasharray', 'none');
  }
}

/**
 * v12's stylesheet rounded flowchart rectangle nodes and clusters and dashed
 * dotted edges with 5-5; v13 draws plain rectangles sharp and dotted edges with
 * a 2px dash. Apply those appearance choices to the detached SVG without
 * touching layout or explicit author geometry.
 */
function styleFlowchart(root: Element): void {
  for (const rect of root.querySelectorAll<SVGElement>(
    'g.clusters > g.cluster > rect, g.nodes > g.node > rect')) {
    if (rect.hasAttribute('rx') || rect.hasAttribute('ry')) continue;
    rect.setAttribute('rx', '8');
    rect.setAttribute('ry', '8');
  }
  for (const path of root.querySelectorAll<SVGElement>('.edge-pattern-dotted > path')) {
    if (path.getAttribute('stroke-dasharray')) path.setAttribute('stroke-dasharray', '5 5');
  }
}

function stroke(root: Element, selector: string, color?: string): void {
  for (const element of root.querySelectorAll<SVGElement>(selector)) {
    element.setAttribute('stroke-width', PRIMARY_STROKE);
    if (color) element.setAttribute('stroke', color);
  }
}

/** The v12 type CSS moved into SVG attributes: themeCSS no longer exists in v13. */
function styleDiagram(root: Element, diagramType: string, theme: DiagramThemeVariables): void {
  switch (diagramType) {
    case 'sequence':
      stroke(root, 'line.messageLine0, line.messageLine1, polygon.arrowhead');
      break;
    case 'state':
    case 'stateDiagram':
      stroke(root, 'circle.state-start');
      break;
    case 'requirement':
      stroke(root, 'path.marker');
      break;
    case 'journey':
      stroke(root, '.journey-section > rect, .task > rect, line.task-line, path.mouth, '
        + 'circle.face, circle[class^="actor-"]', String(theme.lineColor ?? ''));
      break;
    case 'timeline':
      stroke(root, 'line[class^="node-line-"]');
      break;
    case 'mindmap':
      stroke(root, 'path.edge');
      break;
    case 'kanban':
      stroke(root, 'g.node > rect.basic.label-container');
      break;
    case 'radar':
      stroke(root, 'rect[class^="radarLegendBox-"]');
      break;
    case 'c4':
      stroke(root, 'path.c4-rel');
      break;
    default:
      break;
  }
}

/** Work only on Mermaid's detached, sanitized SVG, never the host document. */
export function finalizeDiagramSvg(
  { svg, diagramType }: { svg: string; diagramType: string },
  config: DiagramConfig,
): string {
  try {
    // Keep the xlink namespace available: older engines wrote xlink:href on C4
    // icons without declaring the prefix.
    let source = svg;
    if (!/^<svg\b[^>]*\bxmlns:xlink\s*=/u.test(source)) {
      source = source.replace(/^<svg\b/u, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
    }
    const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
    if (root.localName !== 'svg') return svg;
    let box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/u).map(Number);
    if ((box?.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0)
      && diagramType === 'info' && root.querySelector('text.version')) {
      root.setAttribute('viewBox', '0 0 400 100');
      box = [0, 0, 400, 100];
    }
    if (box?.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) return svg;
    // Explicit intrinsic dimensions prevent <img> falling back to 300 × 150.
    root.setAttribute('width', String(box[2]));
    root.setAttribute('height', String(box[3]));
    root.style.removeProperty('max-width');
    root.style.removeProperty('width');
    root.style.removeProperty('height');
    if (isStyledDiagram(diagramType)) {
      const canvas = root.ownerDocument.createElementNS(root.namespaceURI, 'rect');
      for (const [index, name] of ['x', 'y', 'width', 'height'].entries()) {
        canvas.setAttribute(name, String(box[index]));
      }
      canvas.setAttribute('rx', '10');
      canvas.setAttribute('fill', config.themeVariables.background!);
      root.prepend(canvas);
      if (isFlowchart(diagramType) || diagramType === 'block') openFlowArrows(root);
      if (isFlowchart(diagramType)) styleFlowchart(root);
      if (diagramType === 'sankey') recolorSankey(root, config.themeVariables);
      styleDiagram(root, diagramType, config.themeVariables);
    }
    return new XMLSerializer().serializeToString(root);
  } catch {
    // Optional decoration must never hide an otherwise usable Mermaid image.
    return svg;
  }
}
