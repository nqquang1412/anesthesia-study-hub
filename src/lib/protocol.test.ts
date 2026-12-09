import { describe, expect, it } from 'vitest';
import { buildPdfTileUrl } from './protocol';

describe('buildPdfTileUrl', () => {
  it('builds_https_ashpdf_localhost_url_with_clamped_scale', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(buildPdfTileUrl(id, 4, 1500)).toBe(`https://ashpdf.localhost/render/${id}/4?scale=1500`);
    expect(buildPdfTileUrl(id, 0, 9999)).toBe(`https://ashpdf.localhost/render/${id}/0?scale=3000`);
    expect(buildPdfTileUrl(id, -3, 100)).toBe(`https://ashpdf.localhost/render/${id}/0?scale=500`);
  });
});
