import { diagramConfig } from './diagram-theme.js';
import { finalizeDiagramSvg } from './diagram-svg.js';
import { withDiagramWorkspace } from './diagram-workspace.js';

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
let mermaidModule;
let lastInitialization = null;

export async function renderSvg({ code: source, environmentKey, environment, mount }, isActive, signal) {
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
    let type;
    try { type = mermaid.detectType(source); } catch { /* Let render report the actual syntax error. */ }
    const { dark, fontFamily } = environmentKey;
    let config;
    // render() resets currentConfig to siteConfig and reapplies only this
    // source's directives, so the last initialize() stays the base config.
    if (lastInitialization?.type === type && lastInitialization.dark === dark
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
