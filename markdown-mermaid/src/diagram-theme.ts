// Mermaid 11.12.0 uses theme variables, per-diagram config, and sometimes its
// own hard-coded styles. Keep the palette here; diagram-specific mappings below
// translate it into the hooks that each built-in renderer actually reads.
import type { MermaidConfig } from 'mermaid';

export const PRIMARY_STROKE = '2px';

interface ColorPair {
  fill: string;
  line: string;
}

interface Palette {
  canvas: string;
  surface: string;
  surfaceAlt: string;
  ink: string;
  inkMuted: string;
  line: string;
  grid: string;
  support: string;
  supportLine: string;
  supportInk: string;
  categories: ColorPair[];
}

interface RadarThemeVariables {
  axisColor: string;
  axisStrokeWidth: number;
  axisLabelFontSize: number;
  curveOpacity: number;
  curveStrokeWidth: number;
  graticuleColor: string;
  graticuleStrokeWidth: number;
  graticuleOpacity: number;
  legendBoxSize: number;
  legendFontSize: number;
}

interface TreemapThemeVariables {
  sectionStrokeColor: string;
  sectionStrokeWidth: string;
  sectionFillColor: string;
  leafStrokeColor: string;
  leafStrokeWidth: string;
  leafFillColor: string;
  labelColor: string;
  valueColor: string;
  titleColor: string;
  labelFontSize: string;
  valueFontSize: string;
  titleFontSize: string;
}

interface PacketThemeVariables {
  startByteColor: string;
  endByteColor: string;
  labelColor: string;
  titleColor: string;
  blockStrokeColor: string;
  blockStrokeWidth: string;
  blockFillColor: string;
  labelFontSize: string;
  byteFontSize: string;
  titleFontSize: string;
}

export interface DiagramThemeVariables {
  [key: string]: unknown;
  darkMode: boolean;
  fontFamily: string;
  background?: string;
  radar?: RadarThemeVariables;
  treemap?: TreemapThemeVariables;
  packet?: PacketThemeVariables;
}

export interface DiagramConfig extends MermaidConfig {
  startOnLoad: false;
  securityLevel: 'strict';
  suppressErrorRendering: true;
  maxTextSize: number;
  maxEdges: number;
  secure: string[];
  theme: 'base' | 'default' | 'dark';
  themeVariables: DiagramThemeVariables;
  fontFamily?: string;
  htmlLabels: false;
  flowchart: { htmlLabels: false; diagramPadding?: number };
  themeCSS?: string;
  c4?: NonNullable<MermaidConfig['c4']> & Record<string, unknown>;
  journey?: NonNullable<MermaidConfig['journey']> & {
    actorColours: string[];
    sectionFills: string[];
    sectionColours: string[];
    titleColor: string;
    titleFontFamily: string;
    taskFontFamily: string;
  };
  timeline?: NonNullable<MermaidConfig['timeline']> & {
    taskFontFamily: string;
    titleFontFamily: string;
    titleColor: string;
  };
}

const light: Palette = {
  canvas: '#F5F4EF', surface: '#EDECE8', surfaceAlt: '#E7E6DF',
  ink: '#30332F', inkMuted: '#6A6F68', line: '#78869B', grid: '#DAD8D0',
  support: '#E5EEE9', supportLine: '#479089', supportInk: '#345F59',
  categories: [
    { fill: '#DCE5EF', line: '#6F8CA7' }, { fill: '#E5EEE9', line: '#479089' },
    { fill: '#F0E7D1', line: '#AE9662' }, { fill: '#E8E1F1', line: '#9683AD' },
    { fill: '#F1E0DF', line: '#B2827D' }, { fill: '#E3EBDC', line: '#839E73' },
    { fill: '#D9E9F1', line: '#6A98B0' }, { fill: '#F1E3D3', line: '#BC9574' },
    { fill: '#EADEE9', line: '#A67EA0' }, { fill: '#E9E8D0', line: '#9D9A63' },
    { fill: '#D8EAEB', line: '#6FA5A5' }, { fill: '#DFE2F0', line: '#8590B6' },
  ],
};

const dark: Palette = {
  canvas: '#0F172A', surface: '#1E293B', surfaceAlt: '#172437',
  ink: '#E2E8F0', inkMuted: '#A6B2C1', line: '#71849C', grid: '#2A3B50',
  support: '#183536', supportLine: '#4D9D98', supportInk: '#A6DCD4',
  categories: [
    { fill: '#24384A', line: '#8CA8BF' }, { fill: '#183536', line: '#4D9D98' },
    { fill: '#3E3523', line: '#C0AA76' }, { fill: '#342B44', line: '#AD9BC0' },
    { fill: '#41282A', line: '#C39892' }, { fill: '#2C3B26', line: '#96B084' },
    { fill: '#243B48', line: '#83ACC1' }, { fill: '#433021', line: '#C8A581' },
    { fill: '#3C293C', line: '#B991B1' }, { fill: '#36381E', line: '#B0AD75' },
    { fill: '#213C3E', line: '#82B6B3' }, { fill: '#2B314E', line: '#98A1C8' },
  ],
};

const FLOW_TYPES = new Set<string>(['flowchart', 'flowchart-v2', 'flowchart-elk']);

export function isFlowchart(type: string | undefined): boolean {
  return type !== undefined && FLOW_TYPES.has(type);
}

function makeTheme(p: Palette, isDark: boolean, fontFamily: string): DiagramThemeVariables {
  const c = p.categories;
  const v: DiagramThemeVariables = {
    darkMode: isDark, fontFamily, fontSize: '16px',
    background: p.canvas, mainBkg: p.surface,
    primaryColor: p.surface, secondaryColor: p.support, tertiaryColor: p.surfaceAlt,
    primaryTextColor: p.ink, secondaryTextColor: p.ink, tertiaryTextColor: p.ink,
    textColor: p.ink, titleColor: p.ink, lineColor: p.line, defaultLinkColor: p.line,
    primaryBorderColor: p.line, secondaryBorderColor: p.supportLine,
    tertiaryBorderColor: p.line, nodeBorder: p.line, nodeBkg: p.surface,
    nodeTextColor: p.ink, clusterBkg: p.support, clusterBorder: p.supportLine,
    edgeLabelBackground: p.canvas, labelBackgroundColor: p.canvas, labelTextColor: p.ink,
    arrowheadColor: p.line, border1: p.line, border2: p.supportLine, classText: p.ink,
    noteBkgColor: c[2].fill, noteBorderColor: c[2].line, noteTextColor: p.ink,
    actorBkg: p.surface, actorBorder: p.line, actorTextColor: p.ink, actorLineColor: p.line,
    signalColor: p.line, signalTextColor: p.ink,
    labelBoxBkgColor: p.surface, labelBoxBorderColor: p.supportLine,
    loopTextColor: p.ink, activationBkgColor: p.support,
    activationBorderColor: p.supportLine, sequenceNumberColor: p.ink,
    sectionBkgColor: p.surfaceAlt, sectionBkgColor2: p.support,
    altSectionBkgColor: p.canvas, excludeBkgColor: p.surfaceAlt,
    taskBkgColor: p.surface, taskBorderColor: p.line, taskTextColor: p.ink,
    taskTextLightColor: p.ink, taskTextDarkColor: p.ink, taskTextOutsideColor: p.ink,
    taskTextClickableColor: p.supportInk, activeTaskBkgColor: c[2].fill,
    activeTaskBorderColor: c[2].line, doneTaskBkgColor: c[5].fill,
    doneTaskBorderColor: c[5].line, critBkgColor: c[4].fill, critBorderColor: c[4].line,
    gridColor: p.grid, todayLineColor: c[4].line, vertLineColor: p.supportLine,
    rowOdd: p.canvas, rowEven: p.surfaceAlt,
    attributeBackgroundColorOdd: p.canvas, attributeBackgroundColorEven: p.surfaceAlt,
    pieStrokeColor: p.canvas, pieOuterStrokeColor: p.line, pieStrokeWidth: PRIMARY_STROKE,
    pieOuterStrokeWidth: PRIMARY_STROKE, pieOpacity: '1',
    pieSectionTextColor: p.ink, pieTitleTextColor: p.ink, pieLegendTextColor: p.ink,
    pieSectionTextSize: '17px', pieTitleTextSize: '25px', pieLegendTextSize: '17px',
    stateBkg: p.surface, stateLabelColor: p.ink, transitionColor: p.line,
    transitionLabelColor: p.ink, compositeBackground: p.canvas,
    compositeBorder: p.line, compositeTitleBackground: p.surfaceAlt,
    specialStateColor: p.line,
    quadrant1Fill: c[0].fill, quadrant2Fill: c[1].fill,
    quadrant3Fill: c[2].fill, quadrant4Fill: c[3].fill,
    quadrant1TextFill: p.ink, quadrant2TextFill: p.ink,
    quadrant3TextFill: p.ink, quadrant4TextFill: p.ink,
    quadrantPointFill: c[0].line, quadrantPointTextFill: p.ink,
    quadrantXAxisTextFill: p.ink, quadrantYAxisTextFill: p.ink,
    quadrantTitleFill: p.ink, quadrantExternalBorderStrokeFill: p.line,
    quadrantInternalBorderStrokeFill: p.grid,
    requirementBackground: p.surface, requirementBorderColor: p.line,
    requirementBorderSize: '2', requirementTextColor: p.ink,
    relationColor: p.line, relationLabelBackground: p.canvas, relationLabelColor: p.ink,
    commitLabelColor: p.ink, commitLabelBackground: p.canvas,
    branchLabelColor: p.ink, tagLabelColor: p.ink,
    tagLabelBackground: p.support, tagLabelBorder: p.supportLine,
    archEdgeColor: p.line, archEdgeArrowColor: p.line, archEdgeWidth: '2',
    archGroupBorderColor: p.supportLine, archGroupBorderWidth: PRIMARY_STROKE,
    scaleLabelColor: p.ink,
    radar: {
      axisColor: p.line, axisStrokeWidth: 2, axisLabelFontSize: 12,
      curveOpacity: 0.28, curveStrokeWidth: 2, graticuleColor: p.grid,
      graticuleStrokeWidth: 1, graticuleOpacity: 0.8, legendBoxSize: 12, legendFontSize: 12,
    },
    xyChart: {
      backgroundColor: p.canvas, titleColor: p.ink,
      xAxisTitleColor: p.ink, xAxisLabelColor: p.inkMuted,
      xAxisTickColor: p.line, xAxisLineColor: p.line,
      yAxisTitleColor: p.ink, yAxisLabelColor: p.inkMuted,
      yAxisTickColor: p.line, yAxisLineColor: p.line,
      plotColorPalette: c.map(colour => colour.line).join(','),
    },
    treemap: {
      sectionStrokeColor: p.line, sectionStrokeWidth: PRIMARY_STROKE,
      sectionFillColor: p.surface, leafStrokeColor: p.line, leafStrokeWidth: PRIMARY_STROKE,
      leafFillColor: p.surface, labelColor: p.ink, valueColor: p.inkMuted,
      titleColor: p.ink, labelFontSize: '12px', valueFontSize: '10px', titleFontSize: '14px',
    },
    packet: {
      startByteColor: p.inkMuted, endByteColor: p.inkMuted, labelColor: p.ink,
      titleColor: p.ink, blockStrokeColor: p.line, blockStrokeWidth: PRIMARY_STROKE,
      blockFillColor: p.surface, labelFontSize: '12px', byteFontSize: '10px',
      titleFontSize: '14px',
    },
    faceColor: c[2].fill,
  };
  c.forEach(({ fill, line }, i) => {
    v[`cScale${i}`] = fill;
    v[`cScalePeer${i}`] = line;
    v[`cScaleInv${i}`] = line;
    v[`cScaleLabel${i}`] = p.ink;
    v[`fillType${i}`] = fill;
    v[`pie${i + 1}`] = fill;
    v[`actor${i}`] = line;
    if (i < 8) {
      v[`git${i}`] = line;
      v[`gitInv${i}`] = p.ink;
      v[`gitBranchLabel${i}`] = p.ink;
    }
  });
  return v;
}

const C4_FONT_PREFIXES = [
  'person', 'external_person', 'system', 'external_system', 'system_db',
  'external_system_db', 'system_queue', 'external_system_queue', 'boundary',
  'message', 'container', 'external_container', 'container_db',
  'external_container_db', 'container_queue', 'external_container_queue',
  'component', 'external_component', 'component_db', 'external_component_db',
  'component_queue', 'external_component_queue',
];

function c4Colors(p: Palette): Record<string, string> {
  const c = p.categories;
  const colors = {
    person: c[0], system: c[0], system_db: c[0], system_queue: c[0],
    container: c[1], container_db: c[1], container_queue: c[1],
    component: c[2], component_db: c[2], component_queue: c[2],
  };
  const result: Record<string, string> = {};
  for (const [name, { fill, line }] of Object.entries(colors)) {
    result[`${name}_bg_color`] = fill;
    result[`${name}_border_color`] = line;
    result[`external_${name}_bg_color`] = p.surfaceAlt;
    result[`external_${name}_border_color`] = p.line;
  }
  return result;
}

function c4Config(p: Palette, fontFamily: string): Record<string, string> {
  const result = c4Colors(p);
  for (const prefix of C4_FONT_PREFIXES) result[`${prefix}FontFamily`] = fontFamily;
  return result;
}

function flowConfig(): Partial<DiagramConfig> {
  return { flowchart: { htmlLabels: false, diagramPadding: 20 } };
}

function journeyConfig(p: Palette, fontFamily: string): Partial<DiagramConfig> {
  const c = p.categories;
  return {
    journey: {
      actorColours: c.map(colour => colour.line),
      sectionFills: c.map(colour => colour.fill),
      sectionColours: c.map(() => p.ink),
      titleColor: p.ink, titleFontFamily: fontFamily, taskFontFamily: fontFamily,
    },
  };
}

function timelineConfig(p: Palette, fontFamily: string): Partial<DiagramConfig> {
  return { timeline: { taskFontFamily: fontFamily, titleFontFamily: fontFamily, titleColor: p.ink } };
}

function c4ThemeConfig(p: Palette, fontFamily: string): Partial<DiagramConfig> {
  return { c4: c4Config(p, fontFamily) };
}

function sharedCSS(p: Palette): string {
  return `
    .node rect:not(.background),
    .node circle,
    .node ellipse,
    .node polygon { stroke-width: ${PRIMARY_STROKE}; }
    .node path[stroke]:not([stroke="none"]):not([stroke-width="0"]) {
      stroke-width: ${PRIMARY_STROKE};
    }
    .node path[stroke="none"] { stroke: none; }
    marker path, marker circle, marker line { stroke-width: ${PRIMARY_STROKE}; }
    marker.lollipop circle { stroke: ${p.line}; }
    .edge-thickness-normal:not(.edge-thickness-thick):not(.edge-thickness-invisible) {
      stroke-width: ${PRIMARY_STROKE};
    }
    .edgeLabel .label { fill: ${p.ink}; }
    .edgeLabel .label rect.background { fill: ${p.canvas}; }
  `;
}

function flowCSS(): string {
  return `
    .node > .label-container:not(g),
    .node > circle,
    .node > g.label-container > circle,
    .node > g:not(.label) path[stroke]:not([stroke="none"]):not([stroke-width="0"]),
    .cluster > rect { stroke-width: ${PRIMARY_STROKE}; }
    .node > rect.basic.label-container:not([rx]):not([ry]),
    .cluster > rect { rx: 8px; ry: 8px; }
    .flowchart-link.edge-pattern-dotted, .flowchart-link.edge-pattern-dashed { stroke-dasharray: 5 5; }
    .edgeLabel rect { opacity: 1; }
  `;
}

function sequenceCSS(): string {
  return `
    rect.actor, rect.note, polygon.labelBox, line.messageLine0, line.messageLine1 {
      stroke-width: ${PRIMARY_STROKE};
    }
  `;
}

function classCSS(): string {
  return `
    .divider, g.classGroup line, .composition, .dependency, .extension, .aggregation, .lollipop {
      stroke-width: ${PRIMARY_STROKE};
    }
  `;
}

function stateCSS(): string {
  return `
    .statediagram-note rect, .statediagram-cluster rect { stroke-width: ${PRIMARY_STROKE}; }
    .node circle.state-end, .end-state-inner { stroke-width: ${PRIMARY_STROKE}; }
    [id$="dependencyStart"], [id$="dependencyEnd"] { stroke-width: ${PRIMARY_STROKE}; }
  `;
}

function erCSS(p: Palette): string {
  return `
    .relationshipLine { stroke-width: ${PRIMARY_STROKE}; }
    .marker { stroke-width: ${PRIMARY_STROKE}; }
    .marker circle { fill: ${p.canvas}; }
    .relationshipLabelBox { fill: ${p.canvas}; opacity: 1; }
    .relationshipLabelBox rect { opacity: 1; }
  `;
}

function requirementCSS(): string {
  return `
    .marker { stroke-width: ${PRIMARY_STROKE}; }
  `;
}

function ganttCSS(p: Palette): string {
  return `
    .grid .tick line { stroke: ${p.grid}; }
    .grid path { stroke: ${p.grid}; }
  `;
}

function journeyCSS(p: Palette): string {
  const c = p.categories;
  let css = `
    rect.task, rect.journey-section { stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
    .task-line { stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
    text.journey-section { fill: ${p.ink}; }
    div.journey-section { color: ${p.ink}; }
    circle.face { fill: ${c[2].fill}; stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
    circle:not([class]) { fill: ${p.line}; stroke: ${p.line}; }
    .mouth { stroke: ${p.line}; }
    line[marker-end] { stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
    marker path { fill: ${p.line}; stroke: ${p.line}; }
  `;
  c.forEach(({ line }, i) => {
    css += `.actor-${i} { fill: ${line}; stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }\n`;
  });
  return css;
}

function c4CSS(p: Palette): string {
  return `
    text { fill: ${p.ink}; }
    rect, path { stroke-width: ${PRIMARY_STROKE}; }
    line { stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
    marker path { fill: ${p.line}; stroke: ${p.line}; }
  `;
}

function timelineCSS(p: Palette): string {
  return `
    line[class^="node-line-"] { stroke-width: ${PRIMARY_STROKE}; }
    line[marker-end] { stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
    .edge { stroke-width: ${PRIMARY_STROKE}; }
  `;
}

function mindmapCSS(p: Palette): string {
  const c = p.categories;
  let css = '';
  for (let i = -1; i <= 10; i += 1) {
    css += `.section-edge-${i} { stroke: ${c[i + 1].line}; }\n`;
  }
  css += `
    .section-root circle, .section-root path, .section-root rect, .section-root polygon {
      fill: ${c[0].fill};
    }
    .section-root text { fill: ${p.ink}; }
    line[class^="node-line-"] { stroke-width: ${PRIMARY_STROKE}; }
  `;
  return css;
}

function radarCSS(p: Palette): string {
  let css = `.radarGraticule { fill: none; stroke: ${p.grid}; stroke-width: 1px; }\n`;
  p.categories.forEach(({ fill, line }, i) => {
    css += `
      .radarCurve-${i} { fill: ${fill}; fill-opacity: .36; stroke: ${line}; stroke-width: ${PRIMARY_STROKE}; }
      .radarLegendBox-${i} { fill: ${fill}; fill-opacity: 1; stroke: ${line}; stroke-width: ${PRIMARY_STROKE}; }
    `;
  });
  return css;
}

function kanbanCSS(p: Palette): string {
  let css = '';
  p.categories.forEach(({ fill, line }, i) => {
    css += `
      g.cluster.section-${i + 1} > rect { fill: ${fill}; stroke: ${line}; stroke-width: ${PRIMARY_STROKE}; }
    `;
  });
  css += `.node rect.basic.label-container { fill: ${p.surface}; stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }\n`;
  css += `rect.background { fill: ${p.canvas}; }\n`;
  return css;
}

function gitGraphCSS(p: Palette): string {
  let css = `
    .branch, .arrow { stroke-width: ${PRIMARY_STROKE}; }
  `;
  p.categories.slice(0, 8).forEach(({ fill }, i) => {
    css += `rect.branchLabelBkg.label${i} { fill: ${fill}; }\n`;
  });
  return css;
}

function treemapCSS(p: Palette): string {
  return `
    .treemapLeaf, .treemapSection { stroke: ${p.line}; stroke-width: ${PRIMARY_STROKE}; }
  `;
}

interface DiagramStyle {
  config?: (palette: Palette, fontFamily: string) => Partial<DiagramConfig>;
  css?: (palette: Palette) => string;
  secure?: string[];
}

function recipe(types: string[], styles: DiagramStyle = {}): [string, DiagramStyle][] {
  return types.map(type => [type, styles]);
}

// One place per type for the hooks beyond shared theme variables and CSS.
// Keys also define which detectors receive the built-in look.
const DIAGRAM_RECIPES = new Map<string, DiagramStyle>([
  ...recipe([...FLOW_TYPES], { config: flowConfig, css: flowCSS }),
  ...recipe(['block'], { css: flowCSS }),
  ...recipe(['sequence'], { css: sequenceCSS }),
  ...recipe(['class', 'classDiagram'], { css: classCSS }),
  ...recipe(['state', 'stateDiagram'], { css: stateCSS }),
  ...recipe(['er'], { css: erCSS }),
  ...recipe(['requirement'], { css: requirementCSS }),
  ...recipe(['gantt'], { css: ganttCSS }),
  ...recipe(['journey'], { config: journeyConfig, css: journeyCSS, secure: ['journey'] }),
  ...recipe(['c4'], { config: c4ThemeConfig, css: c4CSS, secure: ['c4'] }),
  ...recipe(['timeline'], { config: timelineConfig, css: timelineCSS, secure: ['timeline'] }),
  ...recipe(['mindmap'], { css: mindmapCSS }),
  ...recipe(['radar'], { css: radarCSS }),
  ...recipe(['kanban'], { css: kanbanCSS }),
  ...recipe(['gitGraph'], { css: gitGraphCSS }),
  ...recipe(['treemap'], { css: treemapCSS }),
  // These use the shared theme variables without extra renderer hooks.
  ...recipe(['pie', 'quadrantChart', 'sankey', 'xychart', 'packet', 'architecture', 'info'], {}),
]);

export const STYLED_TYPES = new Set<string>(DIAGRAM_RECIPES.keys());

export function isStyledDiagram(type: string | undefined): boolean {
  return type !== undefined && DIAGRAM_RECIPES.has(type);
}

export interface DiagramConfigOptions {
  type: string | undefined;
  dark: boolean;
  fontFamily: string;
}

export function diagramConfig({ type, dark: darkMode, fontFamily }: DiagramConfigOptions): DiagramConfig {
  const style = type === undefined ? undefined : DIAGRAM_RECIPES.get(type);
  const secure = ['securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering',
    'theme', 'themeVariables', 'flowchart', 'htmlLabels'];
  if (style) secure.push('themeCSS', 'fontFamily', ...(style.secure ?? []));
  if (!style) {
    return {
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      maxTextSize: 50000, maxEdges: 500, secure,
      theme: darkMode ? 'dark' : 'default',
      themeVariables: { darkMode, fontFamily },
      htmlLabels: false, flowchart: { htmlLabels: false },
    };
  }
  const p = darkMode ? dark : light;
  return {
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    maxTextSize: 50000, maxEdges: 500, secure,
    theme: 'base', themeVariables: makeTheme(p, darkMode, fontFamily),
    fontFamily, htmlLabels: false,
    flowchart: { htmlLabels: false },
    ...(style.config ? style.config(p, fontFamily) : {}),
    themeCSS: sharedCSS(p) + (style.css ? style.css(p) : ''),
  };
}
