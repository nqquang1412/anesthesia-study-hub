"""Khảo sát tệp trong repo. Chỉ đọc PNG audit, source CSS/TSX và báo cáo."""
from pathlib import Path
import csv, hashlib, struct, re, collections
here=Path(__file__).resolve().parent
root=here.parents[4]
def table(name, columns, rows):
    with (here/name).open("w",encoding="utf-8",newline="") as file:
        w=csv.writer(file)
        w.writerow(columns.split())
        w.writerows(rows)
png=[]
for p in sorted((root/'docs/review/ui-ux-audit').glob("*.png")):
    blob=p.read_bytes()
    assert blob[:8]==b'\x89PNG\r\n\x1a\n'
    png.append((p.name,*struct.unpack('>II',blob[16:24]),hashlib.sha256(blob).hexdigest()))
table("baseline.csv","file width_px height_px sha256",png)
print(len(png),len(set(x[-1] for x in png)),collections.Counter(x[1:3] for x in png))
for sha,n in collections.Counter(x[-1] for x in png).items():
    if n>1: print([x[0] for x in png if x[-1]==sha])
counts=[]
for f in sorted((root/'src').rglob('*.css')):
    s=re.sub(r'/\*.*?\*/','',f.read_text(encoding="utf8"),flags=re.S)
    v=[len(re.findall(pattern,s,re.I)) for pattern in [r'#[a-f0-9]{3,8}\b',r'#c(?:8553d|35039)',r'min-height:\s*48px',r'font-weight:\s*(?:550|650)',r'@media',r'@container',r'var\(--']]
    counts.append([str(f.relative_to(root).as_posix()),*v])
table('css.csv','file hex terracotta minH48 weight550_650 media container var',counts)
print(counts)
def ratio(a,b):
    def lum(h):
        vals=[int(h[k:k+2],16)/255 for k in (0,2,4)]
        return sum(w*(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4) for w,c in zip((.2126,.7152,.0722),vals))
    l,h=sorted([lum(a),lum(b)])
    return round((h+.05)/(l+.05),3)
for a,b in [('C35039','FFFDF9'),('C8553D','FFFDF9'),('B84730','FBF9F5'),('1F1B16','FBF9F5'),('EDEDED','161A20')]:
    print(a,b,ratio(a,b))
