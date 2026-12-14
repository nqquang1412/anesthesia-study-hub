"""Tái tính hai phiếu nội bộ và xác minh bằng chứng bổ sung Wave 5."""
import json
import hashlib
import re
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path

if not __debug__:
    raise SystemExit("Không chạy với -O")
ROOT = Path(__file__).resolve().parent
W = ROOT.parent
E = ROOT / "evidence"


def load(p):
    return p.read_text(encoding="utf-8-sig")


def doc(p):
    return json.loads(load(p))


def verify():
    a, b = [doc(E / f"ime-{port}.json") for port in (9592, 9593)]
    for state in (a, b):
        assert state["offline"] and state["fonts"] == "loaded" and state["books"] == 7
        assert state["literal"][1] == "gaay mee ga6y me6"
        assert state["draft"] == state["committed"] == ["cmdSearchInput", "Gây mê", "Tổng quan", True]
        assert state["dismissed"] and ["keydown", 229, True, True] in state["keys"]
    db = doc(E / "db.json")
    assert db["schema"] == 1 and db["check"] == "ok" and db["fk"] == 0
    assert db["sha"] == [doc(E / (n + ".json"))["archiveSha256"] for n in ("create", "send-android")]
    assert doc(E / "receive-android.json")["eventsApplied"] == 1
    assert doc(E / "rename.json")["updated"]
    back = doc(E / "return.json")
    assert back["singleUpdatedDeck"] and back["repeat"]["eventsApplied"] == 0
    resume = doc(E / "resume.json")
    sequence = [back["first"], back["repeat"]]
    sequence += [r["apply"] for r in doc(E / "dependencies.json") + resume["report"]]
    assert [r["eventsDeferred"] for r in sequence] == [164, 163, 157, 157, 123, 0]
    assert sum(n for _, n in db["applied"]) == resume["repeat"]["eventsSkipped"] == 167
    assert resume["repeat"]["eventsApplied"] == resume["repeat"]["eventsDeferred"] == 0
    assert doc(E / "send-android.json")["eventCount"] == 167
    cases = json.loads(load(W / "cases.js").split("=", 1)[1].strip().rstrip(";"))
    for os, entries in cases.items():
        assert len(entries) == (141 if os == "windows" else 37)
        traces = {r["name"]: r["details"] for r in map(json.loads, load(W / "recheck" / (os+".jsonl")).splitlines())}
        for key in ("image-double-grade", "reopen-geometry", "osce-branch-pause-resume-discard", "Alt+1…6", "focus-tab-modal", "reload-exam"):
            assert traces[key]
        assert traces["timeout"]["reason"] == "timeout"
        for version in ("r1", "app"):
            stats = [0, 0]
            for case, _ in entries:
                path = W / "pairs" / os / version / case
                meta = doc(path.with_suffix(".json"))
                assert path.with_suffix(".png").stat().st_size > 0 and meta["overflow"] <= 1
                if meta["state"] not in ("cards","ratings"):
                    continue
                items = [r for r in meta["buttons"] if re.match(r"^(Hiện đáp án|Lại|Khó|Tốt|Dễ)(\n|$)", r[0] or "")]
                stats[0] += sum(r[-1] for r in items)
                stats[1] += 1 if meta["state"] == "cards" else 4
            print(os, version, "lệnh lật/chấm có tâm nhận chạm", stats)
            if version == "app":
                assert stats[0] == stats[1] > 0


def scores(n):
    ballot = doc(ROOT / f"ASH-W5-{n}.json")
    assert ballot["author"] == "Codex" and ballot["reviewer"] == str(n)
    marks = {}
    fields = dict(zip(["Bố cục","Cấp bậc","Chữ","Căn hàng","Màu","Mật độ","Nhất quán","Luồng","Bản sắc"], [15,15,10,10,10,10,10,15,5]))
    for key, r in ballot["rows"]:
        who, os, rest = key.split("/", 2)
        group, side = rest.rsplit("/", 1)
        assert who == str(n) and side in ("A", "B") and r["note"].strip()
        assert os == ("android" if group == "Android riêng" else "windows")
        app = (side == "B") == ((os == "windows") == (n == 1))
        assert (group, app) not in marks and all(0 <= r[k] <= limit for k, limit in fields.items())
        marks[group, app] = sum(D(str(r[k])) for k in fields)
    assert len(marks) == 22
    for app in (False, True):
        def get(group):
            return marks[group, app]
        marks["QBank", app] = (7*get("Tutor/Split")+3*get("Exam/Review")) / 10
        marks["Desktop", app] = sum(get(g)*weight for g,weight in zip(
            ["QBank","PDF/Studio","Tổng quan/Setup","Thẻ","OSCE/Sổ tay","Shell/Palette","Cài đặt"],
            [25,20,15,15,10,10,5])) / 100
    return marks


def fmt(value):
    return str(value.quantize(D("0.01"), rounding=ROUND_HALF_UP)).replace(".", ",")


def compare():
    x,y = scores(1), scores(2)
    assert x.keys() == y.keys()
    rows = []
    for name, app in x:
        if app:
            continue
        a,b,c,d = x[name,False],x[name,True],y[name,False],y[name,True]
        numbers = [a,b,c,d,(a+c)/2,(b+d)/2,(b+d-a-c)/2]
        rows.append("| "+name+" | "+" | ".join(map(fmt,numbers))+" |")
    return "\n".join(rows)


if __name__ == "__main__":
    verify()
    table = compare()
    print(table)
    if (ROOT / "REPORT.md").exists():
        assert table in load(ROOT / "REPORT.md")
    if (ROOT / "hashes.json").exists():
        for path, h in doc(ROOT / "hashes.json").items():
            assert hashlib.sha256((ROOT/path).read_bytes()).hexdigest() == h
