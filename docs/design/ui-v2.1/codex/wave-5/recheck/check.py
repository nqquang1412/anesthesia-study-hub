"""Kiểm hồ sơ tái nghiệm thu Wave 5. Cần Python 3 và Pillow."""
import importlib.util
import json
import re
import sys
from pathlib import Path
from PIL import Image, ImageChops

if not __debug__:
    raise SystemExit("Không chạy với -O")
sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("wave5", ROOT.parent / "check.py")
wave = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wave)
wave.ROOT = wave.old.ROOT = wave.pixels.ROOT = ROOT
load = wave.load


def lines(name):
    return list(map(json.loads, wave.read(name).splitlines()))


def focus():
    nodes = load("android-confirm-ax.json")
    assert nodes[4]["name"] == "Quay lại làm tiếp" and nodes[5]["name"] == "Xác nhận nộp bài"
    samples = load("android-talkback.json")
    assert len(samples) == 8
    for i, node in enumerate([0, 1, 2, 3, 4, 5, 4, 3]):
        expected = tuple(map(int, re.findall(r"\d+", nodes[node]["bounds"])))
        with Image.open(ROOT / f"tb-{i}.png") as image:
            red, green, blue = image.convert("RGB").split()
            ring = ImageChops.darker(ImageChops.subtract(green, red), ImageChops.subtract(green, blue))
            assert ring.point(lambda v: 255 if v > 55 else 0).getbbox() == expected
        assert samples[i]["app"] == samples[i]["focused"]


def routes(port):
    doc = load(f"osce-{port}.json")
    actual = set()
    for r in doc["routes"]:
        assert r["revisionId"] and not r["scheduled"]
        assert all(r[k] for k in ("hidden", "source", "pausedResumed", "staleRejected"))
        actual.add((r["key"], "".join(r["path"])))
    assert len(doc["routes"]) == 10
    assert actual == {(key, path) for key, paths in {
        "das": ["1238", "12458", "124658", "124678"],
        "mh": ["12345", "1235"], "rcuk": ["12345", "1235"], "last": ["1235", "1245"]
    }.items() for path in paths}


def database(platform, port):
    wave.database(platform)
    wave.native(platform)
    last = lines(platform + "-db.jsonl")[-1]
    back = lines(platform + "-roundtrip.jsonl")[-1]
    assert last["phase"] == "db-final" and back["phase"] == "db-roundtrip"
    assert all(back[k] == v for k, v in last.items() if k != "phase")
    assert load(f"legacy-{port}.json") == {
        "before": 7, "oldSessions": 3, "oldBooks": 6, "after": 7,
        "oldPdfs": 6, "newPdfs": 6, "version": 1
    }
    offline = load(f"offline-{port}.json")
    assert offline["offline"] and offline["fonts"] == "loaded" and offline["nav"] == offline["books"] == 6
    return last["revisions"]


def screens(platform, count):
    rows = load(platform + "-screens.json")
    assert len(rows) == count == len({r["id"] for r in rows})
    for row in rows:
        assert row["overflow"] <= 1
        if platform != "xiaomi":
            r1 = load("../pairs/" + platform + "/r1/" + row["id"] + ".json")
            assert all(r1[k] == row[k] for k in ("state", "width", "height", "theme"))
        if row["state"] == "ratings":
            assert len(row["ratings"]) == 4 and all(b[-1] for b in row["ratings"])


def main():
    for file, digest in load("hashes.json").items():
        assert wave.digest(ROOT / file) == digest, file
    assert "SLICE4_QA_PASS=True" in wave.read("gate.txt")
    scans = wave.read("scans.txt")
    assert scans.count("chrono=0") == 3 and "no leaks found" in scans
    assert load("build.json")["dist"] == load("../run.json")["dist"]
    packages = load("android-package.json")
    for run, qa in [("phone", "qa-arm64"), ("wfivefix", "qa-x86_64")]:
        assert packages[run]["libs"] == packages[qa]["libs"]
        assert packages[run]["installed"] == packages[run]["apk"]
    for apk in packages.values():
        assert apk["signatureV2"] and apk["aligned"] and not apk["prohibitedPermissions"]
        assert not (apk["allowBackup"] or apk["extractNativeLibs"] or apk["usesCleartextTraffic"])
    phone = load("xiaomi-db.json")
    for label in ("original", "0", "1", "2", "3"):
        assert wave.digest(ROOT / f"xiaomi-pixel-{label}.png") == wave.digest(ROOT / f"android-pixel-{label}.png")
    assert phone["version"] == [["1"]] and phone["quick_check"] == [["ok"]] and not phone["foreignKeys"]
    assert phone["uniqueAttempts"] == [["1"]] and ["completed", "20", "0"] in phone["exam"]
    assert phone["question_revisions"] == "20" and ["done", "10"] in phone["runs"]
    assert [z["pdf"] for z in phone["zip"] if z["CRC"] == "ok"] == [6, 0]
    for port, platform, size in [(9572, "windows", 114), (9573, "android", 34), (9574, "xiaomi", 27)]:
        screens(platform, size)
        routes(port)
        if platform != "xiaomi":
            assert database(platform, port) == phone["revisionHash"]
    focus()
    for port in (9572, 9573, 9582, 9583):
        for series in ("pdf", "second", "fetch"):
            doc = load(f"{series}-{port}.json")
            assert len(doc["times"]) == 20
            for key in ("open", "first", "warm", "jump"):
                values = sorted(row[key] for row in doc["times"])
                assert values[18] == doc["stats"][key]["p95"]
                assert (values[9] + values[10]) / 2 == doc["stats"][key]["median"]
    print("W5_RECHECK_OK · Chỉ xác nhận các phép kiểm có hồ sơ. G6 chưa chấm.")


if __name__ == "__main__":
    main()
