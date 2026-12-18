package app.anesthesiastudyhub.rs

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.ViewGroup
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
import java.lang.ref.WeakReference
import java.util.Collections
import java.util.WeakHashMap

class MainActivity : TauriActivity() {
  private companion object {
    const val TAG = "AshLifecycle"
    const val REMOVE_IPC_ON_DESTROY = true
    // Chỉ dùng trên luồng UI. Không giữ sống Activity trong lúc chờ mở lại.
    val retiredWebViews = Collections.newSetFromMap(WeakHashMap<WebView, Boolean>())
    var createdBefore = false

    private fun destroyWhenIdle(webView: WebView) {
      val pending = WeakReference(webView)
      Looper.myQueue().addIdleHandler {
        // Nếu đã mở lại, đường thay thế đã nhận trách nhiệm dọn view này.
        pending.get()?.let { old ->
          if (retiredWebViews.remove(old)) destroyRetiredWebView(old, "idle")
        }
        false
      }
    }

    private fun destroyRetiredWebView(old: WebView, phase: String) {
      val viewHash = System.identityHashCode(old)
      try {
        (old.parent as? ViewGroup)?.removeView(old)
        if (old.parent != null || old.isAttachedToWindow) {
          retiredWebViews.add(old)
          Log.i(TAG, "destroyWebView webView=$viewHash skip=attached phase=$phase")
          return
        }
        old.destroy()
        Log.i(TAG, "destroyWebView webView=$viewHash ok phase=$phase")
      } catch (e: Exception) {
        Log.i(TAG, "destroyWebView webView=$viewHash error=${e.javaClass.simpleName} phase=$phase")
      }
    }
  }

  private val ipcWebViews = mutableSetOf<WebView>()
  private var loggedNavigation = false

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    Log.i(TAG, "onWebViewCreate activity=$id webView=${System.identityHashCode(webView)}")
    if (isDestroyed) {
      retireWebView(webView, creating = true)
      return
    }
    destroyRetiredWebViews(webView)
    ipcWebViews.add(webView)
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

  override fun onWebViewHistoryChanged(webView: WebView) {
    // AppPlugin có thể gọi canGoBack() khi nhận lịch sử đến muộn.
    if (isDestroyed || webView !in ipcWebViews) return
    super.onWebViewHistoryChanged(webView)
    if (!loggedNavigation) {
      loggedNavigation = true
      Log.i(TAG, "firstNavigation activity=$id webView=${System.identityHashCode(webView)} " +
        "attached=${webView.isAttachedToWindow} js=${webView.settings.javaScriptEnabled}")
    }
  }

  override fun onDestroy() {
    Log.i(TAG, "onDestroy activity=$id isChangingConfigurations=$isChangingConfigurations " +
      "webView=${ipcWebViews.lastOrNull()?.let { System.identityHashCode(it) }} count=${ipcWebViews.size}")
    try {
      super.onDestroy()
    } finally {
      ipcWebViews.forEach { retireWebView(it) }
      ipcWebViews.clear()
    }
  }

  private fun retireWebView(webView: WebView, creating: Boolean = false) {
    if (!REMOVE_IPC_ON_DESTROY || !retiredWebViews.add(webView)) return
    // CreateWebView đến muộn vẫn gắn Ipc sau khi onWebViewCreate trả về.
    if (creating) {
      Handler(Looper.getMainLooper()).post { releaseRetiredWebView(webView) }
    } else {
      releaseRetiredWebView(webView)
    }
  }

  private fun releaseRetiredWebView(webView: WebView) {
    val viewHash = System.identityHashCode(webView)
    var supported: Boolean? = null
    try {
      supported = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
      if (supported) {
        WebViewCompat.removeWebMessageListener(webView, "ipc")
      } else {
        webView.removeJavascriptInterface("ipc")
      }
      Log.i(TAG, "removeIpc webView=$viewHash webMessageListener=$supported ok")
    } catch (e: Exception) {
      Log.i(TAG, "removeIpc webView=$viewHash webMessageListener=$supported error=${e.javaClass.simpleName}")
    }
    // Wry đã gửi OnDestroy vào MainPipe trong super.onDestroy(). Để luồng UI
    // xử lý pipe và các lệnh eval đã xếp hàng trước khi hủy view cũ. Khi
    // xoay màn hình Wry còn giữ proxy cho tới khi tạo xong view thay thế.
    if (!isChangingConfigurations) destroyWhenIdle(webView)
  }

  private fun destroyRetiredWebViews(current: WebView) {
    if (retiredWebViews.isEmpty()) return
    // Dự phòng cho đổi cấu hình, tạo muộn hoặc mở lại trước khi hàng đợi rảnh.
    // Wry thay proxy sau hook này. Chỉ lấy các view đã nghỉ trước lần mở này.
    val retired = retiredWebViews.filter { it !== current }
    retiredWebViews.clear()
    Handler(Looper.getMainLooper()).post {
      retired.forEach { destroyRetiredWebView(it, "replacement") }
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
