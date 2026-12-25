package app.anesthesiastudyhub.rs

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.ActionMode
import android.view.HapticFeedbackConstants
import android.view.Menu
import android.view.MenuInflater
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.PopupMenu

/** `window.__ashTouch`: trang web chỉ bật/tắt vùng chọn chữ PDF và báo thẻ vừa qua ngưỡng chấm. */
class PdfTouchBridge(private val webView: WebView, private val isCurrent: () -> Boolean) {
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var pdfSelection = false
  private var quietMode: QuietActionMode? = null

  // Gọi từ luồng JavaBridge, chỉ ghi cờ nên không cần chuyển luồng.
  @JavascriptInterface
  fun setPdfSelection(active: Boolean) {
    pdfSelection = active
  }

  /** Theo cài đặt rung của hệ thống, không cần quyền VIBRATE. */
  @JavascriptInterface
  fun swipeThreshold() {
    mainHandler.post {
      if (!isCurrent()) return@post
      webView.performHapticFeedback(
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
        } else {
          HapticFeedbackConstants.CONTEXT_CLICK
        }
      )
    }
  }

  /**
   * Trang hiện hành phải bật lại cờ, nên cờ cũ không sống qua lần tải lại. Khi chữ còn được chọn thì
   * giữ nguyên: WebView nuốt lần chạm quanh tay nắm, trang không có dịp xác nhận.
   */
  fun onTouchDown() {
    if (quietMode?.finished != false) pdfSelection = false
  }

  /** Null khi menu hệ thống vẫn cần hiện: ô nhập, chữ ngoài trang PDF hoặc đang dùng TalkBack. */
  fun quietActionMode(callback: ActionMode.Callback, type: Int): ActionMode? {
    if (!isCurrent() || !pdfSelection || type != ActionMode.TYPE_FLOATING) return null
    val accessibility = webView.context.getSystemService(AccessibilityManager::class.java)
    if (accessibility?.isTouchExplorationEnabled == true) return null
    return QuietActionMode(webView, callback).also { quietMode = it }
  }
}

/** Không vẽ thanh công cụ. Nếu không nhận được ActionMode, WebView bỏ luôn vùng chọn và tay nắm. */
private class QuietActionMode(
  anchor: View,
  private val callback: Callback,
) : ActionMode() {
  private val emptyMenu = PopupMenu(anchor.context, anchor).menu
  private val inflater = MenuInflater(anchor.context)
  var finished = false
    private set

  init {
    type = TYPE_FLOATING
  }

  override fun finish() {
    if (finished) return
    finished = true
    callback.onDestroyActionMode(this)
  }

  override fun getMenu(): Menu = emptyMenu
  override fun getMenuInflater(): MenuInflater = inflater
  override fun invalidate() = Unit
  override fun getTitle(): CharSequence? = null
  override fun setTitle(title: CharSequence?) = Unit
  override fun setTitle(resId: Int) = Unit
  override fun getSubtitle(): CharSequence? = null
  override fun setSubtitle(subtitle: CharSequence?) = Unit
  override fun setSubtitle(resId: Int) = Unit
  override fun getCustomView(): View? = null
  override fun setCustomView(view: View?) = Unit
}
