import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { createDiagramRenderer } from './diagram-renderer.ts';
import {
  createDiagramEnvironment,
  type DiagramEnvironment,
  type DiagramEnvironmentSnapshot,
  type DiagramHostTheme,
} from './diagram-environment.ts';
import { renderSvg } from './diagram-mermaid.ts';
import { createDiagramViewport } from './diagram-viewport.ts';
import {
  continuesStream,
  createDiagramSession,
  sameDiagramInput,
  shouldShowSource,
  type DiagramInput,
  type DiagramSession,
  type DiagramSessionSnapshot,
} from './diagram-session.ts';
import { clampZoom, fitZoom, wheelZoom, zoomPercent, type DiagramSize } from './zoom.ts';
import { css, Icon } from './preview-ui.tsx';
import type { DiagramWorkspaceTicket } from './diagram-workspace.ts';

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
type MessageKey = keyof typeof dictionaries.en;
type Translate = (key: MessageKey) => string;

interface DiagramDiagnostic {
  state: DiagramSessionSnapshot<DiagramEnvironmentSnapshot>['status'];
  type: string;
  characters: number;
  fontFamily: string;
  reason: string | undefined;
  message: string | undefined;
}

interface ZoomDiagnostic {
  open: true;
  scale: number;
  mode: 'fit' | 'fixed';
  imageLoaded: boolean;
  intrinsicSize: DiagramSize | null;
  viewport: { width: number | undefined; height: number | undefined };
  renderedSize: { width: number | undefined; height: number | undefined };
  expectedSize: { width: number; height: number } | null;
}

const diagnostics = new Map<number, DiagramDiagnostic>();
const zoomDiagnostics = new Map<number, () => ZoomDiagnostic>();
let fenceSerial = 0;
const EMPTY_SOURCE: DiagramSessionSnapshot<DiagramEnvironmentSnapshot> = Object.freeze({
  status: 'source', input: null,
});
const readEmpty = () => EMPTY_SOURCE;
const noSubscribe = () => () => {};

const observeDiagram = createDiagramViewport(globalThis);
const diagramRenderer = createDiagramRenderer({
  renderSvg, decodeImage,
  yieldToMain: () => (globalThis as typeof globalThis & {
    scheduler?: { yield?: () => Promise<unknown> };
  }).scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0)),
  createImageUrl: svg => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })),
  revokeImageUrl: url => URL.revokeObjectURL(url),
});
function decodeImage(url: string): Promise<void> {
  const image = new Image();
  image.src = url;
  return image.decode();
}
interface ZoomPreviewProps {
  url: string;
  t: Translate;
  id: number;
  onClose: () => void;
  onImageError: () => void;
  description: string;
}

function ZoomPreview({ url, t, id, onClose, onImageError, description }: ZoomPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const percentButton = useRef<HTMLButtonElement>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [size, setSize] = useState<DiagramSize | null>(null);
  const [bounds, setBounds] = useState<DiagramSize>({ width: 1, height: 1 });
  const [fitRevision, setFitRevision] = useState(0);
  const [preference, setPreference] = useState<number | null>(null);
  const fit = fitZoom(size, bounds);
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
    const previousFocus = document.activeElement as HTMLElement | null;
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
      return { open: true, scale: Math.round(scale * 100), mode: preference === null ? 'fit' : 'fixed', imageLoaded: size !== null, intrinsicSize: size, viewport: { width: port?.clientWidth, height: port?.clientHeight }, renderedSize: { width: rectangle?.width, height: rectangle?.height }, expectedSize: size ? { width: size.width * scale, height: size.height * scale } : null };
    });
    return () => { zoomDiagnostics.delete(id); };
  }, [id, scale, preference, size, bounds]);
  useEffect(() => {
    // Explicit dimensions avoid inherited Markdown image rules overriding zoom.
    const node = image.current;
    if (!size || !node) return;
    node.style.setProperty('width', `${size.width * scale}px`, 'important');
    node.style.setProperty('height', `${size.height * scale}px`, 'important');
    node.style.setProperty('max-width', 'none', 'important');
    node.style.setProperty('max-height', 'none', 'important');
    if (preference === null) {
      if (viewport.current) { viewport.current.scrollLeft = 0; viewport.current.scrollTop = 0; }
    }
  }, [size, scale, preference, fitRevision]);
  // The empty parts of the viewport are the mask; ignore drags from the image.
  const maskPress = useRef(false);
  function isMask(target: EventTarget | null): boolean {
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
interface MermaidDiagramProps {
  source: string;
  streaming: boolean;
  environment: DiagramEnvironment;
  t: Translate;
  id: number;
  fallback?: ReactNode;
}

function MermaidDiagram({ source, streaming, environment, t, id, fallback }: MermaidDiagramProps) {
  const environmentKey = useSyncExternalStore(environment.subscribe, environment.getSnapshot);
  const [workspace, mount] = useState<DiagramWorkspaceTicket | null>(null);
  const figure = useRef<HTMLElement | null>(null);
  const [session, setSession] = useState<DiagramSession<DiagramEnvironmentSnapshot> | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const [showSource, setShowSource] = useState(false);
  // Create inside the effect so Strict Mode's cleanup/setup gets a fresh owner.
  useLayoutEffect(() => {
    // Bind only the fence's mount callback and diagnostics, never a DOM node.
    const owner = createDiagramSession<DiagramEnvironmentSnapshot>({ renderer: {
      submit: (input, priority) => diagramRenderer.submit({ ...input, environment, mount }, priority),
    } });
    setSession(owner);
    return () => owner.dispose();
  }, [environment]);
  const state = useSyncExternalStore<DiagramSessionSnapshot<DiagramEnvironmentSnapshot>>(
    session?.subscribe ?? noSubscribe, session?.getSnapshot ?? readEmpty,
  );
  useEffect(() => {
    if (!session) return;
    session.update({ code: source, streaming, environmentKey }, 'deferred');
  }, [session, source, streaming, environmentKey]);
  const input: DiagramInput<DiagramEnvironmentSnapshot> = { code: source, streaming, environmentKey };
  // Preserve the preview between the prop change and the session update, but
  // never let a replaced diagram or theme paint the old image for a frame.
  const current = sameDiagramInput(state.input, input) || continuesStream(state.input, input) ? state : null;
  const reason = current?.status === 'error'
    ? (current.reason === 'display' ? 'image-load' : current.reason)
    : undefined;
  useEffect(() => {
    if (!current || current.status === 'disposed') return;
    diagnostics.set(id, { state: current.status, type: source.split('\n', 1)[0],
      characters: source.length, fontFamily: environmentKey.fontFamily, reason,
      message: current.status === 'error' ? current.message : undefined });
    return () => { diagnostics.delete(id); };
  }, [current, id, source, environmentKey, reason]);
  const error = current?.status === 'error';
  const ready = current?.status === 'ready';
  const pendingHistory = !streaming && !ready && !error;
  useEffect(() => {
    if (!session || !pendingHistory || !figure.current) return;
    return observeDiagram(figure.current, session.setVisibility);
  }, [session, pendingHistory, source, environmentKey]);
  useEffect(() => {
    if (!ready) {
      setEnlarged(false);
      setShowSource(false);
    }
  }, [ready]);
  const preview = ready && !showSource;
  const title = current?.status === 'ready'
    ? current.renderedCode.match(/^[ \t]*(?:accTitle|title)[ \t]*:[ \t]*([^\r\n]{1,160})/im)?.[1]?.trim()
    : undefined;
  const description = title ? `${t('diagram')} · ${title}` : t('diagram');
  const failImage = () => {
    if (current?.status === 'ready') session?.failDisplay(current.artifact);
  };
  const messageKey: MessageKey = reason === 'too-large' ? 'tooLarge'
    : reason === 'image-load' ? 'imageError' : error ? 'error' : 'loading';
  const measure = workspace && <div ref={workspace.ref} className="local-mm-measure" aria-hidden="true" />;
  if (streaming && !ready) return <>{measure}{fallback}</>;
  const deferred = !current || current.status === 'deferred';
  return <>{measure}<figure ref={figure} className="local-mm-diagram" data-mermaid-state={current?.status ?? 'deferred'}
    data-view={preview ? 'preview' : 'source'} aria-label={t('diagram')}
    onFocusCapture={() => { if (pendingHistory) setShowSource(true); }}
    onBlurCapture={event => {
      if (pendingHistory && !event.currentTarget.contains(event.relatedTarget as Node | null)) setShowSource(false);
    }}>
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
    </div> : !deferred && <div className="local-mm-note" role={error ? 'alert' : 'status'}>{t(messageKey)}</div>}
    {current?.status === 'error' && current.message && <details className="local-mm-note">
      <summary>{t('details')}</summary><div className="local-mm-diagnostic">{current.message}</div>
    </details>}
    {current?.status === 'ready' && !showSource ? <button type="button" className="local-mm-image-button" onClick={() => setEnlarged(true)} aria-label={`${t('enlarge')} · ${description}`}>
      <img src={current.artifact.value} alt={description} onError={failImage} />
    </button> : fallback}
    {current?.status === 'ready' && !showSource && enlarged && <ZoomPreview url={current.artifact.value} t={t} id={id} description={description}
      onImageError={failImage} onClose={() => setEnlarged(false)} />}
  </figure></>;
}
/** Scope the mounted UI to the fence selected by Chat, never to document DOM. */
interface DiagramFenceProps {
  code: string;
  streaming: boolean;
  children?: ReactNode;
  t: Translate;
  environment: DiagramEnvironment;
}

function DiagramFence({ code, streaming, children, t, environment }: DiagramFenceProps) {
  const [id] = useState(() => ++fenceSerial);
  return <>
    <style>{css}</style>
    <MermaidDiagram source={code} streaming={streaming} environment={environment} t={t} id={id} fallback={children} />
  </>;
}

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

interface MermaidFenceLayerProps {
  code: string;
  streaming: boolean;
  children?: ReactNode;
  t: Translate;
}

interface MermaidPluginContext {
  effect(setup: () => (() => void) | void): void;
  locale: {
    register(namespace: string, dictionaries: Record<string, Record<string, string>>): () => void;
  };
  get(name: 'cordisInspect'): CordisInspect | undefined;
  on(event: 'theme/change', listener: (theme: DiagramHostTheme) => void): () => void;
  theme: { getTheme(): DiagramHostTheme };
  slots: {
    inject(name: string, factory: () => unknown): void;
    register(
      meta: { name: string; key: string; id: string; locale: string },
      component: ComponentType<MermaidFenceLayerProps>,
    ): () => void;
  };
}

export const inject = ['slots', 'locale', 'theme'];
export function apply(ctx: MermaidPluginContext): void {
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
  const environment = createDiagramEnvironment({
    subscribe: notify => ctx.on('theme/change', notify),
    getSnapshot: () => ctx.theme.getTheme(),
  });
  ctx.effect(() => environment.dispose);
  function MermaidFenceLayer({ code, streaming, children, t }: MermaidFenceLayerProps) {
    if (shouldShowSource({ code, streaming })) return children;
    return <DiagramFence code={code} streaming={streaming} t={t} environment={environment}>{children}</DiagramFence>;
  }
  ctx.slots.inject('conversation.chat.markdown.fence', () => ctx.slots.register({
    name: 'conversation.chat.markdown.fence', key: 'mermaid',
    id: '@local/markdown-mermaid/fence/mermaid', locale: NS,
  }, MermaidFenceLayer));
}
