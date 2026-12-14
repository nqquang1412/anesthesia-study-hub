"""Kiểm lại dữ liệu đo đã lưu. Không chạy ứng dụng hoặc truy cập Drive."""
from pathlib import Path
from statistics import median
import hashlib
import json
import re
from PIL import Image, ImageChops

if not __debug__:
    raise SystemExit("Không chạy với -O")

ROOT = Path(__file__).resolve().parent
E = ROOT / 'evidence'


def load(name):
    return json.loads((E / name).read_text(encoding='utf-8-sig'))


def stats(values):
    assert len(values) == 20 and min(values) >= 0
    return [round(v, 1) for v in [median(values), sorted(values)[18], max(values)]]


def bench(port):
    phone = port in (9574, 9594)
    def read_batches(key):
        names = sorted(E.glob(f'{key}-*-{port}.json'))
        assert len(names) == 2
        rows = [load(f.name) for f in names]
        assert all(len(g['times']) == 10 for g in rows)
        return rows

    raw = [load(f'arm-{port}.json')] if phone else read_batches('raster')
    hashes = raw[0]['hashes']
    assert len(hashes) == 4 and all(g['hashes'] == hashes for g in raw)
    samples = [v for group in raw for v in group['times']]
    assert all(0 < r['bytes'] < 96 * 1024**2 for r in samples)
    report = {'raster': {k: stats([r[k] for r in samples]) for k in samples[0]}}
    if not phone:
        reader = read_batches('reader')
        assert all(not any(g['metrics'].values()) for g in reader)
        rows = [v for g in reader for v in g['times']]
        for row in rows:
            assert [x['page'] for x in row] == [1, 450, 451, 450]
            for x in row:
                assert x['onScreen'] and int(x['current']) == x['page']
                assert (x['w'], x['h']) == (2448, 3168)
                assert x['mounted'] <= x['decoded'] <= x['shown'] <= x['all']
        for key in ['decoded', 'shown', 'all']:
            report[key] = [stats([r[i][key] for r in rows]) for i in range(4)]
        for key in ['retries', 'targetRetries']:
            report[key] = sum(x.get(key, 0) for r in rows for x in r)
    return hashes, report


def access():
    for before, after, expected in [(9596, 9592, 90), (9573, 9593, 126)]:
        for port in (before, after):
            groups = load(f'actual-{port}.json')
            assert len({(r['theme'], r['surface'], r['scale']) for r in groups}) == 9
            assert len({tuple(r['effective']) for r in groups}) == 3
            controls = [c for r in groups for c in r['controls']]
            assert len(controls) == expected
            assert all(c['hit'] and min(c['w'], c['h']) >= 48 for c in controls)
            assert min(c['fg'] for c in controls) >= 4.5
            assert min(c['ring'] for c in controls) >= 3
            assert all(float(c['outline'][:-2]) >= 2 for c in controls)
            border = min(c['border'] for c in controls if c['field'])
            assert (border >= 3) == (port == after)
        state = load(f'offline-{after}.json')
        assert state['offline'] and state['main'] and state['fonts'] == 'loaded'
        zoom = load(f'gesture-{after}.json')
        assert zoom['pageIndex'] == 3 and zoom['zoomPermille'] == zoom['after']['scale']
        assert len(zoom['after']['urls']) == 12
    for port in (9596, 9592):
        wide = load(f'wide-{port}.json')
        pressed = [c for r in wide for c in r['controls'] if c['pressed'] == 'true']
        assert len(pressed) == 9
        assert (min(c['border'] for c in pressed) >= 3) == (port == 9592)
    cold = load('cold.json')
    assert cold['offline'] and cold['main'] and cold['fonts'] == 'loaded'
    assert cold['amTotalTime'] > 0 and cold['books'] == 7
    assert cold['reader'] == {'offline': True, 'page': 4, 'images': [[1360, 1920]]}
    ax = load('windows-pdf-ax.json')
    assert len(ax) == 9 and any(x['control'] == 'ControlType.Edit' for x in ax)
    tiles = load('tiles-9593.json')
    assert len(tiles) == 12 and all(t['decoded'] and t['alpha'] == 13000 and t['nonWhite'] > 0 for t in tiles)
    for port in (9574, 9594):
        data = load(f'gboard-{port}.json')
        assert data['input'][-1].strip().lower() == 'gây mê'
        assert any(e[1] == 229 for e in data['events'])
    for platform in ('windows','android'):
        docs = load(f'{platform}-reader.json')
        assert len(docs) == 20
        for r in docs:
            assert r['same'] and r['page'] == '4' and r['scale'] == '1250'
            assert max(r['body'], r['main'], r['bar']) <= 1
            assert all(b[3] and min(b[:2]) >= 48 for b in r['buttons'])
    nodes = load('android-confirm-ax.json')
    samples = load('android-talkback.json') + load('android-buttons.json')
    assert nodes[4]['focus'] == 'true' and 'Quay lại' in nodes[4]['name']
    for i, pos in enumerate([None,0,1,2,3,4,3,2,2,3,4,5,4,3]):
        s = samples[i]
        assert s['bound'] and s['exploration'] and s['focused'] == s['app']
        expected = (0,0,1080,2400) if pos is None else tuple(map(int, re.findall(r'\d+', nodes[pos]['bounds'])))
        with Image.open(E / f'tb-{i}.png') as image:
            r,g,b = image.convert('RGB').split()
            green = ImageChops.darker(ImageChops.subtract(g,r), ImageChops.subtract(g,b))
            assert green.point(lambda v: 255 if v > 55 else 0).getbbox() == expected


def drive():
    send = load('drive-upload-a.json')['upload']
    receive = load('drive-return-b.json')['download']
    assert send['sha'] == receive['sha'] and send['size'] == 4034387 and receive['pages'] == 4
    db = load('drive-db.json')
    assert db['a'] == db['b'] == dict(sha=send['sha'], integrity='ok', version=1, fk=0, decks=1)
    for side in ('a', 'b'):
        doc = load(f'drive-verify-{side}.json')
        assert doc['singleUpdatedDeck'] and doc['render'] == [2448,3168]
        repeat = load(f'drive-repeat-{side}.json')
        assert repeat['singleUpdatedDeck'] and repeat['after']['pendingOutboxCount'] == 0
        assert len(repeat['runs']) == 2
        for r in repeat['runs']:
            assert r['uploadedEvents'] == r['applyReport']['eventsApplied'] == r['applyReport']['eventsDeferred'] == 0


if __name__ == '__main__':
    for name, digest in load('hashes.json').items():
        assert hashlib.sha256((E / name).read_bytes()).hexdigest() == digest, name
    assert 'SLICE4_QA_PASS=True' in (E / 'gate.txt').read_text(encoding='utf8')
    access()
    drive()
    results = {}
    for platform, old, new in [('Windows',9596,9592),('AVD',9573,9593),('Xiaomi',9574,9594)]:
        h0, before = bench(old)
        h1, after = bench(new)
        assert h0 == h1, platform
        results[platform] = dict(before=before, after=after)
    assert results == load('summary.json')
    print('Đã kiểm dữ liệu PDF, G3 và Drive. Không kết luận thay cho G6.')
