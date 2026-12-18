import { PNG } from 'pngjs';
import { need } from './common.mjs';
import { overlap } from './measure.mjs';

export const profiles = [
  { phone:'phoneS', width:720, height:1600, densityDpi:320 },
  { phone:'phoneL', width:1080, height:2400, densityDpi:440 },
].flatMap(p => [1,1.3].map(fontScale => ({ ...p, fontScale, key:p.phone + '-fs' + fontScale * 100 })));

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

export function imeReport() {
  return {
    environment:'Giả lập AVD API 35 · IME mặc định',
    realDevice:{ NP05J:'NOT_TESTED', Gboard:'NOT_TESTED', 'Laban Key':'NOT_TESTED', Telex:'NOT_TESTED', VNI:'NOT_TESTED' },
    profiles:[],
    rows:profiles.flatMap(p => Object.entries(forms).flatMap(([flow,{ fields,action }]) =>
      fields.map((field,index) => ({ ...p, flow, index, field, action, fieldStatus:'NOT_TESTED',
        status:'NOT_TESTED', reason:'Chưa đo' })))),
  };
}

export function imeCsv(rows) {
  const keys = ['key','width','height','densityDpi','fontScale','keyboard','flow','field','bounds','fieldBottomPx',
    'imeTopPx','source','gapDp','fullyVisible','fieldStatus','action','buttonBounds','buttonState','buttonAbove','clickable','tapStatus',
    'switchStatus','switchReason',
    'blankDp','status','reason','before','open','closed','reopened','switched','afterTap'];
  const cell = x => '"' + String(x ?? '').replaceAll('"','""') + '"';
  return '\ufeff' + keys.join(',') + '\r\n' + rows.map(row => keys.map(k => cell(row[k])).join(',')).join('\r\n') + '\r\n';
}

// Giữ thứ tự cả các ô ngoài màn hình có bounds bằng 0 trong WebView.
export function inputNodes(nodes, flow) {
  const index = label => nodes.findIndex(n => n.label === label);
  const start = flow === 'reader' ? index('Đóng khung ghi chú highlight')
    : flow === 'editor' ? index('Tên học liệu') : index('Chiều cao');
  const end = index(forms[flow].action);
  need(start >= 0, 'Không xác định được form ' + flow);
  const fields = nodes.slice(start,end > start ? end : undefined).filter(n => n.cls === 'EditText');
  need(fields.length === forms[flow].fields.length, 'Số ô thay đổi · ' + flow + ' · ' + fields.length);
  if (flow === 'editor') {
    for (const i of [0,1,2,3,4,5,6,7,8,9,10,12,13,14]) {
      const label = index(forms.editor.fields[i]);
      need(label >= start && nodes.slice(start,label).filter(n => n.cls === 'EditText').length === i &&
        label < nodes.indexOf(fields[i]), 'Sai thứ tự ô ' + forms.editor.fields[i]);
    }
  }
  return flow === 'reader' ? fields.reverse() : fields;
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
  need(field.focused && nodes.filter(n => n.cls === 'EditText' && n.focused).length === 1, 'Chưa xác minh đúng ô focus');
  need(valid(field.b) && valid(initial), 'Thiếu bounds ô nhập');
  const { imeTopPx, source } = frame;
  need(frame.open && Number.isInteger(imeTopPx) && imeTopPx > 0 && imeTopPx < row.height &&
    Number.isFinite(row.densityDpi) && row.densityDpi > 0, 'Thiếu mép IME hoặc mật độ');
  const [l,t,r,fieldBottomPx] = field.b;
  const gapDp = (imeTopPx - fieldBottomPx) * 160 / row.densityDpi;
  const fullyVisible = unobstructed(field.b,nodes,row,imeTopPx) &&
    r-l >= initial[2]-initial[0]-1 && fieldBottomPx-t >= initial[3]-initial[1]-1;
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

// Tìm dải trống mới trên cùng màn hình, kể cả nền Obsidian.
export function blankBand(reference, current, profile, bottom) {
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
  let start = Math.floor(32*densityDpi/160), changed = 0, longest = 0;
  for (let y = start; y < bottom; y++) {
    if (!flat(b.data,y)) { start = y+1; changed = 0; continue; }
    if (!flat(a.data,y)) changed++;
    if (changed >= 12*densityDpi/160) longest = Math.max(longest,y-start+1);
  }
  return longest * 160 / densityDpi;
}
