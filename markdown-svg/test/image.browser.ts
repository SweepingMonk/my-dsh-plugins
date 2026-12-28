// Run only in an isolated browser on a blank test origin, not the host page.
import { loadSvgImage } from '../src/image.ts';

export async function checkImages(blockedProbe?: string): Promise<Record<string, number[] | string>> {
  const result: Record<string, number[] | string> = {};
  const signal = AbortSignal.timeout(5000);
  const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const paint = '<rect width="100%" height="100%" fill="#ae2001"/>';
  const fixtures: Record<string, string> = {
    namespace: `<svg width="80" height="40">${paint}</svg>`,
    viewBox: `<svg viewBox="0 0 1200 600">${paint}</svg>`,
    effects: `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40">
      <style>rect { --paint:#ae2001; fill:var(--paint) !important }</style>
      <filter id="shadow"><feDropShadow dx="1" dy="1"/></filter>
      <mask id="mask"><circle cx="40" cy="20" r="15" fill="white"/></mask>
      <rect width="80" height="40" filter="url(#shadow)" mask="url(#mask)"/></svg>`,
    isolated: `<svg width="80" height="40" onload="parent.postMessage('svg-callback','*')">
      <script>parent.postMessage('svg-callback','*')</script>${paint}</svg>`,
  };
  // Only supply a probe when the browser runner is intercepting all its requests.
  if (blockedProbe) fixtures.network = `<svg width="80" height="40">
    <style>@import url("${blockedProbe}/style");</style>
    <image href="${blockedProbe}/picture" width="10" height="10"/>${paint}</svg>`;
  const messages: string[] = [];
  const listen = (event: MessageEvent) => { if (event.data === 'svg-callback') messages.push(event.data); };
  window.addEventListener('message', listen);
  try {
    for (const [name, code] of Object.entries(fixtures)) {
      const image = await loadSvgImage(code, signal);
      const frame = document.createElement('iframe');
      try {
        const img = new Image();
        img.src = image.url;
        await img.decode();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        assert(ctx, `${name}: no canvas context`);
        ctx.drawImage(img, 0, 0, 160, 80);
        const pixel = Array.from(ctx.getImageData(80, 40, 1, 1).data);
        // SVG filters can round RGB channels during linearRGB conversion.
        const tolerance = name === 'effects' ? 2 : 0;
        assert([174, 32, 1, 255].every((value, i) => Math.abs(pixel[i] - value) <= tolerance),
          `${name}: unexpected center pixel ${pixel}`);
        if (name === 'effects') assert(ctx.getImageData(0, 0, 1, 1).data[3] === 0, 'mask missing');
        if (name === 'isolated' || name === 'network') {
          // Exercise the *delivered wrapper* as a document, not just as an img.
          frame.src = image.url;
          await new Promise<void>((resolve, reject) => {
            frame.onload = () => resolve();
            frame.onerror = () => reject(new Error(`${name}: wrapper document failed`));
            document.body.append(frame);
          });
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
          assert(!messages.length, 'inner SVG ran a callback');
        }
        result[name] = [image.width, image.height];
      } finally {
        frame.remove();
        image.dispose();
      }
    }
    for (const [name, code] of [['broken', '<svg><g></svg>'], ['oversize', '<svg width="16385" height="1"/>']]) {
      try {
        const image = await loadSvgImage(code, signal);
        image.dispose();
      } catch (error) {
        assert(error instanceof Error, `${name}: non-Error rejection`);
        assert(error.message === (name === 'broken' ? 'image' : 'limit'), error.message);
        result[name] = error.message;
        continue;
      }
      throw new Error(`${name} unexpectedly succeeded`);
    }
    return result;
  } finally {
    window.removeEventListener('message', listen);
  }
}
