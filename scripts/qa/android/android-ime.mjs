import { clean, delay, Missing, need } from '../shared/common.mjs';
import { qaPkg, readDeviceFontScale, setDeviceFontScale } from './android-host.mjs';
import { waitDeviceOrientation } from './android-device.mjs';
import { find } from '../shared/measure.mjs';
import { goHome, openResources } from './android-home.mjs';
import { setDisplay, withDisplay } from './android-display.mjs';
import { adjustedClosedBlank, blankBand, deviceProfiles, editorExampleTab, forms, geometry, imeFrame, inputNodes, profiles, unobstructed } from '../shared/ime-measure.mjs';

const bug = 'PRODUCT_BUG_REPRODUCED';
const keyboard = a => a.shell('settings','get','secure','default_input_method').trim();
const frame = a => imeFrame(a.shell('dumpsys','input_method'),a.shell('dumpsys','window'),a.info);
const input = (nodes,row) => need(inputNodes(nodes,row.flow)[row.index],'Ô chưa hiển thị · ' + row.field);

export async function closeIme(a, pause) {
  const state = frame(a);
  if (state.open === false) return;
  need(state.open, 'Không xác nhận được trạng thái IME để Back');
  a.assertForeground();
  a.back();
  await pause(650);
  a.assertForeground();
  need(frame(a).open === false, 'Back chưa đóng IME');
}

function findHighlightDialog(nodes) {
  return find(nodes, /^Tạo hoặc chỉnh sửa highlight/, 'Dialog')
    ?? (find(nodes, /^Đóng khung ghi chú highlight$/, 'Button')
      ? nodes.find(n => n.visible && n.cls === 'AlertDialog')
      : null);
}

const validRect = b => b?.length === 4 && b.every(Number.isInteger) && b[2] > b[0] && b[3] > b[1];

function readerFooterTop(nodes, dialog) {
  const tops = nodes
    .filter(n => n.visible && n.cls === 'Button' &&
      /^(?:Lưu highlight|Hủy|Lưu & Tạo Cloze|Tạo thẻ Cloze|Xóa highlight)$/.test(n.label) &&
      validRect(n.b) && n.b[0] >= dialog.b[0] && n.b[2] <= dialog.b[2] &&
      n.b[1] >= dialog.b[1] && n.b[3] <= dialog.b[3])
    .map(n => n.b[1]);
  return tops.length ? Math.min(...tops) : null;
}

function readerScrollBottom(nodes, row, dialog, baseBottom, top) {
  if (row.flow !== 'reader' || !dialog || !validRect(dialog.b)) return baseBottom;
  const footerTop = readerFooterTop(nodes, dialog);
  return footerTop !== null && footerTop > top ? Math.min(baseBottom, footerTop) : baseBottom;
}

function swipeX(row, dialog, { inMenu = false, fallback = .62, nodes = null } = {}) {
  const { width, densityDpi } = row;
  const wideTwoColMenu = inMenu && row.flow === 'devine' &&
    Number.isFinite(densityDpi) && densityDpi > 0 && width / (densityDpi / 160) >= 800;
  if (wideTwoColMenu) return Math.round(width * .14);
  if (row.flow === 'reader' && dialog && validRect(dialog.b) && dialog.b[0] > width * .45) {
    return Math.round((dialog.b[0] + dialog.b[2]) / 2);
  }
  const wideEditorRail = row.flow === 'editor' && Array.isArray(nodes) &&
    Number.isFinite(densityDpi) && densityDpi > 0 && width / (densityDpi / 160) >= 800;
  if (wideEditorRail) {
    const save = uniqueButton(nodes, forms.editor.action);
    const visibleEdits = nodes.filter(n => n.visible && n.cls === 'EditText' && validRect(n.b));
    if (save && validRect(save.b) && save.b[0] > width * .65 &&
        visibleEdits.length > 0 && visibleEdits.every(n => n.b[2] < save.b[0])) {
      return Math.round((save.b[0] + save.b[2]) / 2);
    }
  }
  return Math.round(width * fallback);
}

// Chỉ cuộn trước khi focus ô cần đo. Giữ nguyên vị trí sau focus.
export async function reveal(a, row, select, pause, { inMenu = false } = {}) {
  const { height } = row;
  for (let i = 0; i < 12; i++) {
    const nodes = await a.dump();
    const node = need(select(nodes), 'Thiếu phần tử trong form ' + row.flow);
    const dialog = findHighlightDialog(nodes);
    const top = dialog ? dialog.b[1] : height * (row.flow === 'devine' ? .2 : .135);
    const bottom = readerScrollBottom(nodes, row, dialog, dialog ? dialog.b[3] : height * .91, top);
    if (node.visible && node.b[1] > top && node.b[3] < bottom &&
        unobstructed(node.b,nodes,row,bottom)) return { nodes, node };
    let above;
    if (node.visible || validRect(node.b)) {
      above = node.b[1] <= top;
    } else if (row.flow === 'reader') {
      const ordered = inputNodes(nodes, 'reader');
      const idx = ordered.indexOf(node);
      above = idx >= 0 && ordered.slice(idx + 1).some(n => n.visible && n.b[1] < bottom);
    } else {
      above = nodes.slice(nodes.indexOf(node)+1).some(n => n.visible && n.cls === 'EditText' && n.b[1] < bottom);
    }
    const x = swipeX(row, dialog, { inMenu, fallback: .62, nodes });
    const y = fraction => Math.round(top+(bottom-top)*fraction);
    a.shell('input','swipe',x,y(above ? .28 : .75),x,y(above ? .75 : .28),520);
    await pause(550);
  }
  throw new Missing('Chưa đưa được ô vào vùng chạm');
}

async function openForm(a, row, pause) {
  if (row.flow === 'reader') {
    await a.reader();
    await a.draft({ allowScroll:true });
    return;
  }
  await openResources(a, pause, 'handbook');
  if (row.flow === 'editor') {
    await a.tap(/^Thêm mục$/);
    try { await enableSave(a,row,pause); }
    catch (e) {
      // Vẫn đo các ô nếu chưa đưa được checkbox vào viewport.
      if (!(e instanceof Missing)) throw e;
      row.setupWarning = clean(e);
    }
    return;
  }
  const { node } = await reveal(a,row,nodes => nodes.find(n => n.cls === 'Button' && /theo Devine\b/.test(n.label)),pause,{ inMenu: true });
  need(node.clickable,'Thiếu nút Devine');
  a.tapXY(node.b);
  await pause(850);
}

function uniqueButton(nodes, label) {
  const matches = nodes.filter(n => n.cls === 'Button' && n.label === label);
  return matches.length === 1 ? matches[0] : undefined;
}

export function findEditorVerifyCheckbox(nodes) {
  const confirmation = 'Tôi đã đối chiếu nội dung với nguồn.';
  const boxes = nodes.filter(n => n.cls === 'CheckBox');
  const labeled = boxes.filter(n => n.label === confirmation);
  if (labeled.length === 1) return labeled[0];
  // WebView 159 trên Android 16 xuất <label className="rs-check"><input type="checkbox"/>...</label>
  // thành CheckBox nhãn rỗng duy nhất ngay trước nút "Kiểm tra" và "Lưu và kích hoạt".
  const checkIdx = nodes.indexOf(uniqueButton(nodes,'Kiểm tra'));
  const saveIdx = nodes.indexOf(uniqueButton(nodes,forms.editor.action));
  if (checkIdx < 0 || saveIdx <= checkIdx) return undefined;
  if (boxes.length !== 1 || boxes[0].label) return undefined;
  const idx = nodes.indexOf(boxes[0]);
  if (idx < 0 || idx >= checkIdx) return undefined;
  // Editor mới bọc câu xác nhận bằng span, có thể tạo một TextView riêng.
  const inert = n => n.cls === 'View' && !n.label && !n.clickable;
  const betweenCheck = nodes.slice(idx + 1, checkIdx).filter(n => !inert(n));
  const betweenSave = nodes.slice(checkIdx + 1, saveIdx);
  const standalone = betweenCheck.length === 1 && betweenCheck[0].cls === 'TextView' &&
    betweenCheck[0].label === confirmation && !betweenCheck[0].clickable;
  return (!betweenCheck.length || standalone) && betweenSave.every(inert) ? boxes[0] : undefined;
}

function requireEmptyEditor(nodes) {
  const [title] = inputNodes(nodes,'editor');
  need((title.value ?? title.label) === '', 'Không phải mục QA trống');
}

export async function enableSave(a, row, pause) {
  // src/features/resources/editor/Editor.tsx chỉ bật "Lưu và kích hoạt" khi checkbox được tick (editorAction.buttonProps('save', !checked)).
  // Không dựa vào node.checked của WebView (có thể luôn trả false và gây bỏ tick khi gọi lần hai).
  const saveBtn = list => need(uniqueButton(list,forms.editor.action),'Thiếu hoặc trùng nút Lưu và kích hoạt');
  const current = await a.dump();
  requireEmptyEditor(current);
  if (saveBtn(current).clickable) return;
  const { node, nodes } = await reveal(a,row,findEditorVerifyCheckbox,pause);
  const save = saveBtn(nodes);
  if (save.clickable) return;
  // Form mới trống trên overlay QA. Chỉ thử phản hồi validation, không tạo học liệu hợp lệ.
  requireEmptyEditor(nodes);
  need(save.clickable === false && node.clickable, 'Chưa thể chọn ô xác nhận');
  a.tapXY(node.b);
  await pause(450);
  const after = await a.dump();
  need(saveBtn(after).clickable, 'Đã tick xác nhận nhưng nút Lưu và kích hoạt vẫn chưa bật');
}

function capture(a,c,row,phase) {
  const buf = a.png();
  row[phase] = c.shot([row.key,row.flow,row.index,phase].join('-'),buf);
  return buf;
}

function compare(row, base, image, bottom, closedNodes = null) {
  if (closedNodes) {
    const { rawDp, adjustedDp, scrollEndPadDp, note } = adjustedClosedBlank(base, image, closedNodes, row, bottom);
    row.blankDp = Math.max(row.blankDp ?? 0, rawDp);
    row.blankDpAdjusted = Math.max(row.blankDpAdjusted ?? 0, adjustedDp);
    row.scrollEndPadDp = Math.max(row.scrollEndPadDp ?? 0, scrollEndPadDp);
    if (note) row.blankNote = note;
    return;
  }
  const band = blankBand(base,image,row,bottom);
  row.blankDp = Math.max(row.blankDp ?? 0,band);
  row.blankDpAdjusted = Math.max(row.blankDpAdjusted ?? 0,band);
}

async function focus(a,c,row,initial,phase,pause) {
  a.tapXY(initial);
  await pause(850);
  let nodes = await a.dump();
  if (phase === 'open' && row.flow !== 'editor' && row.field !== 'Thẻ thuật ngữ') {
    const field = input(nodes,row);
    need(field.focused && frame(a).open,'Chưa focus để nhập mã QA');
    if (row.flow === 'reader') need((field.value ?? field.label) === '','Ô ghi chú không trống');
    a.shell('input','text',row.flow === 'reader' ? 'qaime' : '175');
    await pause(450);
    nodes = await a.dump();
  }
  const state = frame(a);
  const image = capture(a,c,row,phase);
  if (phase === 'open') {
    const field = input(nodes,row);
    if (field.focused && field.visible) Object.assign(row,{ bounds:field.b, fieldBottomPx:field.b[3] });
    if (state.imeTopPx) Object.assign(row,{ imeTopPx:state.imeTopPx, source:state.source });
  }
  const measured = geometry(row,nodes,state,initial);
  if (phase === 'open') Object.assign(row,measured,{ fieldStatus:measured.fieldPass ? 'PASS' : bug });
  else row.reopenMeasurement = measured;
  need(keyboard(a) === row.keyboard,'IME mặc định đã thay đổi');
  return { nodes, image, measured };
}

async function probeButton(a,c,row,sample,pause) {
  const { buttonBounds, buttonAbove, clickable, imeTopPx } = sample.measured;
  row.tapStatus = 'NOT_TESTED';
  need(buttonBounds,'Thiếu bounds nút ' + row.action);
  if (!buttonAbove) { row.tapStatus = bug; return; }
  need(clickable,'Nút chưa bật · ' + row.action);
  if (row.flow === 'editor') requireEmptyEditor(sample.nodes);
  need(frame(a).imeTopPx === imeTopPx,'IME đã đổi trước khi chạm');
  a.tapXY(buttonBounds);
  await pause(800);
  const after = await a.dump();
  capture(a,c,row,'afterTap');
  const confirmed = row.flow === 'reader'
    ? !after.some(n => n.label === 'Lưu highlight') && !!find(after,/^Nội dung PDF:.*QA synthetic/)
    : after.some(n => /^(Còn thiếu|Hãy điền đủ nguồn|Số thập phân không hợp lệ|Không thể hoàn tất|Kết quả bài tập)/.test(n.label) &&
      !sample.nodes.some(old => old.label === n.label));
  need(confirmed,'Không xác minh được phản hồi sau chạm ' + row.action);
  row.tapStatus = 'PASS';
}

// Chỉ cuộn để chuẩn bị lần đổi ô, sau khi đã lưu số đo và ảnh mở lại.
// Không gửi phím khi đang nhập, không chạm xuyên qua bàn phím.
export async function switchField(a,c,row,second,pause) {
  let { nodes } = second;
  const imeBottom = second.measured.imeTopPx;
  row.switchStatus = 'NOT_TESTED';
  for (let i = 0; i <= 3; i++) {
    const fields = inputNodes(nodes,row.flow);
    const current = fields[row.index];
    // Editor đổi thứ tự trên màn hình nhưng chỉ số trong báo cáo phải ổn định.
    // Với Reader, vẫn chuyển từ thẻ thuật ngữ sang ghi chú đứng trước nó trong DOM.
    const next = row.flow === 'editor'
      ? nodes.slice(nodes.indexOf(current)+1).find(n => n.cls === 'EditText')
      : fields[1];
    const index = fields.indexOf(next);
    need(current && next && index > 0,'Chưa xác định được ô kế tiếp');
    need(current.focused && frame(a).imeTopPx === imeBottom, 'Đổi focus hoặc mép IME trước khi chuyển ô');
    const dialog = findHighlightDialog(nodes);
    const top = Math.max(row.height*.16, dialog?.b[1] ?? 0);
    const bottom = readerScrollBottom(nodes, row, dialog, imeBottom, top);
    if (unobstructed(next.b,nodes,row,bottom)) {
      a.tapXY(next.b);
      await pause(800);
      nodes = await a.dump();
      const state = frame(a);
      const image = capture(a,c,row,'switched');
      row.switchMeasurement = { field:forms[row.flow].fields[index], ...geometry({ ...row,index },nodes,state,next.b) };
      compare(row,second.image,image,Math.min(imeBottom,state.imeTopPx));
      row.switchStatus = row.switchMeasurement.fieldPass ? 'PASS' : bug;
      return;
    }
    if (i === 3 || bottom-top < row.densityDpi*.5) break;
    const up = next.visible ? next.b[3] > bottom : row.flow === 'editor';
    const x = swipeX(row, dialog, { fallback: .6 });
    const y = f => Math.round(top+(bottom-top)*f);
    a.shell('input','swipe',x,y(up ? .8 : .2),x,y(up ? .2 : .8),450);
    await pause(550);
    nodes = await a.dump();
  }
  row.switchReason = 'Ô kế tiếp ngoài vùng chạm khi IME mở';
}

export async function selectEditorExample(a,row,pause) {
  const tab = nodes => editorExampleTab(nodes,row.index);
  if (!tab(await a.dump())) return;
  need(frame(a).open === false,'Chưa đóng IME trước khi chuyển ca kiểm chứng');
  const { node } = await reveal(a,row,tab,pause);
  need(node.clickable && frame(a).open === false,'Không thể chọn ca kiểm chứng');
  a.tapXY(node.b);
  await pause(650);
  need(!tab(await a.dump()),'Chưa chuyển đúng ca kiểm chứng');
}

async function measureField(a,c,row,pause) {
  const last = row.index === forms[row.flow].fields.length-1;
  if (row.flow === 'editor' && row.index >= 15) await selectEditorExample(a,row,pause);
  if (last && row.flow === 'editor') await enableSave(a,row,pause);
  const select = nodes => input(nodes,row);
  const { node } = await reveal(a,row,select,pause);
  row.initialBounds = node.b;
  const before = capture(a,c,row,'before');
  const first = await focus(a,c,row,node.b,'open',pause);
  compare(row,before,first.image,row.imeTopPx);
  const draft = select(first.nodes).label;
  await closeIme(a,pause);
  const closedNodes = await a.dump();
  const closed = capture(a,c,row,'closed');
  compare(row,before,closed,row.height,closedNodes);
  row.draftRetained = select(closedNodes).label === draft;
  if (row.flow === 'reader' && last) need(draft.includes('qaime'),'Chưa thấy mã ghi chú lề');
  if (row.flow === 'devine') need(draft.includes('175'),'Chưa thấy dữ liệu thử Devine');

  // Đổi ô trực tiếp khi IME đang mở. Kiểm cả lần focus thứ hai.
  if (last || row.index === 0) {
    const again = await reveal(a,row,select,pause);
    const second = await focus(a,c,row,again.node.b,'reopened',pause);
    compare(row,first.image,second.image,Math.min(row.imeTopPx,second.measured.imeTopPx));
    if (last) await probeButton(a,c,row,second,pause);
    else {
      try { await switchField(a,c,row,second,pause); }
      catch (e) {
        if (!(e instanceof Missing)) throw e;
        row.switchReason = clean(e);
      }
    }
  }
  need(row.buttonBounds,'Thiếu bounds nút ' + row.action);
  if (row.buttonAbove) need(row.clickable,'Chưa xác nhận nút có thể chạm · ' + row.action);
  const blankEffective = row.blankDpAdjusted ?? row.blankDp;
  const failed = !row.fieldPass || !row.draftRetained || blankEffective >= 96 ||
    row.reopenMeasurement?.fieldPass === false || row.switchMeasurement?.fieldPass === false ||
    row.tapStatus === bug || !row.buttonAbove;
  if (!failed) need(row.switchStatus !== 'NOT_TESTED',row.switchReason);
  row.status = failed ? bug : 'PASS';
  delete row.reason;
}

async function runImeProfileFlows(a, c, p, current, rows, pause) {
  await goHome(a,c,pause,closeIme);
  for (const flow of Object.keys(forms)) {
    const group = rows.filter(row => row.flow === flow);
    for (const row of group) row.keyboard = current.keyboard;
    let completed = 0;
    try {
      await openForm(a,group[0],pause);
      await closeIme(a,pause);
      for (const row of group) {
        try { await measureField(a,c,row,pause); }
        catch (e) {
          if (!(e instanceof Missing)) throw e;
          row.reason = clean(e);
        }
        c.step(p.key + '-' + flow + '-' + row.index,{ status:row.status });
        // Giữ form để đo đổi focus, đóng IME cả khi ô vừa đo thiếu bằng chứng.
        completed++;
        if (completed < group.length) await closeIme(a,pause);
      }
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
      for (const row of group.slice(completed)) row.reason = clean(e);
      c.step(p.key + '-' + flow,{ reason:clean(e) });
    }
    // Dọn sheet và nháp ngay khi xong form, trước khi mở luồng tiếp theo.
    await goHome(a,c,pause,closeIme);
  }
}

export async function runIme(a,c,pause = delay, { rotationTimeoutMs = 300000, log = console.log } = {}) {
  const { ime, target, key } = c.result;
  if (target === 'device') {
    need(a.usb && a.name === qaPkg && a.info?.api === 36 && typeof a.verifyDevice === 'function',
      'IME trên thiết bị thật chỉ chạy trên NP05J API 36 gói .w4qa');
    a.verifyDevice();
    if (!a.active()) await a.start();
    const beforeFont = readDeviceFontScale(a.shell);
    ime.before = { font: beforeFont };
    let primary;
    try {
      for (const p of deviceProfiles) {
        const current = { ...p };
        ime.profiles.push(current);
        const rows = ime.rows.filter(row => row.key === p.key);
        const metrics = await waitDeviceOrientation(a, p.orientation, rotationTimeoutMs, pause, log, 'IME');
        if (!metrics) {
          const reason = `Hết thời gian chờ xoay màn hình ${p.orientation} (${Math.round(rotationTimeoutMs / 1000)} s)`;
          for (const row of rows) row.reason = reason;
          c.step(p.key + '-orientation-timeout', { status: 'NOT_TESTED', reason });
          continue;
        }
        if (metrics.width !== p.width || metrics.height !== p.height || metrics.physicalDensity !== p.densityDpi) {
          const reason = `Kích thước thiết bị lệch (${metrics.width}x${metrics.height}@${metrics.physicalDensity}, cần ${p.width}x${p.height}@${p.densityDpi})`;
          for (const row of rows) row.reason = reason;
          c.step(p.key + '-metrics-mismatch', { status: 'NOT_TESTED', reason });
          continue;
        }
        Object.assign(a.info, { width: p.width, height: p.height, dpi: p.densityDpi, fontScale: p.fontScale });
        try {
          const actualFont = await setDeviceFontScale(a, p.fontScale.toFixed(1), pause);
          current.actual = { size: { physical: `${p.width}x${p.height}`, override: null }, density: { physical: String(p.densityDpi), override: null }, font: actualFont };
          current.keyboard = keyboard(a);
          need(/^[\w.]+\/[\w.$]+$/.test(current.keyboard), 'Thiếu IME mặc định');
        } catch (e) {
          if (!(e instanceof Missing)) throw e;
          for (const row of rows) row.reason = clean(e);
          continue;
        }
        await runImeProfileFlows(a, c, p, current, rows, pause);
      }
      const portrait = await waitDeviceOrientation(a, 'portrait', 60000, pause, log, 'IME');
      if (a.autoRotate) need(portrait, 'Chưa xác nhận xoay dọc sau IME');
    } catch (e) {
      primary = e;
    } finally {
      try {
        await setDeviceFontScale(a, beforeFont, pause);
        ime.restored = true;
      } catch (restoreErr) {
        ime.restored = false;
        const msg = 'Không khôi phục được font_scale trên NP05J · ' + clean(restoreErr);
        if (!primary) throw new Error(msg);
        primary = new Error(clean(primary) + ' · ' + msg);
      }
    }
    if (primary) throw primary;
    const missing = ime.rows.filter(row => row.status === 'NOT_TESTED').length;
    need(!missing, missing + ' ô chưa đủ bằng chứng · xem ' + (key ?? 'IME-device') + '.csv');
    return ime.rows.some(row => row.status === bug);
  }

  need(!a.usb && a.info.api === 35 && target === 'avd','IME chỉ chạy trên AVD API 35');
  if (!a.active()) await a.start();
  await withDisplay(a,async before => {
    ime.before = before;
    for (const p of profiles) {
      const current = { ...p };
      ime.profiles.push(current);
      const rows = ime.rows.filter(row => row.key === p.key);
      try {
        current.actual = await setDisplay(a,p,pause);
        current.keyboard = keyboard(a);
        need(/^[\w.]+\/[\w.$]+$/.test(current.keyboard),'Thiếu IME mặc định');
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        for (const row of rows) row.reason = clean(e);
        // Kích thước chưa xác minh được, không tiếp tục thao tác với tọa độ cũ.
        break;
      }
      await runImeProfileFlows(a, c, p, current, rows, pause);
    }
  },pause);
  ime.restored = true;
  const missing = ime.rows.filter(row => row.status === 'NOT_TESTED').length;
  need(!missing,missing + ' ô chưa đủ bằng chứng · xem ' + (key ?? 'IME-avd') + '.csv');
  return ime.rows.some(row => row.status === bug);
}
