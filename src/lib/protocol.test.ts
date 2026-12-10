import { describe, expect, it } from 'vitest';
import {
  buildFlashcardMediaUrl,
  buildPdfCoverUrl,
  buildPdfTileUrl,
  buildSvgMediaUrl,
} from './protocol';

describe('buildPdfCoverUrl', () => {
  it('builds_https_ashpdf_localhost_cover_url', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(buildPdfCoverUrl(id)).toBe(`https://ashpdf.localhost/cover/${id}`);
  });
});

describe('buildPdfTileUrl', () => {
  it('builds_https_ashpdf_localhost_url_with_clamped_scale', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(buildPdfTileUrl(id, 4, 1500)).toBe(`https://ashpdf.localhost/render/${id}/4?scale=1500`);
    expect(buildPdfTileUrl(id, 0, 9999)).toBe(`https://ashpdf.localhost/render/${id}/0?scale=3000`);
    expect(buildPdfTileUrl(id, -3, 100)).toBe(`https://ashpdf.localhost/render/${id}/0?scale=500`);
  });

  it('builds_quad_tile_ashpdf_url_and_clamps_scale', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(buildPdfTileUrl(id, 4, 2000, { row: 1, col: 0 })).toBe(
      `https://ashpdf.localhost/render/${id}/4?scale=2000&tile=1_0`,
    );
    expect(buildPdfTileUrl(id, 0, 9999, { row: 0, col: 1 })).toBe(
      `https://ashpdf.localhost/render/${id}/0?scale=3000&tile=0_1`,
    );
    expect(() =>
      buildPdfTileUrl(id, 0, 2000, { row: 2 as 0 | 1, col: 0 }),
    ).toThrow();
    expect(() =>
      buildPdfTileUrl(id, 0, 2000, { row: 0, col: -1 as 0 | 1 }),
    ).toThrow();
  });
});

describe('buildSvgMediaUrl', () => {
  it('builds_https_ashmedia_localhost_svg_url_and_rejects_bad_sha256', () => {
    const sha = 'a'.repeat(64);
    expect(buildSvgMediaUrl(sha)).toBe(`https://ashmedia.localhost/svg/${sha}?scale=1000`);
    expect(buildSvgMediaUrl(sha, 1500)).toBe(`https://ashmedia.localhost/svg/${sha}?scale=1500`);
    expect(buildSvgMediaUrl(sha, 9999)).toBe(`https://ashmedia.localhost/svg/${sha}?scale=3000`);
    expect(buildSvgMediaUrl(sha, 100)).toBe(`https://ashmedia.localhost/svg/${sha}?scale=500`);
    expect(buildSvgMediaUrl(sha, Number.NaN)).toBe(`https://ashmedia.localhost/svg/${sha}?scale=1000`);

    expect(() => buildSvgMediaUrl('')).toThrow();
    expect(() => buildSvgMediaUrl('not-a-sha256')).toThrow();
    expect(() => buildSvgMediaUrl('A'.repeat(64))).toThrow();
    expect(() => buildSvgMediaUrl(`${'a'.repeat(63)}g`)).toThrow();
    expect(() => buildSvgMediaUrl(`../${'a'.repeat(61)}`)).toThrow();
  });
});

describe('buildFlashcardMediaUrl', () => {
  it('builds_https_ashmedia_localhost_flashcard_url_and_rejects_bad_sha256', () => {
    const sha = 'b'.repeat(64);
    expect(buildFlashcardMediaUrl(sha)).toBe(`https://ashmedia.localhost/flashcard/${sha}`);

    expect(() => buildFlashcardMediaUrl('')).toThrow();
    expect(() => buildFlashcardMediaUrl('not-a-sha256')).toThrow();
    expect(() => buildFlashcardMediaUrl('B'.repeat(64))).toThrow();
    expect(() => buildFlashcardMediaUrl(`${'b'.repeat(63)}z`)).toThrow();
    expect(() => buildFlashcardMediaUrl(`../${'b'.repeat(61)}`)).toThrow();
  });
});
