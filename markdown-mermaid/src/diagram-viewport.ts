/** Share both observation bands across fences. Batch both sets of records before
 * any queued work starts, independent of observer delivery order. */
export type DiagramVisibility = 'visible' | 'nearby' | 'deferred';

export interface DiagramViewportRecord {
  readonly target: object;
  readonly isIntersecting: boolean;
}

export interface DiagramViewportObserver {
  observe(target: object): void;
  unobserve(target: object): void;
  disconnect(): void;
}

export interface DiagramViewportObserverOptions {
  rootMargin?: string;
  scrollMargin?: string;
}

export interface DiagramViewportObserverConstructor {
  new (
    callback: (entries: readonly DiagramViewportRecord[]) => void,
    options?: DiagramViewportObserverOptions,
  ): DiagramViewportObserver;
  readonly prototype: DiagramViewportObserver;
}

export interface DiagramViewportBrowser {
  readonly innerHeight: number;
  readonly IntersectionObserver: DiagramViewportObserverConstructor | undefined;
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(handle: number): void;
}

interface TargetEntry {
  target: object;
  notify: (zone: DiagramVisibility) => void;
  visible: boolean;
  nearby: boolean;
  zone: DiagramVisibility;
}

export function createDiagramViewport(
  browser: DiagramViewportBrowser,
): (target: object, notify: (zone: DiagramVisibility) => void) => () => void {
  const targets = new Map<object, TargetEntry>();
  const changed = new Set<TargetEntry>();
  let visible: DiagramViewportObserver | undefined;
  let nearby: DiagramViewportObserver | undefined;
  let frame: number | null = null;

  function flush(): void {
    frame = null;
    const batch = [...changed];
    changed.clear();
    for (const item of batch) {
      if (targets.get(item.target) !== item) continue;
      const zone = item.visible ? 'visible' : item.nearby ? 'nearby' : 'deferred';
      if (zone === item.zone) continue;
      item.zone = zone;
      item.notify(zone);
    }
  }

  function observeBand(
    constructor: DiagramViewportObserverConstructor,
    band: 'visible' | 'nearby',
    options?: DiagramViewportObserverOptions,
  ): DiagramViewportObserver {
    let observer: DiagramViewportObserver;
    observer = new constructor(entries => {
      if (observer !== visible && observer !== nearby) return;
      for (const { target, isIntersecting } of entries) {
        const item = targets.get(target);
        if (!item || item[band] === isIntersecting) continue;
        item[band] = isIntersecting;
        changed.add(item);
      }
      if (changed.size && frame === null) frame = browser.requestAnimationFrame(flush);
    }, options);
    return observer;
  }

  return function observe(target: object, notify: (zone: DiagramVisibility) => void): () => void {
    const constructor = browser.IntersectionObserver;
    if (!constructor) {
      notify('visible');
      return () => {};
    }
    if (!visible) {
      visible = observeBand(constructor, 'visible');
      // Chat can scroll inside a nested scrollport. rootMargin alone cannot
      // expand its clip; older browsers still get true visibility detection.
      const margin = `${Math.round(browser.innerHeight)}px 0px`;
      nearby = observeBand(constructor, 'nearby', 'scrollMargin' in constructor.prototype
        ? { scrollMargin: margin } : { rootMargin: margin });
    }
    const item: TargetEntry = { target, notify, visible: false, nearby: false, zone: 'deferred' };
    targets.set(target, item);
    visible.observe(target);
    nearby!.observe(target);
    return () => {
      if (targets.get(target) !== item) return;
      targets.delete(target);
      changed.delete(item);
      visible?.unobserve(target);
      nearby?.unobserve(target);
      if (targets.size) return;
      visible?.disconnect();
      nearby?.disconnect();
      visible = nearby = undefined;
      if (frame !== null) browser.cancelAnimationFrame(frame);
      frame = null;
    };
  };
}
