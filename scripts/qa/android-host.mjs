import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { need, plain, qa, delay, command, clean, Missing, ps } from './common.mjs';

export const pkg = 'app.anesthesiastudyhub.rs';
const avd = 'ash_audit_v030';
const port = 5560;
const home = path.resolve(qa, 'android-avd');
const serial = 'emulator-' + port;

export function diagnostic(buf, target) {
  if (!buf?.length) return '<trống>';
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return '<PNG>';
  let s = buf.toString('utf8').replace(/<(?:\?xml|hierarchy\b|node\b)[\s\S]*/i, '<UI>');
  if (/token|secret|authorization|bearer|password/i.test(s)) return '<đã ẩn>';
  for (const id of [target, process.env.ASH_QA_DEVICE, process.env.ANDROID_SERIAL]) {
    if (id) s = s.replaceAll(id, '<target>');
  }
  return s.split(/[\r\n]+/).map(clean).filter(Boolean)
    .map(line => /^\d+\.\d+\s+\d+\s+\d+\s+/.test(line) ? '<logcat>' : line)
    .join(' · ').slice(0, 230) || '<trống>';
}

export function adbFailure(args, target, { error, status, stderr, stdout }) {
  // Không ghi tham số input hoặc serial vào tên bước.
  let count = ['emu','exec-out','shell'].includes(args[0]) ? 2 : 1;
  if (args[0] === 'shell' && ['-tt','getprop','pm','dumpsys'].includes(args[1])) count = 3;
  const action = args.slice(0, count).join(' ');
  const code = error?.code || `exit ${status}`;
  const reason = `adb.exe ${action} ${code} · stderr: ${diagnostic(stderr, target)} · stdout: ${diagnostic(stdout, target)}`;
  return Object.assign(new Error(reason), { adbCode: error?.code, status, empty: !stderr?.length && !stdout?.length });
}

function adbCommand(target, args, binary = false, timeout = 60000, onStderr) {
  need(target || args[0] === 'start-server', 'Thiếu đích adb tường minh');
  const prefix = target ? ['-s', target] : [];
  return command('adb.exe', [...prefix, ...args.map(String)], {
    binary, timeout, failure: result => adbFailure(args, target, result),
    onStderr: buf => onStderr?.(diagnostic(buf, target)),
  });
}

const transport = target => adbCommand.bind(null, target);

function checkPackage(shell, name) {
  let output = '';
  try {
    output = shell('pm','list','packages','|','grep','anesthesiastudyhub');
  } catch (e) {
    // grep trả 1 khi không có dòng khớp. Giữ nguyên lỗi transport/pm có chẩn đoán.
    if (e.status !== 1 || e.adbCode || !e.empty) throw e;
  }
  const packages = output.split(/\r?\n/).map(s => s.trim())
    .filter(s => /^package:[\w.]*anesthesiastudyhub[\w.]*$/.test(s));
  need(packages.includes('package:' + name),
    `Thiếu gói QA ${name} v0.3.0/3000 · pm list packages (anesthesiastudyhub) · ${packages.join(', ') || '<trống>'}`);
}

export function startActivity(shell, name) {
  checkPackage(shell, name);
  // AVD audit dùng component tường minh. Giữ intent của bản w4qa trên máy thật.
  const args = name === pkg ? ['-n', pkg + '/.MainActivity']
    : ['-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-p',name];
  need(shell('am','start','-W',...args).includes('Status: ok'), 'Không mở được app QA');
}

export function app(adb, name) {
  const shell = (...args) => adb(['shell', ...args]);
  checkPackage(shell, name);
  const build = shell('dumpsys', 'package', name);
  const version = build.match(/versionName=(\S+)/)?.[1];
  const code = build.match(/versionCode=(\d+)/)?.[1];
  need(version === '0.3.0' && code === '3000', `Sai phiên bản gói QA ${name} · cần v0.3.0/3000`);
  const info = {
    build: version, versionCode: Number(code), api: Number(shell('getprop', 'ro.build.version.sdk')),
    input: 'adb input · chạm và Back hệ thống', seed: 'ash_ui_audit_seed.zip · hồ sơ đã nạp, kiểm qua UI',
  };
  return { adb, name, shell, info };
}

export function allowDevice(packages) {
  const list = packages.split(/\r?\n/).map(x => x.trim());
  need(!list.includes('package:' + pkg) && list.includes('package:' + pkg + '.w4qa'),
    'Còn production hoặc thiếu w4qa');
}

export function device(confirmed) {
  need(confirmed, 'NP05J chưa có --device-confirmed');
  const target = process.env.ASH_QA_DEVICE;
  need(target && /^[a-zA-Z0-9_-]+$/.test(target) && !target.startsWith('emulator-'), 'Thiếu đích USB tường minh');
  const adb = transport(target);
  need(adb(['shell','getprop','ro.product.model']) === 'NP05J', 'Sai model');
  allowDevice(adb(['shell','pm','list','packages','-u',pkg]));
  return app(adb, pkg + '.w4qa');
}

function assertAvd(adb) {
  need(adb(['emu','avd','name']).split(/\r?\n/)[0].trim() === avd, 'Sai tên AVD');
  need(adb(['shell','getprop','ro.build.version.sdk']) === '35', 'Sai API AVD');
}

export async function waitForBoot(adb, checkChild, pause = delay) {
  const deadline = Date.now() + 240000;
  let connected = false, last = 'wait-for-device';
  while (Date.now() < deadline) {
    checkChild(last);
    const timeout = () => Math.max(1, Math.min(10000, deadline - Date.now()));
    try {
      if (!connected) {
        adb(['wait-for-device'], false, timeout());
        connected = true;
      }
      const boot = adb(['shell','getprop','sys.boot_completed'], false, timeout());
      if (boot === '1') return;
      last = 'sys.boot_completed=' + (boot || '<trống>');
    } catch (e) {
      const transient = e.status === 1 && /offline|not found|still authorizing|closed|no devices|stderr: <trống> · stdout: <trống>/i.test(e.message);
      if (e.adbCode !== 'ETIMEDOUT' && !transient) throw e;
      last = clean(e);
      connected = false;
    }
    await pause(1500);
  }
  throw new Error('AVD chưa boot sau 240 s · ' + last);
}

// Chỉ xét cổng cục bộ còn PID, bỏ kết nối TIME_WAIT của lượt vừa kết thúc.
function ports() {
  return command('netstat.exe', ['-ano','-p','tcp']).split(/\r?\n/)
    .map(line => line.trim().split(/\s+/))
    .filter(([proto, local, , , pid]) => proto === 'TCP' && /:556[01]$/.test(local) && Number(pid) > 0);
}

export async function emulator(use) {
  const ini = fs.readFileSync(plain(path.join(home, avd + '.ini')), 'utf8');
  const dir = plain(path.join(home, avd + '.avd'));
  need(ini.match(/^path=(.+)$/m)?.[1].trim() === dir && /^target=android-35\s*$/m.test(ini), 'AVD ngoài vùng QA');
  need(!ports().length, 'Cổng AVD đang dùng');
  adbCommand(null, ['start-server']);
  const adb = transport(serial);
  const child = spawn('emulator.exe', ['-avd',avd,'-port',String(port),'-no-window','-no-boot-anim',
    '-no-snapshot','-read-only','-no-audio'], {
    stdio: ['ignore','pipe','pipe'], windowsHide: true, env: { ...process.env, ANDROID_AVD_HOME: home },
  });
  let error = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', b => {
    const fatal = b.toString().split(/\r?\n/).find(s => /ERROR|PANIC|denied|failed/i.test(s));
    if (fatal) error = clean(fatal);
  });
  await once(child, 'spawn');
  const exited = once(child, 'exit');
  let pid, verified = false, primary, cleanup;
  const ownsPort = () => ports().some(([, local, remote, , owner]) =>
    local.endsWith(':' + port) && remote.endsWith(':0') && owner === pid);
  try {
    await waitForBoot(adb, last => {
      if (child.exitCode !== null || child.signalCode) {
        throw new Error(`emulator exit ${child.signalCode || child.exitCode} · ${last} · ${error}`);
      }
    });
    pid = ps('emulator-pid.ps1', '-Launcher', child.pid);
    need(ownsPort(), 'Sai PID AVD');
    assertAvd(adb);
    verified = true;
    const host = app(adb, pkg);
    // -read-only dùng overlay tạm. Không ghi trạng thái mới vào AVD audit.
    host.shell('settings','put','system','accelerometer_rotation','0');
    host.shell('settings','put','system','user_rotation','0');
    host.shell('wm','size','1080x2400');
    host.shell('wm','density','440');
    host.shell('settings','put','system','font_scale','1.0');
    await delay(2000);
    await use(host);
  } catch (e) {
    primary = e;
  } finally {
    if (child.exitCode === null && !child.signalCode && verified) {
      try {
        need(ownsPort(), 'PID giữ cổng AVD đã đổi');
        assertAvd(adb);
        adb(['emu','kill']);
        await Promise.race([exited, delay(10000, null, { ref: false })]);
      } catch (e) { cleanup = clean(e); }
    }
    if (child.exitCode === null && !child.signalCode) {
      try {
        ps('emulator-pid.ps1', '-Launcher', child.pid, '-Stop');
        await Promise.race([exited, delay(10000, null, { ref: false })]);
        if (child.exitCode === null && !child.signalCode) throw new Error('Hết hạn chờ launcher AVD dừng');
      } catch (e) {
        cleanup = [cleanup, clean(e)].filter(Boolean).join(' · ');
        if (child.exitCode === null && !child.signalCode) {
          child.unref();
          child.stdout.destroy();
          child.stderr.destroy();
        }
      }
    }
  }
  if (cleanup) throw new Error((primary ? clean(primary) + ' · ' : '') + 'Dừng AVD · ' + cleanup);
  if (primary) throw primary;
}
