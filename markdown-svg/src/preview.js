import { MAX_CHARS, parseSvg } from './svg.js';

// Cheap negative filter, never proof of completeness. In particular, most
// self-closing drawing elements must not reparse the growing document.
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

/** A single fence owns its sanitized image until replacement, failure or teardown. */
export function createPreview(urls = URL) {
  let snapshot = { status: 'source', code: '' };
  const listeners = new Set();
  function publish(next) {
    const previous = snapshot;
    snapshot = next;
    if (previous.url) urls.revokeObjectURL(previous.url);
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
      if (!code) return publish({ status: 'source', code });
      const request = { status: 'loading', code };
      publish(request);
      // A Strict Mode teardown or an immediate replacement needs no parsing.
      await Promise.resolve();
      if (snapshot !== request) return;
      const { svg, reason, title } = parseSvg(code);
      if (reason) return publish({ status: 'error', code, reason });
      let url;
      try { url = urls.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })); }
      catch { return publish({ status: 'error', code, reason: 'image' }); }
      publish({ status: 'ready', code, url, title });
    },
    failImage(url) {
      if (snapshot.status === 'ready' && snapshot.url === url) {
        publish({ status: 'error', code: snapshot.code, reason: 'image' });
      }
    },
    dispose() {
      listeners.clear();
      publish({ status: 'disposed', code: '' });
    },
  };
}
