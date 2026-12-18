package app.anesthesiastudyhub.rs

import android.os.Bundle
import android.util.Log
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.anesthesiastudyhub.bridge.AshGoogleAuthPlugin
import app.anesthesiastudyhub.bridge.AshKeySealerPlugin
import app.anesthesiastudyhub.bridge.AshMediaCapturePlugin
import app.anesthesiastudyhub.bridge.AshSafStoragePlugin
import app.tauri.plugin.PluginManager

class MainActivity : TauriActivity() {
  private companion object {
    const val REMOVE_IPC_ON_DESTROY = true
    var createdBefore = false
  }

  private var ipcWebView: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    ipcWebView = webView
    // Với edge-to-edge, visualViewport có thể giữ nguyên khi bàn phím che WebView.
    // Giới hạn theo mép trên IME để không trừ chiều cao hai lần khi hệ thống đã resize.
    var previousBottom = 0
    val location = IntArray(2)
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      view.getLocationInWindow(location)
      val bottom = if (keyboard > 0) view.rootView.height - location[1] - keyboard else 0
      if (bottom != previousBottom) {
        previousBottom = bottom
        webView.evaluateJavascript(
          if (bottom > 0)
            "document.documentElement?.style.setProperty('--ime-limit', ($bottom / window.devicePixelRatio) + 'px')"
          else
            "document.documentElement?.style.removeProperty('--ime-limit')",
          null
        )
      }
      ViewCompat.onApplyWindowInsets(view, insets)
    }
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        // Let the same dialog cancel handler serve Android Back and Escape.
        webView.evaluateJavascript(
          """(() => {
            // Hộp xác nhận nằm ở body. Bên trong sheet PDF có thể có trình sửa ảnh.
            let dialog = document.querySelector('dialog.ash-confirm[open]') ||
              document.activeElement?.closest('dialog[open]') ||
              document.querySelector('dialog[open]');
            while (dialog?.querySelector('dialog[open]')) {
              dialog = dialog.querySelector('dialog[open]');
            }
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

  override fun onDestroy() {
    val webView = ipcWebView
    ipcWebView = null
    // Để Wry gửi OnDestroy và Tauri thông báo cho plugin trước khi tháo IPC.
    super.onDestroy()
    if (!REMOVE_IPC_ON_DESTROY || isChangingConfigurations || webView == null) return

    // onDestroy chạy trên UI thread. Tháo đúng loại cầu nối mà Ipc.kt đã đăng ký.
    try {
      if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
        WebViewCompat.removeWebMessageListener(webView, "ipc")
      } else {
        webView.removeJavascriptInterface("ipc")
      }
    } catch (e: Exception) {
      Log.w("MainActivity", "Không thể tháo IPC của WebView (${e.javaClass.simpleName})")
    }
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
    // Rust đăng ký lần đầu. PluginManager sống theo tiến trình, còn cả lớp
    // Plugin của Tauri 2.13 giữ Activity truyền vào constructor của từng plugin.
    if (createdBefore) {
      PluginManager.load(null, "ash-saf-storage", AshSafStoragePlugin(this), "{}")
      PluginManager.load(null, "ash-key-sealer", AshKeySealerPlugin(this), "{}")
      PluginManager.load(null, "ash-media-capture", AshMediaCapturePlugin(this), "{}")
      PluginManager.load(null, "ash-google-auth", AshGoogleAuthPlugin(this), "{}")
      // Plugin lõi của Tauri 2.13 ("app", "path") cũng giữ Activity (và WebView) đầu tiên.
      PluginManager.load(null, "app", app.tauri.AppPlugin(this), "{}")
      PluginManager.load(null, "path", app.tauri.PathPlugin(this), "{}")
    }
    createdBefore = true
  }
}
