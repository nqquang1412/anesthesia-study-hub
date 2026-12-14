"""Đối chiếu bằng chứng Wave 1 tại chỗ. Không khởi chạy app hoặc mở kho dữ liệu."""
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


def check_controls(platform):
    footers = load(platform + "-footer.json")
    expected = set(product([768, 769, 1024, 1280], [100, 150, 200], ["Sáng", "Tối"], ["Serif", "Sans"]))
    for entry in footers:
        theme, font = entry["result"]
        expected.remove((entry["width"], entry["scale"], theme[0], font[0]))
        for label, w, h, single, fits, hit in (theme, font):
            assert min(w, h) >= 48 and single and fits and hit, entry
    assert not expected
    print(platform, len(footers), "footer OK")
    controls = load(platform + "-controls.json")
    expected = set(product(["settings", "editor", "palette"], [320, 412, 768, 1280],
                           [100, 150, 200], ["light", "hybrid", "uniform"]))
    for r in controls:
        expected.remove((r["stage"], r["width"], r["scale"], r["theme"]))
        assert max(r["outer"], r["inner"], r["body"]) <= 1 and not r["small"], r
        assert r["scrollHeight"] > 30 and not r["rowClip"] and r["cssHeight"] >= 48, r
    assert not expected
    for phase in ("before", "after"):
        settings = load(platform + "-" + phase + ".json")
        assert {r["theme"] for r in settings} == {"hybrid", "light", "uniform"}
        for r in settings:
            light = r["theme"] == "light" or (phase == "before" and r["theme"] == "hybrid")
            assert r["snapshot"] == r["restart"]
            assert r["snapshot"][2] == ("rgb(251, 249, 245)" if light else "rgb(29, 34, 43)")
    nodes = load(platform + "-palette-ax.json")
    assert {"Xóa truy vấn", "Đóng bảng lệnh nhanh", "0 kết quả"} <= {n["name"] for n in nodes}
    print(platform, len(controls), "controls OK")


def check_interactions(platform):
    nodes = load(platform + "-confirm-ax.json")
    assert any(n["name"] == "Quay lại làm tiếp" and str(n["focus"]).lower() == "true" for n in nodes)
    labels = [n["name"] for n in load(platform + "-ratings-ax.json")]
    assert labels[:2] == ["Vùng 1 được đánh dấu là gì?", "Hình sau khi lật thẻ"]
    assert [name.split()[0] for name in labels[2:6]] == ["Lại", "Khó", "Tốt", "Dễ"]
    events = load(platform + ".jsonl")
    assert {e["details"]["status"] for e in events if e["name"] == "qa-roundtrip"} == {"disabled", "pausedAfterRestore"}
    last = max(i for i, e in enumerate(events) if e["name"] == "accepted-build")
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
        assert run["ime"]["keyboard"] and run["ime"]["afterBack"][0] == "INPUT"
    else:
        assert run["fine-pointer-simulation"] == [36, 32]
    assert set(run["loaded-final"]) == {file for file in load("run.json")["dist_sha256"]
                                        if file.endswith((".css", ".js"))}
    assert run["saved"] == run["restart"] == ["light", "hybrid", True]
    for stage in ("prompt", "ratings"):
        header = run["narrow-" + stage]
        assert header["travel"] > 0 and header["overflow"] <= 1 and header["panel"] > 0
    assert run["inner-back"] == ["bottom-sheet evidence-sheet is-open"]
    assert "oc-create" in run["inner-focus"]
    assert run["sheet-final"] == {"initial": "Đóng khung bằng chứng PDF",
                                  "restored": "workbench-citation-btn", "closed": True}
    assert run["palette"]["meta"].startswith("0 kết quả") and "Enter" not in run["palette"]["meta"]
    assert len(set(run["palette"]["icons"])) == 6 and run["palette-back"].startswith("Tìm nhanh")
    assert run["file-cancel"] == "Đã hủy chọn ảnh." and run["paste"][:2] == [1, 32]
    assert run["editor-back"] == "Tạo thẻ mới"
    assert len(run["roles"]) == len(run["colors"]) == 3
    for row in run["roles"]:
        assert row["btn"] >= 48 and row["font"] == "16px" and row["wt"] == "600" and all(row["vi"])
        assert row["paper"] == ("rgb(29, 34, 43)" if row["theme"] == "uniform" else "rgb(251, 249, 245)")
        assert contrast(row["paper"], row["fg"]) >= 4.5
    for row in run["colors"]:
        assert row["h"] >= 48 and row["basic"][0] == "rgb(195, 80, 57)"
        assert row["hover"][0] == "rgb(184, 71, 48)" and row["hover"][5]
        for state in ("basic", "hover", "disabled"):
            bg, fg, opacity = row[state][:3]
            assert contrast(bg, fg) >= 4.5 and opacity == "1"
        surface = "rgb(251, 249, 245)" if row["theme"] == "light" else "rgb(29, 34, 43)"
        assert contrast(row["focus"][3], surface) >= 3
        assert float(row["focus"][4].removesuffix("px")) >= 2


def check_db(platform):
    rows = load(platform + "-db.jsonl")
    assert len({r["revisions"] for r in rows}) == 1
    assert all(r["unique_attempts"] and r["question_revisions"] == "5" for r in rows)
    columns = ("answer_attempts", "srs_review_logs", "sync_outbox")
    counts = {r["phase"]: tuple(int(r[k]) for k in columns) for r in rows}
    assert counts["start"] == counts["before-review"] == counts["confirm"]
    assert counts["finished"] == counts["practice"] == counts["restore"]
    assert counts["base"] == counts["check"]
    assert counts["manual"] == counts["drafts"] == counts["backup"]
    assert counts["timeout"] == counts["final"]

    def delta(first, last):
        return tuple(b - a for a, b in zip(counts[first], counts[last]))

    for first, last in [("confirm", "finished"), ("check", "manual"), ("cloze", "all"), ("all", "timeout")]:
        assert delta(first, last) == (5, 5, 6), (first, last, counts)
    assert delta("backup", "image") == (0, 1, 2)
    assert delta("image", "cloze") == (0, 1, 2)
    assert delta("final", "recheck-image-created") == (0, 0, 1)
    assert delta("recheck-image-created", "recheck-image") == (0, 1, 1)
    assert {r[0] for r in rows[-1]["exam"]} == {"completed", "manual", "timeout"}

    smoke = load(platform + "-smoke.jsonl")
    assert all(r["unique_attempts"] and r["revisions"] == rows[-1]["revisions"] for r in smoke)
    # Kho AVD chỉ đọc đã được tạo lại bằng cùng dữ liệu mẫu trước lần thử khởi động lại.
    fresh = {r["phase"]: tuple(int(r[k]) for k in columns) for r in smoke}
    assert fresh["restart"] == (counts["recheck-image"] if platform == "windows" else (0, 0, 0))
    assert fresh["restart"][:2] == fresh["confirm"][:2]
    if platform == "android":
        # Đồng bộ tên tài liệu mẫu và bộ thẻ mặc định trước phiên đầu trên kho mới.
        types = (ROOT / "android-outbox.txt").read_text(encoding="utf-8-sig").splitlines()
        assert types[:2] == ["1|book_metadata", "2|deck_upsert"]
        assert fresh["confirm"] == (0, 0, 2)
    assert fresh["finish"] == fresh["repeat-before"] == fresh["repeat-confirm"]
    assert fresh["repeat-finish"] == fresh["final-before"]
    def change(first, last):
        return tuple(b - a for a, b in zip(fresh[first], fresh[last]))

    assert change("final-before", "final-created") == (0, 0, 1)
    # Thẻ Cloze ở kho Windows còn đến hạn trước thẻ ảnh.
    assert change("final-created", "final-queue") == ((0, 1, 1) if platform == "windows" else (0, 0, 0))
    assert change("final-queue", "final-card") == (0, 1, 1)
    assert fresh["final-card"] == fresh["final-restart"] == fresh["final-confirm"]
    for first, last in [("confirm", "finish"), ("repeat-confirm", "repeat-finish"), ("final-confirm", "final-finish")]:
        assert change(first, last) == (5, 5, 6)


if __name__ == "__main__":
    for filename, digest in load("run.json")["evidence_sha256"].items():
        assert hashlib.sha256((ROOT / filename).read_bytes()).hexdigest() == digest, filename
    for platform in ("windows", "android"):
        check_controls(platform)
        check_view(platform)
        check_interactions(platform)
        check_db(platform)
        print(platform, "OK")
