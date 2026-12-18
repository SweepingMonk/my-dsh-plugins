// Mermaid 13 derives every diagram's appearance from theme variables and writes
// presentation attributes that reference them (--mermaid-* CSS variables). Keep
// the palette here; diagram-specific names below are the v13 theme variables
// that each built-in renderer reads. There is no author stylesheet in v13.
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

export interface DiagramThemeVariables {
  [key: string]: unknown;
  darkMode: boolean;
  fontFamily: string;
  background?: string;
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
  flowchart: { diagramPadding?: number };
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
    tertiaryBorderColor: p.line, nodeBorder: p.line, nodeTextColor: p.ink,
    clusterBkg: p.support, clusterBorder: p.supportLine,
    edgeLabelBackground: p.canvas, arrowheadColor: p.line,
    border1: p.line, border2: p.supportLine, classText: p.ink,
    noteBkgColor: c[2].fill, noteBorderColor: c[2].line, noteTextColor: p.ink,
    actorBkg: p.surface, actorBorder: p.line, actorTextColor: p.ink, actorLineColor: p.line,
    signalColor: p.line, signalTextColor: p.ink,
    labelBoxBkgColor: p.surface, labelBoxBorderColor: p.supportLine, labelTextColor: p.ink,
    loopTextColor: p.ink, activationBkgColor: p.support,
    activationBorderColor: p.supportLine, sequenceNumberColor: p.ink,
    sectionBkgColor: p.surfaceAlt, sectionBkgColor2: p.support,
    altSectionBkgColor: p.canvas, excludeBkgColor: p.surfaceAlt,
    taskBkgColor: p.surface, taskBorderColor: p.line, taskTextColor: p.ink,
    taskTextDarkColor: p.ink, taskTextOutsideColor: p.ink,
    activeTaskBkgColor: c[2].fill, activeTaskBorderColor: c[2].line,
    doneTaskBkgColor: c[5].fill, doneTaskBorderColor: c[5].line,
    critBkgColor: c[4].fill, critBorderColor: c[4].line,
    gridColor: p.grid, todayLineColor: c[4].line, vertLineColor: p.supportLine,
    rowOdd: p.canvas, rowEven: p.surfaceAlt,
    pieStrokeColor: p.canvas, pieOuterStrokeColor: p.line,
    pieStrokeWidth: PRIMARY_STROKE, pieOuterStrokeWidth: PRIMARY_STROKE, pieOpacity: '1',
    pieSectionTextColor: p.ink, pieTitleTextColor: p.ink, pieLegendTextColor: p.ink,
    pieSectionTextSize: '17px', pieTitleTextSize: '25px', pieLegendTextSize: '17px',
    stateBkg: p.surface, stateLabelColor: p.ink, transitionColor: p.line,
    transitionLabelColor: p.ink, compositeBackground: p.canvas,
    compositeTitleBackground: p.surfaceAlt,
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
    tagLabelColor: p.ink, tagLabelBackground: p.support, tagLabelBorder: p.supportLine,
    archEdgeColor: p.line, archEdgeArrowColor: p.line, archEdgeWidth: '2',
    archGroupBorderColor: p.supportLine, archGroupBorderWidth: PRIMARY_STROKE,
    scaleLabelColor: p.ink,
    faceColor: c[2].fill,
    // v13 shape tokens: main outlines use the same 2px stroke as before.
    strokeWidth: PRIMARY_STROKE, clusterStrokeWidth: PRIMARY_STROKE,
    relationStrokeWidth: PRIMARY_STROKE, mindmapRootStrokeWidth: PRIMARY_STROKE,
    classMarkerStrokeWidth: 2, classFilledMarkerStrokeWidth: 2,
  };

  // v13 flat names for the former nested radar / xyChart / treemap / packet blocks.
  Object.assign(v, {
    radarAxisColor: p.line, radarAxisStrokeWidth: 2,
    radarAxisLabelFontSize: 12, radarCurveOpacity: 0.28, radarCurveStrokeWidth: 2,
    radarGraticuleColor: p.grid, radarGraticuleStrokeWidth: 1, radarGraticuleOpacity: 0.8,
    radarLegendBoxSize: 12, radarLegendFontSize: 12,
    xyChartBackgroundColor: p.canvas, xyChartTitleColor: p.ink,
    xyChartXAxisTitleColor: p.ink, xyChartXAxisLabelColor: p.inkMuted,
    xyChartXAxisTickColor: p.line, xyChartXAxisLineColor: p.line,
    xyChartYAxisTitleColor: p.ink, xyChartYAxisLabelColor: p.inkMuted,
    xyChartYAxisTickColor: p.line, xyChartYAxisLineColor: p.line,
    xyChartPlotColorPalette: c.map(colour => colour.line).join(','),
    treemapTitleColor: p.ink, treemapLeafLabelColor: p.ink,
    treemapSectionLabelColor: p.ink,
    treemapSectionStrokeWidth: PRIMARY_STROKE, treemapLeafStrokeWidth: PRIMARY_STROKE,
    treemapTitleFontSize: '14px', treemapSectionFillOpacity: 1,
    treemapSectionStrokeOpacity: 1, treemapLeafFillOpacity: 1,
    packetStartByteColor: p.inkMuted, packetEndByteColor: p.inkMuted,
    packetLabelColor: p.ink, packetTitleColor: p.ink,
    packetBlockStrokeColor: p.line, packetBlockStrokeWidth: PRIMARY_STROKE,
    packetBlockFillColor: p.surface,
    packetLabelFontSize: '12px', packetByteFontSize: '10px', packetTitleFontSize: '14px',
    // Legacy C4 element fills and outlines are theme variables in v13.
    c4RelationColor: p.line, c4BoundaryColor: p.line, c4TitleColor: p.ink,
    c4EdgeLabelBackground: p.canvas, c4EdgeLabelColor: p.ink,
    c4PersonBgColor: c[0].fill, c4PersonBorderColor: c[0].line,
    c4SystemBgColor: c[0].fill, c4SystemBorderColor: c[0].line,
    c4ContainerBgColor: c[1].fill, c4ContainerBorderColor: c[1].line,
    c4ComponentBgColor: c[2].fill, c4ComponentBorderColor: c[2].line,
    c4ExternalPersonBgColor: p.surfaceAlt, c4ExternalPersonBorderColor: p.line,
    c4ExternalSystemBgColor: p.surfaceAlt, c4ExternalSystemBorderColor: p.line,
    c4ExternalContainerBgColor: p.surfaceAlt, c4ExternalContainerBorderColor: p.line,
    c4ExternalComponentBgColor: p.surfaceAlt, c4ExternalComponentBorderColor: p.line,
    c4ElementTextColor: p.ink, c4ElementAltTextColor: p.ink,
    // Other per-type stroke tokens that used to be set by themeCSS.
    kanbanColumnStrokeWidth: PRIMARY_STROKE,
    gitArrowWidth: PRIMARY_STROKE,
  });

  c.forEach(({ fill, line }, i) => {
    v[`cScale${i}`] = fill;
    v[`cScalePeer${i}`] = line;
    v[`cScaleInv${i}`] = line;
    v[`cScaleLabel${i}`] = p.ink;
    v[`cScaleLeafLabel${i}`] = p.ink;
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

interface DiagramStyle {
  config?: (palette: Palette, fontFamily: string) => Partial<DiagramConfig>;
}

function recipe(types: string[], styles: DiagramStyle = {}): [string, DiagramStyle][] {
  return types.map(type => [type, styles]);
}

function flowConfig(): Partial<DiagramConfig> {
  return { flowchart: { diagramPadding: 20 } };
}

// One place per type for the hooks beyond the shared theme variables. A type
// that is not listed falls back to the Mermaid default/dark theme.
const DIAGRAM_RECIPES = new Map<string, DiagramStyle>([
  // v13 detector ids: graph/flowchart both report flowchart-v2; class and state
  // report their v2 ids. The old v12 aliases are no longer produced.
  ...recipe(['flowchart-v2', 'flowchart-elk'], { config: flowConfig }),
  ...recipe(['block', 'sequence', 'classDiagram', 'stateDiagram', 'er',
    'requirement', 'gantt', 'journey', 'c4', 'timeline', 'mindmap', 'radar', 'kanban',
    'gitGraph', 'treemap', 'pie', 'quadrantChart', 'sankey', 'xychart', 'packet',
    'architecture', 'info']),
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
  // Diagram text may not change the theme, palette, font or renderer settings.
  const secure = ['securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering',
    'theme', 'themeVariables', 'flowchart', 'fontFamily'];
  if (!style) {
    return {
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      maxTextSize: 50000, maxEdges: 500, secure,
      theme: darkMode ? 'dark' : 'default',
      themeVariables: { darkMode, fontFamily },
      flowchart: {},
    };
  }
  const p = darkMode ? dark : light;
  return {
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    maxTextSize: 50000, maxEdges: 500, secure,
    theme: 'base', themeVariables: makeTheme(p, darkMode, fontFamily),
    fontFamily,
    flowchart: {},
    ...(style.config ? style.config(p, fontFamily) : {}),
  };
}
