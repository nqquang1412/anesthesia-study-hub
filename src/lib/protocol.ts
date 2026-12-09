export function buildPdfTileUrl(
  bookId: string,
  pageIndex: number,
  scalePermille: number,
): string {
  const safePage = Math.max(0, Math.trunc(Number.isFinite(pageIndex) ? pageIndex : 0));
  const rawScale = Math.trunc(Number.isFinite(scalePermille) ? scalePermille : 1000);
  const clampedScale = Math.min(3000, Math.max(500, rawScale));
  return `https://ashpdf.localhost/render/${encodeURIComponent(bookId)}/${safePage}?scale=${clampedScale}`;
}
