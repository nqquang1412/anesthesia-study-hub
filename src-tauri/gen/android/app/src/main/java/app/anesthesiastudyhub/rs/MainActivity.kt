package app.anesthesiastudyhub.rs

import android.content.res.Configuration
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ActionMode
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.anesthesiastudyhub.bridge.ActivityRequests
import app.anesthesiastudyhub.bridge.AshGoogleAuthPlugin
import app.anesthesiastudyhub.bridge.AshKeySealerPlugin
import app.anesthesiastudyhub.bridge.AshMediaCapturePlugin
import app.anesthesiastudyhub.bridge.AshSafStoragePlugin
import app.anesthesiastudyhub.bridge.CameraTempFiles
import app.anesthesiastudyhub.bridge.PendingSafNoticeStore
import app.anesthesiastudyhub.bridge.SafPickerHost
import app.anesthesiastudyhub.bridge.SafPickerKind
import app.anesthesiastudyhub.bridge.SafPickerTracker
import app.anesthesiastudyhub.bridge.StagedMediaTempFiles
import app.anesthesiastudyhub.bridge.SystemBarHost
import app.anesthesiastudyhub.bridge.WebViewAxResetCoordinator
import app.anesthesiastudyhub.bridge.applySystemBarTone
import app.anesthesiastudyhub.bridge.normalizeDisplayTheme
import app.anesthesiastudyhub.bridge.syncApplicationNightMode
import app.anesthesiastudyhub.bridge.systemBarBackgroundColor
import app.tauri.plugin.PluginManager

class MainActivity : TauriActivity(), SystemBarHost, SafPickerHost {
  private class ManagedWebView(
    val webView: WebView,
    var onLayout: View.OnLayoutChangeListener? = null,
    var backCallback: OnBackPressedCallback? = null,
    var hasTouchBridge: Boolean = false,
    var destroyed: Boolean = false,
  )

  private lateinit var requests: ActivityRequests
  private val safPickerTracker = SafPickerTracker()
  private var surfaceTone: String? = null
  private var refreshInsets: (() -> Unit)? = null
  private var currentWebView: WebView? = null
  private val managedWebViews = ArrayList<ManagedWebView>()
  private var closing = false
  private var touchBridge: PdfTouchBridge? = null
  private var activeBackCallback: OnBackPressedCallback? = null
  private var axResetSession: WebViewAxResetCoordinator.Session? = null
  private var axStateListener: AccessibilityManager.AccessibilityStateChangeListener? = null
  private var barRequest = 0

  private companion object {
    private const val KEY_SAF_PENDING_REQUEST = "ash.saf.pendingRequestKey"
    private const val KEY_SAF_PENDING_KIND = "ash.saf.pendingKind"
    var createdBefore = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private val axResetCoordinator = WebViewAxResetCoordinator(
      post = { mainHandler.post(it) },
      postDelayed = { delayMs, task -> mainHandler.postDelayed(task, delayMs) },
      cancel = { mainHandler.removeCallbacks(it) },
      nowMs = { SystemClock.uptimeMillis() },
    )
  }

  private fun cachedDisplayTheme(): String =
    normalizeDisplayTheme(getSharedPreferences("ash-display", MODE_PRIVATE).getString("theme", "dark"))

  private fun trackWebView(webView: WebView): ManagedWebView =
    managedWebViews.firstOrNull { it.webView === webView }
      ?: ManagedWebView(webView).also { managedWebViews.add(it) }

  private fun teardownAndDestroyManaged(entry: ManagedWebView) {
    if (entry.destroyed) return
    val webView = entry.webView
    entry.backCallback?.remove()
    entry.backCallback = null
    ViewCompat.setOnApplyWindowInsetsListener(webView, null)
    entry.onLayout?.let { webView.removeOnLayoutChangeListener(it) }
    entry.onLayout = null
    if (entry.hasTouchBridge) {
      webView.removeJavascriptInterface("__ashTouch")
      entry.hasTouchBridge = false
    }
    if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      WebViewCompat.removeWebMessageListener(webView, "ipc")
    } else {
      webView.removeJavascriptInterface("ipc")
    }
    webView.stopLoading()
    (webView.parent as? ViewGroup)?.removeView(webView)
    if (webView.parent != null || webView.isAttachedToWindow) {
      Log.e("AshLifecycle", "destroyWebView không thể tách khỏi cửa sổ")
      return
    }
    entry.destroyed = true
    webView.destroy()
    axResetCoordinator.onWebViewDestroyed()
  }

  private fun scheduleDeferredTeardown(entry: ManagedWebView) {
    // Wry còn gắn client, Ipc, setContentView và xếp loadUrlMainThread (webView.post) ngay sau onWebViewCreate.
    // Hai nhịp trên mainHandler đảm bảo chạy sau cả khối đồng bộ của wry lẫn hàng đợi attach của View.
    mainHandler.post {
      mainHandler.post {
        teardownAndDestroyManaged(entry)
        managedWebViews.remove(entry)
      }
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    val entry = trackWebView(webView)
    if (closing || isDestroyed) {
      Log.w("AshLifecycle", "onWebViewCreate sau khi Activity đã đóng; xếp lịch hủy an toàn")
      scheduleDeferredTeardown(entry)
      return
    }

    val displacedView = currentWebView?.takeIf { it !== webView }
    activeBackCallback?.remove()
    activeBackCallback = null
    axStateListener?.let {
      getSystemService(AccessibilityManager::class.java)?.removeAccessibilityStateChangeListener(it)
    }
    axStateListener = null
    axResetSession?.detach()
    axResetSession = null
    touchBridge = null
    refreshInsets = null

    if (displacedView != null) {
      val displacedEntry = managedWebViews.firstOrNull { it.webView === displacedView }
      if (displacedEntry != null) {
        displacedEntry.backCallback?.remove()
        displacedEntry.backCallback = null
        displacedEntry.onLayout?.let { displacedView.removeOnLayoutChangeListener(it) }
        displacedEntry.onLayout = null
        ViewCompat.setOnApplyWindowInsetsListener(displacedView, null)
        Log.w("AshLifecycle", "onWebViewCreate lần tiếp theo trên cùng Activity; xếp lịch hủy WebView cũ")
        scheduleDeferredTeardown(displacedEntry)
      }
    }

    currentWebView = webView
    touchBridge = PdfTouchBridge(webView) { !closing && currentWebView === webView }
      .also {
        webView.addJavascriptInterface(it, "__ashTouch")
        entry.hasTouchBridge = true
      }
    val initialTone = surfaceTone ?: cachedDisplayTheme()
    webView.setBackgroundColor(systemBarBackgroundColor(initialTone))
    // Insets và đáy WebView phải cùng hệ tọa độ cửa sổ. IME đã bao gồm thanh
    // điều hướng, không cộng thêm systemBars hay trừ lại phần đã resize.
    val location = IntArray(2)
    var previous: String? = null
    fun publishIme() {
      if (closing || currentWebView !== webView) return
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
    val onLayout = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> publishIme() }
    entry.onLayout = onLayout
    webView.addOnLayoutChangeListener(onLayout)
    val backCb = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        if (closing || currentWebView !== webView) return
        // Back đầu tiên chỉ ẩn IME, kể cả khi WebView chưa nhận insets mới.
        if (ViewCompat.getRootWindowInsets(webView)?.isVisible(WindowInsetsCompat.Type.ime()) == true) {
          WindowCompat.getInsetsController(window, webView).hide(WindowInsetsCompat.Type.ime())
          return
        }
        webView.evaluateJavascript("window.__ashHandleBack?.()") { handled ->
          if (!closing && currentWebView === webView && handled == "false" && !isFinishing && !isDestroyed) {
            isEnabled = false
            try {
              onBackPressedDispatcher.onBackPressed()
            } finally {
              isEnabled = true
            }
          }
        }
      }
    }
    entry.backCallback = backCb
    activeBackCallback = backCb
    onBackPressedDispatcher.addCallback(this, backCb)

    val accessibilityManager = getSystemService(AccessibilityManager::class.java)
    val session = axResetCoordinator.attachWebView(
      isAccessibilityEnabled = {
        !closing && !isFinishing && !isDestroyed && currentWebView === webView &&
          accessibilityManager?.isEnabled == true
      },
      hasNodeProvider = {
        !closing && !isFinishing && !isDestroyed && currentWebView === webView &&
          webView.accessibilityNodeProvider != null
      },
      evaluateRefresh = { generation, callback ->
        if (closing || isFinishing || isDestroyed || currentWebView !== webView) {
          return@attachWebView
        }
        webView.evaluateJavascript("window.__ashRefreshAndroidAx?.($generation)") { value ->
          if (!closing && !isFinishing && !isDestroyed && currentWebView === webView) {
            callback(value)
          }
        }
      },
      initiallyStarted = !closing && lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED),
      onRefreshed = { stats ->
        Log.i(
          "AshLifecycle",
          "axReset gen=${stats.generation} providerMs=${stats.providerReadyMs} refreshMs=${stats.refreshScheduledMs} providerPolls=${stats.providerPolls} evals=${stats.evalAttempts}",
        )
      },
      onSlowWait = { gen, phase, elapsedMs ->
        Log.w("AshLifecycle", "axReset slowWait gen=$gen phase=$phase elapsedMs=$elapsedMs")
      },
    )
    axResetSession = session
    val listener = AccessibilityManager.AccessibilityStateChangeListener { enabled ->
      if (!closing && currentWebView === webView) {
        session.onAccessibilityStateChanged(enabled)
      }
    }
    axStateListener = listener
    accessibilityManager?.addAccessibilityStateChangeListener(listener)
    session.onAccessibilityStateChanged(accessibilityManager?.isEnabled == true)
  }

  override fun onWebViewHistoryChanged(webView: WebView) {
    if (closing || currentWebView !== webView) return
    super.onWebViewHistoryChanged(webView)
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) touchBridge?.onTouchDown()
    return super.dispatchTouchEvent(event)
  }

  // Trang PDF đã có thanh chọn chữ của app, menu nổi của WebView sẽ là menu thứ hai.
  override fun onWindowStartingActionMode(callback: ActionMode.Callback, type: Int): ActionMode? =
    touchBridge?.quietActionMode(callback, type) ?: super.onWindowStartingActionMode(callback, type)

  override fun updateSystemBars(theme: String, surfaceTone: String?) {
    if (closing) return
    syncApplicationNightMode(theme)
    if (this.surfaceTone == null) refreshInsets?.invoke()
    val request = ++barRequest
    fun apply(tone: String) {
      if (closing || request != barRequest || isDestroyed || isFinishing) return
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
      if (closing || currentWebView !== view) return@evaluateJavascript
      apply(when (value) {
        "\"light\"" -> "light"
        "\"dark\"" -> "dark"
        else -> theme
      })
    }
  }

  private fun notifyWebViewSafNoticeIfPending() {
    if (closing || !PendingSafNoticeStore.hasPending()) return
    val view = currentWebView ?: return
    view.post {
      if (!closing && currentWebView === view && PendingSafNoticeStore.hasPending()) {
        view.evaluateJavascript(
          "window.dispatchEvent(new Event('ash-saf-notice-ready'))",
          null,
        )
      }
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      refreshInsets?.invoke()
      applySystemBarTone(surfaceTone ?: cachedDisplayTheme())
      notifyWebViewSafNoticeIfPending()
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    applySystemBarTone(surfaceTone ?: cachedDisplayTheme())
  }

  override fun onSafPickerStarted(requestKey: String, kind: SafPickerKind) {
    safPickerTracker.onStarted(requestKey, kind) { PendingSafNoticeStore.clear() }
  }

  override fun onSafPickerSettled(requestKey: String) {
    safPickerTracker.onSettled(requestKey)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    safPickerTracker.stateToSave()?.let { (key, kind) ->
      outState.putString(KEY_SAF_PENDING_REQUEST, key)
      outState.putString(KEY_SAF_PENDING_KIND, kind)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val initialTheme = cachedDisplayTheme()
    syncApplicationNightMode(initialTheme)
    applySystemBarTone(initialTheme)
    requests = ViewModelProvider(this)[ActivityRequests::class.java]
    requests.attach(this)
    if (savedInstanceState == null) {
      CameraTempFiles.cleanupStale(cacheDir)
    }
    StagedMediaTempFiles.cleanupStale(
      java.io.File(filesDir, "ash_data/tmp"),
      maxAgeMs = if (!createdBefore && savedInstanceState == null) 0L else StagedMediaTempFiles.DEFAULT_STALE_MAX_AGE_MS,
    )
    safPickerTracker.restore(
      requestKey = savedInstanceState?.getString(KEY_SAF_PENDING_REQUEST),
      kindWireId = savedInstanceState?.getString(KEY_SAF_PENDING_KIND),
      register = { key, onResultCode ->
        val launcher = activityResultRegistry.register(
          key,
          ActivityResultContracts.StartActivityForResult(),
        ) { result -> onResultCode(result.resultCode) }
        val unregister: () -> Unit = { launcher.unregister() }
        unregister
      },
      onRecoveredOk = { kind ->
        PendingSafNoticeStore.record(kind)
        notifyWebViewSafNoticeIfPending()
      },
      onRecoveredSettled = { kind, _ ->
        if (kind == SafPickerKind.FLASHCARD_IMAGE_CAPTURE) {
          CameraTempFiles.cleanupStale(cacheDir)
        }
      },
    )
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

  override fun onStart() {
    super.onStart()
    if (!closing) {
      axResetSession?.onHostStarted()
    }
  }

  override fun onStop() {
    axResetSession?.onHostStopped()
    super.onStop()
  }

  override fun onDestroy() {
    closing = true
    activeBackCallback?.remove()
    activeBackCallback = null
    axStateListener?.let {
      getSystemService(AccessibilityManager::class.java)?.removeAccessibilityStateChangeListener(it)
    }
    axStateListener = null
    axResetSession?.detach()
    axResetSession = null
    currentWebView = null
    touchBridge = null
    refreshInsets = null
    try {
      requests.detach(this, isChangingConfigurations)
      safPickerTracker.onDestroy()
      // Wry tạo WebView mới cả khi giữ lại cửa sổ Rust qua đổi cấu hình.
      val snapshot = ArrayList(managedWebViews)
      for (entry in snapshot) {
        teardownAndDestroyManaged(entry)
      }
      managedWebViews.removeAll { it.destroyed }
    } finally {
      super.onDestroy()
    }
  }
}
