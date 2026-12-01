/** Single-diagram lifecycle, independent of React, the browser and DSH. */
export const MAX_DIAGRAM_CHARACTERS = 50000;

export function shouldShowSource({ code, streaming }) {
  return streaming || !code.trim();
}

/** Compare only rendering inputs; containers are opaque adapter-owned identities. */
export function sameDiagramInput(left, right) {
  return left !== null && right !== null
    && left.code === right.code && left.streaming === right.streaming
    && left.theme.dark === right.theme.dark && left.theme.revision === right.theme.revision
    && left.fontFamily === right.fontFamily && left.container === right.container;
}

/**
 * Own one task and one ready-image lease. update() resolves when its outcome is
 * consumed, even if superseded; dispose() is terminal. URLs expire on retirement.
 */
export function createDiagramSession({ renderer }) {
  let state = Object.freeze({ status: 'source', input: null });
  let task = null;
  let lease = null;
  let completion = Promise.resolve();
  const listeners = new Set();
  const publish = next => {
    state = Object.freeze(next);
    for (const listener of [...listeners]) listener();
  };
  const retire = () => {
    task?.cancel();
    task = null;
    const previous = lease;
    lease = null;
    previous?.release();
  };

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      if (state.status === 'disposed') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(next) {
      if (state.status === 'disposed') return Promise.resolve();
      if (sameDiagramInput(state.input, next)) return completion;
      retire();
      // Each new input is both an immutable snapshot and its task's identity.
      const input = Object.freeze({ ...next, theme: Object.freeze({ ...next.theme }) });
      const sourceOnly = shouldShowSource(input);
      if (sourceOnly || input.code.length > MAX_DIAGRAM_CHARACTERS) {
        completion = Promise.resolve();
        publish(sourceOnly ? { status: 'source', input }
          : { status: 'error', input, reason: 'too-large', message: '' });
        return completion;
      }
      task = renderer.submit(input);
      completion = task.result.then(result => {
        if (state.input !== input) {
          if (result.status === 'ready') result.release();
          return;
        }
        task = null;
        if (result.status === 'ready') {
          lease = result;
          publish({ status: 'ready', input, url: result.url });
        } else if (result.status === 'error') {
          const message = result.error instanceof Error ? result.error.message : String(result.error);
          publish({ status: 'error', input, reason: 'render', message: message.slice(0, 1000) });
        } else {
          publish({ status: 'source', input });
        }
      });
      const currentCompletion = completion;
      publish({ status: 'loading', input });
      return currentCompletion;
    },
    /** Ignore image events belonging to an old result or a disposed session. */
    failImage(url) {
      if (state.status !== 'ready' || state.url !== url) return;
      retire();
      publish({ status: 'error', input: state.input, reason: 'image-load', message: '' });
    },
    dispose() {
      if (state.status === 'disposed') return;
      state = Object.freeze({ status: 'disposed', input: null });
      retire();
      listeners.clear();
    },
  };
}
