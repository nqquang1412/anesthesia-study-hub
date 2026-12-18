import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Chạy ngay trên AVD vì focus có thể đổi sau khi host gọi app_process.
final class QaForeground {
    private static final String BASE = "app.anesthesiastudyhub.rs";
    private static final Pattern COMPONENT = Pattern.compile("\\bu(\\d+)\\s+([\\w.]+/[\\w.$]+)(?=[\\s}])");

    static void require(String pkg) {
        if (!pkg.equals(BASE) && !pkg.equals(BASE + ".w4qa")) fail();
        String focused = null, activity = null;
        try {
            Process dump = new ProcessBuilder("/system/bin/dumpsys", "window", "displays").start();
            try (BufferedReader in = new BufferedReader(new InputStreamReader(
                    dump.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = in.readLine()) != null;) {
                    line = line.trim();
                    boolean window = line.startsWith("mCurrentFocus=");
                    if (!window && !line.startsWith("mFocusedApp=")) continue;
                    Matcher m = COMPONENT.matcher(line);
                    if (!m.find() || !(m.group(2).equals(pkg + "/" + BASE + ".MainActivity") ||
                            (pkg.equals(BASE) && m.group(2).equals(pkg + "/.MainActivity")))) fail();
                    if (window) {
                        if (focused != null) fail();
                        focused = m.group(1);
                    } else {
                        if (activity != null) fail();
                        activity = m.group(1);
                    }
                }
            }
            if (dump.waitFor() != 0 || focused == null || !focused.equals(activity)) fail();
        } catch (Exception e) {
            fail();
        }
    }

    static void fail() {
        System.err.println("ASH_FOREGROUND_ERROR");
        throw new IllegalStateException("ASH_FOREGROUND_ERROR");
    }
}
