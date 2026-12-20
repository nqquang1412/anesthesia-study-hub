import { clean, delay, Missing, need, seedHash } from './common.mjs';
import { qaPkg } from './android-host.mjs';
import { verifyQaAvd } from './android-adbd.mjs';
import { goHome } from './android-home.mjs';
import { restoreAvdTheme } from './android-foreground.mjs';
import { closeIme } from './android-ime.mjs';
import { applyTheme, openBackup } from './android-matrix.mjs';
import { internalSeedButton, previewSeedDevice } from './android-seed.mjs';
import { find } from './measure.mjs';

export function verifyTarget(a, target) {
  need(a.name === qaPkg && a.info.appId === qaPkg, 'RM-07 chỉ đo gói .w4qa');
  if (target === 'device') {
    need(a.usb && a.info.api === 36 && typeof a.verifyDevice === 'function', 'Cần NP05J đã xác minh');
    a.verifyDevice();
  } else {
    need(target === 'avd' && !a.usb && a.info.api === 35, 'Cần AVD QA API 35');
    verifyQaAvd(a);
  }
}

export function checkTheme(nodes, mode) {
  const hint = {
    ivory:/^Lựa chọn này có hiệu lực khi chuyển sang giao diện tối/,
    hybrid:/^Đề bài, lời giải và nội dung đọc dùng giấy ngà/,
    obsidian:/^Nền giấy ngà đã tắt/,
  }[mode];
  need(find(nodes,hint), 'Chưa xác minh giao diện ' + mode + ' ở Cài đặt chung');
}

export async function withObsidian(a,c,report,work,pause = delay) {
  report.themeRestored = false;
  try {
    return await work();
  } finally {
    try {
      verifyTarget(a,c.result.target);
      const restore = async () => {
        await applyTheme(a,c,'obsidian',pause);
        checkTheme(await a.dump(),'obsidian');
        await goHome(a,c,pause,closeIme);
      };
      if (c.result.axe) await restoreAvdTheme(a.run,restore);
      else await restore();
      report.themeRestored = true;
    } catch (e) {
      report.restoreError = clean(e);
      throw new Error('Không khôi phục được Obsidian · ' + clean(e));
    }
  }
}

export const preflightTitle = /^Kiểm tra & xác nhận khôi phục dữ liệu$/;
const keep = /^Giữ dữ liệu hiện tại$/;
export function preflightDialog(nodes) {
  const dialogs = nodes.filter(n => n.visible && ['Dialog','AlertDialog'].includes(n.cls) &&
    (!n.label || preflightTitle.test(n.label)));
  need(dialogs.length === 1 && find(nodes,preflightTitle) && find(nodes,keep), 'Thiếu dialog preflight hoặc nút giữ dữ liệu');
  return dialogs[0];
}

export function preflightBounds(nodes) {
  return preflightDialog(nodes).b;
}

// Trên NP05J dùng lại luồng SAF và SHA-256 của seed. Trên AVD chỉ mở ZIP
// nội bộ do restoreSeed đặt trong overlay. Không bấm xác nhận lần thứ hai.
export async function withPreflight(a,c,pause,read) {
  const inspect = () => inspectPreflight(a,pause,read);
  if (a.usb) return previewSeedDevice(a,c,inspect,{ pause });
  await openBackup(a,c,pause);
  for (let attempt = 0; ; attempt++) {
    const action = internalSeedButton(await a.dump());
    const { width, height } = a.info;
    if (action && action.b[3] < height*.92) {
      a.tapXY(action.b);
      break;
    }
    need(attempt < 9, 'Thiếu nút Khôi phục của ZIP seed nội bộ');
    const x = Math.round(width/2);
    a.shell('input','swipe',x,Math.round(height*.73),x,Math.round(height*.42),350);
    await pause(550);
  }
  return inspect();
}

async function inspectPreflight(a,pause,read) {
  let nodes;
  try {
    for (let i = 0; i < 6; i++) {
      await pause(700);
      nodes = await a.dump();
      if (find(nodes,keep)) break;
    }
    need(nodes.some(n => n.label?.endsWith('ash_ui_audit_seed.zip')) &&
      nodes.some(n => n.label?.includes(seedHash.slice(0,12))), 'Chưa xác minh ZIP và SHA-256 trên preflight');
    return await read(nodes,preflightBounds(nodes));
  } finally {
    if (find(nodes ?? [],keep)) {
      await a.tap(keep,nodes);
      need(!find(await a.dump(),keep), 'Chưa đóng preflight');
    }
  }
}

export async function withStudio(a,c,pause,read) {
  await goHome(a,c,pause,closeIme);
  await a.tap(/^Điểm yếu$/);
  await pause(600);
  const nodes = await a.dump();
  const close = /^Đóng phân tích$/;
  need(find(nodes,close), 'Chưa mở Điểm yếu trong Studio');
  try {
    return await read(nodes);
  } finally {
    await a.tap(close,nodes);
  }
}

export const bug = 'PRODUCT_BUG_REPRODUCED';
export function verdict(states) {
  if (states.includes('HARNESS_ERROR')) return 'HARNESS_ERROR';
  if (states.includes(bug)) return bug;
  return states.length && states.every(x => x === 'PASS') ? 'PASS' : 'NOT_TESTED';
}

// Một ô phải đủ mọi phép đo bắt buộc. Khi tổng hợp nhiều ô, vẫn giữ lỗi
// đã chứng minh ở ô đủ dữ liệu dù ô khác còn thiếu.
export function cellVerdict(states) {
  return states.includes('NOT_TESTED') && !states.includes('HARNESS_ERROR') ? 'NOT_TESTED' : verdict(states);
}

export async function collect(row,work) {
  try {
    await work();
  } catch (e) {
    row.reason = clean(e);
    row.status = e instanceof Missing ? 'NOT_TESTED' : 'HARNESS_ERROR';
    if (!(e instanceof Missing)) throw e;
  }
}
