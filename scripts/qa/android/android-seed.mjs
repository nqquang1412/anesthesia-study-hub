import path from 'node:path';
import { checkRun, clean, delay, Missing, need, plain, seed, seedHash, sha256 } from '../shared/common.mjs';
import { deviceSeedRemote, DeviceGuardError, qaPkg } from './android-host.mjs';
import { ForegroundError } from './android-foreground.mjs';
import { verifyQaAvd, withAvdRoot } from './android-adbd.mjs';
import { goHome, UiError, uiFailure } from './android-home.mjs';

const zip = /^(?:(?:Bản sao lưu nội bộ|Tệp ZIP ngoài):\s*)?ash_ui_audit_seed\.zip$/i;
const ack = /^Tôi đã đối chiếu số liệu/;
const match = (node, rx) => rx.test(node.label) || rx.test(node.desc || '');
const button = (nodes, rx) => nodes.find(n => n.visible && n.clickable && match(n, rx));

export function findSafFileNode(safNodes, fileName = 'ash_ui_audit_seed.zip') {
  const target = fileName.trim().toLowerCase();
  const isPreview = n =>
    n.cls === 'ImageView' ||
    n.cls === 'ImageButton' ||
    /preview|xem trước|xem nhanh/i.test(n.desc || '') ||
    /preview|xem trước|xem nhanh/i.test(n.label || '');
  return (
    safNodes.find(n => n.visible && !isPreview(n) && n.cls === 'TextView' && n.label.trim().toLowerCase() === target) ??
    safNodes.find(n => n.visible && !isPreview(n) && n.label.trim().toLowerCase() === target) ??
    null
  );
}

const title = /^Kiểm tra & xác nhận khôi phục dữ liệu$/;
export function seedPreflight(nodes) {
  const start = nodes.findIndex(n => match(n, title));
  if (start < 0) return;
  const dialog = nodes.slice(start);
  if (!dialog.some(n => match(n, zip)) || !dialog.some(n => n.label.includes(seedHash.slice(0,12)))) return;
  const checks = dialog.filter(n => n.cls === 'CheckBox');
  if (!checks.length && dialog.some(n => match(n, /^Kho hiện tại trống$/))) return 'empty';
  const [box] = checks;
  if (checks.length !== 1 || !box.visible || !box.clickable) return;
  if (match(box, ack)) return box;
  // WebView 159 tách nhãn thành TextView ngay sau CheckBox trên cùng hàng.
  const next = dialog[dialog.indexOf(box)+1];
  if (!box.label && !box.desc && next?.cls === 'TextView' && next.visible && match(next, ack) &&
      next.b[0] >= box.b[2] && next.b[1] < box.b[3] && next.b[3] > box.b[1]) return box;
}

async function confirmSeedPreflight(run, wait, tap) {
  const confirm = nodes => button(nodes.slice(nodes.findIndex(n => match(n,title))), /^Xác nhận khôi phục$/);
  const { box, enabled } = await wait('preflight · ZIP, SHA-256 và xác nhận ghi đè', nodes => {
    const box = seedPreflight(nodes);
    return box && { box, enabled:!!confirm(nodes) };
  }, true, 10);
  // WebView 159 có thể vẫn báo checked=false sau khi đã bật nút xác nhận.
  // Không bỏ tick. Đọc lại cả nhận dạng ZIP lẫn nút được bật sau thao tác.
  if (box !== 'empty' && !box.checked && !enabled) tap(box);
  tap(await wait('preflight · Xác nhận khôi phục', nodes => {
    const current = seedPreflight(nodes);
    return current && (current === 'empty') === (box === 'empty') && confirm(nodes);
  }, true));
  await wait('Đã khôi phục 7 tệp', nodes =>
    !nodes.some(n => match(n, title)) && nodes.some(n => match(n, /(?:^|· )Đã khôi phục 7 tệp\.?(?:$| ·)/)), false, 15);
  run.seedRestored = true;
}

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
    step = 'về Hôm nay';
    await goHome(a,c,pause);
    // Bản #192 bỏ Thêm trên mobile nên mở trực tiếp Cài đặt (dialog giữ mở sau khôi phục để giữ kết quả chi tiết cho tới khi goHome bấm Đóng Cài đặt); giữ nhánh Thêm cho bản cũ.
    const navEntry = await wait('Cài đặt hoặc Thêm', nodes => button(nodes, /^Thêm$/) ?? button(nodes, /^Cài đặt$/));
    tap(navEntry);
    if (/^Thêm$/.test(navEntry.label)) {
      tap(await wait('Cài đặt trong Thêm', nodes =>
        button(nodes.filter(n => n.parent === 'Thêm mục điều hướng'), /^Cài đặt$/)));
    }
    for (const rx of [/^Đồng bộ & Sao lưu$/, /^Sao lưu$/]) {
      tap(await wait(rx.source, nodes => button(nodes, rx), true));
    }
    tap(await wait('Khôi phục ZIP nội bộ', internalSeedButton, true, 10));

    await confirmSeedPreflight(run, wait, tap);
  } catch (e) {
    const reason = 'Seed · ' + step + ' · ' + clean(e);
    // Thiếu bước seed là lỗi harness, không để Missing biến thành NOT_TESTED.
    if (opened && !(e instanceof UiError)) throw await uiFailure(a,c,'seed-error',reason);
    throw new Error(reason);
  }
  await goHome(a,c,pause);
}

export function internalSeedButton(nodes) {
  const index = nodes.findIndex(n => match(n,zip));
  if (index < 0) return;
  // Mỗi hàng có đúng một nút Khôi phục sau tên tệp và kích thước.
  const action = nodes.slice(index+1).find(n => n.label === 'Khôi phục' || /\.zip$/i.test(n.label));
  if (action?.label === 'Khôi phục' && action.visible && action.clickable) return action;
}

export function restoreSeedDevice(a, run, c, options) {
  return deviceSeedFlow(a, run, c, options);
}

// Chọn đúng ZIP synthetic qua cùng chốt SAF. Không đánh dấu hay xác nhận ghi đè.
export function previewSeedDevice(a, c, preview, options) {
  need(typeof preview === 'function', 'Thiếu phép đo preflight');
  return deviceSeedFlow(a, a.run, c, options, preview);
}

async function deviceSeedFlow(
  a,
  run,
  c,
  { pause = delay, hash = sha256, manualTimeoutMs = 180000, log = console.log } = {},
  preview,
) {
  let step = 'kiểm tra thiết bị thật';
  let opened = false;
  let pushedByRun = false;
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
    if (preview) throw new Missing(last);
    throw new Error(last);
  };
  const tap = node => a.tapXY(node.b);

  try {
    need(a.usb && a.name === qaPkg && typeof a.verifyDevice === 'function', 'restoreSeedDevice chỉ dùng trên thiết bị thật gói .w4qa');
    a.verifyDevice();
    step = 'SHA-256 ZIP cục bộ';
    const digest = hash(plain(seed));
    if (!preview) run.seedSha256 = digest;
    need(digest === seedHash, 'Sai SHA-256 seed');

    step = 'kiểm tra /sdcard/Download/ash_ui_audit_seed.zip';
    let remoteHash = null;
    try {
      const out = a.shell('sha256sum', deviceSeedRemote);
      remoteHash = out.trim().split(/\s+/)[0]?.toLowerCase() ?? null;
    } catch (e) {
      if (e instanceof DeviceGuardError || e instanceof ForegroundError) throw e;
    }
    if (remoteHash) {
      need(remoteHash === seedHash, 'Đã tồn tại tệp ash_ui_audit_seed.zip khác SHA-256 trong Download; dừng và không ghi đè');
    } else {
      step = 'đẩy ZIP seed vào /sdcard/Download/';
      a.verifyDevice();
      a.adb(['push', plain(seed), deviceSeedRemote]);
      pushedByRun = true;
      if (a.deviceCtx) a.deviceCtx.pushedSeed = true;
      const afterHash = a.shell('sha256sum', deviceSeedRemote).trim().split(/\s+/)[0]?.toLowerCase();
      need(afterHash === seedHash, 'Sai SHA-256 seed sau push lên thiết bị thật');
    }

    step = 'mở w4qa';
    if (!a.active()) await a.start();
    opened = true;
    step = 'về Hôm nay';
    await goHome(a, c, pause);

    const navNodes = await a.dump();
    const directSettings = button(navNodes.filter(n => n.parent !== 'Thanh tiêu đề di động'), /^Cài đặt$/);
    const moreBtn = button(navNodes, /^Thêm$/);
    if (directSettings) {
      tap(directSettings);
      await pause(650);
    } else if (moreBtn) {
      tap(moreBtn);
      tap(await wait('Cài đặt trong Thêm', nodes =>
        button(nodes.filter(n => n.parent === 'Thêm mục điều hướng'), /^Cài đặt$/)));
    } else {
      tap(await wait('Cài đặt', nodes => button(nodes, /^Cài đặt$/)));
    }
    for (const rx of [/^Đồng bộ & Sao lưu$/, /^Sao lưu$/]) {
      tap(await wait(rx.source, nodes => button(nodes, rx), true));
    }
    tap(await wait('Khôi phục từ tệp ZIP (SAF)', nodes => {
      const rowIdx = nodes.findIndex(n => match(n, /^Khôi phục từ tệp ZIP$/));
      if (rowIdx < 0) return;
      return nodes.slice(rowIdx).find(n => n.visible && n.clickable && /^Khôi phục…$/.test(n.label));
    }, true, 10));

    let usedManual = false;
    await a.withSafPicker(async () => {
      step = 'chọn ash_ui_audit_seed.zip trong DocumentsUI (SAF)';
      let selected = false;
      for (let i = 0; i < 6 && !selected; i++) {
        await pause(900);
        checkRun(run);
        if (a.active()) {
          const appNodes = await a.dump();
          if (appNodes.some(n => match(n, /^Kiểm tra & xác nhận khôi phục dữ liệu$/))) {
            selected = true;
            break;
          }
        }
        try {
          const safNodes = await a.dumpSaf();
          const hit = findSafFileNode(safNodes);
          if (hit) {
            tap(hit);
            for (let p = 0; p < 6; p++) {
              await pause(700);
              if (a.active()) { selected = true; break; }
            }
            if (!selected) {
              const afterSaf = await a.dumpSaf();
              const confirmBtn = afterSaf.find(n => n.visible && n.clickable && match(n, /^(Chọn|Select|Mở|Open)$/i));
              if (confirmBtn) {
                tap(confirmBtn);
                for (let p = 0; p < 4; p++) {
                  await pause(600);
                  if (a.active()) { selected = true; break; }
                }
              }
            }
            if (selected) break;
            continue;
          }
          if (i === 1) {
            const roots = safNodes.find(n => n.visible && n.clickable && match(n, /^(Hiển thị gốc|Show roots|Mở ngăn điều hướng|Open navigation drawer)$/i));
            if (roots) { tap(roots); await pause(700); continue; }
          }
          if (i === 2) {
            const dl = safNodes.find(n => n.visible && match(n, /^(Downloads|Tải xuống|Tệp đã tải xuống)$/i));
            if (dl) { tap(dl); await pause(800); continue; }
          }
          const x = Math.round(a.info.width / 2), h = a.info.height;
          a.shell('input', 'swipe', x, Math.round(h * .72), x, Math.round(h * .35), 350);
        } catch (e) {
          if (e instanceof ForegroundError || e instanceof DeviceGuardError) throw e;
        }
      }

      if (!selected) {
        usedManual = true;
        log(`[Seed SAF] Không tự chọn được tệp trên DocumentsUI. Vui lòng chọn tay "ash_ui_audit_seed.zip" trong Tải xuống/Downloads trên NP05J (hạn ${Math.round(manualTimeoutMs / 1000)} s)...`);
        const deadline = Date.now() + manualTimeoutMs;
        let ready = false;
        while (Date.now() < deadline) {
          await pause(1500);
          checkRun(run);
          if (!a.active()) continue;
          try {
            const appNodes = await a.dump();
            if (appNodes.some(n => match(n, /^Kiểm tra & xác nhận khôi phục dữ liệu$/))) {
              ready = true;
              break;
            }
          } catch {}
        }
        need(ready, `Hết thời gian chờ PO chọn tay ash_ui_audit_seed.zip qua SAF (${Math.round(manualTimeoutMs / 1000)} s)`);
      }
    });

    if (preview) return await preview();
    run.seedMode = usedManual ? 'saf-manual' : 'saf-download';
    await confirmSeedPreflight(run, wait, tap);
  } catch (e) {
    const reason = 'SeedDevice · ' + step + ' · ' + clean(e);
    if (preview) throw e;
    if (opened && !(e instanceof UiError) && a.active()) throw await uiFailure(a, c, 'seed-error', reason);
    throw new Error(reason);
  } finally {
    if (pushedByRun) {
      try {
        a.verifyDevice();
        a.shell('rm', '-f', deviceSeedRemote);
      } catch (cleanupErr) {
        run.seedCleanupWarning = clean(cleanupErr);
        if (preview) throw new Error('Không dọn được ZIP QA sau preflight · ' + clean(cleanupErr));
      } finally {
        if (a.deviceCtx) a.deviceCtx.pushedSeed = false;
      }
    }
  }
  await goHome(a, c, pause);
}
