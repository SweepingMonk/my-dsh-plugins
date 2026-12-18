import { diagramConfig, type DiagramConfig } from './diagram-theme.ts';
import { finalizeDiagramSvg } from './diagram-svg.ts';
import type { DiagramEnvironmentSnapshot } from './diagram-environment.ts';

/**
 * Browser-side Mermaid engine adapter.
 *
 * renderSvg(request, isActive) turns { code, environmentKey, environment } into
 * a finalized SVG string. Requests that outlive their environment or consumer
 * are rejected. Calls must be serialized (the shared DiagramRenderer queue owns
 * that); initialize() swaps the mutable config snapshot render() reads, so this
 * adapter reuses the last initialize() only while the diagram type, color scheme
 * and font are unchanged. Cancellation is cooperative: an already-started mermaid.render
 * cannot be interrupted, so its late result is dropped by the isActive check.
 */
let serial = 0;
type Mermaid = typeof import('mermaid')['default'];
let mermaidModule: Promise<Mermaid> | undefined;
let lastInitialization: {
  type: string | undefined;
  dark: boolean;
  fontFamily: string;
  config: DiagramConfig;
} | null = null;

export interface DiagramRenderEnvironment {
  getSnapshot(): DiagramEnvironmentSnapshot;
}

export interface DiagramRenderRequest {
  code: string;
  environmentKey: DiagramEnvironmentSnapshot;
  environment: DiagramRenderEnvironment;
}

export async function renderSvg(
  { code: source, environmentKey, environment }: DiagramRenderRequest,
  isActive: () => boolean,
): Promise<string | undefined> {
  const current = () => isActive() && environment.getSnapshot() === environmentKey;
  if (!current()) throw new Error('Obsolete diagram request');
  // Importing the full entry registers every built-in detector; there is no
  // bootstrap initialize() in Mermaid 13.
  mermaidModule ??= import('mermaid').then(({ default: engine }) => engine);
  const mermaid = await mermaidModule;
  if (!current()) throw new Error('Obsolete diagram request');
  let type: string | undefined;
  try { type = mermaid.detectType(source); } catch { /* Let render report the actual syntax error. */ }
  const { dark, fontFamily } = environmentKey;
  let config;
  // initialize() swaps the config snapshot that render() reads. Reusing the
  // last initialization is safe only while the type, theme and font match.
  if (lastInitialization && lastInitialization.type === type && lastInitialization.dark === dark
    && lastInitialization.fontFamily === fontFamily) {
    config = lastInitialization.config;
  } else {
    config = diagramConfig({ type, dark, fontFamily });
    mermaid.initialize(config);
    lastInitialization = { type, dark, fontFamily, config };
  }
  // Mermaid 13 measures text in the browser and returns the SVG string; it needs
  // no container or temporary DOM node.
  const result = await mermaid.render(`local-mm-${++serial}`, source);
  if (!current()) throw new Error('Obsolete diagram request');
  return finalizeDiagramSvg(result, config);
}
