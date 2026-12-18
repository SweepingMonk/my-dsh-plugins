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

// Exercise the pinned engine's detectors, config merging and parser. Node
// cannot measure text or render SVG; real browser checks live outside these tests.
mermaid.initialize({ startOnLoad: false });
const fontFamily = '"PingFang SC", sans-serif';

interface FlowchartTestConfig {
  [key: string]: unknown;
  htmlLabels: boolean;
  diagramPadding: number;
}

type StyledThemeVariables = NonNullable<DiagramConfig['themeVariables']> & {
  background: string;
  radar: NonNullable<NonNullable<DiagramConfig['themeVariables']>['radar']>;
  packet: NonNullable<NonNullable<DiagramConfig['themeVariables']>['packet']>;
  treemap: NonNullable<NonNullable<DiagramConfig['themeVariables']>['treemap']>;
};

interface StyledTestConfig extends Omit<
  DiagramConfig,
  'theme' | 'themeVariables' | 'themeCSS' | 'flowchart'
> {
  theme: 'base';
  themeVariables: StyledThemeVariables;
  themeCSS: string;
  flowchart: FlowchartTestConfig;
}

interface ParsedTestConfig extends StyledTestConfig {
  journey: NonNullable<StyledTestConfig['journey']>;
  timeline: NonNullable<StyledTestConfig['timeline']>;
}

function config(type: string, dark = false): StyledTestConfig {
  return diagramConfig({ type, dark, fontFamily }) as StyledTestConfig;
}

async function parse(source: string, dark = false): Promise<ParsedTestConfig> {
  const type = mermaid.detectType(source);
  mermaid.initialize(config(type, dark));
  const { diagramType } = await mermaid.parse(source);
  assert.equal(isFlowchart(type), isFlowchart(diagramType));
  return mermaid.mermaidAPI.getConfig() as ParsedTestConfig;
}

const detectors = [
  ['flowchart LR\nA --> B', 'flowchart-v2'],
  ['graph LR\nA --> B', 'flowchart'],
  ['flowchart-elk LR\nA --> B', 'flowchart-elk'],
  ['sequenceDiagram\nA->>B: hi', 'sequence'],
  ['classDiagram\nclass A', 'class'],
  ['classDiagram-v2\nclass A', 'classDiagram'],
  ['stateDiagram\n[*] --> A', 'state'],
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

test('the Mermaid 11.12 detector ids are all covered by the shared theme', () => {
  const detected = new Set();
  for (const [source, expected] of detectors) {
    const type = mermaid.detectType(source);
    assert.equal(type, expected);
    assert.equal(isStyledDiagram(type), true);
    detected.add(type);
  }
  assert.equal(STYLED_TYPES.size, 27);
  assert.deepEqual(detected, STYLED_TYPES);
  assert.equal(isStyledDiagram('zenuml'), false);
  assert.equal(isStyledDiagram(undefined), false);
});

test('every covered type uses light/dark built-in tokens, host font and scoped CSS', () => {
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
    assert.ok(light.themeCSS.includes('stroke-width: 2px'), type);
    assert.ok(!light.themeCSS.includes('!important'), type);
    assert.ok(light.secure.includes('themeCSS'), type);
    assert.ok(light.secure.includes('fontFamily'), type);
  }
});

test('diagram-specific hooks replace renderer defaults instead of leaking them', () => {
  const c = config('c4');
  assert.ok(c.secure.includes('c4'));
  const c4 = c.c4!;
  const defaultC4 = mermaid.mermaidAPI.defaultConfig.c4! as unknown as Record<string, unknown>;
  for (const key of Object.keys(defaultC4).filter(key => /_(bg|border)_color$/u.test(key))) {
    assert.notEqual(c4[key], defaultC4[key], key);
  }
  for (const key of Object.keys(c4).filter(key => key.endsWith('FontFamily'))) {
    assert.equal(c4[key], fontFamily, key);
  }
  assert.equal(c4.person_bg_color, c.themeVariables.cScale0);
  assert.equal(c4.container_bg_color, c.themeVariables.cScale1);
  assert.equal(c4.component_bg_color, c.themeVariables.cScale2);

  const sequence = config('sequence');
  assert.equal(sequence.themeVariables.actorBkg, sequence.themeVariables.mainBkg);
  assert.match(sequence.themeCSS, /rect\.actor, rect\.note, polygon\.labelBox/u);
  assert.match(sequence.themeCSS, /messageLine0/u);

  const gantt = config('gantt');
  assert.notEqual(gantt.themeVariables.taskBkgColor, '#fff4dd');
  assert.notEqual(gantt.themeVariables.gridColor, 'lightgrey');
  assert.match(gantt.themeCSS, /\.grid \.tick line/u);

  const journey = config('journey');
  const journeyHooks = journey.journey!;
  assert.equal(journeyHooks.actorColours.length, 12);
  assert.equal(journeyHooks.actorColours[0], journey.themeVariables.actor0);
  assert.equal(journeyHooks.sectionColours[0], journey.themeVariables.textColor);
  assert.equal(journeyHooks.taskFontFamily, fontFamily);
  assert.ok(journey.secure.includes('journey'));
  assert.match(journey.themeCSS, /circle\.face/u);

  const timeline = config('timeline');
  assert.equal(timeline.timeline!.taskFontFamily, fontFamily);
  assert.ok(timeline.secure.includes('timeline'));
  assert.match(timeline.themeCSS, /node-line-/u);

  const radar = config('radar');
  assert.equal(radar.themeVariables.radar.curveStrokeWidth, 2);
  assert.match(radar.themeCSS, /radarGraticule/u);

  const packet = config('packet');
  assert.equal(packet.themeVariables.packet.blockStrokeWidth, '2px');
  assert.equal(packet.themeVariables.packet.labelColor, packet.themeVariables.textColor);

  const treemap = config('treemap');
  assert.equal(treemap.themeVariables.treemap.leafStrokeWidth, '2px');
  assert.equal(treemap.themeVariables.treemap.sectionStrokeColor, treemap.themeVariables.lineColor);
  assert.match(treemap.themeCSS, /treemapLeaf/u);

  const git = config('gitGraph');
  assert.match(git.themeCSS, /branchLabelBkg\.label0/u);
  assert.match(git.themeCSS, /\.branch, \.arrow/u);

  const mindmap = config('mindmap');
  assert.match(mindmap.themeCSS, /section-edge-0/u);
  assert.match(mindmap.themeCSS, /section-root circle/u);

  const klass = config('class');
  assert.match(klass.themeCSS, /marker\.lollipop circle/u);

  const sankey = config('sankey');
  assert.equal(sankey.themeVariables.darkMode, false);
  assert.equal(config('sankey', true).themeVariables.darkMode, true);
});

test('graph and flowchart share a palette without changing native spacing, routes or font', async () => {
  const native = mermaid.mermaidAPI.defaultConfig.flowchart as unknown as FlowchartTestConfig;
  const graph = await parse('%% comment\ngraph LR\nClient --> Service --> Database');
  const flow = await parse('---\ntitle: demo\n---\nflowchart TB\nA --> B');
  assert.equal(flow.themeVariables.mainBkg, graph.themeVariables.mainBkg);
  assert.equal(flow.themeVariables.fontFamily, fontFamily);
  assert.equal(flow.fontFamily, fontFamily);
  for (const key of ['nodeSpacing', 'rankSpacing', 'curve', 'padding', 'defaultRenderer']) {
    assert.equal(flow.flowchart[key], native[key]);
  }
  assert.ok(flow.flowchart.diagramPadding > native.diagramPadding);
  const v = flow.themeVariables;
  assert.notEqual(v.background, v.mainBkg);
  assert.notEqual(v.mainBkg, v.clusterBkg);
  assert.equal(v.nodeBorder, v.lineColor);
  assert.notEqual(v.lineColor, v.nodeTextColor);
});

test('unknown diagram types use Mermaid light/dark fallbacks without host colors', () => {
  const light = config('zenuml');
  assert.equal(light.theme, 'default');
  assert.equal(light.themeCSS, undefined);
  assert.deepEqual(light.themeVariables, { darkMode: false, fontFamily });
  const dark = config('zenuml', true);
  assert.equal(dark.theme, 'dark');
  assert.deepEqual(dark.themeVariables, { darkMode: true, fontFamily });
});

test('front matter cannot override rendering safeguards or the host font', async () => {
  const config = await parse(`---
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
---
flowchart TD
A --> B`);
  assert.equal(config.securityLevel, 'strict');
  assert.equal(config.startOnLoad, false);
  assert.equal(config.maxTextSize, 50000);
  assert.equal(config.maxEdges, 500);
  assert.equal(config.htmlLabels, false);
  assert.equal(config.flowchart.htmlLabels, false);
  assert.equal(config.fontFamily, fontFamily);
  assert.ok(config.themeCSS && config.themeCSS !== 'invalid');
});

test('front matter cannot override the theme for non-flow diagrams either', async () => {
  const config = await parse(`---
config:
  securityLevel: loose
  themeCSS: invalid
  fontFamily: monospace
  maxTextSize: 90000
---
sequenceDiagram
A->>B: hello`);
  assert.equal(config.securityLevel, 'strict');
  assert.equal(config.fontFamily, fontFamily);
  assert.ok(config.themeCSS && config.themeCSS !== 'invalid');
  assert.equal(config.maxTextSize, 50000);
});

test('front matter cannot override the journey or timeline theme hooks', async () => {
  const journey = await parse(`---
config:
  securityLevel: loose
  journey:
    taskFontFamily: monospace
    taskMargin: 99
---
journey
section S
Task: 5: A`);
  assert.equal(journey.securityLevel, 'strict');
  assert.equal(journey.journey.taskFontFamily, fontFamily);
  assert.notEqual(journey.journey.taskMargin, 99);

  const timeline = await parse(`---
config:
  timeline:
    taskFontFamily: monospace
---
timeline
2020 : A`);
  assert.equal(timeline.timeline.taskFontFamily, fontFamily);
});

test('explicit styles and special edge semantics reach the real layout input', async () => {
  const source = `graph LR
A <--> B -.-> C o--o D x--x E ==> F ~~~ G
style A fill:#ffffff
classDef accent stroke:#ff0000
class B accent
linkStyle 0 stroke:#123456,stroke-width:4px`;
  await parse(source);
  const diagram = await mermaid.mermaidAPI.getDiagramFromText(source);
  interface LayoutNode {
    id: string;
    cssStyles: string;
    cssCompiledStyles: string;
  }
  interface LayoutEdge {
    style: string;
    arrowTypeStart: string;
    arrowTypeEnd: string;
    pattern: string;
    thickness: string;
  }
  const { nodes, edges } = (diagram.db as unknown as {
    getData(): { nodes: LayoutNode[]; edges: LayoutEdge[] };
  }).getData();
  const node = (id: string): LayoutNode => {
    const found = nodes.find(item => item.id === id);
    assert.ok(found);
    return found;
  };
  assert.ok(node('A').cssStyles.includes('fill:#ffffff'));
  assert.ok(node('B').cssCompiledStyles.includes('stroke:#ff0000'));
  assert.ok(edges[0].style.includes('stroke:#123456'));
  assert.ok(edges[0].style.includes('stroke-width:4px'));
  assert.equal(edges[0].arrowTypeStart, 'arrow_point');
  assert.equal(edges[0].arrowTypeEnd, 'arrow_point');
  assert.equal(edges[1].pattern, 'dotted');
  assert.equal(edges[2].arrowTypeEnd, 'arrow_circle');
  assert.equal(edges[3].arrowTypeEnd, 'arrow_cross');
  assert.equal(edges[4].thickness, 'thick');
  assert.equal(edges[5].thickness, 'invisible');
});
