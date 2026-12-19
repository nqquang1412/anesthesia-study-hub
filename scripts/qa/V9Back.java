import android.app.UiAutomation;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.nio.charset.StandardCharsets;

// Cùng đồng hồ đơn điệu trên AVD cho chạm, đọc AX và gửi Back.
public final class V9Back implements Runnable {
    private final UiAutomation ui;
    private final String pkg, op, label;
    private final int expected;
    private long deadline;
    // Chỉ công bố mẫu đã đọc xong. Luồng gửi Back không chờ một lần đọc AX bị treo.
    private volatile long[] last = {0, 0, -1, 0};
    private volatile boolean unsafe;

    private V9Back(UiAutomation ui, String pkg, String op, String label, int expected) {
        this.ui = ui;
        this.pkg = pkg;
        this.op = op;
        this.label = label;
        this.expected = expected;
    }

    private static long now() { return SystemClock.elapsedRealtimeNanos(); }

    private static void touch(UiAutomation ui, long down, int action, int x, int y) {
        MotionEvent e = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            if (!ui.injectInputEvent(e, true)) throw new IllegalStateException("Tap failed");
        } finally { e.recycle(); }
    }

    private static void back(UiAutomation ui, long down, int action) {
        KeyEvent e = new KeyEvent(down, SystemClock.uptimeMillis(), action, KeyEvent.KEYCODE_BACK,
                0, 0, -1, 0, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD);
        if (!ui.injectInputEvent(e, true)) throw new IllegalStateException("Back failed");
    }

    private AccessibilityNodeInfo root(boolean beforeTap) {
        // Khi mới kết nối, cửa sổ có thể chưa được công bố. Chỉ đợi ở bước chuẩn bị.
        for (int i = 0; i < (beforeTap ? 10 : 1); i++) {
            if (!ui.clearCache()) throw new IllegalStateException("AX cache");
            AccessibilityNodeInfo n = ui.getRootInActiveWindow();
            if (n != null) {
                if (!pkg.equals(String.valueOf(n.getPackageName()))) QaForeground.fail();
                return n;
            }
            if (beforeTap) SystemClock.sleep(100);
        }
        throw new IllegalStateException("Missing window");
    }

    // Chỉ trả về số nút khớp, không xuất văn bản hay cây UI.
    private int count(AccessibilityNodeInfo n, String target, String cls) {
        if (n == null || !pkg.equals(String.valueOf(n.getPackageName()))) return 0;
        CharSequence text = n.getText();
        String value = String.valueOf(text == null || text.length() == 0 ? n.getContentDescription() : text).trim();
        int hits = n.isVisibleToUser() && target.equals(value)
                && cls.equals(String.valueOf(n.getClassName())) ? 1 : 0;
        for (int i = 0; i < n.getChildCount(); i++) hits += count(n.getChild(i), target, cls);
        return hits;
    }

    public void run() {
        boolean done = op.equals("fsrs") && label.equals("Đã ôn xong các thẻ đến hạn");
        String cls = op.equals("highlight") ? "android.widget.Button"
                : op.equals("fsrs") && !done ? "android.view.View" : "android.widget.TextView";
        for (int attempt = 1; now() < deadline; attempt++) {
            long probe = now();
            try {
                QaForeground.require(pkg);
                if (now() >= deadline) return;
                AccessibilityNodeInfo tree = root(false);
                int hits = count(tree, label, cls);
                if (done && hits == expected && count(tree, "Ôn tập (0)", "android.widget.ToggleButton") != 1) hits = 0;
                long observed = now();
                if (observed > deadline) return;
                last = new long[]{probe, observed, hits, attempt};
                if (hits == expected) return;
            } catch (RuntimeException unavailable) {
                if ("ASH_FOREGROUND_ERROR".equals(unavailable.getMessage())) {
                    unsafe = true;
                    return;
                }
                // WebView có thể vừa thay cây. Không dùng mẫu dở dang.
            }
            SystemClock.sleep(12);
        }
    }

    // Epoch cùng hệ với logcat -v epoch. Không tính thời gian khởi động app_process.
    private static long[] sendBack(UiAutomation ui, String pkg) {
        QaForeground.require(pkg);
        long key = SystemClock.uptimeMillis(), epoch = System.currentTimeMillis(), sent = now();
        back(ui, key, KeyEvent.ACTION_DOWN);
        QaForeground.require(pkg);
        back(ui, key, KeyEvent.ACTION_UP);
        long done = now();
        System.out.println("ASH_V9_BACK " + epoch + " " + sent + " " + done);
        return new long[]{sent, done};
    }

    public static void main(String[] args) throws Exception {
        String pkg = args[0];
        if (args.length != 1 && args.length != 3 && args.length != 6) throw new IllegalArgumentException();
        Class<?> type = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = type.getConstructor().newInstance();
        type.getMethod("connect").invoke(wrapper);
        try {
            type.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(wrapper, false);
            UiAutomation ui = (UiAutomation) type.getMethod("getUiAutomation").invoke(wrapper);
            if (args.length == 1) {
                sendBack(ui, pkg);
                return;
            }
            int x = Integer.parseInt(args[1]), y = Integer.parseInt(args[2]);
            boolean fast = args.length == 6;
            String label = fast ? new String(Base64.decode(args[4], Base64.URL_SAFE), StandardCharsets.UTF_8) : "";
            V9Back sample = new V9Back(ui, pkg, fast ? args[3] : "theme", label, fast ? Integer.parseInt(args[5]) : 1);
            Thread worker = new Thread(sample, "ash-v9-ax");
            worker.setDaemon(true);
            QaForeground.require(pkg);
            sample.root(true);
            QaForeground.require(pkg);
            long down = SystemClock.uptimeMillis(), epoch = System.currentTimeMillis(), start = now();
            touch(ui, down, MotionEvent.ACTION_DOWN, x, y);
            QaForeground.require(pkg);
            touch(ui, down, MotionEvent.ACTION_UP, x, y);
            if (!fast) {
                System.out.println("ASH_V9_TAP " + epoch + " " + start);
                return;
            }
            sample.deadline = start + 440000000L;
            worker.start();
            long budget = (sample.deadline - now()) / 1000000;
            if (budget > 0) worker.join(budget);
            long[] signal = sample.last;
            if (sample.unsafe) QaForeground.fail();
            long[] key = sendBack(ui, pkg);
            System.out.println("ASH_V9_TAP " + epoch + " " + start);
            System.out.println("ASH_V9_AX " + start + " " + signal[0] + " " + signal[1] + " "
                    + key[0] + " " + key[1] + " " + signal[2] + " " + signal[3]);
        } finally { type.getMethod("disconnect").invoke(wrapper); }
    }
}
