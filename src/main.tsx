import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { exportLegacyPrefs } from './lib/uiPrefs';
import './styles/tokens.css';

if (isTauri() && getCurrentWebview().label === 'legacy-prefs') {
  // Không nạp App hay khởi tạo phiên học, kể cả khi URL xuất bị lỗi.
  if (new URLSearchParams(window.location.search).get('ashLegacyPrefsExport') === '1') {
    void exportLegacyPrefs();
  }
} else {
  void import('./App').then(({ App }) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  });
}
