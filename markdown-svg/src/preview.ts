import { MAX_CHARS, loadSvgImage } from './image.ts';
import type { ImageLoader, SvgImage } from './image.ts';

export type PreviewErrorReason = 'limit' | 'image';

export type PreviewSnapshot =
  | { status: 'source'; code: string }
  | { status: 'loading'; code: string }
  | { status: 'ready'; code: string; image: SvgImage }
  | { status: 'error'; code: string; reason: PreviewErrorReason }
  | { status: 'disposed'; code: string };

export type PreviewStatus = PreviewSnapshot['status'];

export interface PreviewOwner {
  getSnapshot(): PreviewSnapshot;
  subscribe(listener: () => void): () => void;
  update(code: string): Promise<void>;
  failImage(image: SvgImage): void;
  dispose(): void;
}

// Cheap negative filter, never proof of completeness. In particular, most
// self-closing drawing elements must not reload the growing document.
export function previewInput(code: string, streaming: boolean): string {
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
export function previewStatus(
  snapshot: PreviewSnapshot | null | undefined, input: string, streaming: boolean,
): PreviewStatus {
  if (!input) return 'source';
  const status = snapshot?.code === input ? snapshot.status : 'loading';
  return streaming && status !== 'ready' ? 'source' : status;
}

/** A single fence owns one pending request or one loaded image, never both. */
export function createPreview(load: ImageLoader = loadSvgImage): PreviewOwner {
  let snapshot: PreviewSnapshot = { status: 'source', code: '' };
  let pending: AbortController | undefined;
  const listeners = new Set<() => void>();
  function publish(next: PreviewSnapshot): void {
    const previous = snapshot;
    snapshot = next;
    if (previous.status === 'ready') previous.image.dispose();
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
      const request = { status: 'loading' as const, code };
      publish(request);
      // Coalesce immediate replacements and skip React Strict Mode teardown.
      await Promise.resolve();
      if (snapshot !== request) return;
      pending = new AbortController();
      let image: SvgImage;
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
