from pathlib import Path
import json
import hashlib
import itertools

if not __debug__:
    raise SystemExit("Không chạy với -O")

ROOT = Path(__file__).resolve().parent
E = ROOT / "evidence"


def read(file):
    return file.read_text(encoding="utf-8-sig")


def doc(name):
    return json.loads(read(E / (name + ".json")))


def verify_platform(platform):
    os = platform + "-"
    assets = doc(os + "assets")
    assert assets["books"] == 6 and assets["assets"] == doc("build")["assets"]
    before, after = doc(os+"before"), doc(os+"after")
    assert before["questions"] == after["questions"] == 5
    assert len(before["rows"]) == 4
    sizes = [(320,640),(360,800),(412,915),(700,600),(768,900),(960,640),(1280,820),(1440,900)]
    expected = set(itertools.product(("setup", "sync"), sizes, (100,150,200), ("light","dark","hybrid")))
    n = 0
    for row in after["rows"]:
        r = row["r"]
        expected.remove((row["stage"], (row["w"],row["h"]), row["scale"],row["theme"]))
        assert (r["width"],r["height"]) == (row["w"],row["h"])
        assert r["theme"] == ("light" if row["theme"] == "light" else "dark")
        assert r["scale"] == str(row["scale"]*16//100) + "px"
        assert r["assets"] in assets["assets"] and max(r["tabs"],r["overflow"]) <= 1
        assert len(r["controls"]) >= (4 if row["stage"] == "setup" else 10)
        for name, w, h, hit, clip in r["controls"]:
            assert name and hit and min(w,h) >= 48 and clip <= 1
            n += 1
    assert not expected and n == 1074
    for previous in before["rows"]:
        curr, = [row for row in after["rows"] if all(row[k] == previous[k] for k in ("stage","w","h","theme","scale"))]
        old,new = previous["r"],curr["r"]
        assert old["assets"] != new["assets"] and old["distance"] > new["distance"] > 0
        print(platform, previous["stage"], previous["w"], old["distance"], new["distance"])
    flow = doc(os+"flow")
    assert flow["start"][:2] == [True,"loaded"] and flow["start"][2] in assets["assets"]
    assert flow["browse"] == "tutor" and "Exam" in flow["exam"] and "90 phút" in flow["exam"]
    assert flow["retained"] == ["true","5"] and flow["restoreFocus"] == "backup-restore-dialog-btn"
    assert all(flow[k] for k in ("warning","edit","keyboard","include","noSession"))
    if platform == "android":
        assert flow["jump"]
    for key,names in [("setup",{"Mẫu đề","Bộ lọc","Chỉnh bộ lọc"}),("sync",{"Drive","Gói ZIP","Sao lưu","Khôi phục…","Kèm sách PDF khi xuất thủ công"})]:
        nodes = doc(os+key+"-ax")
        assert names <= {item["name"] for item in nodes}
    trace = {x["name"]:x["details"] for x in map(json.loads,read(E/(platform+".jsonl")).splitlines())}
    for key in ("cancel-picker","Alt+1…6","restore-cancel","Tutor+Cloze","practice-cancel-discard","osce-branch-pause-resume-discard","editor-draft"):
        assert trace[key]
    for key, size in [("small",84),("big",182)]:
        assert trace["calendar"][key] == dict(n=size,unique=size,clipped=0)
    assert trace["pdf-pages"] == ["2","4","1250"]
    assert [trace["highlight"][key] for key in ("before","added","removed")] == [0,1,0]
    reader = doc(os+"reader")
    assert len(reader) == 20
    for row in reader:
        assert row["page"] == "4" and row["same"] and row["scale"] == "1250"
        assert max(row["body"],row["main"],row["bar"]) <= 1
        assert all(b[-1] and min(b[:2]) >= 48 for b in row["buttons"])


if __name__ == "__main__":
    for name,digest in json.loads(read(ROOT / "hashes.json")).items():
        assert hashlib.sha256((E/name).read_bytes()).hexdigest() == digest, name
    gate = read(E/"gate.txt")
    for fragment in ("SLICE4_QA_PASS=True","DIST_OFFLINE_PASS=True","224 passed","JUnit tests=9 skipped=0 failures=0 errors=0","Rust workspace 215 passed","test bench_daily_auto_backup_from_env ... ok","test drive_resumes_a_650_mib_book ... ok"):
        assert fragment in gate, fragment
    assert gate.count("v2=True") == 4
    packages = doc("build")["artifacts"]
    for variant, other in (("wsix","qa-x86_64"),("phone","qa-arm64")):
        assert packages[f"v2-{variant}.apk"]["libs"] == packages[f"v2-{other}.apk"]["libs"]
    for platform in ["windows","android"]:
        verify_platform(platform)
    print("W6_EVIDENCE_OK")
