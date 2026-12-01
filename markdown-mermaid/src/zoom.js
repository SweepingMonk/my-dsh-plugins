/** Pure geometry shared by the actual dialog and unit tests. */
export function clampZoom(value) {
  return Number.isNaN(value) ? 1 : Math.max(0.1, Math.min(8, value));
}

export function fitZoom(size, bounds) {
  if (!size || !Number.isFinite(size.width) || !Number.isFinite(size.height)
    || size.width <= 0 || size.height <= 0) return 1;
  const width = Number.isFinite(bounds.width) ? Math.max(1, bounds.width - 32) : 1;
  const height = Number.isFinite(bounds.height) ? Math.max(1, bounds.height - 32) : 1;
  return Math.min(8, width / size.width, height / size.height);
}
