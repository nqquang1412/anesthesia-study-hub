// Chỉ đối chiếu các lượt Windows của cùng một bản chạy. Tọa độ CSS trùng
// pixel ảnh ở DPR 1. Không suy ra hộp toolbar từ pixel khác màu.
function sameCapture({ manifest: m, cell: c }, reference) {
  const v = c.viewport;
  return m?.platform === 'win' && m.inputsVerified === true && c.status === 'PASS' &&
    c.screen === 'palette' && ['ivory','hybrid','obsidian'].includes(c.theme) &&
    c.file === 'win-' + c.theme + '-palette.png' && c.file === reference.cell.file &&
    c.scrollUnstable !== true && c.runningAnimations === 0 && c.reducedMotion === true &&
    v?.width === 1280 && v.height === 820 && Number.isFinite(v.dpr) && Math.abs(v.dpr - 1) < 1e-6 &&
    /^[a-f0-9]{40}$/.test(m.refSha) && /^[a-f0-9]{64}$/.test(m.exeSha256) &&
    /^[a-f0-9]{64}$/.test(m.seedSha256) && !!m.webView2Version &&
    ['refSha','exeSha256','seedSha256','webView2Version'].every(k => m[k] === reference.manifest[k]);
}

function geometry({ toolbar: t, chips } = {}) {
  const box = r => r && [r.x,r.y,r.width,r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
  if (!box(t) || t.x < 0 || t.y < 0 || t.x + t.width > 1280 || t.y + t.height > 820 ||
      (t.clientHeight != null && t.scrollHeight > t.clientHeight) ||
      (t.clientWidth != null && t.scrollWidth > t.clientWidth) ||
      t.scrollTop !== 0 || (t.scrollLeft ?? 0) !== 0 || !Array.isArray(chips) || chips.length !== 2 ||
      !chips.every(c => box(c) && c.x >= t.x && c.y >= t.y &&
        c.x + c.width <= t.x + t.width && c.y + c.height <= t.y + t.height) ||
      chips[0].x + chips[0].width > chips[1].x) return;
  const rect = ({ x, y, width, height }) => ({ x, y, width, height });
  return { toolbar: rect(t), chips: chips.map(rect) };
}

function paletteGeometry(pair, donor) {
  if (!pair.every(entry => sameCapture(entry, pair[0]))) return;
  const measured = pair.filter(({ cell }) => Object.hasOwn(cell, 'paletteLayout'));
  let source = measured.length === 2 ? 'both' : measured[0] === pair[0] ? 'base' : 'head';
  if (!measured.length) {
    // Manifest cũ thiếu số đo. Chỉ dùng phép đo khác của chính PNG đã
    // kiểm SHA-256 khi đọc, không dùng vị trí mặc định hay chỉ khớp tên.
    if (!donor || !sameCapture(donor, pair[0]) ||
        !pair.some(e => e.cell.sha256 === donor.cell.sha256)) return;
    measured.push(donor);
    source = donor.manifestSha256;
  }
  const layouts = measured.map(e => geometry(e.cell.paletteLayout ?? {}));
  if (!layouts[0] || layouts.some(g => JSON.stringify(g) !== JSON.stringify(layouts[0]))) return;
  return { ...layouts[0], source };
}

// Cờ 1 là mask, 2 là ΔE đạt ngưỡng. Hai nhãn phải cùng dịch đúng một
// hàng. Phần khử răng cưa ở mép vẫn tính vào tỷ lệ và bản đồ sau dịch.
export function alignPalette(pair, donor, raw, measure) {
  const { width, height, count, comparedPixels } = raw.metrics;
  if (width !== 1280 || height !== 820 || raw.maskWarning || raw.metrics.status !== 'DIFF') return;
  const layout = paletteGeometry(pair, donor);
  if (!layout) return;
  const { toolbar: t, chips, source } = layout;
  const left = Math.floor(t.x), right = Math.ceil(t.x + t.width);
  const top = Math.floor(t.y), bottom = Math.ceil(t.y + t.height);
  const band = { left, top, right, bottom }; // Nửa mở như projectMasks.
  let outside = count;
  const moved = new Set();
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const flag = raw.flags[y * width + x];
    // Không bỏ sót hàng biên khi căn hai ảnh và không kéo mask vào toolbar.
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
    const aligned = measure(band, dy);
    if (aligned.metrics.status === 'DIFF') continue;
    // Sau căn, không cho phép đổi chữ hay màu ở thân chip dù chỉ một
    // pixel đạt ngưỡng. Chỉ mép bo tròn và đường phân cách dưới còn dư.
    let valid = true;
    for (let y = top; y < bottom - 3 && valid; y++) for (let x = left; x < right; x++) {
      if (aligned.flags[y * width + x] !== 2) continue;
      const edge = chips.some(c => x >= Math.floor(c.x) - 1 && x <= Math.ceil(c.x + c.width) &&
        Math.min(Math.abs(y - c.y), Math.abs(y - c.y - c.height)) <= c.height / 4);
      if (!edge) { valid = false; break; }
    }
    if (!valid) continue;
    aligned.metrics.status = 'WITHIN';
    aligned.metrics.paletteShift = { headSampleDy: dy, band, layoutSource: source,
      outsideCount: outside, outsidePixels, raw: raw.metrics };
    return aligned;
  }
}
