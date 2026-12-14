"""Đối chiếu bằng chứng Wave 2 tại chỗ. Không khởi chạy app hoặc mở kho dữ liệu."""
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
    expected = set(product([960, 1024, 1280, 1440], [100, 150, 200], ["Sáng", "Tối"], ["Serif", "Sans"]))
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
    settings = load(platform + "-after.json")
    assert {r["theme"] for r in settings} == {"hybrid", "light", "uniform"}
    for r in settings:
        light = r["theme"] == "light"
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
    run = {e["name"]: e["details"] for e in events}
    for name in ("focus-tab-modal", "reload-exam", "Alt+1…6", "Tutor+Cloze", "practice-cancel-discard",
                 "cancel-picker", "osce-branch-pause-resume-discard", "editor-draft", "image-double-grade", "cloze-double-grade"):
        assert run[name] is True, name
    for name, summary in [("empty", "0/5 · Bỏ trống 5"), ("draft", "1/5 · Bỏ trống 4 · Gắn cờ 1"), ("complete", "5/5 · Bỏ trống 0")]:
        assert summary in run[name]
    assert run["exam"]["answered"] == 1 and run["exam"]["blank"] == 4
    assert run["cancel"] == "Nộp bài thi" and run["restore-cancel"] == "Khôi phục..."
    assert run["locked-step"]["opened"] == "Câu 1/5" and run["cloze-scroll-no-grade"]["scroll"] > 0
    assert run["timeout"]["reason"] == "timeout" and "Xem lại" in run["timeout"]["focus"]
    assert run["qa-roundtrip"]["rejectedWrongZip"] and run["qa-roundtrip"]["books"] == 6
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
    assert run["inner-back"] == (["bottom-sheet evidence-sheet is-open", "pdf-more"] if platform == "android"
                                 else ["split-pane source-sheet", "pdf-more"])
    assert "oc-create" in run["inner-focus"]
    assert run["sheet-final"] == {"initial": "Đóng khung bằng chứng PDF" if platform == "android" else "Đóng khung bằng chứng",
                                  "restored": "workbench-citation-btn", "closed": True}
    assert run["palette"]["meta"].startswith("0 kết quả") and "Enter" not in run["palette"]["meta"]
    assert len(set(run["palette"]["icons"])) == 6 and run["palette-back"] in ("Tìm nhanh", "Mở bảng lệnh nhanh")
    assert run["file-cancel"] == "Đã hủy chọn ảnh." and run["paste"][:2] == [1, 32]
    assert run["editor-back"] == "Tạo thẻ mới"
    assert run["case"] > 0 and "Phân tích" in run["insights"]
    assert run["shelf"][0] == 6 and run["shelf"][1] > 0 and run["shelf"][2:] == [0, 0]
    assert run["last-cloze-removed"] == {"before": 1, "after": 0}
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

    def delta(first, last):
        return tuple(b - a for a, b in zip(counts[first], counts[last]))

    assert counts["baseline"] == counts["confirm"]
    assert delta("independent", "post-rail")[:2] == (1, 1)
    assert counts["last-start"] == counts["last-confirm"]
    assert counts["accepted-start"] == counts["accepted-confirm"]
    assert delta("accepted-confirm", "accepted-finish") == (5, 5, 6)
    assert delta("post-rail", "accepted-start")[:2] == (0, 0)
    assert delta("accepted-finish", "accepted-reader")[:2] == (0, 0)
    assert delta("final-image", "final-grade") == (0, 1, 1)
    assert delta("final-grade", "final-cloze") == (0, 1, 2)
    assert delta("final-cloze", "queue-empty") == (0, 1, 1)
    last = rows[-1]
    assert last["quick_check"] == "ok" and last["fk_errors"] == 0 and last["version"] == 1
    reviews = next(r for r in rows if r["phase"] == "independent")["oc_cloze_logs"]
    assert [r[1] for r in reviews] == ["1", "2", "1", "1"]
    assert int(reviews[1][2]) >= int(reviews[1][3]) == 600000
    assert counts["manual"] == counts["safety"] == counts["restore"]
    for first, last in [("confirm", "manual"), ("restore", "complete"), ("complete", "timeout"),
                        ("last-confirm", "last-finish")]:
        assert delta(first, last) == (5, 5, 6), (first, last, counts)
    assert delta("timeout", "image") == (0, 1, 2)
    assert delta("image", "cloze") == (0, 1, 2)
    assert delta("cloze", "reader")[:2] == (0, 0)
    assert delta("reader", "tutor")[:2] == (1, 1)
    assert {r[0] for r in rows[-1]["exam"]} == {"completed", "manual", "timeout"}


def check_page(actual, page):
    # Đối chiếu cả trang thực tế nằm trong vùng nhìn và giá trị hiển thị ở ô nhập.
    assert actual["input"] == str(page)
    assert 0 < actual["h"] < actual["all"]
    target = [r for r in actual["pages"] if int(r[0]) + 1 == page]
    assert len(target) == 1
    _, top, height = target[0]
    assert abs(top) <= 16 and top < actual["h"] / 2 < top + height, actual


def check_wave2(platform):
    windows = platform == "windows"
    events = load(platform + ".jsonl")
    last = max(i for i, e in enumerate(events) if e["name"] == "last-build")
    run = {e["name"]: e["details"] for e in events[last:]}
    assert sorted(run["last-build"]) == sorted(k for k in load("run.json")["dist_sha256"]
                                               if k.endswith((".js", ".css")))
    checks = [run["rail-landscape"]]
    if not windows:
        rotation = next(e["details"] for e in reversed(events) if e["name"] == "avd-rotation")
        assert rotation["screen"] == [915, 412, 2.625, "landscape-primary"]
        checks.append(rotation)
    for rail in checks:
        assert rail["shell"][0] == 52 and rail["shell"][1] >= 48
        assert all(rail[k][1] == rail[k][2] for k in ["shell", "main", "document"])
        assert len(rail["buttons"]) == 6
        assert all(x >= 0 and w >= 48 and h >= 48 and focus and hit and visible
                   for _, x, w, h, focus, hit, visible in rail["buttons"])
    assert run["session-mode"] == "tutor" and len(run["verdicts"]) == 4
    assert all(text and excess <= 1 for _, text, excess in run["verdicts"])
    adaptive = load(platform + "-adaptive.json")
    assert [r["width"] for r in adaptive] == [700, 800, 960, 1024, 1067, 1068, 1069, 1120, 1121,
                                              1280, 1366, 1440, 1920, 2048, 960]
    for r in adaptive:
        assert r["same"] and r["hit"] and r["overflow"] <= 1 and r["nav"] == "Bàn học", r
        assert r["page"] == "1" and r["selected"] == adaptive[0]["selected"]
        if windows:
            assert r["rail"] == 52 and not r["pill"]
        if windows and r["host"] >= 1016:
            assert not r["sheet"] and r["question"] >= 484 and r["pdf"] >= 520
            assert abs(r["host"] - (r["question"] + r["pdf"] + 12)) <= 1
            assert r["split"] == (12 if r["host"] > 1016 else 0)
        else:
            assert r["sheet"] and not r["split"] and r["host"] == r["question"]
    if windows:
        pins = load("windows-pinned.json")
        assert [r["innerWidth"] for r in pins] == [1255, 1256, 1258]
        assert [r["sheet"] for r in pins] == [True, False, False]
        assert all(r["rail"] == 240 and r["same"] for r in pins)
        sizes = run["divider"]
        assert sizes["a"] == sizes["c"] == sizes["b"] - 16
        assert sizes["preset"] == sizes["recovered"] == 608
        assert sizes["home"] == sizes["min"] == 484 and sizes["end"] == 696
        assert run["resume-page"] == "2"
    tutor = load(platform + "-tutor.json")
    assert len(tutor) == (9 if windows else 5)
    assert load(platform + "-position.json") == [
        {key: r[key] for key in ("width", "page", "actual")} for r in tutor
    ]
    for r in tutor:
        assert r["checked"] == "true" and r["same"] and r["excess"] <= 1
        assert r["sheet"] == (not windows or r["host"] < 1016)
        check_page(r["actual"], 2)
    books = load(platform + "-books.json")
    assert len(books) == len({r[1] for r in books}) == 6
    assert all(row[0] > 0 and row[3] > 0 and row[4] >= 48 for row in books)
    reader = load(platform + "-reader.json")
    assert [r["width"] for r in reader] == [320, 360, 390, 412, 700, 800, 899, 900, 901, 960, 1024,
                                            1067, 1068, 1120, 1121, 1280, 1366, 1440, 1920, 2048]
    for r in reader:
        assert r["same"] and r["scale"] == "1250" and r["page"] == "4"
        check_page(r["actual"], 4)
        assert r["toc"] == (248 if r["host"] >= 848 else 0)
        assert max(r["body"], r["main"], r["bar"]) <= 1, r
        centers = [b[2] for b in r["buttons"]]
        assert len(centers) >= 5 and max(centers) - min(centers) <= 2, r
        assert all(w >= 48 and h >= 48 and hit for w, h, _, hit in r["buttons"])
    assert run["pdf-pages"] == ["2", "4", "1250"] and "Locator4" in run["search"]
    reopened = run["reopen-anchor"]
    assert reopened["before"] == reopened["after"] and reopened["after"]["scale"] == "1250"
    check_page(reopened["after"], 4)
    marker = run["highlight"]
    assert marker["added"] == marker["before"] + 1 == marker["removed"] + 1
    assert marker["status"] == "Sample text for highlighting."
    print(platform, "OK", len(adaptive), "lượt tra nguồn,", len(tutor), "lượt Tutor,", len(reader), "lượt Reader")


if __name__ == "__main__":
    manifest = load("run.json")
    previous = load("../wave-1/run.json")
    assert manifest["base"] == previous["base"]
    assert all(previous["qa_sha256"][k] == digest for k, digest in manifest["baseline_qa_sha256"].items())
    assert manifest["rust"] == {"passed": 214, "failed": 0, "ignored": 2}
    assert manifest["vitest"] == {"suites": 22, "passed": 191} and all(manifest["additional"].values())
    apk = (ROOT / "android-package.txt").read_text(encoding="utf-8-sig")
    assert manifest["qa_sha256"]["w2.apk"] in apk
    signature = (ROOT / "android-signature.txt").read_text(encoding="utf-8-sig")
    assert "(APK Signature Scheme v2): true" in signature and "zipalign -c -P 16 4 OK" in signature
    assert not re.search(r"CAMERA|STORAGE|READ_MEDIA_", apk) and apk.count("0x4000") == 4
    assert all(f"android:{flag}(0x" in apk for flag in ("allowBackup", "extractNativeLibs"))
    assert apk.count("(type 0x12)0x0") == 2
    assert len([k for k in manifest["dist_sha256"] if k.endswith(".woff2")]) == 8
    for filename, digest in manifest["evidence_sha256"].items():
        assert hashlib.sha256((ROOT / filename).read_bytes()).hexdigest() == digest, filename
    for platform in ("windows", "android"):
        check_controls(platform)
        check_view(platform)
        check_interactions(platform)
        check_db(platform)
        check_wave2(platform)
        print(platform, "OK")
