import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createDiagramRenderer } from './diagram-renderer.js';
import { createDiagramSession, sameDiagramInput, shouldShowSource } from './diagram-session.js';
import { clampZoom, fitZoom } from './zoom.js';

const NS = 'localMarkdownMermaid';
const VERSION = typeof __PLUGIN_VERSION__ === 'undefined' ? '0.0.0' : __PLUGIN_VERSION__;
const dictionaries = {
  en: { loading: 'Rendering Mermaid diagram…', error: 'Unable to render this Mermaid diagram. Check its syntax below.', source: 'Mermaid source', diagram: 'Mermaid diagram', tooLarge: 'Diagram exceeds the 50,000-character preview limit.', enlarge: 'Enlarge preview', close: 'Close', zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit to window', actual: 'Actual size', zoomHint: 'Scroll to pan · Ctrl/⌘ + wheel to zoom · Esc to close' },
  zh: { loading: '正在渲染 Mermaid 图表…', error: 'Mermaid 图表渲染失败，请检查下方语法。', source: 'Mermaid 源码', diagram: 'Mermaid 图表', tooLarge: '图表超过 50,000 字符的预览限制。', enlarge: '放大预览', close: '关闭', zoomIn: '放大', zoomOut: '缩小', fit: '适应窗口', actual: '原始大小', zoomHint: '滚动平移 · Ctrl/⌘ + 滚轮缩放 · Esc 关闭' },
};
const css = `
.local-mm-diagram{position:relative;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;margin:0;padding:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;line-height:1.6}
.local-mm-diagram img{display:block;margin:auto;max-width:100%}
.local-mm-diagram pre[role=note]{white-space:pre-wrap;overflow:auto;max-height:160px;margin:8px 0 0;padding:10px;border-radius:6px;background:var(--dsw-alias-bg-base);font:inherit}
.local-mm-diagram details{margin-top:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.local-mm-diagram summary{cursor:pointer}
.local-mm-diagram [role=status]{color:var(--dsw-alias-label-secondary)}
.local-mm-diagram [role=alert]{color:var(--dsw-alias-state-error-primary)}
.local-mm-measure{position:absolute;visibility:hidden;pointer-events:none;inset-inline-start:0;top:0;width:100%;overflow:hidden}
.local-mm-button{font:inherit;font-size:12px;line-height:20px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:4px 10px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);cursor:pointer}
.local-mm-button:hover{background:var(--dsw-alias-bg-layer-2)}
.local-mm-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.local-mm-button:disabled{opacity:.45;cursor:default}
.local-mm-image-button{display:block;width:100%;border:0;background:transparent;padding:0;cursor:zoom-in}
.local-mm-diagram-toolbar{display:flex;justify-content:flex-end;margin-bottom:8px}
/* The native dialog enters the top layer while staying inside our React tree. */
.local-mm-zoom-dialog{position:fixed;inset:var(--dsh-frame-overlay-top,20px) 0 20px;box-sizing:border-box;width:calc(100% - 40px);height:calc(100dvh - var(--dsh-frame-overlay-top,20px) - 20px);max-width:1800px;max-height:none;margin:0 auto;padding:0;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1);font-family:var(--dsw-font-family,inherit);line-height:1.6;overflow:hidden}
.local-mm-zoom-dialog,.local-mm-zoom-dialog *{-webkit-app-region:no-drag}
.local-mm-zoom-dialog::backdrop{background:var(--dsw-alias-bg-overlay);opacity:.8}
.local-mm-zoom-layout{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0}
.local-mm-zoom-toolbar{position:relative;z-index:1;display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);flex:none}
.local-mm-zoom-title{font-size:14px;margin-right:auto}
.local-mm-zoom-percent{font-size:12px;min-width:44px;text-align:center;font-variant-numeric:tabular-nums}
.local-mm-zoom-viewport{overflow:auto;flex:1;min-height:0;overscroll-behavior:contain;background:var(--dsw-alias-bg-base)}
.local-mm-zoom-surface{box-sizing:content-box;min-width:100%;min-height:100%;display:flex}
.local-mm-zoom-dialog .local-mm-zoom-image{display:block;flex:none;max-width:none;max-height:none;object-fit:contain;margin:auto;user-select:none}
.local-mm-zoom-hint{padding:6px 12px;font-size:12px;color:var(--dsw-alias-label-secondary);border-top:1px solid var(--dsw-alias-border-l1)}
`;
const diagnostics = new Map();
const zoomDiagnostics = new Map();
let serial = 0;
let mermaidModule;
const EMPTY_SOURCE = Object.freeze({ status: 'source', input: null });
const readEmpty = () => EMPTY_SOURCE;
const noSubscribe = () => () => {};
async function renderSvg({ code: source, container, theme: palette, fontFamily }, isActive) {
  if (!isActive() || !container.isConnected) throw new Error('Diagram is no longer mounted');
  mermaidModule ??= import('mermaid').then(m => m.default);
  const mermaid = await mermaidModule;
  if (!isActive() || !container.isConnected) throw new Error('Diagram is no longer mounted');
  try {
    // Resolve inherited theme variables on our mounted element, not on <html>.
    // Mermaid's color parser cannot consume empty strings, light-dark(), or color().
    const style = getComputedStyle(container);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { colorSpace: 'srgb' });
    const color = name => {
      const value = style.getPropertyValue(name).trim();
      if (!value || !context || !CSS.supports('color', value)) return undefined;
      // Canvas resolves CSS colors to sRGB pixels without entering the app DOM.
      // light-dark() is resolved by an inherited color property on the measuring element.
      container.style.color = `var(${name})`;
      const computed = getComputedStyle(container).color;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = computed;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return `rgba(${r}, ${g}, ${b}, ${a / 255})`;
    };
    const bg = color('--dsw-alias-bg-layer-1');
    const text = color('--dsw-alias-label-primary');
    const border = color('--dsw-alias-border-l2');
    const colors = bg && text && border ? { background: bg, primaryColor: bg, primaryTextColor: text, primaryBorderColor: border, secondaryColor: bg, tertiaryColor: bg, lineColor: text, textColor: text } : {};
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      maxTextSize: 50000, maxEdges: 500, theme: bg && text && border ? 'base' : palette.dark ? 'dark' : 'default',
      themeVariables: { darkMode: palette.dark, ...colors, fontFamily },
      htmlLabels: false, flowchart: { htmlLabels: false },
      secure: ['securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'suppressErrorRendering', 'theme', 'themeVariables', 'flowchart', 'htmlLabels'],
    });
    const { svg } = await mermaid.render(`local-mm-${++serial}`, source, container);
    // Give the static SVG explicit intrinsic dimensions. Mermaid's responsive
    // width="100%" otherwise lets <img> fall back to browser default sizing.
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = parsed.documentElement;
    const viewBox = root.getAttribute('viewBox')?.trim().split(/[\s,]+/u).map(Number);
    if (viewBox?.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
      root.setAttribute('width', String(viewBox[2]));
      root.setAttribute('height', String(viewBox[3]));
      root.style.removeProperty('max-width');
      root.style.removeProperty('width');
      root.style.removeProperty('height');
    }
    // Static image context keeps diagram scripts and callbacks out of app DOM.
    return new XMLSerializer().serializeToString(root);
  } finally { container.replaceChildren(); }
}
const diagramRenderer = createDiagramRenderer({
  renderSvg,
  createImageUrl: svg => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })),
  revokeImageUrl: url => URL.revokeObjectURL(url),
});
function ZoomPreview({ url, t, id, onClose }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const viewport = useRef(null);
  const image = useRef(null);
  const [size, setSize] = useState(null);
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [fitRevision, setFitRevision] = useState(0);
  const [preference, setPreference] = useState(null);
  const fit = fitZoom(size, bounds);
  const scale = preference ?? fit;
  const zoom = value => setPreference(clampZoom(value));
  const latest = useRef({ scale, zoom });
  latest.current = { scale, zoom };
  useEffect(() => {
    const node = dialog.current;
    const previousFocus = document.activeElement;
    node.showModal();
    closeButton.current?.focus();
    return () => {
      node.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const node = viewport.current;
    const measure = () => setBounds({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const wheel = event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientHeight : 1;
      latest.current.zoom(latest.current.scale * Math.exp(-Math.max(-80, Math.min(80, event.deltaY * factor)) * .01));
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); node.removeEventListener('wheel', wheel); };
  }, []);
  useEffect(() => {
    zoomDiagnostics.set(id, () => {
      const rectangle = image.current?.getBoundingClientRect();
      const port = viewport.current;
      return { open: true, scale: Math.round(scale * 100), mode: preference === null ? 'fit' : 'fixed', imageLoaded: size !== null, intrinsicSize: size, viewport: { width: port?.clientWidth, height: port?.clientHeight }, renderedSize: { width: rectangle?.width, height: rectangle?.height }, expectedSize: size ? { width: size.width * scale, height: size.height * scale } : null };
    });
    return () => zoomDiagnostics.delete(id);
  }, [id, scale, preference, size, bounds]);
  useEffect(() => {
    // Explicit dimensions avoid inherited Markdown image rules overriding zoom.
    const node = image.current;
    if (!size || !node) return;
    node.style.setProperty('width', `${size.width * scale}px`, 'important');
    node.style.setProperty('height', `${size.height * scale}px`, 'important');
    node.style.setProperty('max-width', 'none', 'important');
    node.style.setProperty('max-height', 'none', 'important');
    if (preference === null) { viewport.current.scrollLeft = 0; viewport.current.scrollTop = 0; }
  }, [size, scale, preference, fitRevision]);
  // Native modality supplies focus containment without writing outside this component.
  return <dialog ref={dialog} className="local-mm-zoom-dialog" data-window-drag-exclude="" aria-label={t('enlarge')}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClose={onClose}
    onClick={event => { event.stopPropagation(); if (event.target === dialog.current) { const box = dialog.current.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose(); } }}>
    <div className="local-mm-zoom-layout">
      <div className="local-mm-zoom-toolbar" role="toolbar" aria-label={t('enlarge')}>
        <strong className="local-mm-zoom-title">{t('diagram')}</strong>
        <button type="button" className="local-mm-button" onClick={() => zoom(scale / 1.25)} disabled={scale <= .1} aria-label={t('zoomOut')}>−</button>
        <output className="local-mm-zoom-percent" aria-live="polite">{preference === null ? `${t('fit')} · ` : ''}{Math.round(scale * 100)}%</output>
        <button type="button" className="local-mm-button" onClick={() => zoom(scale * 1.25)} disabled={scale >= 8} aria-label={t('zoomIn')}>＋</button>
        <button type="button" className="local-mm-button" aria-pressed={preference === null} onClick={() => { setPreference(null); setFitRevision(value => value + 1); }}>{t('fit')}</button>
        <button type="button" className="local-mm-button" onClick={() => setPreference(1)}>{t('actual')}</button>
        <button ref={closeButton} type="button" className="local-mm-button" onClick={onClose}>{t('close')} ×</button>
      </div>
      <div ref={viewport} className="local-mm-zoom-viewport" tabIndex={0} aria-label={t('diagram')}>
        <div className="local-mm-zoom-surface">
          <img ref={image} src={url} className="local-mm-zoom-image" alt={t('diagram')} draggable={false}
            style={size ? {} : { visibility: 'hidden' }} onError={onClose}
            onLoad={event => { const node = event.currentTarget; if (node.naturalWidth && node.naturalHeight) setSize({ width: node.naturalWidth, height: node.naturalHeight }); }} />
        </div>
      </div>
      <div className="local-mm-zoom-hint">{t('zoomHint')}</div>
    </div>
  </dialog>;
}
function MermaidDiagram({ source, palette, t, id, fallback }) {
  const container = useRef(null);
  const [session, setSession] = useState(null);
  const [enlarged, setEnlarged] = useState(false);
  // Create inside the effect so Strict Mode's cleanup/setup gets a fresh owner.
  useEffect(() => {
    const owner = createDiagramSession({ renderer: diagramRenderer });
    setSession(owner);
    return () => owner.dispose();
  }, []);
  const state = useSyncExternalStore(session?.subscribe ?? noSubscribe, session?.getSnapshot ?? readEmpty);
  useEffect(() => {
    if (!session) return;
    setEnlarged(false);
    session.update({ code: source, streaming: false, theme: palette,
      fontFamily: getComputedStyle(container.current).fontFamily || 'sans-serif', container: container.current });
  }, [session, source, palette]);
  const input = { code: source, streaming: false, theme: palette,
    fontFamily: state.input?.fontFamily, container: container.current };
  const current = sameDiagramInput(state.input, input) ? state : null;
  useEffect(() => {
    if (!current || current.status === 'disposed') return;
    diagnostics.set(id, { state: current.status, type: source.split('\n')[0],
      characters: source.length, fontFamily: current.input?.fontFamily, reason: current.reason, message: current.message });
    return () => diagnostics.delete(id);
  }, [current, id, source]);
  const error = current?.status === 'error';
  return <figure className="local-mm-diagram" data-mermaid-state={error ? 'error' : current?.url ? 'ready' : 'loading'} aria-label={t('diagram')}>
    <div ref={container} className="local-mm-measure" aria-hidden="true" />
    {current?.url ? <>
      <div className="local-mm-diagram-toolbar"><button type="button" className="local-mm-button" onClick={() => setEnlarged(true)}>{t('enlarge')} ⤢</button></div>
      <button type="button" className="local-mm-image-button" onClick={() => setEnlarged(true)} aria-label={t('enlarge')}><img src={current.url} alt={t('diagram')} onError={() => session.failImage(current.url)} /></button>
      {enlarged ? <ZoomPreview key={current.url} url={current.url} t={t} id={id} onClose={() => setEnlarged(false)} /> : null}
    </> : <div role={error ? 'alert' : 'status'}>{t(current?.reason === 'too-large' ? 'tooLarge' : error ? 'error' : 'loading')}</div>}
    {current?.message ? <pre role="note">{current.message}</pre> : null}
    {current?.url ? <details><summary>{t('source')}</summary>{fallback}</details> : fallback}
  </figure>;
}
/** Scope the mounted UI to the fence selected by Chat, never to document DOM. */
function SettledFence({ code, children, t, themeSource }) {
  const snapshot = useSyncExternalStore(themeSource.subscribe, themeSource.getSnapshot);
  const palette = useMemo(() => ({ dark: snapshot.active.colorScheme === 'dark', revision: snapshot.revision }), [snapshot]);
  const [id] = useState(() => ++serial);
  return <>
    <style>{css}</style>
    <MermaidDiagram source={code} palette={palette} t={t} id={id} fallback={children} />
  </>;
}

export const inject = ['slots', 'locale', 'theme'];
export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, dictionaries));
  // Read-only, page-local diagnostics allow verification on Desktop without CDP.
  const inspect = ctx.get('cordisInspect');
  if (inspect) ctx.effect(() => inspect.register({
    manifest: { id: 'MarkdownMermaid', description: 'Current Chat Mermaid fence diagnostics.', methods: [{ name: 'status', description: 'Read chat diagram outcomes; never triggers rendering or reads files.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: { description: 'Plugin version and enhanced diagram outcomes.' } }] },
    query: async method => {
      if (method !== 'status') throw new Error('Unknown diagnostics method');
      return { version: VERSION, diagrams: [...diagnostics.values()], zoomPreviews: [...zoomDiagnostics.values()].map(read => read()) };
    },
  }));
  const themeSource = {
    subscribe: notify => ctx.on('theme/change', notify),
    getSnapshot: () => ctx.theme.getTheme(),
  };
  function MermaidFenceLayer({ code, streaming, children, t }) {
    if (shouldShowSource({ code, streaming })) return children;
    return <SettledFence code={code} t={t} themeSource={themeSource}>{children}</SettledFence>;
  }
  ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
    name: 'conversation.chat.markdown.fence', key: 'mermaid',
    id: '@local/markdown-mermaid/fence/mermaid', locale: NS,
  }, MermaidFenceLayer));
}
