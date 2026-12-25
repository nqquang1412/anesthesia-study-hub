import android.app.UiAutomation;
import android.os.Build;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Cùng đồng hồ đơn điệu trên Android cho chạm, AX, Back, thoát và force-stop.
public final class V9Back implements Runnable {
    private static final String QA = "app.anesthesiastudyhub.rs.w4qa";
    private final UiAutomation ui;
    private final String pkg, op, label;
    private final int expected;
    private final boolean strict;
    private static final int STRICT_AX_MS = 300;
    private long deadline;
    // Chỉ công bố mẫu đã đọc xong. Luồng gửi Back không chờ một lần đọc AX bị treo.
    private volatile long[] last = {0, 0, -1, 0};
    private volatile boolean unsafe;

    private V9Back(UiAutomation ui, String pkg, String op, String label, int expected, boolean strict) {
        this.ui = ui;
        this.pkg = pkg;
        this.op = op;
        this.label = label;
        this.expected = expected;
        this.strict = strict;
    }

    private static long now() { return SystemClock.elapsedRealtimeNanos(); }

    private static final Pattern RESUMED = Pattern.compile(
            "^topResumedActivity=.*?\\bu0\\s+([\\w.]+)/[\\w.$]+(?=[\\s}])");

    // Đọc cục bộ để không cộng độ trễ USB/app_process vào mốc thoát.
    // Không xuất tên gói khác, không coi null, lỗi đọc hoặc nhiều màn là thoát.
    private static String resumedOwner() {
        try {
            Process p = new ProcessBuilder("/system/bin/dumpsys", "-t", "1", "activity", "activities").start();
            String owner = null;
            int count = 0;
            try (BufferedReader in = new BufferedReader(new InputStreamReader(
                    p.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = in.readLine()) != null;) {
                    line = line.trim();
                    if (!line.startsWith("topResumedActivity=")) continue;
                    count++;
                    Matcher m = RESUMED.matcher(line);
                    if (m.find()) owner = m.group(1);
                }
            }
            if (p.waitFor() == 0 && count == 1) return owner;
        } catch (Exception unavailable) {
            // Mẫu thiếu không được dùng làm mốc.
        }
        return null;
    }

    // Luồng nền lấy mẫu trong khoảng nghỉ giữa hai Back, không kéo dài khoảng nghỉ.
    private static final int BACK_PAUSE_MS = 800;

    // Xác minh PID ngay tại thiết bị. Không chờ USB, đọc log hay ngắt UiAutomation
    // giữa lúc xác nhận rời foreground và lúc gửi lệnh dừng.
    private static void forceStop(String pkg, String expectedPid) {
        if (!QA.equals(pkg) || !expectedPid.matches("[1-9]\\d*")) QaForeground.fail();
        try {
            Process query = new ProcessBuilder("/system/bin/pidof", QA).redirectErrorStream(true).start();
            String pid;
            try (BufferedReader in = new BufferedReader(new InputStreamReader(
                    query.getInputStream(), StandardCharsets.UTF_8))) {
                pid = in.readLine();
            }
            int status = query.waitFor();
            if (status == 1 && pid == null) {
                System.out.println("ASH_V9_PID_GONE");
                return;
            }
            if (status != 0 || pid == null || !pid.matches("[1-9]\\d*")) {
                System.out.println("ASH_V9_PID_UNKNOWN");
                return;
            }
            if (!expectedPid.equals(pid)) {
                System.out.println("ASH_V9_PID_CHANGED");
                return;
            }
            ProcessBuilder stop = new ProcessBuilder("/system/bin/am", "force-stop", QA);
            long epoch = System.currentTimeMillis(), sent = now();
            int code = stop.start().waitFor();
            System.out.println("ASH_V9_FORCE_STOP " + epoch + " " + sent + " " + code);
        } catch (Exception unavailable) {
            System.out.println("ASH_V9_STOP_FAILED");
        }
    }

    private static void pollExit(String pkg, long sent, long done, String stopPid, boolean strict) {
        long deadline = done + BACK_PAUSE_MS * 1000000L;
        StringBuilder times = new StringBuilder();
        String previous = null;
        int samples = 0;
        while (now() < deadline) {
            long start = now();
            String owner = resumedOwner();
            long observed = now();
            if (observed > deadline) return;
            times.append(' ').append(observed);
            samples++;
            if (owner != null && !pkg.equals(owner) && !owner.equals("app.anesthesiastudyhub.rs")) {
                if (owner.equals(previous)) {
                    // Hai mốc cuối là lúc thấy gói khác và lúc xác nhận lại.
                    if (stopPid != null) forceStop(pkg, stopPid);
                    System.out.println("ASH_V9_POLL " + sent + " " + samples + times);
                    return;
                }
                previous = owner;
                if (strict) continue;
            } else {
                previous = null;
            }
            long wait = (strict ? 16000000L : 50000000L) - (observed - start);
            if (wait > 0) SystemClock.sleep((wait + 999999L) / 1000000L);
        }
    }

    private static void touch(UiAutomation ui, long down, int action, int x, int y) {
        MotionEvent e = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        e.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            if (!ui.injectInputEvent(e, true)) throw new IllegalStateException("Tap failed");
        } finally { e.recycle(); }
    }

    private static void back(UiAutomation ui, long down, int action, boolean sync) {
        KeyEvent e = new KeyEvent(down, SystemClock.uptimeMillis(), action, KeyEvent.KEYCODE_BACK,
                0, 0, -1, 0, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD);
        if (!ui.injectInputEvent(e, sync)) throw new IllegalStateException("Back failed");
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

    private boolean matches(AccessibilityNodeInfo n, String target, String cls) {
        if (!n.isVisibleToUser() || !pkg.equals(String.valueOf(n.getPackageName()))
                || !cls.equals(String.valueOf(n.getClassName()))) return false;
        CharSequence text = n.getText();
        String value = String.valueOf(text == null || text.length() == 0 ? n.getContentDescription() : text).trim();
        return target.equals(value);
    }

    private int countTree(AccessibilityNodeInfo n, String target, String cls) {
        if (n == null || !pkg.equals(String.valueOf(n.getPackageName()))) return 0;
        int hits = matches(n, target, cls) ? 1 : 0;
        for (int i = 0; i < n.getChildCount() && now() <= deadline; i++) {
            hits += countTree(n.getChild(i), target, cls);
        }
        return hits;
    }

    // Tìm theo nhãn trước, vẫn đối chiếu chính xác từng node. Một số WebView
    // không hỗ trợ tìm theo text nên cần duyệt cây khi truy vấn không có kết quả.
    private int count(AccessibilityNodeInfo tree, String target, String cls) {
        if (strict) {
            int hits = 0;
            for (AccessibilityNodeInfo n : tree.findAccessibilityNodeInfosByText(target)) {
                if (matches(n, target, cls)) hits++;
            }
            if (hits > 0) return hits;
        }
        return countTree(tree, target, cls);
    }

    public void run() {
        boolean done = op.equals("fsrs") && label.equals("Đã ôn xong các thẻ đến hạn");
        boolean legacyRemaining = op.equals("fsrs") && label.startsWith("Còn ");
        String cls = op.equals("highlight") ? "android.widget.Button"
                : legacyRemaining ? "android.view.View" : "android.widget.TextView";
        for (int attempt = 1; now() < deadline; attempt++) {
            long probe = now();
            try {
                // Trong lượt nghiêm chỉ đọc node của cửa sổ QA ở đây. Vẫn kiểm
                // toàn màn hình ngay trước mỗi lần gửi phím.
                if (!strict) QaForeground.require(pkg);
                if (now() >= deadline) return;
                AccessibilityNodeInfo tree = root(false);
                int hits = count(tree, label, cls);
                if (done && hits == expected
                        && count(tree, "Ôn tập (0)", "android.widget.ToggleButton") != 1
                        && count(tree, "Ôn tập (0)", "android.widget.RadioButton") != 1) hits = 0;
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
    private static long[] sendBack(UiAutomation ui, String pkg, boolean strict) {
        QaForeground.require(pkg);
        long key = SystemClock.uptimeMillis(), epoch = System.currentTimeMillis(), sent = now();
        // Lượt nghiêm chỉ đợi hệ thống nhận phím. Việc thoát phải được
        // chứng minh riêng bằng topResumedActivity sau phím cuối.
        back(ui, key, KeyEvent.ACTION_DOWN, !strict);
        if (!strict) QaForeground.require(pkg);
        back(ui, key, KeyEvent.ACTION_UP, !strict);
        long done = now();
        System.out.println("ASH_V9_BACK " + epoch + " " + sent + " " + done);
        return new long[]{sent, done};
    }

    // Chỉ vào đây sau khi AX đã xác nhận. Đo và dừng đồng bộ trong chính
    // app_process này trước khi ngắt UiAutomation hoặc trả quyền cho host.
    private void strictExit(String stopPid) {
        boolean nested = op.equals("highlight") ||
                (op.equals("fsrs") && !label.equals("Đã ôn xong các thẻ đến hạn"));
        int total = nested ? 3 : 2;
        for (int index = 1; index <= total; index++) {
            long[] key;
            try {
                key = sendBack(ui, pkg, true);
            } catch (IllegalStateException failure) {
                if (!"ASH_FOREGROUND_ERROR".equals(failure.getMessage())) throw failure;
                // Giữa hai Activity, Android có thể tạm báo null. Chỉ hạ lỗi
                // nếu đã xác định rõ gói khác, vẫn chặn cửa sổ QA mơ hồ.
                String owner = resumedOwner();
                for (int retry = 0; owner == null && retry < 3; retry++) {
                    SystemClock.sleep(30);
                    owner = resumedOwner();
                }
                if (owner == null || pkg.equals(owner) || owner.equals("app.anesthesiastudyhub.rs")) throw failure;
                System.out.println("ASH_V9_EARLY_EXIT " + index);
                return;
            }
            if (index == total) pollExit(pkg, key[0], key[1], stopPid, true);
        }
    }

    public static void main(String[] args) throws Exception {
        String pkg = args[0];
        if (args.length != 1 && args.length != 3 && args.length != 6) throw new IllegalArgumentException();
        Class<?> type = Class.forName("com.android.uiautomator.core.UiAutomationShellWrapper");
        Object wrapper = type.getConstructor().newInstance();
        type.getMethod("connect").invoke(wrapper);
        long[] key = null;
        try {
            type.getMethod("setCompressedLayoutHierarchy", boolean.class).invoke(wrapper, false);
            UiAutomation ui = (UiAutomation) type.getMethod("getUiAutomation").invoke(wrapper);
            if (args.length == 1) {
                key = sendBack(ui, pkg, false);
                return;
            }
            int x = Integer.parseInt(args[1]), y = Integer.parseInt(args[2]);
            boolean fast = args.length == 6;
            String label = fast ? new String(Base64.decode(args[4], Base64.URL_SAFE), StandardCharsets.UTF_8) : "";
            // Giao thức nhãn AX vẫn dùng một chuỗi Base64URL trong allowlist hiện có.
            boolean strict = label.startsWith("strict\n");
            String stopPid = null;
            if (strict) {
                if (!QA.equals(pkg)) QaForeground.fail();
                label = label.substring("strict\n".length());
                if (label.startsWith("force-stop ")) {
                    String[] fields = label.split("\n", 2);
                    if (fields.length != 2 || !fields[0].matches("force-stop [1-9]\\d*")) QaForeground.fail();
                    stopPid = fields[0].substring("force-stop ".length());
                    label = fields[1];
                }
            }
            V9Back sample = new V9Back(ui, pkg, fast ? args[3] : "theme", label,
                    fast ? Integer.parseInt(args[5]) : 1, strict);
            if (strict && (sample.expected < 1 || label.isEmpty() || !sample.op.matches("theme|highlight|fsrs"))) {
                throw new IllegalArgumentException();
            }
            Thread worker = new Thread(sample, "ash-v9-ax");
            worker.setDaemon(true);
            QaForeground.require(pkg);
            sample.root(true);
            QaForeground.require(pkg);
            long down = SystemClock.uptimeMillis(), epoch = System.currentTimeMillis(), start = now();
            touch(ui, down, MotionEvent.ACTION_DOWN, x, y);
            QaForeground.require(pkg);
            touch(ui, down, MotionEvent.ACTION_UP, x, y);
            long tapDone = now();
            System.out.println("ASH_V9_TAP " + epoch + " " + start);
            if (!fast) return;
            sample.deadline = start + (strict ? STRICT_AX_MS : 440) * 1000000L;
            worker.start();
            long budget = (sample.deadline - now() + 999999L) / 1000000L;
            if (budget > 0) worker.join(budget);
            long[] signal = sample.last;
            if (sample.unsafe) QaForeground.fail();
            if (strict) {
                System.out.println("ASH_V9_SIGNAL " + start + " " + tapDone + " " + signal[0] + " "
                        + signal[1] + " " + signal[2] + " " + signal[3]);
                if (signal[2] == sample.expected) sample.strictExit(stopPid);
                System.out.flush();
                return;
            }
            key = sendBack(ui, pkg, false);
            System.out.println("ASH_V9_AX " + start + " " + signal[0] + " " + signal[1] + " "
                    + key[0] + " " + key[1] + " " + signal[2] + " " + signal[3]);
        } finally {
            Thread reader = null;
            try {
                if (key != null && Build.VERSION.SDK_INT >= 36 && QA.equals(pkg)) {
                    long sent = key[0], done = key[1];
                    reader = new Thread(() -> pollExit(pkg, sent, done, null, false), "ash-v9-exit");
                    reader.setDaemon(true);
                    reader.start();
                }
            } finally { type.getMethod("disconnect").invoke(wrapper); }
            if (reader != null) {
                // Chừa biên để luồng đọc kịp in mẫu sát hạn, không đợi vô hạn khi dumpsys treo.
                SystemClock.sleep(BACK_PAUSE_MS);
                reader.join(100);
                System.out.flush();
                System.out.println("ASH_V9_WAIT " + key[0] + " " + BACK_PAUSE_MS);
            }
        }
    }
}
