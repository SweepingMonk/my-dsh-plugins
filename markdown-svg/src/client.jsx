import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPreview, previewInput, previewStatus } from './preview.js';
import { clampZoom, fitZoom, wheelZoom, zoomPercent } from './zoom.js';
import { css, Icon } from './preview-ui.jsx';

const NS = 'localMarkdownSvg';
const VERSION = typeof __PLUGIN_VERSION__ === 'undefined' ? '0.0.0' : __PLUGIN_VERSION__;
const SLOT = 'conversation.chat.markdown.fence';
const dictionaries = {
  en: {
    loading: 'Preparing SVG preview…', invalid: 'Invalid SVG. Check the markup below.',
    unsafe: 'SVG preview blocked. Remove unsafe content or external references.',
    limit: 'SVG exceeds the preview limits. Try a smaller or simpler image.',
    image: 'Could not load the SVG image. Check the source below.',
    unsupported: 'This SVG cannot be previewed here. The source is available below.',
    source: 'View source', back: 'Back to preview', diagram: 'SVG image', enlarge: 'Enlarge preview',
    close: 'Close', zoomIn: 'Zoom in', zoomOut: 'Zoom out', zoom: 'Zoom',
    fit: 'Fit to window', actual: 'Actual size',
  },
  zh: {
    loading: '正在准备 SVG 预览…', invalid: 'SVG 格式无效，请检查下方源码。',
    unsafe: '已阻止 SVG 预览，请移除不安全的内容或外部引用。',
    limit: 'SVG 超出预览限制，请缩小图片或简化图形。',
    image: 'SVG 图片加载失败，请检查下方源码。',
    unsupported: '当前环境不支持预览此 SVG，可查看下方源码。',
    source: '查看源码', back: '返回预览', diagram: 'SVG 图片', enlarge: '放大预览',
    close: '关闭', zoomIn: '放大', zoomOut: '缩小', zoom: '缩放',
    fit: '适应窗口', actual: '原始大小',
  },
};
const diagnostics = new Map();
const zoomDiagnostics = new Map();
const readEmpty = () => null;
const noSubscribe = () => () => {};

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
  const latest = useRef(null);
  latest.current = { scale, zoom };
  useEffect(() => {
    const node = dialog.current;
    const previousFocus = node.ownerDocument.activeElement;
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
      return {
        open: true, scale: scale * 100, mode: preference === null ? 'fit' : 'fixed',
        imageLoaded: size !== null, intrinsicSize: size,
        viewport: { width: port?.clientWidth, height: port?.clientHeight },
        renderedSize: { width: rectangle?.width, height: rectangle?.height },
        expectedSize: size ? { width: size.width * scale, height: size.height * scale } : null,
      };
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
  return <dialog ref={dialog} className="local-svg-zoom-dialog" data-window-drag-exclude="" aria-label={t('enlarge')}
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
    <div ref={viewport} className="local-svg-zoom-viewport" role="region" tabIndex={0} aria-label={t('diagram')}>
      <div className="local-svg-zoom-surface">
        <img ref={image} src={url} className="local-svg-zoom-image" alt={description} draggable={false}
          style={size ? {} : { visibility: 'hidden' }} onError={onImageError}
          onLoad={event => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            if (!width || !height) onImageError();
            else setSize({ width, height });
          }} />
      </div>
    </div>
    <button ref={closeButton} type="button" className="local-svg-button local-svg-zoom-close" onClick={onClose}
      aria-label={t('close')} data-tip={t('close')}><Icon name="close" size={16} /></button>
    <div className="local-svg-zoom-tools" role="group" aria-label={t('zoom')}>
      <button type="button" className="local-svg-button" onClick={() => zoom(scale / 1.25)} disabled={scale <= .1}
        aria-label={t('zoomOut')} data-tip={t('zoomOut')}><Icon name="minus" /></button>
      <div onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOptionsOpen(false); }}>
        <button ref={percentButton} type="button" className="local-svg-button local-svg-zoom-percent"
          aria-expanded={optionsOpen} aria-label={`${t('zoom')} ${percent}${preference === null ? ` · ${t('fit')}` : ''}`}
          onClick={() => setOptionsOpen(open => !open)}>
          <span aria-live="polite">{percent}</span><Icon name="chevron" size={12} />
        </button>
        {optionsOpen && <div className="local-svg-zoom-options" role="group" aria-label={t('zoom')}>
          <button type="button" className="local-svg-button" onClick={() => chooseScale(null)} aria-pressed={preference === null}>
            {t('fit')}{preference === null && <Icon name="check" />}
          </button>
          <button type="button" className="local-svg-button" onClick={() => chooseScale(1)} aria-pressed={preference === 1}>
            {t('actual')}{preference === 1 && <Icon name="check" />}
          </button>
        </div>}
      </div>
      <button type="button" className="local-svg-button" onClick={() => zoom(scale * 1.25)} disabled={scale >= 8}
        aria-label={t('zoomIn')} data-tip={t('zoomIn')}><Icon name="plus" /></button>
    </div>
  </dialog>;
}

function SvgFence({ code, streaming, children, t }) {
  const input = previewInput(code, streaming);
  const [id] = useState(() => Symbol());
  const [owner, setOwner] = useState(null);
  const [view, setView] = useState('preview');
  const [decoded, setDecoded] = useState(null);
  // Setup and cleanup own the same instance, including in React Strict Mode.
  useEffect(() => {
    const preview = createPreview();
    setOwner(preview);
    return () => preview.dispose();
  }, []);
  useEffect(() => {
    setView('preview');
    owner?.update(input);
  }, [owner, input]);
  const snapshot = useSyncExternalStore(owner?.subscribe ?? noSubscribe, owner?.getSnapshot ?? readEmpty);
  // A replacement can paint before its effect runs. Never display the retired URL.
  const status = previewStatus(snapshot, input, streaming);
  const ready = status === 'ready';
  const error = status === 'error';
  const current = ready || error ? snapshot : null;
  const preview = ready && view !== 'source';
  const description = current?.title || t('diagram');
  const failImage = () => owner.failImage(current.url);
  useEffect(() => {
    diagnostics.set(id, {
      state: status, streaming, characters: code.length, reason: current?.reason,
      view: preview ? 'preview' : 'source', imageLoaded: ready && decoded === current.url,
    });
    return () => diagnostics.delete(id);
  }, [id, current, code.length, preview, ready, decoded, status, streaming]);

  if (status === 'source') return children;
  return <>
    <style>{css}</style>
    <figure className="local-svg-diagram" data-svg-state={error ? 'error' : ready ? 'ready' : 'loading'}
      data-view={preview ? 'preview' : 'source'} aria-label={t('diagram')}>
      {ready ? <div className="local-svg-header">
        {preview && <span className="local-svg-language">svg</span>}
        <div className="local-svg-actions">
          <button type="button" className={preview ? 'local-svg-button' : 'local-svg-button local-svg-back'}
            aria-label={t(preview ? 'source' : 'back')} data-tip={preview ? t('source') : undefined}
            onClick={() => setView(preview ? 'source' : 'preview')}>
            <Icon name={preview ? 'source' : 'back'} />{!preview && t('back')}
          </button>
          {preview && <button type="button" className="local-svg-button" aria-label={t('enlarge')} data-tip={t('enlarge')}
            onClick={() => setView('zoom')}><Icon name="expand" /></button>}
        </div>
      </div> : <div className="local-svg-note" role={error ? 'alert' : 'status'}>
        {t(error ? current.reason ?? 'unsupported' : 'loading')}
      </div>}
      {preview ? <button type="button" className="local-svg-image-button" onClick={() => setView('zoom')}
        aria-label={`${t('enlarge')} · ${description}`}>
        <img key={current.url} src={current.url} alt={description} onError={failImage}
          onLoad={({ currentTarget }) => {
            if (currentTarget.naturalWidth && currentTarget.naturalHeight) setDecoded(current.url);
            else failImage();
          }} />
      </button> : children}
      {preview && view === 'zoom' && <ZoomPreview key={current.url} url={current.url} t={t} id={id}
        description={description} onImageError={failImage} onClose={() => setView('preview')} />}
    </figure>
  </>;
}

export const inject = ['slots', 'locale'];
export function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, dictionaries));
  const inspect = ctx.get('cordisInspect');
  if (inspect) ctx.effect(() => inspect.register({
    manifest: {
      id: 'MarkdownSvg', description: 'Current Chat SVG fence diagnostics.',
      methods: [{
        name: 'status', description: 'Read preview states without source, titles or URLs.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: { description: 'Plugin version, preview outcomes and zoom geometry.' },
      }],
    },
    query: async method => {
      if (method !== 'status') throw new Error('Unknown diagnostics method');
      return { version: VERSION, diagrams: [...diagnostics.values()], zoomPreviews: [...zoomDiagnostics.values()].map(read => read()) };
    },
  }));
  ctx.slots.inject(SLOT, () => ctx.slots.register({
    name: SLOT, key: 'svg', id: '@local/markdown-svg/fence/svg', locale: NS,
  }, SvgFence));
}
