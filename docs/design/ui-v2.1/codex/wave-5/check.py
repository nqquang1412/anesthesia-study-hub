"""Tái kiểm ngoại tuyến hồ sơ Wave 5. Chạy với Python 3 và Pillow."""
import csv
import hashlib
import importlib.util
import json
import re
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
if not __debug__:
    raise SystemExit("Cần bật assert")


def read(file):
    return (ROOT / file).read_text(encoding="utf-8-sig")


def load(file):
    return json.loads(read(file))


def digest(path):
    data = path.read_bytes()
    if path.suffix in (".json", ".jsonl", ".csv", ".js", ".txt", ".html", ".mjs", ".py"):
        data = data.replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


def reuse(name):
    # Đọc module Wave 4 và áp dụng quy tắc cũ trên hồ sơ mới.
    spec = importlib.util.spec_from_file_location(name, ROOT.parent / "wave-4" / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ROOT = ROOT
    return module


old = reuse("check")
pixels = reuse("verify_pixels")
cases = json.loads(read("cases.js").split("=", 1)[1].strip().rstrip(";"))


def pairs(platform):
    folder = ROOT / "pairs" / platform
    ids = {row[0] for row in cases[platform]}
    assert len(ids) == len(cases[platform]) == (141 if platform == "windows" else 37)
    for name in ids:
        entries = []
        for version in ("r1", "app"):
            base = folder / version / name
            entry = load(base.with_suffix(".json"))
            assert entry["id"] == name and entry["overflow"] <= 1
            assert entry["ua"] and entry["time"] and entry["focus"] and entry["buttons"]
            with Image.open(base.with_suffix(".png")) as im:
                assert im.size == ((1080, 2400) if platform == "android" else (entry["width"], entry["height"])), name
                im.verify()
            entries.append(entry)
        before, after = entries
        for field in ("state", "theme", "surface", "width", "height", "dpr", "options"):
            assert before[field] == after[field], (name, field)
        if after["state"].startswith("studio-"):
            # Trong R1 ô đầu tiên là tọa độ vùng cắt khi trình sửa đang mở.
            assert "oc-editor" in before["dialog"] and after["pdf"] == "1"
        elif before.get("pdf") != after.get("pdf"):
            assert name in ("700x600-light-source", "700x600-light-split")
        if after["state"] == "exam-submit":
            assert after["dialog"] == "ash-confirm" and "Xem lại" in before["heading"]
        if after["state"] in ("cards", "ratings"):
            count = 1 if after["state"] == "cards" else 4

            def hits(row):
                return sum(b[-1] for b in row["buttons"] if re.match(r"^(Hiện đáp án|Lại|Khó|Tốt|Dễ)(\n|$)", b[0] or ""))

            assert hits(after) == count and hits(before) == (0 if after["width"] <= 800 else count)
    for label in ("r1", "app"):
        rows = load(folder / label / "index-times.json")
        assert len(rows) == 22 and all(r[2:] == [5, False] for r in rows)
    print(platform, len(ids), "cặp ảnh")


def database(p):
    rows = {r["phase"][3:]: r for r in map(json.loads, read(p + "-db.jsonl").splitlines())}
    assert len(rows) == 12
    orig = hashlib.sha256(repr(load(p + "-original-five.json")).encode()).hexdigest()
    for phase, r in rows.items():
        assert r["version"] == 1 and r["quick_check"] == "ok" and r["fk_errors"] == 0 and r["unique_attempts"]
        if phase != "final":
            assert r["question_revisions"] == "5" and r["revisions"] == orig
    assert rows["final"]["question_revisions"] == "20"

    def counts(phase):
        return tuple(int(rows[phase][k]) for k in ("answer_attempts", "srs_review_logs", "sync_outbox"))

    for a, b, expected in [("cards", "grade", (0, 1, 1)), ("grade", "cram", (0, 0, 0)),
                           ("preExam", "confirm", (0, 0, 0)), ("confirm", "manual", (5, 5, 6)),
                           ("manual", "complete", (5, 5, 6)), ("complete", "timeout", (5, 5, 6)),
                           ("timeout", "final", (20, 20, 21))]:
        assert tuple(y - x for x, y in zip(counts(a), counts(b))) == expected, (p, a, b)
    assert rows["grade"]["srs_hash"] == rows["cram"]["srs_hash"] == rows["safety"]["srs_hash"]
    assert counts("final") == (41, 42, 66)
    assert rows["final"]["exam"] == [["completed", "2", "25", "0"], ["manual", "2", "2", "8"], ["timeout", "1", "0", "5"]]
    print(p, "SQLite OK")


def native(p):
    old.check_view(p)
    old.check_controls(p)
    pixels.verify(p)
    data = {r["name"]: r["details"] for r in map(json.loads, read(p + ".jsonl").splitlines())}
    assert any(n["name"] == "Quay lại làm tiếp" and str(n["focus"]).lower() == "true" for n in load(p + "-confirm-ax.json"))
    for key in ("Alt+1…6", "image-double-grade", "reopen-geometry", "reload-exam", "cancel-picker",
                "practice-cancel-discard", "osce-branch-pause-resume-discard", "focus-tab-modal", "Tutor+Cloze"):
        assert data[key]
    assert data["timeout"]["reason"] == "timeout"
    assert "19/20" in data["partial20"] and "Gắn cờ 1" in data["partial20"] and "20/20" in data["full20"]
    assert data["qa-roundtrip"]["books"] == 6 and data["qa-roundtrip"]["rejectedWrongZip"]
    assert [x["pdf"] for x in load(p + "-zip.json") if x["crc"] == "ok"] == [6, 0, 0]
    assert ["keydown", 229, True] in data["ime"]["events"]
    assert data["highlight"]["added"] == 1 and data["highlight"]["removed"] == 0
    assert data["geometry"]["edited"][0] == 32 and data["geometry"]["undo"] and data["geometry"]["redo"]
    for key in ("small", "big"):
        heat = data["calendar"][key]
        assert heat["unique"] == heat["n"] == (84 if key == "small" else 182) and not heat["clipped"]
    for name, count in [("formula", 26), ("adaptive", 15), ("reader", 20), ("cross", 24), ("setup", 7), ("books", 6)]:
        rows = load(p + "-" + name + ".json")
        assert len(rows) == count
        for r in rows:
            if name == "formula":
                assert r["bound"] and r["match"]
            if name == "setup":
                assert r["hit"]
            if name == "adaptive":
                assert r["same"] and r["page"] == "1" and r["overflow"] <= 1 and r["hit"]
                assert r["sheet"] == (p == "android" or r["host"] < 1016)
            if name == "reader":
                assert r["same"] and r["page"] == "4" and r["scale"] == "1250" and max(r["body"], r["bar"], r["main"]) <= 1
                old.check_page(r["actual"], 4)
            if name == "cross":
                assert r["height"] >= 140 and max(r["over"]) <= 1 and r["excerpt"]
    if p == "android":
        assert data["avd-rotation"]["screen"][:2] == [915, 412] and data["all-six"]
        assert data["ime-fit"]["keyboard"] and data["saf-result"] == ["Đã hủy chọn tệp.", None]
        assert load("android-more-ax.json")["restored"] == "Thêm"
        assert all(r["bound"] and r["exploration"] for r in load("android-talkback.json"))


if __name__ == "__main__":
    mapping = list(csv.reader(read("baseline-map.csv").splitlines()))[1:]
    assert len(mapping) == 120 and len(set(r[0] for r in mapping)) == 120
    assert all(any(x[0] == name for x in cases[p]) for _, p, name, _ in mapping)
    for platform in ("windows", "android"):
        pairs(platform)
        database(platform)
        native(platform)
    assert load("pairs/windows/r1/discard-dialog.json")["type"] == "confirm"
    for level in ("1", "1.25", "1.5", "2"):
        state = load("windows-dpi-" + level + ".json")
        assert state["dpr"] == float(level) and state["overflow"] <= 1
    for level in ("1.0", "1.5", "2.0"):
        state = load("android-scale-" + level + ".json")
        assert state["font"] == f"{int(float(level)*16)}px" and state["overflow"] <= 1
        assert len(state["nav"]) == 5 and all(r[-1] <= 1 for r in state["nav"])
    packages = load("android-package.json")
    assert packages["wavefiveqa"]["libs"] == packages["x86_64"]["libs"] == packages["wavefiveaux"]["libs"]
    assert all(r["signatureV2"] and r["aligned"] and r["prohibitedPermissions"] == 0 for r in packages.values())
    assert "SLICE4_QA_PASS=True" in read("gate.txt")
    for name, sha in load("run.json")["files"].items():
        assert digest(ROOT / name) == sha, name
    print("W5_EVIDENCE_OK · Chỉ xác nhận các phép đo có hồ sơ. G6 chưa chấm.")
