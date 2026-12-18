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

function transport(target) {
  return (args, binary = false) => {
    try {
      return command('adb.exe', ['-s', target, ...args.map(String)], { binary, timeout: 25000 });
    } catch (e) {
      throw new Missing(clean(e).replaceAll(target, '<target>'));
    }
  };
}

function app(adb, name) {
  const shell = (...args) => adb(['shell', ...args]);
  const build = shell('dumpsys', 'package', name);
  const version = build.match(/versionName=(\S+)/)?.[1];
  const code = build.match(/versionCode=(\d+)/)?.[1];
  need(version === '0.3.0' && code === '3000', 'Cần gói QA v0.3.0/3000 có sẵn');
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

export async function emulator(use) {
  const ini = fs.readFileSync(plain(path.join(home, avd + '.ini')), 'utf8');
  const dir = plain(path.join(home, avd + '.avd'));
  need(ini.match(/^path=(.+)$/m)?.[1].trim() === dir && /^target=android-35\s*$/m.test(ini), 'AVD ngoài vùng QA');
  need(!/:556[01]\s/.test(command('netstat.exe', ['-ano','-p','tcp'])), 'Cổng AVD đang dùng');
  const adb = transport(serial);
  const child = spawn('emulator.exe', ['-avd',avd,'-port',String(port),'-no-window','-no-boot-anim',
    '-no-snapshot','-read-only','-no-audio'], {
    stdio: ['ignore','pipe','pipe'], windowsHide: true, env: { ...process.env, ANDROID_AVD_HOME: home },
  });
  let error = '', transportError = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', b => {
    const fatal = b.toString().split(/\r?\n/).find(s => /ERROR|PANIC|denied|failed/i.test(s));
    if (fatal) error = clean(fatal);
  });
  await once(child, 'spawn');
  const exited = once(child, 'exit');
  let verified = false;
  try {
    let ready = false;
    const limit = Date.now() + 130000;
    while (Date.now() < limit) {
      await delay(1600);
      need(child.exitCode === null, `emulator exit ${child.exitCode} ${error}`);
      try {
        if (adb(['shell','getprop','sys.boot_completed']) === '1') { ready = true; break; }
      } catch (e) {
        if (!/offline|not found|still authorizing/i.test(e.message)) throw e;
        transportError = clean(e);
      }
    }
    need(ready, 'AVD chưa boot · ' + [error, transportError].filter(Boolean).join(' · '));
    const pid = ps('emulator-pid.ps1', '-Launcher', child.pid);
    need(command('netstat.exe', ['-ano','-p','tcp']).split('\n')
      .some(line => /:5560\s/.test(line) && line.trim().split(/\s+/).at(-1) === pid), 'Sai PID AVD');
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
  } finally {
    if (child.exitCode === null && verified) {
      try {
        assertAvd(adb);
        adb(['emu','kill']);
        await Promise.race([exited, delay(10000, null, { ref: false })]);
      } catch { /* Không gửi thêm lệnh adb nếu đích đã đổi. */ }
    }
    if (child.exitCode === null) {
      ps('emulator-pid.ps1', '-Launcher', child.pid, '-Stop');
      await exited;
    }
  }
}
