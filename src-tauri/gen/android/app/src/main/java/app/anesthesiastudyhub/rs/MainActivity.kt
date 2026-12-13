package app.anesthesiastudyhub.rs

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.WindowCompat

class MainActivity : TauriActivity() {
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        // Let the same dialog cancel handler serve Android Back and Escape.
        webView.evaluateJavascript(
          """(() => {
            const dialog = document.querySelector('dialog.cmd-dialog[open]') ||
              document.querySelector('dialog.studio-dialog[open]');
            if (!dialog) return !window.dispatchEvent(new Event('resource-back', {cancelable: true}));
            if (dialog.dispatchEvent(new Event('cancel', {cancelable: true}))) {
              dialog.close();
            }
            return true;
          })()"""
        ) { handled ->
          if (handled != "true" && !isFinishing && !isDestroyed) {
            isEnabled = false
            try {
              onBackPressedDispatcher.onBackPressed()
            } finally {
              isEnabled = true
            }
          }
        }
      }
    })
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      val light = getSharedPreferences("ash-display", MODE_PRIVATE).getString("theme", "dark") == "light"
      val controller = WindowCompat.getInsetsController(window, window.decorView)
      controller.isAppearanceLightStatusBars = light
      controller.isAppearanceLightNavigationBars = light
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }
}
