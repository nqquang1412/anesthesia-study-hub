import { afterEach, describe, expect, it, vi } from 'vitest';
import { viewportWidth } from './layout';

function stubViewport(realWidth: number, roundedInnerWidth = Math.round(realWidth)) {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(roundedInnerWidth);
  vi.stubGlobal('matchMedia', (query: string) => {
    const m = /\(width\s*<\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    return { matches: m ? realWidth < Number(m[1]) : false } as MediaQueryList;
  });
}

describe('viewportWidth', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { realWidth: 599.5, rounded: 600, expected: 599.5, breakpoint: 600, below: true },
    { realWidth: 600, rounded: 600, expected: 600, breakpoint: 600, below: false },
    { realWidth: 767.5, rounded: 768, expected: 767.5, breakpoint: 768, below: true },
    { realWidth: 767.98, rounded: 768, expected: 767.5, breakpoint: 768, below: true },
    { realWidth: 768, rounded: 768, expected: 768, breakpoint: 768, below: false },
    { realWidth: 1023.5, rounded: 1024, expected: 1023.5, breakpoint: 1024, below: true },
    { realWidth: 1024, rounded: 1024, expected: 1024, breakpoint: 1024, below: false },
  ])('khớp bề rộng CSS thực $realWidth px (innerWidth=$rounded) với mốc $breakpoint px', ({ realWidth, rounded, expected, breakpoint, below }) => {
    stubViewport(realWidth, rounded);
    const width = viewportWidth();
    expect(width).toBe(expected);
    expect(width < breakpoint).toBe(below);
  });

  it('trả về window.innerWidth khi thiếu matchMedia', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1024);
    vi.stubGlobal('matchMedia', undefined);
    expect(viewportWidth()).toBe(1024);
  });
});
