import { PRIMARY_STROKE, isFlowchart, isStyledDiagram, type DiagramConfig, type DiagramThemeVariables } from './diagram-theme.ts';

// Mermaid 11.12's Sankey renderer uses d3's Tableau palette directly instead
// of themeVariables. Map only those known defaults, leaving custom colors alone.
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

// Mermaid 11.12 shortens point-ended paths by four user units. Extend the
// shaft by two inside the marker, leaving two clear of the node. Preserve the
// original marker references, orientations and linkStyle stroke colors.
function openArrows(root: Element): void {
  for (const marker of root.querySelectorAll<SVGElement>('marker.marker[markerUnits="userSpaceOnUse"]')) {
    const point = /-point(Start|End)(?:_|$)/u.exec(marker.id);
    if (!point) continue;
    const path = marker.querySelector<SVGElement>('path.arrowMarkerPath');
    if (!path) continue;
    marker.setAttribute('viewBox', '0 0 16 16');
    marker.setAttribute('markerWidth', '16');
    marker.setAttribute('markerHeight', '16');
    marker.setAttribute('refX', '8');
    marker.setAttribute('refY', '8');
    path.setAttribute('d', point[1] === 'Start'
      ? 'M14 2 L6 8 L14 14 M6 8 H8'
      : 'M2 2 L10 8 L2 14 M10 8 H8');
    path.setAttribute('fill', 'none');
    path.style.strokeWidth = PRIMARY_STROKE;
    path.style.strokeDasharray = 'none';
    path.style.strokeLinecap = 'round';
    path.style.strokeLinejoin = 'round';
  }
  for (const markerPart of root.querySelectorAll<SVGElement>('marker .arrowMarkerPath')) {
    markerPart.style.strokeWidth = PRIMARY_STROKE;
  }
}

/** Work only on Mermaid's detached, sanitized SVG, never the host document. */
export function finalizeDiagramSvg(
  { svg, diagramType }: { svg: string; diagramType: string },
  config: DiagramConfig,
): string {
  try {
    // C4's Mermaid 11.12 output uses xlink:href without declaring the prefix.
    // Add the standard namespace so XML parsing preserves its icons.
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
      // Markers without markerUnits use the referencing stroke width as their
      // scale. Mermaid's class, ER, etc. markers therefore doubled when themed
      // edges moved from their 1px default to 2px. Pin their original geometry.
      for (const marker of root.querySelectorAll('marker:not([markerUnits])')) {
        marker.setAttribute('markerUnits', 'userSpaceOnUse');
      }
      if (isFlowchart(diagramType) || diagramType === 'block') openArrows(root);
      if (diagramType === 'sankey') recolorSankey(root, config.themeVariables);
    }
    return new XMLSerializer().serializeToString(root);
  } catch {
    // Optional decoration must never hide an otherwise usable Mermaid image.
    return svg;
  }
}
