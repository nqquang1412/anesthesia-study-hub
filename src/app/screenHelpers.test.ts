import { expect, it } from 'vitest';
import * as layout from '../lib/layout';
import * as readingFont from '../lib/readingFont';
import * as screenPause from '../lib/screenPause';
import * as appLayout from './layout';
import * as appReadingFont from './readingFont';
import * as appScreenPause from './screenPause';

it('đường dẫn cũ và mới dùng chung các hàm và hằng số màn hình', () => {
  expect(appLayout.useLargeTextZoom).toBe(layout.useLargeTextZoom);
  expect(appLayout.viewportWidth).toBe(layout.viewportWidth);
  expect(appReadingFont.readingFontChoice).toBe(readingFont.readingFontChoice);
  expect(appReadingFont.READING_FONT).toBe(readingFont.READING_FONT);
  expect(appScreenPause.screenPause).toBe(screenPause.screenPause);
  expect(appScreenPause.useScreenChange).toBe(screenPause.useScreenChange);
});
