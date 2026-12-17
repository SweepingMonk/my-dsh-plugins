// Keep invalidation in sync with the colors consumed by the SVG adapter. The
// host's revision also changes for unrelated code/terminal settings and icons.
export const DIAGRAM_COLORS = Object.freeze([
  '--dsw-alias-bg-layer-1', '--dsw-alias-label-primary', '--dsw-alias-border-l2',
]);

function project({ active, fontFamilies, revision }) {
  return [active.colorScheme, ...DIAGRAM_COLORS.map(name => active.tokens?.[name]),
    // Older hosts without font roles cannot distinguish font-only revisions.
    fontFamilies?.text ?? revision];
}

/** One subscription per plugin activation. No style reads on source updates. */
export function createDiagramEnvironment(source) {
  const listeners = new Set();
  let values = project(source.getSnapshot());
  let snapshot = Object.freeze({ revision: 0, dark: values[0] === 'dark' });
  const stop = source.subscribe(theme => {
    const next = project(theme);
    if (next.every((value, index) => value === values[index])) return;
    values = next;
    snapshot = Object.freeze({ revision: snapshot.revision + 1, dark: values[0] === 'dark' });
    for (const notify of [...listeners]) notify();
  });
  return {
    getSnapshot: () => snapshot,
    subscribe(notify) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    dispose() {
      stop();
      listeners.clear();
    },
  };
}
