import android.app.UiAutomation;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;

// Một kết nối UiAutomation cho cả năm mẫu. Không xuất nhãn hay XML.
public final class AxHold {
    private static final String QA = "app.anesthesiastudyhub.rs.w4qa";
    private int nodes, webViews, descendants, nav, library, qaBooks;

    private void count(AccessibilityNodeInfo n, boolean inWebView) {
        if (n == null || !QA.contentEquals(String.valueOf(n.getPackageName()))) return;
        if (++nodes > 4096) throw new IllegalStateException("AX tree limit");
        if (inWebView) descendants++;
        String cls = String.valueOf(n.getClassName());
        boolean web = cls.endsWith(".WebView");
        if (web) webViews++;
        if (n.isVisibleToUser()) {
            CharSequence text = n.getText();
            String label = String.valueOf(text == null || text.length() == 0
                    ? n.getContentDescription() : text).trim();
            if (cls.endsWith(".Button")) {
                boolean shelf = label.equals("Thư viện") || label.equals("Thư viện PDF");
                if (shelf) library++;
                if (shelf || label.equals("Hôm nay") || label.equals("Tổng quan") || label.equals("Cài đặt")) nav++;
            }
            if (label.startsWith("Mở sách Giáo trình") && label.contains("QA synthetic")) qaBooks++;
        }
        for (int i = 0; i < n.getChildCount(); i++) count(n.getChild(i), inWebView || web);
    }

    public static void main(String[] args) throws Exception {
        Class<?> type = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = type.getConstructor().newInstance();
        type.getMethod("connect").invoke(wrapper);
        try {
            type.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(wrapper, false);
            UiAutomation ui = (UiAutomation) type.getMethod("getUiAutomation").invoke(wrapper);
            long start = SystemClock.uptimeMillis();
            for (int i = 1; i <= 5; i++) {
                SystemClock.sleep(Math.max(0, start + i * 1000 - SystemClock.uptimeMillis()));
                QaForeground.require(QA);
                if (!ui.clearCache()) throw new IllegalStateException("AX clearCache");
                AccessibilityNodeInfo root = ui.getRootInActiveWindow();
                if (root == null || !QA.equals(String.valueOf(root.getPackageName()))) QaForeground.fail();
                AxHold s = new AxHold();
                s.count(root, false);
                System.out.println("ASH_AX " + (SystemClock.uptimeMillis() - start) + " "
                        + root.getWindowId() + " " + s.nodes + " "
                        + s.webViews + " " + s.descendants + " " + s.nav + " "
                        + s.library + " " + s.qaBooks);
            }
        } finally {
            type.getMethod("disconnect").invoke(wrapper);
        }
    }
}
