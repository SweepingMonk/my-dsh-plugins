import { diagramConfig, type DiagramConfig } from './diagram-theme.ts';
import { finalizeDiagramSvg } from './diagram-svg.ts';
import { withDiagramWorkspace, type DiagramWorkspaceTicket } from './diagram-workspace.ts';
import type { DiagramEnvironmentSnapshot } from './diagram-environment.ts';

/**
 * Browser-side Mermaid engine adapter.
 *
 * renderSvg(request, isActive, signal) turns { code, environmentKey,
 * environment, mount } into a finalized SVG string. Requests that outlive their
 * environment, workspace or consumer are rejected. Calls must be serialized
 * (the shared DiagramRenderer queue owns that); Mermaid keeps one module-global
 * siteConfig, so this adapter reuses the last initialize() only while the
 * diagram type, color scheme and font are unchanged. Cancellation can skip
 * waiting for a workspace, never an already-started mermaid.render.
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
  mount: (ticket: DiagramWorkspaceTicket | null) => void;
}

export async function renderSvg(
  { code: source, environmentKey, environment, mount }: DiagramRenderRequest,
  isActive: () => boolean,
  signal: AbortSignal,
): Promise<string | undefined> {
  const current = () => isActive() && environment.getSnapshot() === environmentKey;
  if (!current()) throw new Error('Obsolete diagram request');
  mermaidModule ??= import('mermaid').then(({ default: engine }) => {
    // The built-in detectors are registered on first initialization.
    engine.initialize({ startOnLoad: false });
    return engine;
  });
  const mermaid = await mermaidModule;
  if (!current()) throw new Error('Obsolete diagram request');
  return withDiagramWorkspace(mount, signal, async container => {
    if (!current() || !container.isConnected) throw new Error('Diagram is no longer mounted');
    let type: string | undefined;
    try { type = mermaid.detectType(source); } catch { /* Let render report the actual syntax error. */ }
    const { dark, fontFamily } = environmentKey;
    let config;
    // render() resets currentConfig to siteConfig and reapplies only this
    // source's directives, so the last initialize() stays the base config.
    if (lastInitialization && lastInitialization.type === type && lastInitialization.dark === dark
      && lastInitialization.fontFamily === fontFamily) {
      config = lastInitialization.config;
    } else {
      config = diagramConfig({ type, dark, fontFamily });
      mermaid.initialize(config);
      lastInitialization = { type, dark, fontFamily, config };
    }
    const result = await mermaid.render(`local-mm-${++serial}`, source, container);
    if (!current()) throw new Error('Obsolete diagram request');
    return finalizeDiagramSvg(result, config);
  });
}
