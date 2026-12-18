import assert from 'node:assert/strict';
import test from 'node:test';
import mermaid from 'mermaid';
import {
  diagramConfig,
  isFlowchart,
  isStyledDiagram,
  STYLED_TYPES,
  type DiagramConfig,
} from '../src/diagram-theme.ts';

// Exercise the pinned engine's detectors, config resolution and parser. Node
// cannot measure text or render SVG; real browser checks live outside these tests.
mermaid.initialize({ startOnLoad: false });
const fontFamily = '"PingFang SC", sans-serif';

interface FlowchartTestConfig {
  [key: string]: unknown;
  diagramPadding: number;
}

type StyledTestConfig = Omit<DiagramConfig, 'theme' | 'themeVariables' | 'flowchart'> & {
  theme: 'base';
  themeVariables: NonNullable<DiagramConfig['themeVariables']> & Record<string, any>;
  flowchart: FlowchartTestConfig;
};

function config(type: string, dark = false): DiagramConfig {
  return diagramConfig({ type, dark, fontFamily });
}

async function prepare(source: string, dark = false): Promise<StyledTestConfig> {
  const type = mermaid.detectType(source);
  mermaid.initialize(config(type, dark));
  const prepared = await mermaid.prepare(source);
  return prepared.config as unknown as StyledTestConfig;
}

const detectors = [
  ['flowchart LR\nA --> B', 'flowchart-v2'],
  ['graph LR\nA --> B', 'flowchart-v2'],
  ['flowchart-elk LR\nA --> B', 'flowchart-elk'],
  ['sequenceDiagram\nA->>B: hi', 'sequence'],
  ['classDiagram-v2\nclass A', 'classDiagram'],
  ['stateDiagram-v2\n[*] --> A', 'stateDiagram'],
  ['erDiagram\nA ||--o{ B : has', 'er'],
  ['gantt\nstart:2020-01-01, 1d', 'gantt'],
  ['pie\n"A": 1', 'pie'],
  ['journey\nsection S\nTask: 5: A', 'journey'],
  ['quadrantChart\nA: [0.5, 0.5]', 'quadrantChart'],
  ['gitGraph\ncommit', 'gitGraph'],
  ['requirementDiagram\nrequirement R {}', 'requirement'],
  ['C4Context\nPerson(a, "A")', 'c4'],
  ['mindmap\nroot((root))', 'mindmap'],
  ['timeline\n2020 : A', 'timeline'],
  ['sankey-beta\nA,B,1', 'sankey'],
  ['xychart-beta\nx-axis [1, 2]\ny-axis "v" 0 --> 10\nbar [1, 2]', 'xychart'],
  ['block-beta\ncolumns 1\nA', 'block'],
  ['packet-beta\n0-7: A', 'packet'],
  ['kanban\nTodo\n  Task', 'kanban'],
  ['radar-beta\naxis a, b\ncurve c {1, 2}', 'radar'],
  ['architecture-beta\nservice server(server)[Server]', 'architecture'],
  ['treemap-beta\n"A"\n  "B": 1', 'treemap'],
  ['info', 'info'],
];

test('the Mermaid 13 detector ids are all covered by the shared theme', () => {
  const detected = new Set();
  for (const [source, expected] of detectors) {
    const type = mermaid.detectType(source);
    assert.equal(type, expected);
    assert.equal(isStyledDiagram(type), true);
    detected.add(type);
  }
  assert.equal(STYLED_TYPES.size, 24);
  assert.deepEqual(detected, STYLED_TYPES);
  assert.equal(isFlowchart('flowchart-v2'), true);
  assert.equal(isStyledDiagram('zenuml'), false);
  assert.equal(isStyledDiagram('usecase'), false);
  assert.equal(isStyledDiagram(undefined), false);
});

test('every covered type uses light/dark tokens, the host font and the 2px outline', () => {
  for (const type of STYLED_TYPES) {
    const light = config(type);
    const dark = config(type, true);
    assert.equal(light.theme, 'base', type);
    assert.equal(dark.theme, 'base', type);
    assert.equal(light.themeVariables.darkMode, false, type);
    assert.equal(dark.themeVariables.darkMode, true, type);
    assert.equal(light.fontFamily, fontFamily, type);
    assert.equal(light.themeVariables.fontFamily, fontFamily, type);
    assert.equal(light.themeVariables.background, '#F5F4EF', type);
    assert.equal(dark.themeVariables.background, '#0F172A', type);
    assert.equal(light.themeVariables.mainBkg, '#EDECE8', type);
    assert.equal(dark.themeVariables.mainBkg, '#1E293B', type);
    assert.equal(light.themeVariables.strokeWidth, '2px', type);
    assert.equal(light.themeVariables.clusterStrokeWidth, '2px', type);
    assert.equal(light.themeVariables.relationStrokeWidth, '2px', type);
    assert.equal(light.themeVariables.classMarkerStrokeWidth, 2, type);
    assert.equal(light.themeVariables.classFilledMarkerStrokeWidth, 2, type);
    assert.ok(light.secure.includes('themeVariables'), type);
    assert.ok(light.secure.includes('fontFamily'), type);
    // v13 has no author stylesheet or HTML-label config; neither key may leak.
    const loose = light as unknown as Record<string, unknown>;
    assert.equal(loose.themeCSS, undefined);
    assert.equal(loose.htmlLabels, undefined);
    assert.equal((light.flowchart as unknown as Record<string, unknown>).htmlLabels, undefined);
  }
});

test('theme variables replace the removed v12 per-diagram hooks', () => {
  const sequence = config('sequence');
  assert.equal(sequence.themeVariables.actorBkg, sequence.themeVariables.mainBkg);
  assert.equal(sequence.themeVariables.signalColor, sequence.themeVariables.lineColor);

  const gantt = config('gantt');
  assert.notEqual(gantt.themeVariables.taskBkgColor, '#fff4dd');
  assert.notEqual(gantt.themeVariables.gridColor, 'lightgrey');

  const journey = config('journey');
  assert.equal(journey.themeVariables.fillType0, journey.themeVariables.cScale0);
  assert.equal(journey.themeVariables.actor0, journey.themeVariables.cScalePeer0);
  assert.equal(journey.themeVariables.faceColor, journey.themeVariables.cScale2);
  assert.equal(journey.journey, undefined);

  const timeline = config('timeline');
  assert.equal(timeline.timeline, undefined);
  assert.equal(timeline.themeVariables.strokeWidth, '2px');

  const radar = config('radar');
  assert.equal(radar.themeVariables.radarAxisStrokeWidth, 2);
  assert.equal(radar.themeVariables.radarCurveStrokeWidth, 2);
  assert.equal(radar.themeVariables.radarGraticuleStrokeWidth, 1);
  assert.equal(radar.themeVariables.radar, undefined);

  const packet = config('packet');
  assert.equal(packet.themeVariables.packetBlockStrokeWidth, '2px');
  assert.equal(packet.themeVariables.packetLabelColor, packet.themeVariables.textColor);

  const treemap = config('treemap');
  assert.equal(treemap.themeVariables.treemapLeafStrokeWidth, '2px');
  assert.equal(treemap.themeVariables.treemapSectionStrokeWidth, '2px');

  const xy = config('xychart');
  assert.equal(xy.themeVariables.xyChartBackgroundColor, xy.themeVariables.background);
  assert.equal(xy.themeVariables.xyChartPlotColorPalette, xy.themeVariables.xyChartPlotColorPalette);

  const git = config('gitGraph');
  assert.equal(git.themeVariables.git0, git.themeVariables.cScalePeer0);
  assert.equal(git.themeVariables.gitArrowWidth, '2px');

  const klass = config('classDiagram');
  assert.equal(klass.themeVariables.classText, klass.themeVariables.textColor);

  const c4 = config('c4');
  assert.equal(c4.c4, undefined);
  assert.equal(c4.themeVariables.c4PersonBgColor, c4.themeVariables.cScale0);
  assert.equal(c4.themeVariables.c4ContainerBgColor, c4.themeVariables.cScale1);
  assert.equal(c4.themeVariables.c4ElementTextColor, c4.themeVariables.textColor);
  assert.equal(c4.themeVariables.c4RelationColor, c4.themeVariables.lineColor);

  const sankey = config('sankey');
  assert.equal(sankey.themeVariables.darkMode, false);
  assert.equal(config('sankey', true).themeVariables.darkMode, true);
});

test('graph and flowchart share a palette without changing native spacing, routes or font', async () => {
  mermaid.initialize({ startOnLoad: false });
  const native = (await mermaid.prepare('flowchart TB\nA --> B')).config as unknown as StyledTestConfig;
  const graph = await prepare('%% comment\ngraph LR\nClient --> Service --> Database');
  const flow = await prepare('---\ntitle: demo\n---\nflowchart TB\nA --> B');
  assert.equal(flow.themeVariables.mainBkg, graph.themeVariables.mainBkg);
  assert.equal(flow.themeVariables.fontFamily, fontFamily);
  assert.equal(flow.fontFamily, fontFamily);
  assert.equal(flow.flowchart.diagramPadding, 20);
  assert.ok(flow.flowchart.diagramPadding > native.flowchart.diagramPadding);
  for (const key of ['nodeSpacing', 'rankSpacing', 'curve', 'padding', 'wrappingWidth', 'minNodeWidth']) {
    assert.equal(flow.flowchart[key], native.flowchart[key], key);
  }
  const v = flow.themeVariables;
  assert.notEqual(v.background, v.mainBkg);
  assert.notEqual(v.mainBkg, v.clusterBkg);
  assert.equal(v.nodeBorder, v.lineColor);
  assert.notEqual(v.lineColor, v.nodeTextColor);
});

test('unknown diagram types use Mermaid light/dark fallbacks without host colors', () => {
  const light = config('zenuml');
  assert.equal(light.theme, 'default');
  assert.deepEqual(light.themeVariables, { darkMode: false, fontFamily });
  assert.equal((light as unknown as Record<string, unknown>).themeCSS, undefined);
  const dark = config('zenuml', true);
  assert.equal(dark.theme, 'dark');
  assert.deepEqual(dark.themeVariables, { darkMode: true, fontFamily });
});

test('front matter cannot override rendering safeguards or the host font', async () => {
  const config = await prepare(`---
config:
  securityLevel: loose
  startOnLoad: true
  maxTextSize: 90000
  maxEdges: 900
  htmlLabels: true
  flowchart:
    htmlLabels: true
  themeCSS: invalid
  fontFamily: monospace
  theme: dark
---
flowchart TD
A --> B`);
  assert.equal(config.securityLevel, 'strict');
  assert.equal(config.startOnLoad, false);
  assert.equal(config.maxTextSize, 50000);
  assert.equal(config.maxEdges, 500);
  assert.equal(config.fontFamily, fontFamily);
  assert.equal(config.theme, 'base');
  assert.equal(config.themeVariables.background, '#F5F4EF');
  const loose = config as unknown as Record<string, unknown>;
  assert.equal(loose.htmlLabels, undefined);
  assert.equal(loose.themeCSS, undefined);
  assert.equal((config.flowchart as unknown as Record<string, unknown>).htmlLabels, undefined);
});

test('front matter cannot override the theme for non-flow diagrams either', async () => {
  const config = await prepare(`---
config:
  securityLevel: loose
  themeCSS: invalid
  fontFamily: monospace
  maxTextSize: 90000
  theme: dark
  themeVariables:
    background: "#000000"
---
sequenceDiagram
A->>B: hello`);
  assert.equal(config.securityLevel, 'strict');
  assert.equal(config.fontFamily, fontFamily);
  assert.equal(config.theme, 'base');
  assert.equal(config.themeVariables.background, '#F5F4EF');
  assert.equal(config.maxTextSize, 50000);
  assert.equal((config as unknown as Record<string, unknown>).themeCSS, undefined);
});

test('front matter cannot override the journey or timeline theme variables', async () => {
  const journey = await prepare(`---
config:
  securityLevel: loose
  theme: dark
  themeVariables:
    actor0: "#ff0000"
    taskFontFamily: monospace
---
journey
section S
Task: 5: A`);
  assert.equal(journey.securityLevel, 'strict');
  assert.equal(journey.theme, 'base');
  assert.notEqual(journey.themeVariables.actor0, '#ff0000');

  const timeline = await prepare(`---
config:
  theme: dark
  themeVariables:
    background: "#000000"
---
timeline
2020 : A`);
  assert.equal(timeline.theme, 'base');
  assert.equal(timeline.themeVariables.background, '#F5F4EF');
});

test('explicit styles and special edge semantics reach the real layout input', async () => {
  const source = `graph LR
A <--> B -.-> C o--o D x--x E ==> F ~~~ G
style A fill:#ffffff
classDef accent stroke:#ff0000
class B accent
linkStyle 0 stroke:#123456,stroke-width:4px`;
  const type = mermaid.detectType(source);
  mermaid.initialize(config(type));
  const prepared = await mermaid.prepare(source);
  interface LayoutNode {
    id: string;
    styles: string[];
    classes: string[];
  }
  interface LayoutEdge {
    type: string;
    stroke: string;
    style?: string[];
  }
  interface LayoutModel {
    vertices: LayoutNode[];
    edges: LayoutEdge[];
    classes: { id: string; styles: string[] }[];
  }
  const model = prepared.parse.model as unknown as LayoutModel;
  const node = (id: string): LayoutNode => {
    const found = model.vertices.find(item => item.id === id);
    assert.ok(found);
    return found;
  };
  assert.ok(node('A').styles.includes('fill:#ffffff'));
  assert.ok(node('B').classes.includes('accent'));
  assert.ok(model.classes.find(item => item.id === 'accent')!.styles.includes('stroke:#ff0000'));
  assert.ok(model.edges[0].style!.includes('stroke:#123456'));
  assert.ok(model.edges[0].style!.includes('stroke-width:4px'));
  assert.equal(model.edges[0].type, 'double_arrow_point');
  assert.equal(model.edges[1].stroke, 'dotted');
  assert.equal(model.edges[2].type, 'double_arrow_circle');
  assert.equal(model.edges[3].type, 'double_arrow_cross');
  assert.equal(model.edges[4].stroke, 'thick');
  assert.equal(model.edges[5].stroke, 'invisible');
});
