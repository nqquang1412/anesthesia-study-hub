import { PNG } from 'pngjs';
import { need } from './common.mjs';
import { overlap } from './measure.mjs';

export const profiles = [
  { phone:'phoneS', width:720, height:1600, densityDpi:320 },
  { phone:'phoneL', width:1080, height:2400, densityDpi:440 },
].flatMap(p => [1,1.3].map(fontScale => ({ ...p, fontScale, key:p.phone + '-fs' + fontScale * 100 })));

export const deviceProfiles = [
  { phone:'tabletP', width:1504, height:2400, densityDpi:360, fontScale:1, key:'tabletP-fs100', orientation:'portrait' },
  { phone:'tabletP', width:1504, height:2400, densityDpi:360, fontScale:1.3, key:'tabletP-fs130', orientation:'portrait' },
  { phone:'tabletL', width:2400, height:1504, densityDpi:360, fontScale:1.3, key:'tabletL-fs130', orientation:'landscape' },
  { phone:'tabletL', width:2400, height:1504, densityDpi:360, fontScale:1, key:'tabletL-fs100', orientation:'landscape' },
];

export const forms = {
  editor: { action:'Lưu và kích hoạt', fields:[
    'Tên học liệu','Phạm vi và tình huống giả định','Viết tắt và thẻ chủ đề','Tác giả hoặc tổ chức',
    'Tên nguồn','Năm hoặc phiên bản','Ấn bản','Chương, mục, trang in hoặc trang PDF','Ngày đối chiếu',
    'Quyền sử dụng','DOI hoặc URL (nếu có)','x · Tên','Tối thiểu','Tối đa','Chữ số thập phân',
    'Ví dụ 1 · x','Ví dụ 1 · Kết quả mong đợi','Ví dụ 2 · x','Ví dụ 2 · Kết quả mong đợi',
  ] },
  reader: { action:'Lưu highlight', fields:['Thẻ thuật ngữ','Ghi chú lề'] },
  devine: { action:'Tính kết quả', fields:['Chiều cao'] },
};

export function imeReport(target = 'avd') {
  const list = target === 'device' ? deviceProfiles : profiles;
  const environment = target === 'device'
    ? 'Thiết bị thật NP05J (Android 16 · API 36) · Gboard'
    : 'Giả lập AVD API 35 · IME mặc định';
  const realDevice = target === 'device'
    ? { NP05J:'MEASURED', Gboard:'MEASURED', 'Laban Key':'NOT_TESTED', Telex:'SEE_IME-VI', VNI:'SEE_IME-VI' }
    : { NP05J:'NOT_TESTED', Gboard:'NOT_TESTED', 'Laban Key':'NOT_TESTED', Telex:'NOT_TESTED', VNI:'NOT_TESTED' };
  return {
    environment,
    realDevice,
    profiles:[],
    rows:list.flatMap(p => Object.entries(forms).flatMap(([flow,{ fields,action }]) =>
      fields.map((field,index) => ({ ...p, flow, index, field, action, fieldStatus:'NOT_TESTED',
        status:'NOT_TESTED', reason:'Chưa đo' })))),
  };
}

export function imeSummary(rows) {
  const total = rows.length;
  const pass = rows.filter(x => x.status === 'PASS').length;
  const bug = rows.filter(x => x.status === 'PRODUCT_BUG_REPRODUCED').length;
  const notTested = rows.filter(x => x.status === 'NOT_TESTED').length;
  return { total, pass, bug, notTested, measured: pass + bug };
}

export function imeCsv(rows) {
  const keys = ['key','width','height','densityDpi','fontScale','keyboard','flow','field','bounds','fieldBottomPx',
    'imeTopPx','source','gapDp','fullyVisible','fieldStatus','action','buttonBounds','buttonState','buttonAbove','clickable','tapStatus',
    'switchStatus','switchReason',
    'blankDp','scrollEndPadDp','blankDpAdjusted','blankNote','status','reason','before','open','closed','reopened','switched','afterTap'];
  const cell = x => '"' + String(x ?? '').replaceAll('"','""') + '"';
  return '\ufeff' + keys.join(',') + '\r\n' + rows.map(row => keys.map(k => cell(row[k])).join(',')).join('\r\n') + '\r\n';
}

// Editor mới đổi thứ tự thông tin và nguồn, chỉ dựng hai ô của ca đang chọn.
// Giữ chỉ số báo cáo cũ. Hai ô thuộc ca kia phải vắng cho tới khi chuyển ca.
function tabbedEditor(nodes, fields) {
  const stage = nodes.slice(nodes.indexOf(fields[14])+1,nodes.indexOf(fields[15]));
  const tabs = stage.filter(n => ['Button','ToggleButton'].includes(n.cls) && /^Ca \d+/.test(n.label));
  const headings = stage.filter(n => /^Ví dụ kiểm chứng/.test(n.label));
  const active = Number(headings[0]?.label.match(/^Ví dụ kiểm chứng ([12]) \/ 2$/)?.[1]);
  // WebView có thể bỏ cờ checked của aria-pressed. Nếu có, cờ phải khớp với tiêu đề.
  need(tabs.length === 2 && tabs[0].label === 'Ca 1' && tabs[1].label === 'Ca 2' &&
    headings.length === 1 && active && tabs.every((tab,i) => !tab.checked || i+1 === active) &&
    stage.indexOf(tabs[1]) < stage.indexOf(headings[0]),
    'Không xác định được ca kiểm chứng đang mở');
  const first = active === 1 ? 15 : 17;
  const order = [0,2,1,4,3,5,6,8,7,9,10,11,12,13,14,first,first+1];
  const logical = Array(forms.editor.fields.length).fill(null);
  for (const [i,id] of order.entries()) {
    const previous = i === 15 ? headings[0] : fields[i-1];
    const label = id === 11 ? 'Tên biến' : forms.editor.fields[id].replace(/^Ví dụ [12] · /,'');
    const labels = nodes.slice(previous ? nodes.indexOf(previous)+1 : 0,nodes.indexOf(fields[i]));
    need(labels.some(n => ['TextView','View'].includes(n.cls) &&
      (n.label === label || (i >= 15 && n.label === label+' · 1'))),
      'Sai thứ tự ô ' + forms.editor.fields[id]);
    logical[id] = fields[i];
  }
  return { fields:logical, tabs };
}

// Giữ thứ tự cả các ô ngoài màn hình có bounds bằng 0 trong WebView.
function formInputs(nodes, flow) {
  const index = label => nodes.findIndex(n => n.label === label);
  const start = flow === 'reader' ? index('Đóng khung ghi chú highlight')
    : flow === 'editor' ? index('Tên học liệu') : index('Chiều cao');
  const end = index(forms[flow].action);
  need(start >= 0, 'Không xác định được form ' + flow);
  const form = nodes.slice(start,end > start ? end : undefined);
  const fields = form.filter(n => n.cls === 'EditText');
  if (flow === 'editor' && fields.length === 17) {
    need(end > start && nodes[end].cls === 'Button','Thiếu nút Lưu và kích hoạt');
    return tabbedEditor(form,fields);
  }
  need(fields.length === forms[flow].fields.length, 'Số ô thay đổi · ' + flow + ' · ' + fields.length);
  if (flow === 'editor') {
    for (const i of [0,1,2,3,4,5,6,7,8,9,10,12,13,14]) {
      const label = index(forms.editor.fields[i]);
      need(label >= start && nodes.slice(start,label).filter(n => n.cls === 'EditText').length === i &&
        label < nodes.indexOf(fields[i]), 'Sai thứ tự ô ' + forms.editor.fields[i]);
    }
  }
  return { fields:flow === 'reader' ? fields.reverse() : fields };
}

export function inputNodes(nodes, flow) {
  return formInputs(nodes,flow).fields;
}

export function editorExampleTab(nodes, index) {
  need([15,16,17,18].includes(index),'Sai ô kiểm chứng');
  const { fields, tabs } = formInputs(nodes,'editor');
  return fields[index] ? null : tabs[index < 17 ? 0 : 1];
}

export function imeFrame(method, windows, { width, height }) {
  const shown = method.match(/\bmInputShown=(true|false)\b/)?.[1] ??
    method.match(/\b(?:isInputViewShown|mIsInputViewShown)=(true|false)\b/)?.[1];
  const candidates = new Map();
  let visible = false, hidden = false;
  for (const line of (windows + '\n' + method).split(/\r?\n/)) {
    const inset = /\b(?:mType|type)=ime\b/i.test(line);
    if (!inset && !/\bmImeFrame\s*=/.test(line)) continue;
    if (inset && /\b(?:mVisible|visible)=false\b/i.test(line)) { hidden = true; continue; }
    const active = inset && /\b(?:mVisible|visible)=true\b/i.test(line);
    if (active) visible = true;
    if (!active && shown !== 'true') continue;
    const rect = line.match(/\b(?:mImeFrame|mFrame|frame)\s*=\s*(?:\[(\d+),\s*(\d+)\]\[(\d+),\s*(\d+)\]|Rect\((\d+),\s*(\d+)\s*-\s*(\d+),\s*(\d+)\))/);
    if (!rect) continue;
    const [l,t,r,b] = rect.slice(1).filter(v => v !== undefined).map(Number);
    if (l === 0 && r === width && b === height && t > 0 && t < height) {
      candidates.set(t, inset ? 'InsetsSource ime' : 'mImeFrame');
    }
  }
  if (!visible && shown !== 'true' && (shown === 'false' || hidden)) return { open:false };
  if (shown === 'false') return { open:null };
  if (candidates.size !== 1) return { open:visible || shown === 'true' ? true : null };
  const [[imeTopPx,source]] = candidates;
  return { open:true, imeTopPx, source };
}

const valid = b => b?.length === 4 && b.every(Number.isInteger) && b[2] > b[0] && b[3] > b[1];

export function unobstructed(b, nodes, profile, bottom) {
  if (!valid(b) || b[0] < 0 || b[1] <= 0 || b[2] > profile.width || b[3] > bottom) return false;
  return !nodes.some(n => n.visible && /^(Thanh tiêu đề di động|Điều hướng di động|Điều hướng trang PDF|Công cụ đọc PDF)$/.test(n.label)
    && overlap(b,n.b));
}

export function geometry(row, nodes, frame, initial) {
  const field = inputNodes(nodes,row.flow)[row.index];
  need(field?.focused && nodes.filter(n => n.cls === 'EditText' && n.focused).length === 1, 'Chưa xác minh đúng ô focus');
  need(valid(field.b) && valid(initial), 'Thiếu bounds ô nhập');
  const { imeTopPx, source } = frame;
  need(frame.open && Number.isInteger(imeTopPx) && imeTopPx > 0 && imeTopPx < row.height &&
    Number.isFinite(row.densityDpi) && row.densityDpi > 0, 'Thiếu mép IME hoặc mật độ');
  const [l,t,r,fieldBottomPx] = field.b;
  const gapDp = (imeTopPx - fieldBottomPx) * 160 / row.densityDpi;
  // Làm tròn subpixel của WebView theo DPR (1 dp = 2 px ở 320 dpi, 3 px ở 440 dpi) không phải cắt ô.
  const tol = Math.max(1, Math.ceil(row.densityDpi / 160));
  const fullyVisible = unobstructed(field.b,nodes,row,imeTopPx) &&
    r-l >= initial[2]-initial[0]-tol && fieldBottomPx-t >= initial[3]-initial[1]-tol;
  const matches = nodes.filter(n => n.cls === 'Button' && n.label === row.action);
  const button = matches.length === 1 ? matches[0] : null;
  // WebView vẫn xuất node ngoài viewport với [0,0][0,0]. Khác với mất node hoặc rect hỏng.
  const offscreen = button?.visible === false && button.b?.length === 4 && button.b.every(v => v === 0);
  const buttonBounds = valid(button?.b) || offscreen ? button.b : null;
  const buttonAbove = buttonBounds ? unobstructed(buttonBounds,nodes,row,imeTopPx) : null;
  const buttonState = offscreen ? 'ngoài màn hình' : !buttonBounds ? 'chưa đo' : buttonAbove ? 'hiển thị' : 'bị che';
  return { bounds:field.b, fieldBottomPx, imeTopPx, source, gapDp, fullyVisible, buttonBounds,
    buttonState, buttonAbove, clickable:button?.clickable ?? null, fieldPass:fullyVisible && gapDp >= 8 };
}

// Tìm các dải trống mới trên cùng màn hình, kể cả nền Obsidian.
export function blankBands(reference, current, profile, bottom) {
  const [a,b] = [reference,current].map(buf => PNG.sync.read(buf));
  need([a,b].every(x => x.width === profile.width && x.height === profile.height), 'Ảnh khác hệ tọa độ');
  const { width, densityDpi } = profile;
  const flat = (data,y) => {
    const first = (y*width + Math.floor(width*.06))*4;
    for (let i = first+16; i < (y*width+width*.94)*4; i += 16) {
      for (let c = 0; c < 3; c++) if (Math.abs(data[i+c]-data[first+c]) > 6) return false;
    }
    return true;
  };
  const minChanged = 12*densityDpi/160;
  // Khi cuộn, cùng một khối nền và nhãn ngay dưới nó có thể đổi tọa độ.
  // Căn theo mép dưới (mép trên có thể bị toolbar cắt). Không miễn dải
  // chạm đáy, dải dài thêm hoặc chỉ giống màu mà thiếu nội dung làm mốc.
  const shifted = ({ y0, y1, dp }) => {
    const edge = Math.ceil(minChanged);
    if (dp < 96 || y1 + edge >= bottom) return false;
    const rowsMatch = (y, refY) => {
      for (let x = Math.floor(width*.06); x < width*.94; x += 4) {
        const i = (y*width+x)*4, j = (refY*width+x)*4;
        for (let c = 0; c < 3; c++) if (Math.abs(b.data[i+c]-a.data[j+c]) > 6) return false;
      }
      return true;
    };
    let length = 0;
    for (let y = 0; y + edge <= a.height; y++) {
      if (flat(a.data,y)) { length++; continue; }
      const offset = y - (y1 + 1);
      if (offset && length >= y1-y0+1) {
        let matched = true, detail = 0;
        for (let k = 1; k <= edge; k++) {
          if (!rowsMatch(y1+k, y1+k+offset)) { matched = false; break; }
          if (!flat(b.data,y1+k)) detail++;
        }
        // Tối đa 12 dp ở đỉnh có thể là phần nền cố định của thanh trên.
        if (matched && detail >= edge/3) {
          for (let k = y0 + edge; k <= y1; k++) {
            if (!rowsMatch(k,k+offset)) { matched = false; break; }
          }
          if (matched) return true;
        }
      }
      length = 0;
    }
    return false;
  };
  let start = Math.floor(32*densityDpi/160), changed = 0;
  const bands = [];
  for (let y = start; y < bottom; y++) {
    if (!flat(b.data,y)) {
      if (changed >= minChanged) bands.push({ y0: start, y1: y - 1, dp: (y - start) * 160 / densityDpi });
      start = y+1; changed = 0; continue;
    }
    if (!flat(a.data,y)) changed++;
  }
  if (changed >= minChanged) bands.push({ y0: start, y1: bottom - 1, dp: (bottom - start) * 160 / densityDpi });
  return bands.filter(band => !shifted(band));
}

export function blankBand(reference, current, profile, bottom) {
  return blankBands(reference, current, profile, bottom).reduce((max, b) => Math.max(max, b.dp), 0);
}

const contentClasses = new Set(['TextView','EditText','Button','CheckBox','ToggleButton','Image','ImageView','RadioButton','Switch','Spinner']);
// Trần phụ 120 dp tương ứng .rs-panel { padding: 12px 14px 82px; } (src/features/resources/resources.css:888)
// cộng lề thẻ và khoảng hở tới thanh điều hướng dưới (~96–101 dp); inset IME tồn dư (~250–350 dp) vẫn bị bắt.
const scrollEndPadCapDp = 120;
// Chỉ cho phép cắt tối đa 12 dp phần viền ngang phẳng + đệm trong đỉnh pill "Điều hướng di động"
// (trên phoneL thực tế: 5,45–5,82 dp); dải lấn sâu hơn phủ thanh nav vẫn bị giữ vào adjustedDp.
const navBorderCapDp = 12;

export function adjustedClosedBlank(reference, current, nodes, row, bottom) {
  const bands = blankBands(reference, current, row, bottom);
  const rawDp = bands.reduce((max, b) => Math.max(max, b.dp), 0);
  if (!bands.length || !Array.isArray(nodes) || !nodes.length) {
    return { rawDp, adjustedDp: rawDp, scrollEndPadDp: 0, note: '' };
  }
  const nav = nodes.find(n => n.visible && n.label === 'Điều hướng di động' && valid(n.b));
  const actionBtns = nodes.filter(n => n.visible && n.cls === 'Button' && valid(n.b) &&
    (n.label === row.action || (row.flow === 'editor' && n.label === 'Kiểm tra')));
  const action = actionBtns.find(n => n.label === row.action);
  const lastContentBottom = action && nav && actionBtns.every(n => unobstructed(n.b, nodes, row, nav.b[1]))
    ? Math.max(...actionBtns.map(n => n.b[3])) : null;
  const tol = Math.max(1, Math.ceil(row.densityDpi / 160));
  let adjustedDp = 0, scrollEndPadDp = 0;
  for (const band of bands) {
    // Trên phoneL, viền ngang trên và đệm trong của thanh "Điều hướng di động" có thể phẳng theo hàng
    // khiến blankBands() kéo band.y1 lấn qua nav.b[1]; chỉ cắt khi mức lấn <= navBorderCapDp (12 dp).
    const navOverlapDp = nav && band.y0 < nav.b[1] && band.y1 >= nav.b[1]
      ? (band.y1 - nav.b[1] + 1) * 160 / row.densityDpi : 0;
    const visibleY1 = navOverlapDp > 0 && navOverlapDp <= navBorderCapDp ? nav.b[1] - 1 : band.y1;
    const visibleDp = (visibleY1 + 1 - band.y0) * 160 / row.densityDpi;
    const isBottomPad = lastContentBottom !== null && nav !== undefined &&
      band.y0 >= lastContentBottom - tol &&
      band.y0 < nav.b[1] &&
      visibleY1 < nav.b[1] &&
      visibleDp <= scrollEndPadCapDp &&
      !nodes.some(n => n.visible && valid(n.b) && contentClasses.has(n.cls) &&
        n.label !== 'Điều hướng di động' && n.parent !== 'Điều hướng di động' &&
        n.b[3] > band.y0 + (actionBtns.includes(n) ? tol : 0) && n.b[1] <= visibleY1);
    if (isBottomPad) scrollEndPadDp = Math.max(scrollEndPadDp, visibleDp);
    else adjustedDp = Math.max(adjustedDp, band.dp);
  }
  const note = scrollEndPadDp > 0
    ? (row.flow === 'editor'
      ? 'Loại trừ đệm cuối vùng cuộn dưới nút hành động trên thanh điều hướng dưới (resources.css:888), không che phần tử'
      : 'Loại trừ đệm cuối vùng cuộn dưới nút hành động trên thanh điều hướng dưới, không che phần tử')
    : '';
  return { rawDp, adjustedDp, scrollEndPadDp, note };
}
