package app.anesthesiastudyhub.rs

import android.os.Build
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
class PdfTouchBridge(private val webView: WebView) {
  @Volatile private var pdfSelection = false

  // Gọi từ luồng JavaBridge, chỉ ghi cờ nên không cần chuyển luồng.
  @JavascriptInterface
  fun setPdfSelection(active: Boolean) {
    pdfSelection = active
  }

  /** Theo cài đặt rung của hệ thống, không cần quyền VIBRATE. */
  @JavascriptInterface
  fun swipeThreshold() {
    webView.post {
      webView.performHapticFeedback(
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
        } else {
          HapticFeedbackConstants.CONTEXT_CLICK
        }
      )
    }
  }

  /** Mỗi lần chạm phải được trang hiện hành xác nhận lại, nên cờ cũ không sống qua lần tải lại. */
  fun onTouchDown() {
    pdfSelection = false
  }

  /** Null khi menu hệ thống vẫn cần hiện: ô nhập, chữ ngoài trang PDF hoặc đang dùng TalkBack. */
  fun quietActionMode(callback: ActionMode.Callback, type: Int): ActionMode? {
    if (!pdfSelection || type != ActionMode.TYPE_FLOATING) return null
    val accessibility = webView.context.getSystemService(AccessibilityManager::class.java)
    if (accessibility?.isTouchExplorationEnabled == true) return null
    return QuietActionMode(webView, callback)
  }
}

/** Không vẽ thanh công cụ. Nếu không nhận được ActionMode, WebView bỏ luôn vùng chọn và tay nắm. */
private class QuietActionMode(
  anchor: View,
  private val callback: Callback,
) : ActionMode() {
  private val emptyMenu = PopupMenu(anchor.context, anchor).menu
  private val inflater = MenuInflater(anchor.context)
  private var finished = false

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
