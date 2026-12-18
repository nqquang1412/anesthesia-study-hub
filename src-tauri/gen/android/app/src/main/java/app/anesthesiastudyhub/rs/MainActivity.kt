package app.anesthesiastudyhub.rs

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.ViewModelProvider
import app.anesthesiastudyhub.bridge.ActivityRequests
import app.anesthesiastudyhub.bridge.AshGoogleAuthPlugin
import app.anesthesiastudyhub.bridge.AshKeySealerPlugin
import app.anesthesiastudyhub.bridge.AshMediaCapturePlugin
import app.anesthesiastudyhub.bridge.AshSafStoragePlugin
import app.tauri.plugin.PluginManager

class MainActivity : TauriActivity() {
  private lateinit var requests: ActivityRequests

  private companion object {
    var createdBefore = false
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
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
        // Back đầu tiên chỉ ẩn IME, kể cả khi WebView chưa nhận insets mới.
        if (ViewCompat.getRootWindowInsets(webView)?.isVisible(WindowInsetsCompat.Type.ime()) == true) {
          WindowCompat.getInsetsController(window, webView).hide(WindowInsetsCompat.Type.ime())
          return
        }
        webView.evaluateJavascript("window.__ashHandleBack?.()") { handled ->
          if (handled == "false" && !isFinishing && !isDestroyed) {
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
    requests = ViewModelProvider(this)[ActivityRequests::class.java]
    requests.attach(this)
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

  override fun onDestroy() {
    requests.detach(this, isChangingConfigurations)
    super.onDestroy()
  }
}
