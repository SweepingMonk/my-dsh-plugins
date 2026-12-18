/** Pure geometry shared by the actual dialog and unit tests. */
export interface DiagramSize {
  readonly width: number;
  readonly height: number;
}

export function clampZoom(value: number): number {
  return Number.isNaN(value) ? 1 : Math.max(0.1, Math.min(8, value));
}

/** Fit may be below the manual minimum. Never turn zoom-out into zoom-in. */
export function wheelZoom(scale: number, deltaPixels: number): number {
  if (!deltaPixels || (scale <= 0.1 && deltaPixels > 0)) return scale;
  return clampZoom(scale * Math.exp(-Math.max(-80, Math.min(80, deltaPixels)) * .01));
}

export function zoomPercent(scale: number): string {
  return scale < .01 ? '<1%' : `${Math.round(scale * 100)}%`;
}

export function fitZoom(size: DiagramSize | null | undefined, bounds: DiagramSize): number {
  if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)
    || size.width <= 0 || size.height <= 0) return 1;
  const width = Number.isFinite(bounds.width) ? Math.max(1, bounds.width - 32) : 1;
  const height = Number.isFinite(bounds.height) ? Math.max(1, bounds.height - 32) : 1;
  return Math.min(8, width / size.width, height / size.height);
}
