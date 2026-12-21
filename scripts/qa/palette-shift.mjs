// Chỉ căn Palette Windows. Với viewport DPR 1, tọa độ CSS trùng pixel ảnh.
function sameEnvironment({ manifest: m, cell: c }, reference) {
  const v = c.viewport;
  const nativeDpr = m?.environment?.[c.theme]?.native?.dpr;
  return m?.platform === 'win' && m.inputsVerified === true && c.status === 'PASS' &&
    c.screen === 'palette' && ['ivory','hybrid','obsidian'].includes(c.theme) &&
    c.file === 'win-' + c.theme + '-palette.png' && c.file === reference.cell.file &&
    c.scrollUnstable !== true && c.runningAnimations === 0 && c.reducedMotion === true &&
    v?.width === 1280 && v.height === 820 && Number.isFinite(v.dpr) && Math.abs(v.dpr - 1) < 1e-6 &&
    v.dpr === reference.cell.viewport.dpr &&
    Number.isFinite(nativeDpr) && nativeDpr > 0 &&
    nativeDpr === reference.manifest.environment?.[c.theme]?.native?.dpr &&
    /^[a-f0-9]{40}$/.test(m.refSha) && /^[a-f0-9]{64}$/.test(m.exeSha256) &&
    /^[a-f0-9]{64}$/.test(m.seedSha256) && typeof m.webView2Version === 'string' && !!m.webView2Version.trim() &&
    ['seedSha256','webView2Version'].every(k => m[k] === reference.manifest[k]);
}

const sameBuild = (a, b) => ['refSha','exeSha256'].every(k => a.manifest[k] === b.manifest[k]);
const fields = ['x','y','width','height'];

function stationary(t) {
  if (t.scrollTop !== 0 || !Number.isFinite(t.scrollHeight) || t.scrollHeight <= 0) return false;
  // Manifest FIX3 chỉ có scrollTop và scrollHeight.
  if (!['clientHeight','clientWidth','scrollWidth','scrollLeft'].some(k => Object.hasOwn(t, k))) {
    return t.scrollHeight <= Math.ceil(t.height);
  }
  return [t.clientHeight,t.clientWidth,t.scrollWidth].every(n => Number.isFinite(n) && n > 0) &&
    t.scrollHeight <= t.clientHeight && t.scrollWidth <= t.clientWidth && t.scrollLeft === 0;
}

function geometry({ toolbar: t, chips } = {}) {
  const box = r => r && fields.every(k => Number.isFinite(r[k])) && r.width > 0 && r.height > 0;
  if (!box(t) || t.x < 0 || t.y < 0 || t.x + t.width > 1280 || t.y + t.height > 820 ||
      !stationary(t) || !Array.isArray(chips) || chips.length !== 2 ||
      !chips.every(c => box(c) && c.x >= t.x && c.y >= t.y &&
        c.x + c.width <= t.x + t.width && c.y + c.height <= t.y + t.height) ||
      chips[0].x + chips[0].width > chips[1].x) return;
  return [t, ...chips];
}

function paletteGeometry(pair, donor) {
  if (!pair.every(entry => sameEnvironment(entry, pair[0]))) return;
  const cross = !sameBuild(...pair);
  const measured = pair.filter(({ cell }) => Object.hasOwn(cell, 'paletteLayout'));
  // Không mượn hình học từ bản khác hoặc từ phía còn lại khi so xuyên commit.
  if (cross && measured.length !== 2) return;
  let source = measured.length === 2 ? 'both' : measured[0] === pair[0] ? 'base' : 'head';
  if (!measured.length) {
    if (!donor || !sameEnvironment(donor, pair[0]) || !sameBuild(donor, pair[0]) ||
        !pair.some(e => e.cell.sha256 === donor.cell.sha256)) return;
    measured.push(donor);
    source = donor.manifestSha256;
  }
  const layouts = measured.map(e => geometry(e.cell.paletteLayout ?? {}));
  if (layouts.some(g => !g)) return;
  // Bù sai số biểu diễn nhị phân ngay tại biên 0,01 CSS px.
  const tolerance = cross ? .01 + Number.EPSILON * 1280 : 0;
  if (layouts[1]?.some((box, i) => fields.some(k => Math.abs(box[k] - layouts[0][i][k]) > tolerance))) return;
  const [toolbar, ...chips] = layouts[0];
  return { toolbar, chips, source, cross };
}

// Giữ nguyên hàng không có đối ứng. Không đọc ngoài hộp hay sửa PNG nguồn.
function translate(head, { left, top, right, bottom }, dy) {
  const data = Buffer.from(head.data);
  for (let y = top; y < bottom; y++) {
    if (y + dy < top || y + dy >= bottom) continue;
    const i = (y * head.width + left) * 4, j = i + dy * head.width * 4;
    head.data.copy(data, i, j, j + (right - left) * 4);
  }
  return { ...head, data };
}

// Ở 120 DPI, một pixel vật lý bằng 0,8 px trên ảnh CDP. So hai mép
// tại điểm giữa bằng nội suy dọc đối xứng, chỉ sau khi phép dịch nguyên
// đã đạt ngưỡng và khớp mọi pixel ngoài viền trong hộp.
function sampleEdges(base, head, shifted, band, edge, dy, distance) {
  const a = Buffer.from(base.data), b = Buffer.from(shifted.data);
  const step = dy * base.width * 4, w = distance / 2;
  // Hai hàng biên đã kiểm trên ảnh gốc, không đủ lân cận để nội suy.
  for (const y of [band.top, band.bottom - 1]) {
    const i = (y * base.width + band.left) * 4;
    head.data.copy(b, i, i, i + (band.right - band.left) * 4);
  }
  for (let y = band.top + 1; y < band.bottom - 1; y++) {
    for (let x = band.left; x < band.right; x++) {
      if (!edge(x, y)) continue;
      const i = (y * base.width + x) * 4;
      for (let k = i; k < i + 3; k++) {
        a[k] = Math.round(base.data[k] * (1 - w) + base.data[k - step] * w);
        b[k] = Math.round(head.data[k] * (1 - w) + head.data[k + step] * w);
      }
    }
  }
  return [{ ...base, data: a }, { ...head, data: b }];
}

// Nếu hai khoảng màu của hai hàng gốc rời nhau trên bất kỳ kênh nào,
// nội suy có thể làm mờ một hàng viền mới hoặc đổi màu thật.
function colorRangesOverlap(a, b, i, stepA, stepB) {
  for (let k = i; k < i + 3; k++) {
    if (Math.max(a[k], a[k + stepA]) < Math.min(b[k], b[k + stepB]) ||
        Math.max(b[k], b[k + stepB]) < Math.min(a[k], a[k + stepA])) return false;
  }
  return true;
}

// Kiểm tra trước và sau nội suy riêng cho hai bản khác nhau.
function crossEdges(base, head, raw, band, chips, separator, dy) {
  const { width, data: a } = base, b = head.data, step = dy * width * 4;
  function originalEdge(x, y) {
    // Phải có sai khác gốc ngay trên hai hàng đang so hoặc hàng kề chúng.
    // Nếu không, chính phép dịch đã tạo ra sai khác trên một dải phẳng.
    const changed = [-1, 0, 1, 2].some(offset => {
      const row = y + offset * dy;
      return row >= band.top && row < band.bottom && raw.flags[row * width + x] === 2;
    });
    return changed && colorRangesOverlap(a, b, (y * width + x) * 4, step, step);
  }
  function corner(x, y) {
    // Viền thẳng phải khớp. Chỉ giữ dư ở góc bo đã lệch trên ảnh gốc,
    // có chuyển màu ở cả hai phía và còn giao màu trên hai đoạn nội suy.
    const p = y * width + x, i = p * 4;
    return y < separator && raw.flags[p] === 2 && chips.some(c =>
      Math.min(Math.abs(x - c.x), Math.abs(x - c.x - c.width)) <= c.height / 4 &&
      Math.min(Math.abs(y - c.y), Math.abs(y - c.y - c.height)) <= c.height / 4) &&
      a.readUIntBE(i, 3) !== a.readUIntBE(i - step, 3) &&
      b.readUIntBE(i, 3) !== b.readUIntBE(i + step, 3) &&
      colorRangesOverlap(a, b, i, -step, step);
  }
  return { originalEdge, corner };
}

export function alignPalette(pair, donor, raw, base, head, measure) {
  const { width, height, count, comparedPixels } = raw.metrics;
  if (width !== 1280 || height !== 820 || raw.maskWarning || raw.metrics.status !== 'DIFF') return;
  const layout = paletteGeometry(pair, donor);
  if (!layout) return;
  const { toolbar: t, chips, source, cross } = layout;
  const left = Math.floor(t.x), right = Math.ceil(t.x + t.width);
  const top = Math.floor(t.y), bottom = Math.ceil(t.y + t.height);
  const band = { left, top, right, bottom };
  const separator = Math.ceil(Math.max(...chips.map(c => c.y + c.height)));
  const edge = (x, y) => y >= separator || chips.some(c =>
    x >= Math.floor(c.x) - 1 && x <= Math.ceil(c.x + c.width) &&
    Math.min(Math.abs(y - c.y), Math.abs(y - c.y - c.height)) <= c.height / 4);
  function matchesExcept(flags, allowed) {
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      if (flags[y * width + x] === 2 && !allowed(x, y)) return false;
    }
    return true;
  }
  let outside = count;
  const moved = new Set();
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const flag = raw.flags[y * width + x];
    if (flag === 1 || (flag === 2 && (y === top || y === bottom - 1))) return;
    if (flag !== 2) continue;
    outside--;
    for (const c of chips) {
      if (x >= c.x && x < c.x + c.width && Math.abs(y - c.y - c.height / 2) < c.height / 4) moved.add(c);
    }
  }
  const outsidePixels = comparedPixels - (right - left) * (bottom - top);
  if (moved.size !== chips.length || outsidePixels <= 0 || outside / outsidePixels > .001) return;
  for (const dy of [-1, 1]) {
    const shifted = translate(head, band, dy);
    let aligned = measure(base, shifted);
    if (aligned.metrics.status === 'DIFF') continue;
    // Ngoài hộp không đổi. Thân chữ và khoảng trống phải khớp trước khi căn viền.
    const remaining = aligned.metrics.count - outside;
    const shift = { mode: cross ? 'cross-commit' : 'same-build', headSampleDy: dy, band,
      layoutSource: source, outsideCount: outside, outsidePixels, raw: raw.metrics };
    if (remaining) {
      const nativeDpr = pair[0].manifest.environment[pair[0].cell.theme].native.dpr;
      if (cross && nativeDpr !== 1.25) continue;
      const checks = cross && crossEdges(base, head, raw, band, chips, separator, dy);
      if (!matchesExcept(aligned.flags, (x, y) => edge(x, y) && (!cross || checks.originalEdge(x, y)))) continue;
      if (nativeDpr === 1.25) {
        const distance = 1 / nativeDpr;
        shift.integer = aligned.metrics;
        shift.edgeDy = dy * distance;
        aligned = measure(...sampleEdges(base, head, shifted, band, edge, dy, distance));
        if (aligned.metrics.status === 'DIFF') continue;
        if (cross) {
          if (aligned.metrics.count >= shift.integer.count || !matchesExcept(aligned.flags, checks.corner)) continue;
          shift.mode = 'cross-commit+edges';
        }
      }
    }
    aligned.metrics.status = 'WITHIN';
    aligned.metrics.paletteShift = shift;
    return aligned;
  }
}
