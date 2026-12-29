import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.PrintStream;
import java.lang.reflect.Method;

// Đọc cây Accessibility của gói QA qua UiAutomation kèm thuộc tính container-title (API 35+ / WebView 159).
public final class AxDump {
    private static final String QA = "app.anesthesiastudyhub.rs.w4qa";
    private static final int MAX_NODES = 4096;
    private static final Method GET_CONTAINER_TITLE = findNoArgMethod("getContainerTitle");
    private static final Method GET_PANE_TITLE = findNoArgMethod("getPaneTitle");
    private static final Method GET_HINT_TEXT = findNoArgMethod("getHintText");

    private final String pkg;
    private final int screenW;
    private final int screenH;
    private final StringBuilder xml = new StringBuilder(16384);
    private int count;

    private AxDump(String pkg, int screenW, int screenH) {
        this.pkg = pkg;
        this.screenW = screenW;
        this.screenH = screenH;
    }

    private static Method findNoArgMethod(String name) {
        try {
            return AccessibilityNodeInfo.class.getMethod(name);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static String invokeText(Method m, AccessibilityNodeInfo n) {
        if (m == null) return "";
        try {
            Object v = m.invoke(n);
            return v == null ? "" : String.valueOf(v);
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static String str(CharSequence cs) {
        return cs == null ? "" : cs.toString();
    }

    private static void appendAttr(StringBuilder sb, String name, String value) {
        sb.append(' ').append(name).append("=\"");
        if (value != null) {
            for (int i = 0; i < value.length(); i++) {
                char c = value.charAt(i);
                if (c < 0x20 || c == 0x7F) {
                    sb.append(' ');
                } else if (c == '&') {
                    sb.append("&amp;");
                } else if (c == '<') {
                    sb.append("&lt;");
                } else if (c == '>') {
                    sb.append("&gt;");
                } else if (c == '"') {
                    sb.append("&quot;");
                } else if (c == '\'') {
                    sb.append("&apos;");
                } else {
                    sb.append(c);
                }
            }
        }
        sb.append('"');
    }

    private String boundsOf(AccessibilityNodeInfo n) {
        if (!n.isVisibleToUser()) return "[0,0][0,0]";
        Rect r = new Rect();
        n.getBoundsInScreen(r);
        int l = Math.max(0, r.left);
        int t = Math.max(0, r.top);
        int ri = Math.min(screenW, r.right);
        int b = Math.min(screenH, r.bottom);
        if (ri <= l || b <= t) return "[0,0][0,0]";
        return "[" + l + "," + t + "][" + ri + "," + b + "]";
    }

    private void dumpNode(AccessibilityNodeInfo n, int index) {
        if (n == null || !pkg.equals(String.valueOf(n.getPackageName()))) return;
        if (++count > MAX_NODES) throw new IllegalStateException("AX tree limit");
        xml.append("<node");
        appendAttr(xml, "index", Integer.toString(index));
        appendAttr(xml, "text", str(n.getText()));
        appendAttr(xml, "resource-id", str(n.getViewIdResourceName()));
        appendAttr(xml, "class", str(n.getClassName()));
        appendAttr(xml, "package", str(n.getPackageName()));
        appendAttr(xml, "content-desc", str(n.getContentDescription()));
        appendAttr(xml, "container-title", invokeText(GET_CONTAINER_TITLE, n));
        appendAttr(xml, "pane-title", invokeText(GET_PANE_TITLE, n));
        appendAttr(xml, "hint-text", invokeText(GET_HINT_TEXT, n));
        appendAttr(xml, "checkable", Boolean.toString(n.isCheckable()));
        appendAttr(xml, "checked", Boolean.toString(n.isChecked()));
        appendAttr(xml, "clickable", Boolean.toString(n.isClickable()));
        appendAttr(xml, "enabled", Boolean.toString(n.isEnabled()));
        appendAttr(xml, "focusable", Boolean.toString(n.isFocusable()));
        appendAttr(xml, "focused", Boolean.toString(n.isFocused()));
        appendAttr(xml, "scrollable", Boolean.toString(n.isScrollable()));
        appendAttr(xml, "selected", Boolean.toString(n.isSelected()));
        appendAttr(xml, "bounds", boundsOf(n));
        int children = n.getChildCount();
        if (children <= 0) {
            xml.append("/>");
            return;
        }
        xml.append('>');
        for (int i = 0; i < children; i++) {
            AccessibilityNodeInfo child = n.getChild(i);
            if (child != null) {
                try {
                    dumpNode(child, i);
                } finally {
                    child.recycle();
                }
            }
        }
        xml.append("</node>");
    }

    private static AccessibilityNodeInfo waitRoot(UiAutomation ui, String pkg) {
        for (int i = 0; i < 10; i++) {
            if (!ui.clearCache()) throw new IllegalStateException("AX clearCache");
            AccessibilityNodeInfo root = ui.getRootInActiveWindow();
            if (root != null) {
                if (!pkg.equals(String.valueOf(root.getPackageName()))) {
                    root.recycle();
                    QaForeground.fail();
                }
                return root;
            }
            SystemClock.sleep(100);
        }
        QaForeground.fail();
        return null;
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 1 || !QA.equals(args[0])) QaForeground.fail();
        String pkg = args[0];
        Class<?> type = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = type.getConstructor().newInstance();
        type.getMethod("connect").invoke(wrapper);
        try {
            type.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(wrapper, false);
            UiAutomation ui = (UiAutomation) type.getMethod("getUiAutomation").invoke(wrapper);
            QaForeground.require(pkg);
            AccessibilityNodeInfo root = waitRoot(ui, pkg);
            try {
                Rect screen = new Rect();
                root.getBoundsInScreen(screen);
                int w = Math.max(0, screen.right);
                int h = Math.max(0, screen.bottom);
                AxDump d = new AxDump(pkg, w, h);
                d.xml.append("<?xml version='1.0' encoding='UTF-8'?><hierarchy rotation=\"0\">");
                d.dumpNode(root, 0);
                d.xml.append("</hierarchy>");
                QaForeground.require(pkg);
                PrintStream out = new PrintStream(System.out, true, "UTF-8");
                out.println(d.xml.toString());
            } finally {
                root.recycle();
            }
        } finally {
            type.getMethod("disconnect").invoke(wrapper);
        }
    }
}
