import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { SvgImage, Size } from './image.ts';
import { createPreview, previewInput, previewStatus } from './preview.ts';
import type { PreviewErrorReason, PreviewOwner, PreviewSnapshot, PreviewStatus } from './preview.ts';
import { clampZoom, fitZoom, wheelZoom, zoomPercent } from './zoom.ts';
import { css, Icon } from './preview-ui.tsx';

const NS = 'localMarkdownSvg';
const VERSION = typeof __PLUGIN_VERSION__ === 'undefined' ? '0.0.0' : __PLUGIN_VERSION__;
const SLOT = 'conversation.chat.markdown.fence';
const dictionaries = {
  en: {
    loading: 'Preparing SVG preview…',
    limit: 'SVG exceeds the preview limits. Shorten the source or reduce the dimensions.',
    image: 'Could not load the SVG image. Check the markup and dimensions below.',
    source: 'View source', back: 'Back to preview', diagram: 'SVG image', enlarge: 'Enlarge preview',
    close: 'Close', zoomIn: 'Zoom in', zoomOut: 'Zoom out', zoom: 'Zoom',
    fit: 'Fit to window', actual: 'Actual size',
  },
  zh: {
    loading: '正在准备 SVG 预览…',
    limit: 'SVG 超出预览限制，请缩短源码或缩小图片尺寸。',
    image: 'SVG 图片加载失败，请检查下方源码的格式和尺寸。',
    source: '查看源码', back: '返回预览', diagram: 'SVG 图片', enlarge: '放大预览',
    close: '关闭', zoomIn: '放大', zoomOut: '缩小', zoom: '缩放',
    fit: '适应窗口', actual: '原始大小',
  },
};
type MessageKey = keyof typeof dictionaries.en;
type Translate = (key: MessageKey) => string;

interface SvgDiagnostic {
  state: PreviewStatus;
  streaming: boolean;
  characters: number;
  reason: PreviewErrorReason | undefined;
  view: 'preview' | 'source';
  imageLoaded: boolean;
}

interface ZoomDiagnostic {
  open: true;
  scale: number;
  mode: 'fit' | 'fixed';
  imageLoaded: boolean;
  intrinsicSize: Size;
  viewport: { width: number | undefined; height: number | undefined };
  renderedSize: { width: number | undefined; height: number | undefined };
  expectedSize: Size;
}

const diagnostics = new Map<symbol, SvgDiagnostic>();
const zoomDiagnostics = new Map<symbol, () => ZoomDiagnostic>();
const readEmpty = (): PreviewSnapshot | null => null;
const noSubscribe = () => () => {};

interface ZoomPreviewProps {
  resource: SvgImage;
  t: Translate;
  id: symbol;
  onClose: () => void;
  onImageError: () => void;
  description: string;
}

function ZoomPreview({ resource, t, id, onClose, onImageError, description }: ZoomPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const percentButton = useRef<HTMLButtonElement>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const { width, height } = resource;
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [fitRevision, setFitRevision] = useState(0);
  const [preference, setPreference] = useState<number | null>(null);
  const fit = fitZoom(resource, bounds);
  const scale = preference ?? fit;
  const percent = zoomPercent(scale);
  const zoom = (value: number): void => {
    setOptionsOpen(false);
    setPreference(clampZoom(value));
  };
  function chooseScale(value: number | null): void {
    setPreference(value);
    if (value === null) setFitRevision(revision => revision + 1);
    setOptionsOpen(false);
    percentButton.current?.focus({ preventScroll: true });
  }
  const latest = useRef({ scale, zoom });
  latest.current = { scale, zoom };
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const previousFocus = node.ownerDocument.activeElement as HTMLElement | null;
    node.showModal();
    closeButton.current?.focus();
    return () => {
      node.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => setBounds({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const wheel = (event: WheelEvent) => {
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
        imageLoaded: Boolean(image.current?.naturalWidth), intrinsicSize: { width, height },
        viewport: { width: port?.clientWidth, height: port?.clientHeight },
        renderedSize: { width: rectangle?.width, height: rectangle?.height },
        expectedSize: { width: width * scale, height: height * scale },
      };
    });
    return () => { zoomDiagnostics.delete(id); };
  }, [id, scale, preference, width, height, bounds]);
  useEffect(() => {
    // Explicit dimensions avoid inherited Markdown image rules overriding zoom.
    const node = image.current;
    if (!node) return;
    node.style.setProperty('width', `${width * scale}px`, 'important');
    node.style.setProperty('height', `${height * scale}px`, 'important');
    node.style.setProperty('max-width', 'none', 'important');
    node.style.setProperty('max-height', 'none', 'important');
    if (preference === null && viewport.current) {
      viewport.current.scrollLeft = 0;
      viewport.current.scrollTop = 0;
    }
  }, [width, height, scale, preference, fitRevision]);
  // The empty parts of the viewport are the mask; ignore drags from the image.
  const maskPress = useRef(false);
  function isMask(target: EventTarget | null): boolean {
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
        <img ref={image} src={resource.url} className="local-svg-zoom-image" alt={description}
          draggable={false} onError={onImageError} />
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

interface SvgFenceProps {
  code: string;
  streaming: boolean;
  children?: ReactNode;
  t: Translate;
}

function SvgFence({ code, streaming, children, t }: SvgFenceProps) {
  const input = previewInput(code, streaming);
  const [id] = useState(() => Symbol());
  const [owner, setOwner] = useState<PreviewOwner | null>(null);
  const [view, setView] = useState<'preview' | 'source' | 'zoom'>('preview');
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
  const snapshot = useSyncExternalStore<PreviewSnapshot | null>(
    owner?.subscribe ?? noSubscribe, owner?.getSnapshot ?? readEmpty,
  );
  // A replacement can paint before its effect runs. Never display the retired URL.
  const status = previewStatus(snapshot, input, streaming);
  const current = snapshot?.code === input
    && (snapshot.status === 'ready' || snapshot.status === 'error')
    && status === snapshot.status ? snapshot : null;
  const ready = current?.status === 'ready';
  const error = current?.status === 'error';
  const preview = ready && view !== 'source';
  const description = t('diagram');
  const failImage = () => {
    if (current?.status === 'ready') owner?.failImage(current.image);
  };
  useEffect(() => {
    diagnostics.set(id, {
      state: status, streaming, characters: code.length,
      reason: current?.status === 'error' ? current.reason : undefined,
      view: preview ? 'preview' : 'source', imageLoaded: ready,
    });
    return () => { diagnostics.delete(id); };
  }, [id, current, code.length, preview, ready, status, streaming]);

  if (status === 'source') return children;
  return <>
    <style>{css}</style>
    <figure className="local-svg-diagram" data-svg-state={error ? 'error' : ready ? 'ready' : 'loading'}
      data-view={preview ? 'preview' : 'source'} aria-label={t('diagram')}>
      {current?.status === 'ready' ? <div className="local-svg-header">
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
        {t(current?.status === 'error' ? current.reason : 'loading')}
      </div>}
      {preview && current?.status === 'ready' ? <button type="button" className="local-svg-image-button" onClick={() => setView('zoom')}
        aria-label={`${t('enlarge')} · ${description}`}>
        <img key={current.image.url} src={current.image.url} alt={description} draggable={false} onError={failImage} />
      </button> : children}
      {preview && view === 'zoom' && current?.status === 'ready' && <ZoomPreview key={current.image.url} resource={current.image} t={t} id={id}
        description={description} onImageError={failImage} onClose={() => setView('preview')} />}
    </figure>
  </>;
}

export const inject = ['slots', 'locale'];

interface CordisInspect {
  register(options: {
    manifest: {
      id: string;
      description: string;
      methods: {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        outputSchema: Record<string, unknown>;
      }[];
    };
    query(method: string): Promise<unknown>;
  }): () => void;
}

interface SvgPluginContext {
  effect(setup: () => (() => void) | void): void;
  locale: {
    register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void;
  };
  get(name: 'cordisInspect'): CordisInspect | undefined;
  slots: {
    inject(name: string, factory: () => unknown): void;
    register(
      meta: { name: string; key: string; id: string; locale: string },
      component: ComponentType<SvgFenceProps>,
    ): () => void;
  };
}

export function apply(ctx: SvgPluginContext): void {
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
