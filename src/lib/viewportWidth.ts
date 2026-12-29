export function viewportWidth() {
  const w = window.innerWidth;
  if (typeof window.matchMedia === 'function' && window.matchMedia(`(width < ${w}px)`)?.matches) {
    return w - 0.5;
  }
  return w;
}
