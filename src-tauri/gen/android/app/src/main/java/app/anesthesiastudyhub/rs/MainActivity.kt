package app.anesthesiastudyhub.rs

import android.content.res.Configuration
import android.os.Bundle
import android.view.ActionMode
import android.view.MotionEvent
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
import app.anesthesiastudyhub.bridge.SystemBarHost
import app.anesthesiastudyhub.bridge.applySystemBarTone
import app.anesthesiastudyhub.bridge.normalizeDisplayTheme
import app.anesthesiastudyhub.bridge.syncApplicationNightMode
import app.anesthesiastudyhub.bridge.systemBarBackgroundColor
import app.tauri.plugin.PluginManager

class MainActivity : TauriActivity(), SystemBarHost {
  private lateinit var requests: ActivityRequests
  private var surfaceTone: String? = null
  private var refreshInsets: (() -> Unit)? = null
  private var currentWebView: WebView? = null
  private var touchBridge: PdfTouchBridge? = null
  private var barRequest = 0

  private companion object {
    var createdBefore = false
  }

  private fun cachedDisplayTheme(): String =
    normalizeDisplayTheme(getSharedPreferences("ash-display", MODE_PRIVATE).getString("theme", "dark"))

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    currentWebView = webView
    touchBridge = PdfTouchBridge(webView).also { webView.addJavascriptInterface(it, "__ashTouch") }
    val initialTone = surfaceTone ?: cachedDisplayTheme()
    webView.setBackgroundColor(systemBarBackgroundColor(initialTone))
    // Insets và đáy WebView phải cùng hệ tọa độ cửa sổ. IME đã bao gồm thanh
    // điều hướng, không cộng thêm systemBars hay trừ lại phần đã resize.
    val location = IntArray(2)
    var previous: String? = null
    fun publishIme() {
      val insets = ViewCompat.getRootWindowInsets(webView) ?: return
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val open = insets.isVisible(WindowInsetsCompat.Type.ime()) && keyboard > bars.bottom
      webView.getLocationInWindow(location)
      val height = webView.height
      val top = (bars.top - location[1]).coerceIn(0, height)
      // Chỉ gửi phần thanh điều hướng thực sự phủ lên WebView.
      val gapBelow = webView.rootView.height - (location[1] + height)
      val bottom = (bars.bottom - gapBelow).coerceIn(0, height)
      val inset = if (open) (keyboard - gapBelow).coerceIn(0, height) else 0
      // Giữ cả trạng thái mở khi inset = 0 để web vẫn ghim nút sau adjustResize.
      val state = "{open:$open,inset:$inset,height:$height,top:$top,bottom:$bottom}"
      if (state == previous) return
      previous = state
      webView.evaluateJavascript(
        "window.__ashIme=$state;window.dispatchEvent(new Event('ash-ime'))", null
      )
    }
    // Lượt insets đầu có thể đến khi WebView còn ở trang trắng.
    refreshInsets = {
      previous = null
      publishIme()
    }
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      view.post { publishIme() }
      ViewCompat.onApplyWindowInsets(view, insets)
    }
    webView.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> publishIme() }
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

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) touchBridge?.onTouchDown()
    return super.dispatchTouchEvent(event)
  }

  // Trang PDF đã có thanh chọn chữ của app, menu nổi của WebView sẽ là menu thứ hai.
  override fun onWindowStartingActionMode(callback: ActionMode.Callback, type: Int): ActionMode? =
    touchBridge?.quietActionMode(callback, type) ?: super.onWindowStartingActionMode(callback, type)

  override fun updateSystemBars(theme: String, surfaceTone: String?) {
    syncApplicationNightMode(theme)
    if (this.surfaceTone == null) refreshInsets?.invoke()
    val request = ++barRequest
    fun apply(tone: String) {
      if (request != barRequest || isDestroyed || isFinishing) return
      this.surfaceTone = tone
      applySystemBarTone(tone)
      currentWebView?.setBackgroundColor(systemBarBackgroundColor(tone))
    }
    val view = currentWebView
    if (surfaceTone != null || view == null) {
      apply(surfaceTone ?: theme)
      return
    }
    // IPC Rust cũ chỉ chuyển theme. Đọc đúng bề mặt của tài liệu hiện hành
    // kể cả khi lệnh đổi theme toàn ứng dụng đến sau lệnh mở lớp phủ.
    view.evaluateJavascript("document.documentElement.dataset.surfaceTone") { value ->
      apply(when (value) {
        "\"light\"" -> "light"
        "\"dark\"" -> "dark"
        else -> theme
      })
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      refreshInsets?.invoke()
      applySystemBarTone(surfaceTone ?: cachedDisplayTheme())
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applySystemBarTone(surfaceTone ?: cachedDisplayTheme())
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val initialTheme = cachedDisplayTheme()
    syncApplicationNightMode(initialTheme)
    applySystemBarTone(initialTheme)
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
    currentWebView = null
    touchBridge = null
    refreshInsets = null
    requests.detach(this, isChangingConfigurations)
    super.onDestroy()
  }
}
