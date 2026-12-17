/** Share both observation bands across fences. Batch both sets of records before
 * any queued work starts, independent of observer delivery order. */
export function createDiagramViewport(browser) {
  const targets = new Map();
  const changed = new Set();
  let visible, nearby, frame = null;

  function flush() {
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

  function observeBand(band, options) {
    const observer = new browser.IntersectionObserver(entries => {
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

  return function observe(target, notify) {
    if (!browser.IntersectionObserver) {
      notify('visible');
      return () => {};
    }
    if (!visible) {
      visible = observeBand('visible');
      // Chat can scroll inside a nested scrollport. rootMargin alone cannot
      // expand its clip; older browsers still get true visibility detection.
      const margin = `${Math.round(browser.innerHeight)}px 0px`;
      nearby = observeBand('nearby', 'scrollMargin' in browser.IntersectionObserver.prototype
        ? { scrollMargin: margin } : { rootMargin: margin });
    }
    const item = { target, notify, visible: false, nearby: false, zone: 'deferred' };
    targets.set(target, item);
    visible.observe(target);
    nearby.observe(target);
    return () => {
      if (targets.get(target) !== item) return;
      targets.delete(target);
      changed.delete(item);
      visible.unobserve(target);
      nearby.unobserve(target);
      if (targets.size) return;
      visible.disconnect();
      nearby.disconnect();
      visible = nearby = undefined;
      if (frame !== null) browser.cancelAnimationFrame(frame);
      frame = null;
    };
  };
}
