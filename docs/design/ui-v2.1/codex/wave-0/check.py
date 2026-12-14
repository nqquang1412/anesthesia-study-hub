"""Đối chiếu bằng chứng Wave 0 tại chỗ. Không khởi chạy app hoặc mở kho dữ liệu."""
import hashlib
import json
import re
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if not __debug__:
    raise SystemExit("Cần chạy Python ở chế độ có assert")


def load(name):
    text = (ROOT / name).read_text(encoding="utf-8-sig")
    if name.endswith(".jsonl"):
        return [json.loads(line) for line in text.splitlines()]
    return json.loads(text)


def luma(rgb):
    def linear(n):
        v = int(n) / 255
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = map(linear, re.findall(r"\d+", rgb))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    low, high = sorted([luma(a), luma(b)])
    return (high + 0.05) / (low + 0.05)


def check_view(platform):
    themes = ["uniform", "hybrid", "light"]
    scales = [100, 150, 200]
    widths = [320, 360, 390, 412, 767, 768, 769, 1023, 1024, 1025, 1280, 1440]
    cards = load(platform + "-matrix.json")
    expected = set(product(widths, scales, themes, ["prompt", "ratings"]))
    for c in cards:
        expected.remove((c["width"], c["scale"], c["theme"], c["stage"]))
        w, h, body, main, *buttons = c["row"]
        # WebView2 ở DPI 125% làm tròn 769,6 và 1025,6 lên khi đọc innerWidth.
        actual = {769: 770, 1025: 1026} if platform == "windows" else {}
        assert (w, h) == (actual.get(c["width"], c["width"]), c["height"]), c
        assert max(body, main) <= 1, c
        assert len(buttons) == (1 if c["stage"] == "prompt" else 4), c
        for x, y, width, height, hit, fit, bottom in buttons:
            assert hit and fit and bottom and min(width, height) >= 48, c
            assert min(x, y) >= 0 and x + width <= w + 1 and y + height <= h + 1, c
    assert not expected
    dialogs = load(platform + "-dialog.json")
    expected = set(product([320, 412, 1280], scales, themes))
    text_ratios, ring_ratios = [], []
    for d in dialogs:
        expected.remove((d["width"], d["scale"], d["theme"]))
        for key, label in (("cancel", "Giữ dữ liệu hiện tại"), ("accept", "Chọn ZIP để khôi phục")):
            b = d[key]
            x, y, w, h = b["rect"]
            assert b["focus"] == label and b["hit"] and min(w, h) >= 48, d
            assert min(x, y) >= 0 and x + w <= d["width"] + 1 and y + h <= d["height"] + 1, d
            assert max(b["over"], b["overflowLabel"]) <= 1, d
            text_ratios.extend([contrast(b["fg"], b["bg"]), contrast(b["btnFg"], b["btnBg"])])
            ring_ratios.append(contrast(b["outline"], b["bg"]))
    assert not expected and min(text_ratios) >= 4.5 and min(ring_ratios) >= 3
    print(platform, len(cards), len(dialogs), "min contrast", round(min(text_ratios), 2), round(min(ring_ratios), 2))


def check_interactions(platform):
    nodes = load(platform + "-confirm-ax.json")
    assert any(n["name"] == "Quay lại làm tiếp" and str(n["focus"]).lower() == "true" for n in nodes)
    labels = [n["name"] for n in load(platform + "-ratings-ax.json")]
    assert labels[:2] == ["Vùng 1 được đánh dấu là gì?", "Hình sau khi lật thẻ"]
    assert [name.split()[0] for name in labels[2:6]] == ["Lại", "Khó", "Tốt", "Dễ"]
    events = load(platform + ".jsonl")
    assert {e["details"]["status"] for e in events if e["name"] == "qa-roundtrip"} == {"disabled", "pausedAfterRestore"}
    last = max(i for i, e in enumerate(events) if e["name"] == "recheck")
    run = {e["name"]: e["details"] for e in events[last + 1:]}
    for name in ("focus-tab-modal", "reload-exam", "Alt+1…6", "Tutor+Cloze", "practice-cancel-discard",
                 "cancel-picker", "osce-branch-pause-resume-discard", "editor-draft", "image-double-grade", "cloze-double-grade"):
        assert run[name] is True, name
    for name, summary in [("empty", "0/5 · Bỏ trống 5"), ("draft", "1/5 · Bỏ trống 4 · Gắn cờ 1"), ("complete", "5/5 · Bỏ trống 0")]:
        assert summary in run[name]
    assert run["exam"]["answered"] == 1 and run["exam"]["blank"] == 4
    assert run["cancel"] == "Nộp bài thi" and run["restore-cancel"] == "Khôi phục..."
    assert run["locked-step"]["opened"] == "Câu 1/5" and run["cloze-scroll-no-grade"]["scroll"] > 0
    assert run["timeout"]["reason"] == "timeout" and "Xem lại" in run["timeout"]["focus"]
    assert run["qa-roundtrip"]["rejectedWrongZip"] and run["qa-roundtrip"]["books"] == 1
    assert ["keydown", 229, True] in run["ime"]["events"]
    if platform == "android":
        assert run["ime"]["keyboard"] and run["ime-palette"]["words"] == ["INPUT", "gây mê", "Cài đặt"]
        assert run["ime-control"]["phrase"] == run["ime-palette"]["phrase"]


def check_db(platform):
    rows = load(platform + "-db.jsonl")
    assert len({r["revisions"] for r in rows}) == 1
    assert all(r["unique_attempts"] and r["question_revisions"] == "5" for r in rows)
    counts = {r["phase"]: tuple(int(r[k]) for k in ("answer_attempts", "srs_review_logs", "sync_outbox")) for r in rows}
    assert counts["before-review"] == counts["confirm"] == (10, 10, 14)
    assert counts["finished"] == counts["practice"] == (15, 15, 20)
    assert counts["image-grade"] == (15, 16, 21) and counts["cloze-grade"] == (15, 17, 23)
    assert counts["after-timeout"] == counts["restore"] == (20, 22, 29)
    assert counts["recheck-grade"] == (25, 29, 39) and counts["recheck-complete"] == (30, 34, 45)
    assert counts["recheck-timeout"] == counts["after-dialog-ime"] == (35, 39, 51)


for filename, digest in load("run.json")["evidence_sha256"].items():
    assert hashlib.sha256((ROOT / filename).read_bytes()).hexdigest() == digest, filename
for platform in ("windows", "android"):
    check_view(platform)
    check_interactions(platform)
    check_db(platform)
    print(platform, "OK")
