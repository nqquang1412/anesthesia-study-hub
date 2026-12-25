/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import mainActivitySource from '../../src-tauri/gen/android/app/src/main/java/app/anesthesiastudyhub/rs/MainActivity.kt?raw';
import pdfTouchBridgeSource from '../../src-tauri/gen/android/app/src/main/java/app/anesthesiastudyhub/rs/PdfTouchBridge.kt?raw';
import appTsxSource from '../App.tsx?raw';

describe('Hợp đồng vòng đời MainActivity / WebView Android (#124)', () => {
  it('tách và hủy WebView cũ trước super.onDestroy() cả khi đổi cấu hình, đồng thời ghi nhận thế hệ hủy cho bộ làm mới trợ năng', () => {
    const onDestroyIdx = mainActivitySource.indexOf('override fun onDestroy()');
    expect(onDestroyIdx).toBeGreaterThan(-1);
    const end = mainActivitySource.slice(onDestroyIdx);

    const orderedMarkers = [
      'closing = true',
      'currentWebView = null',
      'requests.detach(this, isChangingConfigurations)',
      'setOnApplyWindowInsetsListener(webView, null)',
      'removeOnLayoutChangeListener(',
      'removeJavascriptInterface("__ashTouch")',
      'removeWebMessageListener(',
      'removeJavascriptInterface("ipc")',
      'stopLoading()',
      'removeView(',
      'isAttachedToWindow',
      '.destroy()',
      'onWebViewDestroyed(',
      'finally',
      'super.onDestroy()',
    ];

    let last = -1;
    for (const marker of orderedMarkers) {
      const idx = end.indexOf(marker);
      expect(idx, `Thiếu hoặc sai thứ tự marker: ${marker}`).toBeGreaterThan(last);
      last = idx;
    }

    expect(end.match(/\.destroy\(\)/g)?.length).toBe(1);
    expect(end).not.toMatch(/loadUrl|loadData|javaScriptEnabled|IdleHandler/);
    expect(end).not.toMatch(/if\s*\([^)]*isChangingConfigurations/);
  });

  it('chặn toàn bộ callback muộn vào WebView đã đóng và kết nối useAndroidAxReset', () => {
    for (const sig of ['fun publishIme()', 'fun handleOnBackPressed()', 'fun onWebViewHistoryChanged(']) {
      expect(mainActivitySource).toContain(sig);
      const body = mainActivitySource.slice(mainActivitySource.indexOf(sig)).split('{')[1]?.trim() ?? '';
      expect(body).toMatch(/^if \((?:closing \|\| )?currentWebView !== webView\) return/);
    }
    expect(mainActivitySource).toMatch(/handled ->\s*if \(!closing && currentWebView === webView/);
    expect(mainActivitySource).toContain('__ashRefreshAndroidAx');

    const swipe = pdfTouchBridgeSource.slice(
      pdfTouchBridgeSource.indexOf('fun swipeThreshold()'),
      pdfTouchBridgeSource.indexOf('fun onTouchDown()'),
    );
    expect(swipe).not.toContain('webView.post');
    expect(swipe).toMatch(
      /mainHandler\.post\s*\{\s*if \(!isCurrent\(\)\) return@post\s*webView\.performHapticFeedback/,
    );

    expect(appTsxSource).toContain('useAndroidAxReset(');
  });
});
