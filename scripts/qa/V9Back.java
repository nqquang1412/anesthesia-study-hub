import android.app.UiAutomation;
import android.graphics.Bitmap;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

// Cùng đồng hồ đơn điệu trên AVD cho cả hai lần gửi và ảnh nằm giữa.
public final class V9Back implements Runnable {
    private final UiAutomation ui;
    private final String pkg, op, label;
    private Bitmap frame;
    private long capture, captured, observed;
    private int hits = -1;

    private V9Back(UiAutomation ui, String pkg, String op, String label) {
        this.ui = ui;
        this.pkg = pkg;
        this.op = op;
        this.label = label;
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
                if (!pkg.equals(String.valueOf(n.getPackageName()))) throw new IllegalStateException("Wrong window");
                return n;
            }
            if (beforeTap) SystemClock.sleep(100);
        }
        throw new IllegalStateException("Missing window");
    }

    // Chỉ trả về số nút khớp, không xuất văn bản hay cây UI.
    private static int count(AccessibilityNodeInfo n, String label, boolean button) {
        if (n == null) return 0;
        CharSequence text = n.getText();
        String value = String.valueOf(text == null || text.length() == 0 ? n.getContentDescription() : text).trim();
        int hits = n.isVisibleToUser() && label.equals(value)
                && (!button || "android.widget.Button".equals(String.valueOf(n.getClassName()))) ? 1 : 0;
        for (int i = 0; i < n.getChildCount(); i++) hits += count(n.getChild(i), label, button);
        return hits;
    }

    public void run() {
        try {
            capture = now();
            frame = ui.takeScreenshot();
            captured = now();
            if (!op.equals("theme")) hits = count(root(false), label, op.equals("highlight"));
            observed = now();
        } catch (RuntimeException unavailable) {
            // Không dùng mẫu dở dang, vẫn gửi Back và ghi thời gian thực.
            observed = 0;
        }
    }

    public static void main(String[] args) throws Exception {
        String pkg = args[0], path = args[3];
        int x = Integer.parseInt(args[1]), y = Integer.parseInt(args[2]);
        String label = new String(Base64.decode(args[5], Base64.URL_SAFE), StandardCharsets.UTF_8);
        Class<?> type = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = type.getConstructor().newInstance();
        type.getMethod("connect").invoke(wrapper);
        try {
            type.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(wrapper, false);
            UiAutomation ui = (UiAutomation) type.getMethod("getUiAutomation").invoke(wrapper);
            V9Back sample = new V9Back(ui, pkg, args[4], label);
            Thread worker = new Thread(sample, "ash-v9-frame");
            worker.setDaemon(true);
            sample.root(true);
            long down = SystemClock.uptimeMillis(), start = now();
            touch(ui, down, MotionEvent.ACTION_DOWN, x, y);
            touch(ui, down, MotionEvent.ACTION_UP, x, y);
            SystemClock.sleep(Math.max(0, 300 - (now() - start) / 1000000));
            worker.start();
            long budget = 440 - (now() - start) / 1000000;
            if (budget > 0) worker.join(budget);
            // isAlive() == false bảo đảm đã thấy toàn bộ kết quả trước khi gửi phím.
            boolean ready = !worker.isAlive() && sample.observed > 0 && sample.frame != null;
            long key = SystemClock.uptimeMillis(), sent = now();
            back(ui, key, KeyEvent.ACTION_DOWN);
            back(ui, key, KeyEvent.ACTION_UP);
            long done = now();
            String times = ready ? sample.capture + " " + sample.captured + " " + sample.observed : "0 0 0";
            System.out.println("ASH_V9 " + start + " " + times + " " + sent + " " + done
                    + " " + (ready ? sample.hits : -1));
            // Giữ nguyên bitmap đã chụp trước Back. Nén và truyền sau khi nhả phím.
            if (ready) {
                try (FileOutputStream out = new FileOutputStream(path)) {
                    if (!sample.frame.compress(Bitmap.CompressFormat.PNG, 100, out)) throw new IllegalStateException("PNG");
                } finally { sample.frame.recycle(); }
            }
        } finally { type.getMethod("disconnect").invoke(wrapper); }
    }
}
