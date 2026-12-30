import { PNG } from 'pngjs';
import { SaxesParser } from 'saxes';
import { Missing, need } from './common.mjs';

export function parse(xml, pkg) {
  const allowed = Array.isArray(pkg) ? pkg : [pkg];
  const nodes = [];
  const parser = new SaxesParser();
  const parents = [];
  let root;
  parser.on('opentag', ({ name, attributes: attr }) => {
    root ??= name;
    const parent = parents.at(-1)?.label;
    const label = (attr.text || attr['content-desc'] || attr['container-title'] || attr['pane-title'] || '').trim();
    const matchedPkg = allowed.includes(attr.package);
    const entry = { label:matchedPkg ? label || parent : '', dialog:parents.at(-1)?.dialog };
    parents.push(entry);
    if (name !== 'node') return;
    const b = attr.bounds?.match(/-?\d+/g)?.map(Number);
    if (!matchedPkg || !attr.class || b?.length !== 4) {
      if (entry.dialog) entry.dialog.incomplete = true;
      return;
    }
    const node = {
      label, parent, focused: attr.focused === 'true',
      ...(attr.class.endsWith('.EditText') && { value: attr.text }),
      ...((attr['hint-text'] || attr.hint) && { hint:(attr['hint-text'] || attr.hint).trim() }),
      desc: (attr['content-desc'] || '').trim(), checked: attr.checked === 'true',
      cls: attr.class.split('.').at(-1), b,
      visible: b[2] > b[0] && b[3] > b[1],
      clickable: attr.clickable === 'true' && attr.enabled !== 'false',
    };
    // Nhãn cha có thể đổi ở mỗi cấp. Dùng vị trí đóng thẻ để lấy đủ cây con của dialog.
    if (['Dialog','AlertDialog'].includes(node.cls)) entry.opened = entry.dialog = node;
    if (entry.dialog) {
      node.scrollable = attr.scrollable === 'true';
      node.horizontal = node.cls === 'HorizontalScrollView' || (node.scrollable && attr.orientation === 'horizontal');
    }
    nodes.push(node);
  });
  parser.on('closetag', () => {
    const { opened } = parents.pop();
    if (opened) opened.subtreeEnd = nodes.length;
  });
  try { parser.write(xml).close(); }
  catch { throw new Missing('XML UI Android không hợp lệ'); }
  need(root === 'hierarchy', 'Thiếu cây UI Android');
  need(nodes.length > 4, 'Không đủ node của gói QA');
  return nodes;
}

export const flashcardNavRx = /^(?:Thẻ|Thẻ ghi nhớ)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*Thẻ ghi nhớ)?$)/;
// Trước #388, nhãn đầy đủ "OSCE & Sổ tay" có thể nằm sau số trạm đến hạn.
export const osceNavRx = /^OSCE(?: & Sổ tay)?(?:\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*OSCE & Sổ tay)?)?$/;

export function find(nodes, regex, cls) {
  return nodes.find(n => n.visible && (!cls || n.cls === cls) && regex.test(n.label));
}
export function bounds(nodes, regex, cls) {
  return need(find(nodes, regex, cls), 'Thiếu node ' + regex.source).b;
}

export function overlap(a, b) {
  return Math.min(a[2], b[2]) > Math.max(a[0], b[0])
    ? Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])) : 0;
}

export function studioBounds(nodes) {
  const dialogNode = find(nodes, /^Điểm yếu$/, 'Dialog')
    ?? (find(nodes, /^Đóng phân tích$/, 'Button')
      ? nodes.find(n => n.visible && n.cls === 'AlertDialog' && (!n.label || /^Điểm yếu$/.test(n.label)))
      : null);
  return need(dialogNode, 'Thiếu node ^Điểm yếu$').b;
}

export function measure(nodes, windowDump) {
  const status = Array.isArray(windowDump) ? windowDump :
    need(windowDump?.match(/(?:type|mType)=statusBars\b[^\n]*?frame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/i),
      'Thiếu frame statusBars').slice(1).map(Number);
  const sheet = studioBounds(nodes);
  const filters = [
    () => find(nodes, /^Chuyên đề$/)?.b ?? bounds(nodes, /^Mọi chuyên đề$/),
    () => find(nodes, /^Bài$/)?.b ?? bounds(nodes, /^Mọi bài$/),
  ].map(fn => fn());
  const summary = bounds(nodes, /^\d+ mục · .*câu/);
  const chips = [/^Chuyên đề yếu$/, /^Đúng nhưng chậm$/, /^Hay sai$/].map(rx => bounds(nodes, rx));
  const first = bounds(nodes, /^Đường thở · /, 'TextView');
  const px = {
    status: overlap(status, sheet),
    filterSummary: filters.map(b => overlap(b, summary)),
    chipSummary: chips.map(b => overlap(b, summary)),
    chipFirst: chips.map(b => overlap(b, first)),
  };
  const header = [...filters,...chips,summary];
  const pairs = header.flatMap((box,i) => header.slice(i+1).map((other,j) =>
    ({ i, j:i+j+1, px:overlap(box,other) })));
  return { sheet, status, filters, summary, chips, first, px, pairs,
    bug: pairs.some(pair => pair.px > 0) || Object.values(px).flat().some(v => v > 0) };
}

// Nền chính trên phoneL. Bỏ thanh hệ thống và lấy trung vị nhiều vùng.
export function brightness(buf) {
  const { width, height, data } = PNG.sync.read(buf);
  const samples = [];
  for (let y = Math.floor(height * .12); y < height * .86; y += 18) {
    for (let x = 4; x < width; x += 17) {
      const k = (y * width + x) * 4;
      samples.push(Math.round((data[k] + data[k + 1] + data[k + 2]) / 3));
    }
  }
  return samples.sort((a,b) => a-b)[Math.floor(samples.length / 2)];
}

export function classifyTheme(buf) {
  const v = brightness(buf);
  need(v > 185 || v < 85, 'Chưa xác định nền Android');
  return v > 185 ? 'ivory' : 'dark';
}

// Lề trái Cài đặt trên phoneL, x=18. Màu đối chiếu từ V9-t2, ảnh baseline và UI v2.
export function settingsTheme(buf) {
  const { width, height, data } = PNG.sync.read(buf);
  const x = Math.round(width / 60);
  const votes = { ivory: 0, dark: 0 };
  for (let i = 1; i <= 8; i++) {
    const k = (Math.round(height * i / 10) * width + x) * 4;
    const matches = (rgb, tol = 4) => rgb.every((v, j) => Math.abs(data[k + j] - v) <= tol);
    if (matches([251,249,245]) || matches([251,252,253], 2)) votes.ivory++;
    if (matches([22,26,32]) || matches([16,21,28], 2)) votes.dark++;
  }
  return { theme: votes.ivory >= 6 ? 'ivory' : votes.dark >= 6 ? 'dark' : null, votes };
}

// threadtime (có hoặc không có epoch), hoặc time của audit v0.3.0.
export function logEntry(line) {
  return (line.match(/^\s*(?:\d+\.\d+|\d\d-\d\d\s+[\d:.]+)\s+(?<sender>\d+)\s+\d+\s+\w\s+(?<tag>\S+?)\s*:\s*(?<message>.*)$/)
    ?? line.match(/^\d\d-\d\d\s+[\d:.]+\s+\w\/(?<tag>\S+?)\s*\(\s*(?<sender>\d+)\):\s*(?<message>.*)$/))?.groups;
}

// Chỉ nhận bản tin có cấu trúc. PID của crash_dump khác PID nạn nhân.
// Giữ phần đầu tombstone trong RAM đến khi xác nhận được nạn nhân.
export function scopedLog(text, name, pid, reopenedPid, marks = []) {
  const app = new Set([pid, reopenedPid].filter(Boolean).map(String));
  const component = name + '/app.anesthesiastudyhub.rs.MainActivity';
  const full = new Set([component, ...(name.endsWith('.w4qa') ? [] : [name + '/.MainActivity'])]);
  const crashes = new Map(), rows = [];
  let started = !marks.length;
  for (const line of text.split(/\r?\n/)) {
    const entry = logEntry(line);
    if (!entry) continue;
    const { sender, tag, message } = entry;
    const mark = marks.findIndex(m => m && m.tag === tag && m.marker === message);
    if (mark === 0) started = true;
    if (!started) continue;
    if (mark >= 0) {
      rows.push({ line, ...entry, mark: true });
      continue;
    }
    if (tag.startsWith('ASH_QA_')) continue;
    const row = { line, ...entry };
    if (tag === 'ActivityManager') {
      const launch = message.match(/^Start proc (\d+):([^/\s]+)\//);
      // Không nhận hậu tố gói gần giống hoặc process phụ (gói:renderer).
      if (launch?.[2] !== name && !message.split(/[^\w.$:]+/).some(word =>
        word === name || word === name + ':' || word.replace(/^\d+:/,'') === name)) continue;
      if (launch?.[2] === name) app.add(launch[1]);
      const death = message.match(/^Process (\S+) \(pid (\d+)\) has died\b/);
      if (death && (death[1] !== name || !app.has(death[2]))) continue;
    } else if (tag === 'am_anr' || tag === 'am_crash') {
      // events của system_server: [user, PID, process, flags, reason].
      const anr = message.match(/^\[\s*\d+\s*,\s*(\d+)\s*,\s*([^,\s]+)\s*,.*\]$/);
      if (!anr || !app.has(anr[1]) || anr[2] !== name) continue;
    } else if (tag.startsWith('wm_on_')) {
      if (!app.has(sender) || message.split(',')[1]?.trim() !== 'app.anesthesiastudyhub.rs.MainActivity') continue;
    } else if (tag.startsWith('wm_') || tag === 'ActivityTaskManager') {
      const fields = message.replace(/: (?=\+?\d)/g,' ').split(/[\s,\[\]{}]+/);
      if (!fields.some(f => full.has(f))) continue;
    } else if (!app.has(sender)) {
      if (tag === 'DEBUG') {
        if (/^\*\*\* \*\*\* \*\*\*/.test(message)) crashes.set(sender, []);
        const victim = message.match(/^pid:\s*(\d+),/i);
        if (victim) {
          const head = crashes.get(sender);
          crashes.delete(sender);
          if (!app.has(victim[1])) continue;
          if (head) rows.push(...head);
          crashes.set(sender, null);
        }
        const pending = crashes.get(sender);
        if (pending !== null) {
          if (pending && pending.length < 24) pending.push(row);
          continue;
        }
      } else if (tag !== 'libc' || !/Fatal signal|FORTIFY|SIGABRT/i.test(message) ||
          !app.has(message.match(/\bpid\s*[:=]?\s*(\d+)\b/i)?.[1])) continue;
    }
    rows.push(row);
  }
  return { rows, started };
}

export function logSummary(text, name, pid, reopenedPid, marker, markerTag = 'ASH_QA_V9') {
  const { rows, started } = scopedLog(text, name, pid, reopenedPid, marker ? [{ tag: markerTag, marker }] : []);
  need(started, 'Thiếu mốc ' + (markerTag === 'ASH_QA_EXIT' ? 'DIAG-EXIT' : markerTag.replace(/^ASH_QA_/, '')) + ' trong logcat');
  const counts = { FORTIFY: 0, fatal: 0, died: 0, ANR: 0 };
  let lines = 0;
  for (const { tag, message, mark } of rows) {
    if (mark) continue;
    if (tag === 'am_anr') counts.ANR++;
    else if (tag === 'am_crash') counts.fatal++;
    else if (tag === 'ActivityManager') {
      if (/^Process \S+ \(pid \d+\) has died\b/.test(message)) counts.died++;
      else if (message.match(/^ANR in ([^\s(]+)/)?.[1] === name) counts.ANR++;
    } else {
      if (/\bFORTIFY\b/.test(message)) counts.FORTIFY++;
      if (/\bANR\b/.test(message)) counts.ANR++;
      if (/Fatal signal|\bSIGABRT\b|FATAL EXCEPTION|Abort message/i.test(message)) counts.fatal++;
    }
    lines++;
  }
  return { package: name, lines, ...counts };
}

// Mỗi vòng có đúng một lượt fast. Chỉ theme ở chế độ thường kèm control 15 s.
export function v9Summary(trials, repeat, ops = ['theme']) {
  const strict = trials.some(t => t.strict);
  const source = t => t.logcatStatus ?? 'NOT_TESTED';
  const groups = Object.groupBy(trials, t => t.round);
  const rounds = Array.from({ length: repeat }, (_, i) => {
    const rows = groups[i + 1] ?? [];
    const fast = rows.find(t => t.mode === 'fast');
    const op = fast?.op ?? ops[i % ops.length];
    const complete = !!fast && (strict || op !== 'theme' || rows.some(t => t.mode === 'control'));
    const either = key => rows.some(t => t[key]) ? true
      : complete && rows.every(t => t[key] === false) ? false : null;
    const status = rows.some(t => t.status === 'HARNESS_ERROR') ? 'HARNESS_ERROR'
      : rows.some(t => t.status === 'PRODUCT_BUG_REPRODUCED') ? 'PRODUCT_BUG_REPRODUCED'
      : complete && rows.every(t => t.status === 'PASS') ? 'PASS' : 'NOT_TESTED';
    const stopValid = !fast?.forceStop || (fast.reopenMode === 'cold' && fast.pidChanged === true &&
      Number.isFinite(fast.exitToForceStopMs) && fast.exitToForceStopMs >= 0 && fast.exitToForceStopMs <= 200);
    const valid = complete && fast.timing === 'đạt ngưỡng nhắm' &&
      (!strict || (fast.signal?.confirmed === true && fast.lastActionToExitMs > 0 && fast.lastActionToExitMs <= 500 &&
        fast.timingSource === 'topResumedActivity' && !fast.earlyExit && stopValid)) &&
      rows.every(t => ['PASS','PRODUCT_BUG_REPRODUCED'].includes(t.status) && t.backExited &&
        (t.logcatStatus === 'EVENTS_ONLY'
          ? t.logcat?.events?.anchors > 0 && ['am_proc_died','am_crash','am_anr','am_kill']
              .every(tag => Number.isSafeInteger(t.logcat.events[tag])) && t.crashEvidence?.status === 'PASS' &&
            t.firstBackToExitMs >= t.lastBackToExitMs && t.logcat.events.am_anr === 0 &&
            t.lastBackToExitMs > 0 && t.lastActionToExitMs > t.firstBackToExitMs && t.lastActionToBackMs > 0
          : (t.logcatStatus === 'LOGCAT' && t.logcat?.lines > 0 && t.logcat.ANR === 0 && !(t.logcat.events?.am_anr > 0) &&
            t.lastActionToExitMs > 0 && t.lastBackToExitMs > 0)) &&
        typeof t.lostChange === 'boolean' && typeof t.abort === 'boolean');
    return { round: i + 1, op, status, valid, timing: fast?.timing ?? 'chưa đo',
      logSources:rows.map(source),
      anchors:fast?.logcat?.events?.anchors ?? null,
      appliedToExitMs:fast?.appliedToExitMs ?? null, exitToForceStopMs:fast?.exitToForceStopMs ?? null,
      backGapsMs:fast?.backGapsMs ?? [], earlyExit:fast?.earlyExit ?? false,
      lastActionToBackMs: fast?.lastActionToBackMs ?? null, lastActionToExitMs:fast?.lastActionToExitMs ?? null,
      firstBackToExitMs:fast?.firstBackToExitMs ?? null, lastBackToExitMs:fast?.lastBackToExitMs ?? null,
      lastBackToExitErrorMs:fast?.lastBackToExitErrorMs ?? null,
      timingSource:fast?.timingSource ?? null, backCount:fast?.backs?.length ?? 0,
      abort: either('abort'), lostChange: either('lostChange') };
  });
  const totals = (rows, expected = rows.length) => ({
    abort: rows.filter(t => t.abort).length, lostChange: rows.filter(t => t.lostChange).length,
    abortUnknown:expected - rows.filter(t => typeof t.abort === 'boolean').length,
    lossUnknown:expected - rows.filter(t => typeof t.lostChange === 'boolean').length,
    notTested: expected - rows.filter(t => t.status !== 'NOT_TESTED').length,
  });
  const byMode = ['fast','control'].map(mode => {
    const rows = trials.filter(t => t.mode === mode);
    const total = mode === 'fast' ? repeat : strict ? 0 : rounds.filter(r => r.op === 'theme').length;
    const toBackMs = rows.map(t => t.lastActionToBackMs).filter(Number.isFinite);
    return { mode, total, ...totals(rows, total), toBackMs,
      exitToForceStopMs:rows.map(t => t.exitToForceStopMs).filter(Number.isFinite),
      appliedToExitMs:rows.map(t => t.appliedToExitMs).filter(Number.isFinite),
      backGapsMs:rows.flatMap(t => t.backGapsMs ?? []),
      firstBackToExitMs:rows.map(t => t.firstBackToExitMs).filter(Number.isFinite),
      lastActionToExitMs:rows.map(t => t.lastActionToExitMs).filter(Number.isFinite),
      lastBackToExitMs:rows.map(t => t.lastBackToExitMs).filter(Number.isFinite) };
  }).filter(m => m.total);
  const counts = rows => ({
    validRounds: rows.filter(r => r.valid).length,
    passedRounds: rows.filter(r => r.valid && r.status === 'PASS').length,
    outsideTarget: rows.filter(r => r.timing === 'ngoài ngưỡng nhắm').map(r => r.round),
    invalid: rows.filter(r => r.timing === 'không hợp lệ' || r.exitToForceStopMs > 200).map(r => r.round),
  });
  const byOp = ops.map(op => {
    const rows = rounds.filter(r => r.op === op);
    return { op, total: rows.length, ...totals(rows), ...counts(rows),
      lastActionToBackMs: rows.map(r => r.lastActionToBackMs).filter(Number.isFinite),
      firstBackToExitMs:rows.map(r => r.firstBackToExitMs).filter(Number.isFinite),
      lastActionToExitMs:rows.map(r => r.lastActionToExitMs).filter(Number.isFinite),
      lastBackToExitMs:rows.map(r => r.lastBackToExitMs).filter(Number.isFinite) };
  });
  const logSources = Object.fromEntries(Object.entries(Object.groupBy(trials,source)).map(([k,v]) => [k,v.length]));
  const sources = Object.keys(logSources);
  const sampled = trials.filter(t => source(t) === 'EVENTS_ONLY');
  const events = Object.fromEntries(['anchors','am_proc_died','am_crash','am_anr','am_kill','forceStopDeaths','forceStopKills'].map(tag => {
    const values = sampled.map(t => t.logcat?.events?.[tag]);
    return [tag,values.length && values.every(Number.isSafeInteger) ? values.reduce((a,b) => a+b) : null];
  }));
  return { repeat, strict, logSources, logcatStatus:sources.length > 1 ? 'MIXED' : sources[0] ?? 'NOT_TESTED',
    ...(sampled.length && { events }),
    ...totals(rounds), ...counts(rounds), rounds, byMode, byOp };
}
