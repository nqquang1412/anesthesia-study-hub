import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Chạy ngay trên AVD vì focus có thể đổi sau khi host gọi app_process.
final class QaForeground {
    private static final String BASE = "app.anesthesiastudyhub.rs";
    private static final Pattern COMPONENT = Pattern.compile("\\bu(\\d+)\\s+([\\w.]+/[\\w.$]+)(?=[\\s}])");
    private static final Pattern SIZE = Pattern.compile("\\bcur=([1-9]\\d*)x([1-9]\\d*)\\b");
    private static final Pattern TASK = Pattern.compile("\\bt(\\d+)\\b");
    private static final Pattern VISIBLE = Pattern.compile("\\bvisible(?:Requested)?=true\\b");
    private static final Pattern TASK_ID = Pattern.compile("#(\\d+)\\b");
    private static final Pattern HEADER = Pattern.compile("^Window #\\d+ (Window\\{[^}]+\\}):");
    private static final Pattern FRAME = Pattern.compile("^Frames:.*\\sframe=(\\S+)");
    private static final Pattern MULTI = Pattern.compile("(?i)\\brootPinnedTask=|\\bm?(?:inMultiWindowMode|inPictureInPictureMode|isInPipMode)=true\\b");
    private static final Pattern WINDOW_MODE = Pattern.compile("(?i)\\bm?windowingMode=(?:multi-window|split-screen|pinned|freeform|pip|[2-6])\\b");

    static void require(String pkg) {
        if (!pkg.equals(BASE) && !pkg.equals(BASE + ".w4qa")) fail();
        List<String> lines = new ArrayList<>();
        try {
            Process dump = new ProcessBuilder("/system/bin/dumpsys", "window", "-a").start();
            try (BufferedReader in = new BufferedReader(new InputStreamReader(
                    dump.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = in.readLine()) != null;) {
                    lines.add(line.trim());
                }
            }
            if (dump.waitFor() != 0) fail();
        } catch (Exception e) {
            fail();
        }
        check(pkg, lines);
    }

    // Cùng điều kiện với android-foreground.mjs, kể cả giữa chạm và Back.
    static void check(String pkg, List<String> lines) {
        String focused = null, activity = null, window = null, task = null, bounds = null;
        for (String line : lines) {
            if (MULTI.matcher(line).find()) fail();
            Matcher size = SIZE.matcher(line);
            while (size.find()) {
                if (bounds != null) fail();
                bounds = "[0,0][" + size.group(1) + "," + size.group(2) + "]";
            }
            boolean focus = line.startsWith("mCurrentFocus=");
            if (!focus && !line.startsWith("mFocusedApp=")) continue;
            Matcher m = COMPONENT.matcher(line);
            if (!m.find() || !(m.group(2).equals(pkg + "/" + BASE + ".MainActivity") ||
                    (pkg.equals(BASE) && m.group(2).equals(pkg + "/.MainActivity")))) fail();
            if (focus) {
                if (focused != null) fail();
                focused = m.group(1);
                window = line.substring("mCurrentFocus=".length());
            } else {
                Matcher id = TASK.matcher(line);
                if (activity != null || !id.find()) fail();
                activity = m.group(1);
                task = id.group(1);
            }
        }
        if (focused == null || !focused.equals(activity) || bounds == null) fail();
        boolean visible = false, current = false, display = false, frame = false;
        for (String line : lines) {
            if (line.contains("Task{") && VISIBLE.matcher(line).find()) {
                Matcher id = TASK_ID.matcher(line);
                if (!id.find() || !id.group(1).equals(task) || !line.matches(".*\\bmode=fullscreen\\b.*")) fail();
                if (line.matches(".*\\bvisible=true\\b.*")) visible = true;
            }
            Matcher header = HEADER.matcher(line);
            if (header.find()) current = header.group(1).equals(window);
            if (!current) continue;
            if (WINDOW_MODE.matcher(line).find()) fail();
            if (line.startsWith("mDisplayId=")) {
                if (!line.matches("mDisplayId=0\\b.*")) fail();
                display = true;
            }
            Matcher rect = FRAME.matcher(line);
            if (rect.find()) {
                if (frame || !bounds.equals(rect.group(1))) fail();
                frame = true;
            }
        }
        if (!visible || !display || !frame) fail();
    }

    static void fail() {
        System.err.println("ASH_FOREGROUND_ERROR");
        throw new IllegalStateException("ASH_FOREGROUND_ERROR");
    }
}
