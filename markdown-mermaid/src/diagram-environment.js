// The unified theme reads only the host's color scheme and text font. The
// host's revision also changes for unrelated code/terminal settings and icons.
const DEFAULT_FONT_FAMILY = 'sans-serif';

function project({ active, fontFamilies, revision }) {
  const text = fontFamilies?.text;
  return {
    dark: active.colorScheme === 'dark',
    fontFamily: text || DEFAULT_FONT_FAMILY,
    // Older hosts without font roles cannot distinguish font-only revisions.
    fontKey: text ?? revision,
  };
}

/** One subscription per plugin activation. No style reads on source updates. */
export function createDiagramEnvironment(source) {
  const listeners = new Set();
  let values = project(source.getSnapshot());
  let snapshot = Object.freeze({ revision: 0, dark: values.dark, fontFamily: values.fontFamily });
  const stop = source.subscribe(theme => {
    const next = project(theme);
    if (next.dark === values.dark && next.fontKey === values.fontKey) return;
    values = next;
    snapshot = Object.freeze({
      revision: snapshot.revision + 1,
      dark: next.dark,
      fontFamily: next.fontFamily,
    });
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
