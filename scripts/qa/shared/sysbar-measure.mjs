import { PNG } from 'pngjs';
import { qaPkg, pkg } from '../android/android-host.mjs';
import { ForegroundError } from '../android/android-foreground.mjs';

export const overlays = ['palette', 'studio', 'preflight'];

export function surfaceTone(theme, screen, { immersive = true, readingTone } = {}) {
  if (overlays.includes(screen)) return 'dark';
  if (screen === 'reader' && immersive) {
    const tone = readingTone ?? { ivory:'original', hybrid:'sepia', obsidian:'night' }[theme];
    if (tone === 'sepia') return 'light';
    if (tone === 'night') return 'dark';
  }
  return theme === 'ivory' ? 'light' : 'dark';
}

// Không lấy cờ từ cửa sổ bên dưới, lịch sử SystemUI hay IME.
function focusedBlock(dump) {
  const focus = [...dump.matchAll(/^\s*mCurrentFocus=(Window\{[^}\r\n]+\})\s*$/gm)];
  const component = focus[0]?.[1].match(/\bu\d+\s+([^\s}]+)/)?.[1];
  if (focus.length !== 1 || component !== qaPkg + '/' + pkg + '.MainActivity') {
    throw new ForegroundError('Sai cửa sổ QA khi đọc system bar');
  }
  const blocks = dump.split(/(?=^ *Window #\d+ Window\{)/m)
    .filter(block => block.trimStart().startsWith('Window #') && block.split(/\r?\n/,1)[0].includes(focus[0][1] + ':'));
  return blocks.length === 1 ? blocks[0].split(/\r?\n(?=\S| *Window #)/)[0] : '';
}

const barNames = { status:'STATUS', navigation:'NAVIGATION' };
function flag(value, bar) {
  if (/^0x[\da-f]{1,8}$/i.test(value) || /^\d{1,9}$/.test(value)) {
    return !!(Number(value) & (bar === 'status' ? 8 : 16));
  }
  const tokens = value.split(/[\s|,]+/).map(t => t.replace(/^APPEARANCE_/, ''));
  if (!tokens.every(t => /^(?:LIGHT_(STATUS|NAVIGATION)_BARS|(?:OPAQUE|SEMI_TRANSPARENT|TRANSPARENT)_(STATUS|NAVIGATION)_BARS|LOW_PROFILE_BARS|FORCE_LIGHT_NAVIGATION_BARS|NONE)$/.test(t))) return null;
  return tokens.includes('LIGHT_' + barNames[bar] + '_BARS');
}

// Chỉ xét Frames của chính Window có focus, không mượn frame của InsetsSource.
function validWindowFrame(block,info) {
  const lines = block.split(/\r?\n/).filter(line => /^\s*Frames:/.test(line));
  const frame = lines.length === 1 && lines[0].match(/\bframe=\[0,0\]\[([1-9]\d*),([1-9]\d*)\](?=\s|$)/);
  return !!frame && (!info || (+frame[1] === info.width && +frame[2] === info.height));
}

export function appearance(dump,info) {
  const block = focusedBlock(dump);
  const values = { status:[], navigation:[] };
  const formats = new Set();
  for (const [,name,raw] of block.matchAll(/\bAPPEARANCE_LIGHT_(STATUS|NAVIGATION)_BARS\s*=\s*(true|false)\b/g)) {
    values[name.toLowerCase()].push(raw === 'true');
    formats.add('APPEARANCE_LIGHT/boolean');
  }
  for (const [,field,raw] of block.matchAll(/\b(apr|appearance|mAppearance|statusBarAppearance|navigationBarAppearance)\s*=\s*(0x[\da-f]+|\d+|true|false|[A-Z_]+(?:[ |,]+[A-Z_]+)*)(?=[\s},\]]|$)/g)) {
    for (const bar of Object.keys(barNames)) {
      const single = field.endsWith('BarAppearance');
      if (single && !field.startsWith(bar)) continue;
      const light = single && /^(true|false)$/.test(raw) ? raw === 'true' : flag(raw, bar);
      values[bar].push(light);
      if (light !== null) formats.add(field + (/^0x/.test(raw) ? '/hex' : /^\d/.test(raw) ? '/decimal' : '/name'));
    }
  }
  const unique = list => new Set(list).size === 1 ? list[0] : null;
  const status = unique(values.status), navigation = unique(values.navigation);
  // Trường lạ, sai cú pháp, chỉ có một thanh hoặc mâu thuẫn không phải là apr bị lược bỏ.
  const fieldPresent = /\b(?:apr|appearance|mAppearance|statusBarAppearance|navigationBarAppearance|APPEARANCE_LIGHT_\w+)\s*=/i.test(block);
  return { status, navigation, formats:[...formats], available:status !== null && navigation !== null,
    fieldPresent, windowFrameValid:validWindowFrame(block,info) };
}

export function barFrames(dump, { width, height }) {
  const frames = { status:new Map(), navigation:new Map() };
  const cutouts = [];
  for (const line of dump.split(/\r?\n/)) {
    const type = line.match(/\b(?:mType|type)=(statusBars|navigationBars|displayCutout)\b/i)?.[1]?.toLowerCase();
    if (!type || /\b(?:mVisible|visible)=false\b/i.test(line)) continue;
    const match = line.match(/\b(?:mFrame|frame)\s*=\s*(?:\[(\d+),\s*(\d+)\]\[(\d+),\s*(\d+)\]|Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\))/i);
    if (!match) continue;
    const b = match.slice(1).filter(x => x !== undefined).map(Number);
    const [l,t,r,d] = b;
    if (r <= l || d <= t || r > width || d > height || d-t >= height) continue;
    if (type === 'displaycutout') {
      if (r-l < width) cutouts.push(b);
      continue;
    }
    const bar = type === 'statusbars' ? 'status' : 'navigation';
    if (l === 0 && r === width && (bar === 'status' ? t === 0 : d === height)) frames[bar].set(b.join(),b);
  }
  const one = m => m.size === 1 ? [...m.values()][0] : null;
  return { status:one(frames.status), navigation:one(frames.navigation), cutouts };
}

// sRGB D65 → CIELAB. CIEDE2000 với kL = kC = kH = 1.
function linear(channel) {
  const x = channel/255;
  return x <= .04045 ? x/12.92 : ((x+.055)/1.055)**2.4;
}
function luminance(rgb) {
  const [r,g,b] = rgb.map(linear);
  return .2126*r + .7152*g + .0722*b;
}
export function contrast(a,b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
function lab(rgb) {
  const [r,g,b] = rgb.map(linear);
  const f = t => t > (6/29)**3 ? Math.cbrt(t) : t*(29/6)**2/3 + 4/29;
  const x = f((.4124564*r + .3575761*g + .1804375*b)/.95047);
  const y = f(.2126729*r + .7151522*g + .072175*b);
  const z = f((.0193339*r + .119192*g + .9503041*b)/1.08883);
  return [116*y-16, 500*(x-y), 200*(y-z)];
}
export function deltaE2000([l1,a1,b1],[l2,a2,b2]) {
  const rad = Math.PI/180, cos = d => Math.cos(d*rad), sin = d => Math.sin(d*rad);
  const saturation = c => Math.sqrt(c**7/(c**7+25**7));
  const g = .5*(1-saturation((Math.hypot(a1,b1)+Math.hypot(a2,b2))/2));
  const c1 = Math.hypot((1+g)*a1,b1), c2 = Math.hypot((1+g)*a2,b2);
  const h1 = (Math.atan2(b1,(1+g)*a1)/rad+360)%360;
  const h2 = (Math.atan2(b2,(1+g)*a2)/rad+360)%360;
  const dh = !c1 || !c2 ? 0 : Math.abs(h2-h1) <= 180 ? h2-h1 : h2-h1 + (h2>h1 ? -360 : 360);
  const h = !c1 || !c2 ? h1+h2 : Math.abs(h2-h1) <= 180 ? (h1+h2)/2 : (h1+h2+(h1+h2<360 ? 360 : -360))/2;
  const c = (c1+c2)/2, l = (l1+l2)/2;
  const t = 1-.17*cos(h-30)+.24*cos(2*h)+.32*cos(3*h+6)-.20*cos(4*h-63);
  const dl = (l2-l1)/(1+.015*(l-50)**2/Math.sqrt(20+(l-50)**2));
  const dc = (c2-c1)/(1+.045*c);
  const dH = 2*Math.sqrt(c1*c2)*sin(dh/2)/(1+.015*c*t);
  const rt = -2*saturation(c)*sin(60*Math.exp(-(((h-275)/25)**2)));
  return Math.sqrt(dl**2+dc**2+dH**2+rt*dc*dH);
}

function sample({ data,width,height }, bar, top, bottom, cutouts) {
  if (top < 0 || bottom > height || top >= bottom) return null;
  const channels = [[],[],[]];
  const ranges = bar === 'status' ? [[.30,.70]] : [[.10,.30],[.70,.90]];
  for (const [start,end] of ranges) {
    for (let x = Math.ceil(width*start); x < width*end; x++) {
      for (let y = top; y < bottom; y++) {
        // Tránh lỗ camera giữa màn nếu ROM không công bố bounding rect.
        if (bar === 'status' && Math.abs(x-width/2) < width*.06) continue;
        if (cutouts.some(([l,t,r,b]) => x >= l && x < r && y >= t && y < b)) continue;
        const i = (width*y+x)*4;
        if (data[i+3] !== 255) continue;
        for (let j = 0; j < 3; j++) channels[j].push(data[i+j]);
      }
    }
  }
  const n = channels[0].length;
  if (!n) return null;
  channels.forEach(c => c.sort((a,b) => a-b));
  return { rgb:channels.map(c => (c[(n-1)>>1]+c[n>>1])/2), n,
    spread:Math.max(...channels.map(c => c[Math.floor(n*.9)]-c[Math.floor(n*.1)])) };
}

export function measureBars(buffer, frames, flags, tone, screen, info) {
  const image = PNG.sync.read(buffer);
  if (image.width !== info.width || image.height !== info.height) throw new Error('Sai kích thước PNG system bar');
  const results = {};
  for (const bar of Object.keys(barNames)) {
    const frame = frames[bar], status = bar === 'status';
    const row = results[bar] = { frame };
    if (!frame) continue;
    const [,top,,bottom] = frame;
    const bg = sample(image,bar,top,bottom,frames.cutouts);
    const adjacent = sample(image,bar,status ? bottom+4 : top-12,status ? bottom+13 : top-3,frames.cutouts);
    if (!bg || !adjacent) continue;
    const delta = deltaE2000(lab(bg.rgb),lab(adjacent.rgb));
    Object.assign(row, { bg, adjacent, deltaE2000:delta, uniform:delta <= 5, requireUniform:status && !overlays.includes(screen) });
  }
  return scoreBars(results,flags,tone);
}

// Có thể chấm lại từ mẫu RGB khi lượt đo mới xác nhận được định dạng apr.
export function scoreBars(results,flags,tone) {
  for (const [bar,row] of Object.entries(results)) {
    const isLight = flags[bar];
    Object.assign(row, { isLight, status:'NOT_TESTED', pixels:'NOT_TESTED',
      flags:isLight == null ? 'NOT_TESTED' : isLight === (tone === 'light') ? 'PASS' : 'PRODUCT_BUG_REPRODUCED' });
    if (isLight != null && flags.flagSource) row.flagSource = flags.flagSource;
    if (!row.bg) continue;
    const icon = (isLight ?? tone === 'light') ? [31,31,31] : [255,255,255];
    const ratio = contrast(row.bg.rgb,icon);
    const pixelsOk = ratio >= 3 && (!row.requireUniform || row.uniform);
    Object.assign(row, { icon, iconSource:isLight == null ? 'expected' : 'appearance',
      contrast:ratio, clock45:bar === 'status' ? ratio >= 4.5 : undefined, pixels:pixelsOk ? 'PASS' : 'PRODUCT_BUG_REPRODUCED' });
    row.status = pixelsOk ? row.flags : 'PRODUCT_BUG_REPRODUCED';
  }
  return results;
}
