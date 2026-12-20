import { MAX_CHARS, loadSvgImage } from './image.js';

// Cheap negative filter, never proof of completeness. In particular, most
// self-closing drawing elements must not reload the growing document.
export function previewInput(code, streaming) {
  // Keep the limit on the original source, including surrounding whitespace.
  if (code.length > MAX_CHARS) return streaming || !code.trim() ? '' : code;
  const input = code.trim();
  if (!streaming || input.endsWith('-->')) return input;
  if (!input.endsWith('>')) return '';
  const lastTag = input.lastIndexOf('<');
  if (input.startsWith('</svg', lastTag)
    || (input.endsWith('/>') && input.startsWith('<svg', lastTag))) return input;
  return '';
}

// Don't reset a ready image (or the user's view) when only the surrounding
// message settles. A rejected candidate can expose its reason at that point.
export function previewStatus(snapshot, input, streaming) {
  if (!input) return 'source';
  const status = snapshot?.code === input ? snapshot.status : 'loading';
  return streaming && status !== 'ready' ? 'source' : status;
}

/** A single fence owns one pending request or one loaded image, never both. */
export function createPreview(load = loadSvgImage) {
  let snapshot = { status: 'source', code: '' };
  let pending;
  const listeners = new Set();
  function publish(next) {
    const previous = snapshot;
    snapshot = next;
    previous.image?.dispose();
    for (const listener of listeners) listener();
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      if (snapshot.status !== 'disposed') listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async update(code) {
      if (snapshot.status === 'disposed' || snapshot.code === code) return;
      pending?.abort();
      pending = undefined;
      if (!code) return publish({ status: 'source', code });
      const request = { status: 'loading', code };
      publish(request);
      // Coalesce immediate replacements and skip React Strict Mode teardown.
      await Promise.resolve();
      if (snapshot !== request) return;
      pending = new AbortController();
      let image;
      try {
        image = await load(code, pending.signal);
      } catch (error) {
        if (snapshot !== request) return;
        pending = undefined;
        const reason = error instanceof RangeError ? 'limit' : 'image';
        return publish({ status: 'error', code, reason });
      }
      if (snapshot !== request) return image.dispose();
      pending = undefined;
      publish({ status: 'ready', code, image });
    },
    failImage(image) {
      if (snapshot.status === 'ready' && snapshot.image === image) {
        publish({ status: 'error', code: snapshot.code, reason: 'image' });
      }
    },
    dispose() {
      if (snapshot.status === 'disposed') return;
      listeners.clear();
      pending?.abort();
      pending = undefined;
      publish({ status: 'disposed', code: '' });
    },
  };
}
