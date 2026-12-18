import path from 'node:path';
import { clean, delay, Missing, need, plain, seed, seedHash, sha256 } from './common.mjs';
import { qaPkg } from './android-host.mjs';

const saf = /^com\.(?:android|google\.android)\.documentsui$/;
const downloads = /^(?:Downloads|Tải xuống|Tệp đã tải xuống)$/i;
const zip = /^ash_ui_audit_seed\.zip$/i;
const document = /^ash_ui_audit_seed\.zip(?:$|, |\n)/i;
const ack = /^Tôi đã đối chiếu số liệu/;
const match = (node, rx) => rx.test(node.label) || rx.test(node.desc || '');
const visible = (nodes, rx) => nodes.find(n => n.visible && match(n, rx));
const button = (nodes, rx) => nodes.find(n => n.visible && n.clickable && match(n, rx));

export async function restoreSeed(a, run, screenshot, pause = delay, hash = sha256) {
  let step = 'kiểm tra gói';
  const owner = () => a.top().split('/')[0];
  const wait = async (label, picker, select, scroll = false, tries = 6) => {
    step = label;
    let last;
    for (let i = 0; i < tries; i++) {
      await pause(i ? 850 : 400);
      try {
        const name = owner();
        need(picker ? saf.test(name) : name === qaPkg, 'Chưa đúng cửa sổ');
        const nodes = await a.dump(name);
        const hit = select(nodes);
        if (hit) return hit;
        last = 'Thiếu phần tử UI';
        if (scroll && i >= 1 && owner() === name) {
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
  const tap = (node, picker = false) => {
    const name = owner();
    need(picker ? saf.test(name) : name === qaPkg, 'Đã đổi cửa sổ trước khi chạm');
    a.tapXY(node.b);
  };
  try {
    need(a.name === qaPkg && !a.usb, 'Seed chỉ dùng trên AVD w4qa');
    step = 'SHA-256 ZIP cục bộ';
    run.seedSha256 = hash(plain(seed));
    need(run.seedSha256 === seedHash, 'Sai SHA-256 seed');
    step = 'push ZIP và đối chiếu SHA-256';
    const remote = '/sdcard/Download/' + path.basename(seed);
    a.adb(['push', seed, remote]);
    need(a.shell('sha256sum',remote).split(/\s+/)[0] === seedHash, 'Sai SHA-256 sau push');
    step = 'mở w4qa';
    await a.start();
    for (const rx of [/^Cài đặt$/, /^Đồng bộ & Sao lưu$/, /^Sao lưu$/, /^Khôi phục(?:…|\.{3})$/]) {
      tap(await wait(rx.source, false, nodes => button(nodes, rx), true));
    }
    // SAF có thể nhớ Downloads hoặc mở ở Recent. Chỉ chọn ZIP trong Downloads.
    const location = await wait('SAF · mở Downloads', true, nodes => {
      if (visible(nodes, downloads)) return visible(nodes, document) ? 'ready' : 'downloads';
      return visible(nodes, /^(?:Show roots|Open navigation drawer|Show navigation drawer|Hiện thư mục gốc|Hiển thị thư mục gốc|Mở ngăn điều hướng)$/i);
    });
    if (location !== 'ready') {
      if (location !== 'downloads') tap(location, true);
      tap(await wait('SAF · Downloads', true, nodes => visible(nodes, downloads)), true);
    }
    tap(await wait('SAF · ash_ui_audit_seed.zip', true, nodes =>
      visible(nodes, downloads) && visible(nodes, document), true), true);

    // WebView giữ cả nhãn ngoài viewport trong cây, chỉ chạm node có tọa độ hợp lệ.
    const preflight = nodes => nodes.some(n => match(n, /^Kiểm tra & xác nhận khôi phục dữ liệu$/))
      && nodes.some(n => match(n, zip)) && nodes.some(n => n.label.includes(seedHash.slice(0,12)));
    const box = await wait('preflight · ZIP, SHA-256 và xác nhận ghi đè', false, nodes => {
      if (!preflight(nodes)) return;
      const check = nodes.find(n => n.cls === 'CheckBox' && match(n, ack));
      if (check) return check.visible && check.clickable && check;
      // Kho trống không yêu cầu requiresOverwriteAck.
      if (nodes.some(n => match(n, /^Kho hiện tại trống$/))) return 'empty';
    }, true);
    if (box !== 'empty' && !box.checked) tap(box);
    tap(await wait('preflight · Xác nhận khôi phục', false, nodes =>
      preflight(nodes) && button(nodes, /^Xác nhận khôi phục$/), true));
    await wait('Đã khôi phục 7 tệp', false, nodes =>
      !preflight(nodes) && nodes.some(n => match(n, /(?:^|· )Đã khôi phục 7 tệp\.?(?:$| ·)/)), false, 15);
    run.seedRestored = true;
  } catch (e) {
    let reason = 'Seed · ' + step + ' · ' + clean(e);
    try { screenshot(a.png()); }
    catch (err) { reason += ' · Không lưu được ảnh · ' + clean(err); }
    // Thiếu bước seed là lỗi harness, không để Missing biến thành NOT_TESTED.
    throw new Error(reason);
  }
}
