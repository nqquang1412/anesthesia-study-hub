// Chỉ gửi tên loại cố định và các cạnh CSS qua CDP. Không lấy selector từ DOM.
const selectors = {
  today: '.dash-header-meta > .panel-sub',
  autoBackup: '[data-testid="verified-backups-list"] .settings-row:has([data-testid^="backup-kind-ash_backup_auto_"])',
  fsrsStatus: '[data-testid="fsrs-saved-status"]',
  fsrsDock: '.fsrs-row--dock[role="group"]',
  fsrsCards: '[role="group"][aria-label="Chấm mức độ nhớ FSRS-5"]',
  sessionUpdated: '.resumable-card .panel-sub',
  sessionTitle: '.resumable-card p[title], [aria-label="Các phiên học gần đây"] article .truncate',
};
const kinds = new Set([...Object.keys(selectors), 'date', 'time', 'weekday', 'relative', 'backupName']);

export function validRect(rect, width, height) {
  const { x, y, width: w, height: h } = rect ?? {};
  return [x, y, w, h].every(Number.isSafeInteger) && x >= 0 && y >= 0 && w > 0 && h > 0 &&
    x + w <= width && y + h <= height;
}

// Khung WebView chỉ cần hình học. Vùng che trong manifest phải rõ nguồn.
export function validMask(rect, width, height) {
  return validRect(rect, width, height) && (kinds.has(rect.kind) || rect.kind === 'ime');
}

function compatible(a, b) {
  if (a.kind !== b.kind) return false;
  const ar = a.x + a.width, ab = a.y + a.height, br = b.x + b.width, bb = b.y + b.height;
  if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(ar - br), Math.abs(ab - bb)) > 4) return false;
  const intersection = Math.max(0, Math.min(ar, br) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(ab, bb) - Math.max(a.y, b.y));
  return intersection / (a.width * a.height + b.width * b.height - intersection) >= .9;
}

// Ghép một-một các rect đã kiểm tra, độc lập thứ tự DOM. Nếu hai rect cùng
// khớp một đích, thử chuyển cặp đã ghép sang đích khác trước khi báo lệch.
export function sameMaskGeometry(base, head) {
  if (base.length !== head.length) return false;
  const matched = new Map();
  function match(rect, seen) {
    return head.some((other, i) => {
      if (seen.has(i) || !compatible(rect, other)) return false;
      seen.add(i);
      if (matched.has(i) && !match(matched.get(i), seen)) return false;
      matched.set(i, rect);
      return true;
    });
  }
  return base.every(rect => match(rect, new Set()));
}

// Chỉ nhận cặp thanh chấm trọn hàng + trạng thái neo đáy của màn Giải thích.
function fsrsFooter({ manifest: m, cell: c }) {
  const g = c.maskGeometry;
  if (m.platform !== 'avd' || c.screen !== 'explanation' || c.status !== 'PASS' ||
      g?.dpr !== 2.75 || g.scale !== 1 ||
      g.visualX !== 0 || g.visualY !== 0 || g.frame?.x !== 0 || g.frame.y !== 0 ||
      g.frame.width !== 1080 || g.frame.height !== 2400) return;
  const dock = c.masks.find(r => r.kind === 'fsrsDock');
  const status = c.masks.find(r => r.kind === 'fsrsStatus');
  if (!dock || !status || dock.x !== 0 || dock.width !== g.frame.width) return;
  // CSS của workbench ở phoneL: nút 48 px, đệm 8 px, viền 1 px, gap 4 px.
  // projectMasks làm tròn ra ngoài nên chiều cao có thể dư một pixel ảnh.
  const gap = status.y - (dock.y + dock.height);
  const line = 16 * g.dpr;
  const inset = 8 * g.dpr;
  if (Math.abs(dock.height - (48 + 8 + 1) * g.dpr) > 1 || gap < 4 * g.dpr - 1 || gap > 4 * g.dpr ||
      status.x !== inset || Math.abs(g.frame.width - status.x - status.width - inset) > g.dpr ||
      status.height < line || status.height > 2 * line + 1) return;
  return { dock, status, line };
}

// Cả hai ô phải tự có số đo trong manifest của mình. Không dùng layout
// bổ sung của Palette hoặc lấy vùng che từ phía còn lại.
function directMeasurement({ cell, localPng }) {
  return localPng && ['CDP target', 'AX WebView'].includes(cell.maskGeometry.frame.source);
}

function phoneViewport({ cell }) {
  const v = cell.viewport;
  return (cell.width === undefined || cell.width === 1080) && (cell.height === undefined || cell.height === 2400) &&
    (!v || (v.dpr === 2.75 && Math.abs(v.width * v.dpr - 1080) <= v.dpr &&
      Math.abs(v.height * v.dpr - 2400) <= v.dpr));
}

// null: ghép được bình thường. Khi mask đổi, chỉ trả về ứng viên xuống dòng
// sau khi kiểm tra cả hai lượt. qa-diff còn phải kiểm pixel nếu khác bản.
export function maskChange(base, head, width, height) {
  if (sameMaskGeometry(base.cell.masks, head.cell.masks)) return null;
  const pair = [base, head];
  if (!pair.some(({ manifest, cell }) => manifest?.platform === 'avd' && cell.screen === 'explanation' &&
      cell.masks.some(r => r.kind === 'fsrsDock' || r.kind === 'fsrsStatus'))) return {};
  if (pair.some(({ cell }) => cell.masks.length !== 2)) return { rejected: 'geometry' };
  const m = base.manifest, n = head.manifest;
  if (!pair.every(({ manifest: run }) => run?.inputsVerified === true &&
      typeof run.apkSha256 === 'string' && /^[a-f0-9]{64}$/.test(run.apkSha256) &&
      typeof run.refSha === 'string' && /^[a-f0-9]{40}$/.test(run.refSha)) ||
      !/^[a-f0-9]{64}$/.test(m.seedSha256) || m.seedSha256 !== n.seedSha256 ||
      !m.webViewVersion || m.webViewVersion !== n.webViewVersion ||
      !base.cell.theme || base.cell.theme !== head.cell.theme) return { rejected: 'inputs' };
  const cross = m.apkSha256 !== n.apkSha256 || m.refSha !== n.refSha;
  const a = fsrsFooter(base), b = fsrsFooter(head);
  if (!a || !b || width !== 1080 || height !== 2400 || (cross && !pair.every(phoneViewport))) {
    return { rejected: 'geometry' };
  }
  if (cross && (!pair.every(directMeasurement) || typeof m.webViewVersion !== 'string' || !m.webViewVersion.trim() ||
      typeof base.cell.theme !== 'string' || !base.cell.theme.trim())) return { rejected: 'inputs' };
  const dy = b.status.y - a.status.y;
  if (Math.abs(dy) !== a.line || b.dock.y - a.dock.y !== dy || a.dock.height !== b.dock.height ||
      a.status.height - b.status.height !== dy || a.status.x !== b.status.x || a.status.width !== b.status.width) {
    return { rejected: 'geometry' };
  }
  return { mode: cross ? 'cross-commit' : 'same-build', dy,
    left: width - Math.ceil(6 * base.cell.maskGeometry.dpr), bottom: Math.min(a.dock.y, b.dock.y) };
}

// freeze/verify chỉ có hình học, không có bằng chứng pixel xuyên commit.
export function maskGeometryWarning(base, head, width, height) {
  const change = maskChange(base, head, width, height);
  if (!change) return null;
  return change.mode === 'same-build' ? 'FSRS_LINE_WRAP' : 'MASK_CHANGED';
}

// Hàm tự chứa, chạy trong WebView ngay trước ảnh. Nền dưới dialog vẫn có thể
// nhìn thấy dù inert/aria-hidden. Cắt theo khung cuộn để bỏ hàng khuất.
export function measureDom(rules) {
  const patterns = [
    ['backupName', /ash_backup_auto_/i],
    ['relative', /(?:\d+\s*(?:giây|phút|giờ|ngày|tuần|tháng|năm)\s+trước|vừa xong|hôm qua)/iu],
    ['weekday', /(?:Thứ\s+(?:Hai|Ba|Tư|Năm|Sáu|Bảy)|Chủ nhật|\bCN\b|\bT[2-7]\s+\d)/iu],
    ['time', /\b\d{1,2}:\d{2}\b/],
    ['date', /\b\d{1,2}\/\d{1,2}(?:\/\d{4})?\b/],
  ];
  const rects = [], covered = new Set();
  function add(el, kind) {
    if (covered.has(el) || !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') return;
    let { left, top, right, bottom } = el.getBoundingClientRect();
    // Khi câu lịch ôn đổi số dòng, cả mép trên và nền dải chấm bị đẩy.
    // Chỉ mở rộng đến viền footer nếu nhóm chiếm trọn hàng, giữ hàng điều hướng.
    if (kind === 'fsrsDock') {
      const bar = el.closest('.workbench-action-bar')?.getBoundingClientRect();
      if (bar && el.parentElement.nextElementSibling?.getBoundingClientRect().top >= bottom) {
        ({ left, top, right } = bar);
      }
    }
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (style.opacity === '0') return;
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const box = p.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    if (right > left && bottom > top && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight) {
      rects.push({ kind, left, top, right, bottom });
      covered.add(el);
    }
  }
  for (const [kind, selector] of Object.entries(rules)) {
    for (const el of document.querySelectorAll(selector)) {
      if (kind === 'sessionTitle' && !patterns.some(([, re]) => re.test(el.textContent))) continue;
      add(el, kind);
    }
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const match = patterns.find(([, re]) => re.test(node.data));
    if (!match) continue;
    let el = node.parentElement;
    if (!el || el.closest('script, style, noscript, template, [hidden]')) continue;
    // Bỏ qua bộ đếm tiến độ có dạng phân số.
    if (match[0] === 'date' && !/\/\d{4}\b/.test(node.data) &&
        /(?:\bCâu\s|Đã làm|Đang mở|\/\d+\s*(?:câu|bản|trang|thẻ)|\b0\/)/iu.test(el.textContent)) continue;
    let skip = false;
    for (let p = el; p; p = p.parentElement) {
      if (covered.has(p)) { skip = true; break; }
    }
    if (skip) continue;
    while (el && /^(inline|contents)$/.test(getComputedStyle(el).display)) el = el.parentElement;
    if (el && el !== document.body && el !== document.documentElement) add(el, match[0]);
  }
  const v = globalThis.visualViewport;
  return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, rects,
    visualX: v?.offsetLeft ?? 0, visualY: v?.offsetTop ?? 0, scale: v?.scale ?? 1 };
}

export const maskExpression = '(' + measureDom.toString() + ')(' + JSON.stringify(selectors) + ')';

// Rect ảnh nửa mở [x,x+width) × [y,y+height). Làm tròn ra ngoài sau
// khi đổi đơn vị. Không sao chép trường tùy ý từ CDP vào manifest.
export function projectMasks(sample, frame, dpr) {
  const { rects, visualX, visualY, scale } = sample;
  if (!Array.isArray(rects) || ![visualX, visualY, scale, dpr].every(Number.isFinite) ||
      dpr <= 0 || scale <= 0) throw new Error('mask-geometry');
  const { x, y, width, height } = frame;
  const px = css => x + (css - visualX) * dpr * scale;
  const py = css => y + (css - visualY) * dpr * scale;
  const masks = [];
  for (const { kind, left, top, right, bottom } of rects) {
    if (!kinds.has(kind) || ![left, top, right, bottom].every(Number.isFinite) ||
        left >= right || top >= bottom) throw new Error('mask-rect');
    const l = Math.max(x, Math.floor(px(left))), t = Math.max(y, Math.floor(py(top)));
    const r = Math.min(x + width, Math.ceil(px(right))), b = Math.min(y + height, Math.ceil(py(bottom)));
    if (r > l && b > t) masks.push({ kind, x: l, y: t, width: r - l, height: b - t });
  }
  return { masks, maskGeometry: { frame, dpr, visualX, visualY, scale } };
}
