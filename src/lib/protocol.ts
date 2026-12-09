const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function clampScalePermille(scalePermille: number): number {
  const rawScale = Math.trunc(Number.isFinite(scalePermille) ? scalePermille : 1000);
  return Math.min(3000, Math.max(500, rawScale));
}

export function buildPdfTileUrl(
  bookId: string,
  pageIndex: number,
  scalePermille: number,
): string {
  const safePage = Math.max(0, Math.trunc(Number.isFinite(pageIndex) ? pageIndex : 0));
  const clampedScale = clampScalePermille(scalePermille);
  return `https://ashpdf.localhost/render/${encodeURIComponent(bookId)}/${safePage}?scale=${clampedScale}`;
}

export function buildSvgMediaUrl(sha256: string, scalePermille = 1000): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new Error(`Invalid SVG sha256 digest: ${sha256}`);
  }
  const clampedScale = clampScalePermille(scalePermille);
  return `https://ashmedia.localhost/svg/${sha256}?scale=${clampedScale}`;
}
