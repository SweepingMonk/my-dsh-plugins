import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createDiagramRenderer } from './diagram-renderer.js';
import { createDiagramSession, sameDiagramInput, shouldShowSource } from './diagram-session.js';
import { clampZoom, fitZoom, wheelZoom, zoomPercent } from './zoom.js';
import { css, Icon } from './preview-ui.jsx';

const NS = 'localMarkdownMermaid';
const VERSION = typeof __PLUGIN_VERSION__ === 'undefined' ? '0.0.0' : __PLUGIN_VERSION__;
const dictionaries = {
  en: {
    loading: 'Rendering Mermaid diagram…', error: 'Could not render this diagram. Check the syntax below.',
    imageError: 'Could not load the diagram image. The source is available below.',
    tooLarge: 'Diagram exceeds the 50,000-character preview limit.', details: 'Error details',
    source: 'View source', back: 'Back to preview', diagram: 'Mermaid diagram', enlarge: 'Enlarge preview',
    close: 'Close', zoomIn: 'Zoom in', zoomOut: 'Zoom out', zoom: 'Zoom',
    fit: 'Fit to window', actual: 'Actual size',
  },
  zh: {
    loading: '正在渲染 Mermaid 图表…', error: '图表渲染失败，请检查下方源码的语法。',
    imageError: '图表图片加载失败，可查看下方源码。',
    tooLarge: '图表超过 50,000 字符的预览限制。', details: '错误详情',
    source: '查看源码', back: '返回预览', diagram: 'Mermaid 图表', enlarge: '放大预览',
    close: '关闭', zoomIn: '放大', zoomOut: '缩小', zoom: '缩放',
    fit: '适应窗口', actual: '原始大小',
  },
};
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
function ZoomPreview({ url, t, id, onClose, onImageError, description }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const viewport = useRef(null);
  const image = useRef(null);
  const percentButton = useRef(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [size, setSize] = useState(null);
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [fitRevision, setFitRevision] = useState(0);
  const [preference, setPreference] = useState(null);
  const fit = fitZoom(size, bounds);
  const scale = preference ?? fit;
  const percent = zoomPercent(scale);
  const zoom = value => {
    setOptionsOpen(false);
    setPreference(clampZoom(value));
  };
  function chooseScale(value) {
    setPreference(value);
    if (value === null) setFitRevision(revision => revision + 1);
    setOptionsOpen(false);
    percentButton.current?.focus({ preventScroll: true });
  }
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
      const next = wheelZoom(latest.current.scale, event.deltaY * factor);
      if (next !== latest.current.scale) latest.current.zoom(next);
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
  // The empty parts of the viewport are the mask; ignore drags from the image.
  const maskPress = useRef(false);
  function isMask(target) {
    return target === dialog.current || target === viewport.current || target === image.current?.parentElement;
  }
  return <dialog ref={dialog} className="local-mm-zoom-dialog" data-window-drag-exclude="" aria-label={t('enlarge')}
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !optionsOpen) return;
      event.preventDefault();
      event.stopPropagation();
      setOptionsOpen(false);
      percentButton.current?.focus({ preventScroll: true });
    }}
    onPointerDown={event => { maskPress.current = isMask(event.target); }}
    onClick={event => {
      event.stopPropagation();
      if (maskPress.current && isMask(event.target)) onClose();
      maskPress.current = false;
    }}>
    <div ref={viewport} className="local-mm-zoom-viewport" role="region" tabIndex={0} aria-label={t('diagram')}>
      <div className="local-mm-zoom-surface">
        <img ref={image} src={url} className="local-mm-zoom-image" alt={description} draggable={false}
          style={size ? {} : { visibility: 'hidden' }} onError={onImageError}
          onLoad={event => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            if (!width || !height) onImageError();
            else setSize({ width, height });
          }} />
      </div>
    </div>
    <button ref={closeButton} type="button" className="local-mm-button local-mm-zoom-close" onClick={onClose}
      aria-label={t('close')} data-tip={t('close')}><Icon name="close" size={16} /></button>
    <div className="local-mm-zoom-tools" role="group" aria-label={t('zoom')}>
      <button type="button" className="local-mm-button" onClick={() => zoom(scale / 1.25)} disabled={scale <= .1}
        aria-label={t('zoomOut')} data-tip={t('zoomOut')}><Icon name="minus" /></button>
      <div onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOptionsOpen(false); }}>
        <button ref={percentButton} type="button" className="local-mm-button local-mm-zoom-percent"
          aria-expanded={optionsOpen} aria-label={`${t('zoom')} ${percent}${preference === null ? ` · ${t('fit')}` : ''}`}
          onClick={() => setOptionsOpen(open => !open)}>
          <span aria-live="polite">{percent}</span><Icon name="chevron" size={12} />
        </button>
        {optionsOpen && <div className="local-mm-zoom-options" role="group" aria-label={t('zoom')}>
          <button type="button" className="local-mm-button" onClick={() => chooseScale(null)} aria-pressed={preference === null}>
            {t('fit')}{preference === null && <Icon name="check" />}
          </button>
          <button type="button" className="local-mm-button" onClick={() => chooseScale(1)} aria-pressed={preference === 1}>
            {t('actual')}{preference === 1 && <Icon name="check" />}
          </button>
        </div>}
      </div>
      <button type="button" className="local-mm-button" onClick={() => zoom(scale * 1.25)} disabled={scale >= 8}
        aria-label={t('zoomIn')} data-tip={t('zoomIn')}><Icon name="plus" /></button>
    </div>
  </dialog>;
}
function MermaidDiagram({ source, palette, t, id, fallback }) {
  const container = useRef(null);
  const [session, setSession] = useState(null);
  const [enlarged, setEnlarged] = useState(false);
  const [showSource, setShowSource] = useState(false);
  useEffect(() => { setShowSource(false); }, [source]);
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
  const ready = !!current?.url;
  const preview = ready && !showSource;
  const title = ready && source.match(/^[ \t]*(?:accTitle|title)[ \t]*:[ \t]*([^\r\n]{1,160})/im)?.[1]?.trim();
  const description = title ? `${t('diagram')} · ${title}` : t('diagram');
  const failImage = () => session.failImage(current.url);
  const messageKey = current?.reason === 'too-large' ? 'tooLarge'
    : current?.reason === 'image-load' ? 'imageError' : error ? 'error' : 'loading';
  return <figure className="local-mm-diagram" data-mermaid-state={error ? 'error' : ready ? 'ready' : 'loading'}
    data-view={preview ? 'preview' : 'source'} aria-label={t('diagram')}>
    <div ref={container} className="local-mm-measure" aria-hidden="true" />
    {ready ? <div className="local-mm-header">
      {preview && <span className="local-mm-language">mermaid</span>}
      <div className="local-mm-actions">
        {/* Keep the actual button mounted so keyboard focus survives both transitions. */}
        <button type="button" className={preview ? 'local-mm-button' : 'local-mm-button local-mm-back'}
          aria-label={t(preview ? 'source' : 'back')} data-tip={preview ? t('source') : undefined}
          onClick={() => setShowSource(value => !value)}>
          <Icon name={preview ? 'source' : 'back'} />{!preview && t('back')}
        </button>
        {preview && <button type="button" className="local-mm-button" aria-label={t('enlarge')} data-tip={t('enlarge')}
          onClick={() => setEnlarged(true)}><Icon name="expand" /></button>}
      </div>
    </div> : <div className="local-mm-note" role={error ? 'alert' : 'status'}>{t(messageKey)}</div>}
    {current?.message && <details className="local-mm-note">
      <summary>{t('details')}</summary><div className="local-mm-diagnostic">{current.message}</div>
    </details>}
    {preview ? <button type="button" className="local-mm-image-button" onClick={() => setEnlarged(true)} aria-label={`${t('enlarge')} · ${description}`}>
      <img src={current.url} alt={description} onError={failImage} />
    </button> : fallback}
    {preview && enlarged && <ZoomPreview key={current.url} url={current.url} t={t} id={id} description={description}
      onImageError={failImage} onClose={() => setEnlarged(false)} />}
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
