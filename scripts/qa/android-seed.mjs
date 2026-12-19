import path from 'node:path';
import { clean, delay, Missing, need, plain, seed, seedHash, sha256 } from './common.mjs';
import { qaPkg } from './android-host.mjs';
import { verifyQaAvd, withAvdRoot } from './android-adbd.mjs';
import { goHome, UiError, uiFailure } from './android-home.mjs';

const zip = /^(?:Bản sao lưu nội bộ:\s*)?ash_ui_audit_seed\.zip$/i;
const ack = /^Tôi đã đối chiếu số liệu/;
const match = (node, rx) => rx.test(node.label) || rx.test(node.desc || '');
const button = (nodes, rx) => nodes.find(n => n.visible && n.clickable && match(n, rx));

// Không điều khiển DocumentsUI. Chỉ đặt ZIP đã ghim vào thư mục backups do
// chính w4qa tạo trên overlay tạm. Trả UID adbd trước mọi thao tác khôi phục.
async function stageBackup(a, run, pause) {
  const state = run.seedAdbd = {};
  await withAvdRoot(a, state, pause, () => {
    need(state.uidDump === 0, 'AVD không cho đặt ZIP nội bộ bằng adb root');
    a.assertForeground();
    const suffix = '/' + qaPkg + '/files/ash_data/backups';
    const dir = a.shell('realpath','/data/user/0' + suffix);
    need(['/data/user/0' + suffix,'/data/data' + suffix].includes(dir), 'Sai thư mục backups w4qa');
    const uid = a.shell('stat','-c','%u',dir);
    need(/^1\d{4}$/.test(uid) && a.shell('pm','list','packages','-U','--user','0',qaPkg)
      .split(/\r?\n/).includes('package:' + qaPkg + ' uid:' + uid), 'Sai chủ thư mục backups w4qa');
    const remote = dir + '/' + path.basename(seed);
    need(a.shell('if [ -e ' + remote + ' ] || [ -L ' + remote + ' ]; then echo busy; else echo free; fi') === 'free',
      'ZIP seed đã tồn tại trong backups');
    verifyQaAvd(a);
    a.adb(['push',seed,remote]);
    need(a.shell('sha256sum',remote).split(/\s+/)[0] === seedHash, 'Sai SHA-256 sau push');
    a.shell('chmod','600',remote);
    a.shell('chown',uid + ':' + uid,remote);
    a.shell('restorecon',remote);
  });
}

export async function restoreSeed(a, run, c, pause = delay, hash = sha256) {
  let step = 'kiểm tra gói';
  let opened = false;
  const wait = async (label, select, scroll = false, tries = 6) => {
    step = label;
    let last;
    for (let i = 0; i < tries; i++) {
      await pause(i ? 850 : 400);
      try {
        const nodes = await a.dump();
        const hit = select(nodes);
        if (hit) return hit;
        last = 'Thiếu phần tử UI';
        if (scroll && i >= 1) {
          const x = Math.round(a.info.width / 2), h = a.info.height;
          a.shell('input','swipe',x,Math.round(h * .73),x,Math.round(h * .42),350);
        }
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        last = clean(e);
      }
    }
    throw new Error(last);
  };
  const tap = node => a.tapXY(node.b);
  try {
    verifyQaAvd(a);
    need(run.apkSha256 && run.applicationId === qaPkg, 'Seed cần APK w4qa đã xác minh');
    step = 'SHA-256 ZIP cục bộ';
    run.seedSha256 = hash(plain(seed));
    need(run.seedSha256 === seedHash, 'Sai SHA-256 seed');
    step = 'mở w4qa';
    await a.start();
    opened = true;
    step = 'đặt ZIP nội bộ và đối chiếu SHA-256';
    await stageBackup(a,run,pause);
    step = 'về Tổng quan';
    await goHome(a,c,pause);
    // RM-01 tháo dialog của topbar khi khôi phục, làm mất cả banner kết quả.
    // Qua Thêm để giữ nguyên trang Cài đặt và kiểm đủ 7 tệp như trước.
    tap(await wait('Thêm', nodes => button(nodes,/^Thêm$/)));
    tap(await wait('Cài đặt trong Thêm', nodes =>
      button(nodes.filter(n => n.parent === 'Thêm mục điều hướng'),/^Cài đặt$/)));
    for (const rx of [/^Đồng bộ & Sao lưu$/, /^Sao lưu$/]) {
      tap(await wait(rx.source, nodes => button(nodes, rx), true));
    }
    tap(await wait('Khôi phục ZIP nội bộ', nodes => {
      const index = nodes.findIndex(n => match(n,zip));
      if (index < 0) return;
      // Mỗi hàng có đúng một nút Khôi phục sau tên tệp và kích thước.
      const action = nodes.slice(index+1).find(n => n.label === 'Khôi phục' || /\.zip$/i.test(n.label));
      if (action?.label === 'Khôi phục' && action.visible && action.clickable) return action;
    }, true, 10));

    // WebView giữ cả nhãn ngoài viewport trong cây, chỉ chạm node có tọa độ hợp lệ.
    const preflight = nodes => nodes.some(n => match(n, /^Kiểm tra & xác nhận khôi phục dữ liệu$/))
      && nodes.some(n => match(n, zip)) && nodes.some(n => n.label.includes(seedHash.slice(0,12)));
    const box = await wait('preflight · ZIP, SHA-256 và xác nhận ghi đè', nodes => {
      if (!preflight(nodes)) return;
      const check = nodes.find(n => n.cls === 'CheckBox' && match(n, ack));
      if (check) return check.visible && check.clickable && check;
      // Kho trống không yêu cầu requiresOverwriteAck.
      if (nodes.some(n => match(n, /^Kho hiện tại trống$/))) return 'empty';
    }, true);
    if (box !== 'empty' && !box.checked) tap(box);
    tap(await wait('preflight · Xác nhận khôi phục', nodes =>
      preflight(nodes) && button(nodes, /^Xác nhận khôi phục$/), true));
    await wait('Đã khôi phục 7 tệp', nodes =>
      !preflight(nodes) && nodes.some(n => match(n, /(?:^|· )Đã khôi phục 7 tệp\.?(?:$| ·)/)), false, 15);
    run.seedRestored = true;
  } catch (e) {
    const reason = 'Seed · ' + step + ' · ' + clean(e);
    // Thiếu bước seed là lỗi harness, không để Missing biến thành NOT_TESTED.
    if (opened && !(e instanceof UiError)) throw await uiFailure(a,c,'seed-error',reason);
    throw new Error(reason);
  }
  await goHome(a,c,pause);
}
