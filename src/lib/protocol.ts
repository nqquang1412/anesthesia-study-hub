const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface PdfQuadTile {
  row: 0 | 1;
  col: 0 | 1;
}

function clampScalePermille(scalePermille: number): number {
  const rawScale = Math.trunc(Number.isFinite(scalePermille) ? scalePermille : 1000);
  return Math.min(3000, Math.max(500, rawScale));
}

export function buildPdfCoverUrl(bookId: string): string {
  return `https://ashpdf.localhost/cover/${encodeURIComponent(bookId)}`;
}

export function buildPdfTileUrl(
  bookId: string,
  pageIndex: number,
  scalePermille: number,
  tile?: PdfQuadTile,
): string {
  const safePage = Math.max(0, Math.trunc(Number.isFinite(pageIndex) ? pageIndex : 0));
  const clampedScale = clampScalePermille(scalePermille);
  const baseUrl = `https://ashpdf.localhost/render/${encodeURIComponent(bookId)}/${safePage}?scale=${clampedScale}`;
  if (tile !== undefined) {
    if ((tile.row !== 0 && tile.row !== 1) || (tile.col !== 0 && tile.col !== 1)) {
      throw new Error(
        `Invalid PDF quad tile coordinates: row=${String(tile.row)}, col=${String(tile.col)}`,
      );
    }
    return `${baseUrl}&tile=${tile.row}_${tile.col}`;
  }
  return baseUrl;
}

export function buildSvgMediaUrl(sha256: string, scalePermille = 1000): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new Error(`Invalid SVG sha256 digest: ${sha256}`);
  }
  const clampedScale = clampScalePermille(scalePermille);
  return `https://ashmedia.localhost/svg/${sha256}?scale=${clampedScale}`;
}

export function buildFlashcardMediaUrl(sha256: string): string {
  if (!SHA256_HEX_RE.test(sha256)) {
    throw new Error(`Invalid flashcard media sha256 digest: ${sha256}`);
  }
  return `https://ashmedia.localhost/flashcard/${sha256}`;
}
