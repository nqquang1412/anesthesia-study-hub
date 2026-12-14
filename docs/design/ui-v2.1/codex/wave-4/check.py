"""Đối chiếu bằng chứng Wave 4 tại chỗ. Không khởi chạy app hoặc mở kho dữ liệu."""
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
    # Ở Android nút Bỏ qua nằm trong nội dung cuộn, trước bốn mức ôn.
    ratings = [name for name in labels[2:] if name != "Bỏ qua"]
    assert [name.split()[0] for name in ratings] == ["Lại", "Khó", "Tốt", "Dễ"]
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
        assert header["overflow"] <= 1 and header["panel"] > 0
        if platform == "windows":
            assert header["travel"] > 0
        else:
            assert header["head"] == 0
    assert run["inner-back"] == (["bottom-sheet evidence-sheet is-open", "pdf-more"] if platform == "android"
                                 else ["split-pane source-sheet", "pdf-more"])
    if platform == "windows":
        assert "oc-create" in run["inner-focus"]
    else:
        assert run["compact-back"] and run["inner-focus"] == "ghost-btn"
    assert run["sheet-final"] == {"initial": "Đóng khung bằng chứng PDF" if platform == "android" else "Đóng khung bằng chứng",
                                  "restored": "workbench-citation-btn", "closed": True}
    assert run["palette"]["meta"].startswith("0 kết quả") and "Enter" not in run["palette"]["meta"]
    assert len(set(run["palette"]["icons"])) == 6 and run["palette-back"] in ("Tìm nhanh", "Mở bảng lệnh nhanh")
    assert run["file-cancel"] == "Đã hủy chọn ảnh." and run["paste"][:2] == [1, 32]
    assert run["editor-back"] == "Tạo thẻ mới"
    assert run["case"] > 0 and "Phân tích" in run["insights"]
    assert run["shelf"][0] == 6 and run["shelf"][1] > 0 and run["shelf"][2:] == [0, 0]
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
    assert counts["safety"] == counts["restore"]
    if platform == "android":
        # Kho mới tạo bộ thẻ mặc định khi mở Thẻ lần đầu.
        assert counts["manual"][2] == 7 and delta("manual", "safety") == (0, 0, 1)
        assert (ROOT / "android-deck.txt").read_text(encoding="utf-8-sig").strip() == "8|flashcards|deck_upsert|deck:deck-default"
    else:
        assert counts["manual"] == counts["safety"]
    assert all(r["quick_check"] == "ok" and r["fk_errors"] == 0 and r["version"] == 1 for r in rows)
    for first, last in [("confirm", "manual"), ("restore", "complete"), ("complete", "timeout")]:
        assert delta(first, last) == (5, 5, 6), (first, last, counts)
    assert delta("timeout", "tutor")[:2] == (1, 1)
    assert delta("image-start", "image") == (0, 1, 1)
    assert delta("image", "cloze") == (0, 1, 2)
    assert counts["cloze"] == counts["cram"]
    assert counts["before-cram"] == counts["after-cram"]
    assert delta("regression", "extended")[:2] == (0, 0)
    if platform == "android":
        assert counts["extended"] == counts["saf"]
    phases = {r["phase"]: r for r in rows}
    assert phases["before-cram"]["srs_hash"] == phases["after-cram"]["srs_hash"]
    if platform == "android":
        assert phases["extended"]["srs_hash"] == phases["saf"]["srs_hash"]
    assert phases["cloze"]["oc_cloze_logs"] == phases["cram"]["oc_cloze_logs"]
    # Lịch OSCE có trước ở Windows đã tạm ngưng trước khi chấm thẻ ảnh.
    seed = [["basic", "0", "0", "0"]] if platform == "windows" else []
    assert phases["baseline"]["oc_cloze_logs"] == seed
    assert phases["cloze"]["oc_cloze_logs"] == seed + [
        ["basic", "1", "0", "259200000"], ["cloze", "1", "0", "600000"]
    ]
    assert delta("after-cram", "pixels") == (0, 0, 4)
    assert delta("pixels", "final")[:2] == (1, 1)
    assert delta("final", "regression")[:2] == (0, 0)
    assert phases["final"]["srs_hash"] == phases["regression"]["srs_hash"]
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
    run = {e["name"]: e["details"] for e in events}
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


def check_wave3(platform):
    run = {e["name"]: e["details"] for e in load(platform + ".jsonl")}
    picture = run["fit-image"]
    for key in ("before", "full", "fit"):
        sample = picture[key]
        assert sample["blob"] and sample["color"] == "none" and all(sample["corners"]), sample
        assert max(sample["overflow"]) <= 1 and min(sample["natural"]) > 0
    assert picture["focus"] == "Xem ảnh toàn khung"
    assert max(picture["corners"]) <= 1
    assert all(abs(before * 4 - zoomed) <= 1 for before, zoomed in
               zip(picture["full"]["layout"], picture["zoom"]["layout"]))
    assert run["image-reveal"]["natural"] == picture["before"]["natural"]
    assert "Đã hoàn tất" in run["cram-done"]
    assert run["managed-image"]["exit"] and "Vùng 1 được đánh dấu" in run["managed-image"]["selected"]
    assert all(abs(a - b) <= 1 for a, b in zip(picture["full"]["layout"], picture["fit"]["layout"]))
    pixels = load(platform + "-pixels.json")
    assert len(run["pixel-ipc"]) == len(pixels["regions"]) == 4
    assert {r["index"] for r in pixels["regions"]} == {i for i, _, _ in run["pixel-ipc"]} == set(range(4))
    assert len({r["masked"] for r in pixels["regions"]} | {pixels["original"]}) == 5
    assert all(crop == {"x": 0, "y": 0.05, "w": 1, "h": 0.6} for _, _, crop in run["pixel-ipc"])
    assert all(r["covered"] * 16 == r["pixels"] == pixels["width"] * pixels["height"] for r in pixels["regions"])
    assert all(not r["mismatch"] and r["pixels"] > r["covered"] > 0 for r in pixels["regions"])
    if platform == "android":
        assert run["all-six"] and run["more-focus"] == "OSCE & Sổ tay"
        ime = run["ime-fit"]
        shown, hidden = ime["shown"], ime["hidden"]
        assert ime["keyboard"] and shown["active"] == hidden["active"] == "cmdSearchInput"
        assert run["palette-ime-first"] and run["palette-back"] == "Tìm nhanh"
        assert ime["last"]["scroll"] > 0 and ime["last"]["bottom"] <= shown["dialog"]
        assert 0 < shown["dialog"] < float(shown["limit"].removesuffix("px")) < hidden["dialog"]
        assert not hidden["limit"] and 0 < shown["list"] < hidden["list"]
        sheet = run["sheet-ime"]
        shown, hidden = sheet["shown"], sheet["hidden"]
        assert 0 < shown["searchBottom"] < shown["bottom"] <= float(shown["limit"].removesuffix("px")) + 1
        assert hidden["bottom"] > shown["bottom"] and 0 < shown["paper"] < hidden["paper"]
        assert not hidden["limit"] and hidden["searchBottom"] > 0
        menu = load("android-more-ax.json")
        assert menu["restored"] == "Thêm"
        assert [row["label"] for row in menu["closed"][-5:]] == ["Tổng quan", "Học", "Thư viện", "Thẻ", "Thêm"]
        assert [row["label"] for row in menu["open"]] == ["Đóng điều hướng", "OSCE & Sổ tay", "Cài đặt"]
        assert menu["open"][1]["focus"] == "true"
        for row in menu["closed"] + menu["open"]:
            x, y, right, bottom = map(int, re.findall(r"\d+", row["bounds"]))
            assert row["enabled"] == "true" and min(right - x, bottom - y) >= 48 * 2.625
        nav = load("android-nav.json")
        assert {(r["w"], r["scale"]) for r in nav} == set(product([320, 360, 390, 412], [100, 150, 200]))
        for row in nav:
            assert row["dims"][0] >= 0 and row["dims"][1] <= 1
            assert [tab[0] for tab in row["data"]] == ["Tổng quan", "Học", "Thư viện", "Thẻ", "Thêm"]
            assert all(hit and min(w, h) >= 48 for _, _, _, w, h, hit in row["data"])
        evidence = load("android-evidence.json")
        assert [r["width"] for r in evidence] == [320, 360, 412, 915, 412]
        for row in evidence:
            assert row["page"] == "1" and len(row["actions"]) >= 6
            assert row["overflow"] <= 1 and row["h"] > 0 and row["scale"] == "1250"
            assert all(hit and min(w, h) >= 48 for _, _, _, w, h, hit in row["actions"])
        for stage in ("tutor-front", "tutor-back", "image-front", "image-back"):
            grid = load("android-" + stage + ".json")
            assert [x["w"] for x in grid] == [320, 360, 390, 412, 915, 768]
            for x in grid:
                assert x["main"] > 0 and x["gap"] >= 20 and x["overflow"] <= 1 and not any(x["chrome"]), x
                assert x["header"] <= 57, x
                assert x["buttons"] and all(w >= 48 and h >= 48 and hit and bottom <= x["h"]
                                            for _, w, h, hit, bottom in x["buttons"]), x


def check_wave4(platform):
    run = {r["name"]: r["details"] for r in load(platform + ".jsonl")}

    def rows(name):
        return load(f"{platform}-{name}.json")

    for name, sizes in [
        ("osce", [320, 412, 768, 1024, 1280, 1440]),
        ("exercise", [320, 412, 768, 1024, 1280]),
        ("setup", [320, 360, 412, 768, 1024, 1280, 1440]),
    ]:
        assert [r["w"] for r in rows(name)] == sizes
        for r in rows(name):
            assert all(box[-1] <= 1 for box in r["state"].values() if box), r
    station = next(r["state"] for r in rows("osce") if r["w"] == 1024)
    assert 0 < station[".rs-node"][1] < station["body"][3]
    assert run["source-return"] == ["Xem nguồn", False]
    examples = rows("formula")
    expected = {(key, i) for key, n in [("apfel", 16), ("ibw", 6), ("pro", 4)] for i in range(n)}
    assert len(examples) == 26 and {(r["key"], r["i"]) for r in examples} == expected
    assert all(r["bound"] and r["match"] for r in examples)
    assert all(r["hit"] for r in rows("setup"))
    assert run["initial-mode"]["group"] == "Luyện Tutor"
    assert run["initial-mode"]["mode"] == run["filter-mode"]["mode"] == "tutor"
    preset = run["preset-mode"]
    assert preset["group"] == run["filter-mode"]["group"] == "Đề thi Exam"
    assert not preset["disabled"] and preset["mode"] == "exam" and "90 phút" in preset["summary"]
    assert "Khớp 3 câu · Yêu cầu 100 câu · Dự kiến 3 câu" in preset["summary"]
    assert preset["cta"] == "Bắt đầu bài thi Exam"
    assert run["cross-open"] == "4"
    assert len(rows("cross")) == 24
    assert {(r["w"], r["scale"]) for r in rows("cross")} == set(product(
        [320, 360, 412, 768, 915, 1024, 1280, 1440], [100, 150, 200]))
    for r in rows("cross"):
        assert r["excerpt"] and r["label"] == "Trang 4" and r["count"] == "5 kết quả"
        assert r["gap"] >= 4 and r["height"] >= 140 and max(r["over"]) <= 1
    assert run["diagnostics"] == {"fields": 0, "actions": ["Làm mới"], "stats": True, "over": 0}
    assert run["gmhs-cancel"] == "Đã hủy chọn tệp."
    if platform == "android":
        assert run["saf-result"] == ["Đã hủy chọn tệp.", None]
    else:
        assert "Đã nhập LAB-CATALOG" in run["imported"]
    for n in (1, 5, 6, 7):
        shelf = rows(f"shelf-{n}")
        assert [r["w"] for r in shelf] == [320, 412, 900, 1280, 1440]
        for r in shelf:
            assert r["n"] == len(set(r["labels"])) == n and max(r["over"], r["body"]) <= 1, r
    assert [r["w"] for r in rows("dashboard")] == [320, 360, 390, 412, 767, 768, 1024, 1280, 1440]
    for r in rows("dashboard"):
        assert r["heat"] == 84 and r["head"] == 4 and r["single"] == 1 and r["table"] == 2
        assert r["forecast"] == 7 and 0 < r["empty"] < 7
        assert all(box[-1] <= 1 for box in r["state"].values() if box), r
    for key, n in [("small", 84), ("big", 182)]:
        assert run["calendar"][key] == {"n": n, "unique": n, "clipped": 0}
    bulk = run["bulk"]
    assert bulk["n"] == 7 and "7 thẻ" in bulk["plan"] and "Đã loại 0" in bulk["plan"]
    g = run["geometry"]
    assert g["undo"] and g["redo"] and g["cancelled"] and run["reopen-geometry"]
    assert g["moved"][0] > g["drawn"][0] + 8 and g["resized"][2] > g["moved"][2] + 4
    assert g["edited"][0] == 32 and g["edited"][1:] == g["resized"][1:]
    for a, b in [("savedCrop", "crop"), ("saved", "edited")]:
        assert len(g[a]) == len(g[b]) == 4
        assert all(abs(i - j) < 0.15 for i, j in zip(g[a], g[b]))
    assert g["pixel"][-1] == 255
    if platform == "android":
        assert "Đã nhập LAB-CATALOG" in run["saf-import"]
    print(platform, "Wave 4 OK")


if __name__ == "__main__":
    manifest = load("run.json")
    previous = load("../wave-3/run.json")
    assert manifest["base"] == previous["base"]
    assert all(previous["qa_sha256"][k] == digest for k, digest in manifest["baseline_qa_sha256"].items())
    assert manifest["rust"] == {"passed": 214, "failed": 0, "ignored": 2}
    assert manifest["vitest"] == {"suites": 25, "passed": 219} and all(manifest["additional"].values())
    apk = (ROOT / "android-package.txt").read_text(encoding="utf-8-sig")
    assert manifest["qa_sha256"]["w4.apk"] in apk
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
        check_wave3(platform)
        check_wave4(platform)
        print(platform, "OK")
