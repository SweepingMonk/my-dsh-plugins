/** Single-diagram lifecycle, independent of React, the browser and DSH. */
export const MAX_DIAGRAM_CHARACTERS = 50000;
const STREAM_INTERVAL_MS = 300;

export function shouldShowSource({ code, streaming }) {
  return (streaming && code.length > MAX_DIAGRAM_CHARACTERS) || !code.trim();
}

function sameEnvironment(left, right) {
  return left !== null && right !== null && left.environmentKey === right.environmentKey;
}

export function sameDiagramInput(left, right) {
  return sameEnvironment(left, right) && left.code === right.code && left.streaming === right.streaming;
}

/** Also used by React before the effect delivers the new input to the session. */
export function continuesStream(previous, next) {
  return previous?.streaming && sameEnvironment(previous, next)
    && next.code.length <= MAX_DIAGRAM_CHARACTERS && next.code.startsWith(previous.code);
}

/**
 * Own one submitted task, one coalesced trailing update and one ready artifact.
 * environmentKey is an opaque identity supplied by the rendering adapter.
 * state.input follows the latest source, not necessarily the displayed prefix.
 * update() resolves when its request completes or is superseded before submission.
 */
export function createDiagramSession({ renderer }) {
  let state = Object.freeze({ status: 'source', input: null });
  let task = null;
  let pending = null;
  let timer = null;
  let nextStart = 0;
  let artifact = null;
  let completion = Promise.resolve();
  let priority = 'visible';
  const listeners = new Set();
  const publish = next => {
    state = Object.freeze(next);
    for (const listener of [...listeners]) listener();
  };
  const releaseArtifact = () => {
    artifact?.release();
    artifact = null;
  };
  const cancelWork = () => {
    clearTimeout(timer);
    timer = null;
    nextStart = 0;
    pending?.resolve();
    pending = null;
    task?.cancel();
    task = null;
  };
  const fallback = input => ({ status: input.streaming ? 'source' : 'loading', input });

  function schedule() {
    if (!pending || task || timer !== null) return;
    const { input, resolve } = pending;
    const wait = nextStart - performance.now();
    if (input.streaming && wait > 0) {
      timer = setTimeout(() => {
        timer = null;
        schedule();
      }, Math.ceil(wait));
      return;
    }
    pending = null;
    nextStart = performance.now() + STREAM_INTERVAL_MS;
    const submitted = renderer.submit(input, priority);
    task = submitted;
    resolve(submitted.result.then(result => {
      if (task !== submitted) {
        if (result.status === 'ready') result.artifact.release();
        return;
      }
      task = null;
      // Only appends can leave an older task active. Show its successful prefix
      // even if the producer outpaces the engine, then catch up to the latest.
      const latest = state.input;
      if (result.status === 'ready') {
        releaseArtifact();
        artifact = result.artifact;
        publish({ status: 'ready', input: latest, artifact, renderedCode: input.code });
      } else if (!latest.streaming) {
        releaseArtifact();
        if (result.status === 'error' && result.reason === 'display') {
          publish({ status: 'error', input: latest, reason: 'display', message: '' });
        } else if (result.status === 'error') {
          const message = result.error instanceof Error ? result.error.message : String(result.error);
          publish({ status: 'error', input: latest, reason: 'render', message: message.slice(0, 1000) });
        } else {
          publish({ status: 'source', input: latest });
        }
      }
      schedule();
    }));
  }

  const enqueue = input => {
    pending?.resolve();
    completion = new Promise(resolve => { pending = { input, resolve }; });
    schedule();
  };

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      if (state.status === 'disposed') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(next, initialPriority = 'visible') {
      if (state.status === 'disposed') return Promise.resolve();
      if (sameDiagramInput(state.input, next)) return completion;
      const { code, streaming, environmentKey } = next;
      const input = Object.freeze({ code, streaming, environmentKey });
      const continuing = continuesStream(state.input, input);
      // A stream's final render must not wait for a viewport notification.
      priority = input.streaming || continuing ? 'live' : initialPriority;
      if (!continuing) {
        cancelWork();
        releaseArtifact();
      }
      const sourceOnly = shouldShowSource(input);
      if (sourceOnly || input.code.length > MAX_DIAGRAM_CHARACTERS) {
        completion = Promise.resolve();
        publish(sourceOnly ? { status: 'source', input }
          : { status: 'error', input, reason: 'too-large', message: '' });
        return completion;
      }
      if (priority === 'deferred') {
        completion = Promise.resolve();
        publish({ status: 'deferred', input });
        return completion;
      }
      // Finalization bypasses the throttle. Reuse only an exact success or
      // exact in-flight request, never a prefix left over after a failed append.
      const reuse = continuing && !input.streaming && (state.renderedCode === input.code
        || (task && !pending && state.input.code === input.code));
      if (!reuse) {
        if (continuing && !input.streaming) cancelWork();
        enqueue(input);
      }
      const currentCompletion = completion;
      publish(artifact ? { ...state, input } : fallback(input));
      return currentCompletion;
    },
    /** Only pending history follows the viewport. Never discard a started render. */
    setVisibility(zone) {
      if (priority === 'live' || (state.status !== 'deferred' && state.status !== 'loading')) return;
      const { input } = state;
      if (zone === 'deferred') {
        if (!task?.cancelIfQueued()) return;
        task = null;
        priority = zone;
        publish({ status: 'deferred', input });
      } else if (task) {
        priority = zone;
        task.setPriority(zone);
      } else {
        priority = zone;
        enqueue(input);
        publish(fallback(input));
      }
    },
    /** The payload can be identical across results; match the owning artifact. */
    failDisplay(failed) {
      if (state.status !== 'ready' || artifact !== failed) return;
      releaseArtifact();
      const { input } = state;
      publish(input.streaming || task ? fallback(input)
        : { status: 'error', input, reason: 'display', message: '' });
    },
    dispose() {
      if (state.status === 'disposed') return;
      state = Object.freeze({ status: 'disposed', input: null });
      cancelWork();
      releaseArtifact();
      listeners.clear();
    },
  };
}
