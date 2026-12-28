export const MAX_CHARS = 100_000;
const SVG = 'http://www.w3.org/2000/svg';

// Only repair a conventional, unambiguous opening tag. No XML/CSS parser or
// sanitizer: even the repaired input must stay in an image context.
export interface Size {
  width: number;
  height: number;
}

export interface SvgImage extends Size {
  url: string;
  dispose(): void;
}

export type ImageLoader = (code: string, signal: AbortSignal) => Promise<SvgImage>;

function withNamespace(code: string): string {
  const root = /^(?:<\?xml\s[^?]*\?>\s*)?<svg(?=[\s/>])/.exec(code);
  if (!root) return code;
  const opening = /^(?:[^<>"']|"[^"]*"|'[^']*')*>/.exec(code.slice(root[0].length));
  if (!opening || /\sxmlns\s*=/.test(opening[0])) return code;
  return `${root[0]} xmlns="${SVG}"${code.slice(root[0].length)}`;
}

function measure(src: string, signal: AbortSignal): Promise<Size> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    function finish(error?: unknown) {
      signal.removeEventListener('abort', abort);
      img.onload = img.onerror = null;
      const { naturalWidth: width, naturalHeight: height } = img;
      img.removeAttribute('src');
      if (error) reject(error);
      else if (!(width > 0 && height > 0)) reject(new Error('image'));
      else if (width > 16384 || height > 16384 || width * height > 32_000_000) reject(new RangeError('limit'));
      else resolve({ width, height });
    }
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    img.onload = () => finish();
    img.onerror = () => finish(new Error('image'));
    try { img.src = src; } catch (error) { finish(error); }
  });
}

/** Only the fixed wrapper gets a navigable, same-origin Blob URL. The inner
 * SVG remains an image even if the wrapper is opened as a document. */
export async function loadSvgImage(code: string, signal: AbortSignal): Promise<SvgImage> {
  signal.throwIfAborted();
  if (code.length > MAX_CHARS) throw new RangeError('limit');
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNamespace(code.trim()))}`;
  const { width, height } = await measure(src, signal);
  signal.throwIfAborted();
  const wrapper = `<svg xmlns="${SVG}" width="${width}" height="${height}">`
    + `<image width="100%" height="100%" href="${src}"/></svg>`;
  const url = URL.createObjectURL(new Blob([wrapper], { type: 'image/svg+xml;charset=utf-8' }));
  let released = false;
  function dispose() {
    if (!released) URL.revokeObjectURL(url);
    released = true;
  }
  try {
    await measure(url, signal);
    signal.throwIfAborted();
    return { url, width, height, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}
