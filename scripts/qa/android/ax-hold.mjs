import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { command, need, plain } from '../shared/common.mjs';
import { assertAvd, pkg, qaPkg } from './android-host.mjs';

export function parseAxSamples(output) {
  const samples = output.split(/\r?\n/).filter(line => line.startsWith('ASH_AX ')).map(line => {
    need(/^ASH_AX \d+ (?:-1|\d+)(?: \d+){6}$/.test(line), 'Sai mẫu AX');
    const [ms, windowId, nodes, webViews, descendants, nav, library, qaBooks] =
      line.slice(7).split(' ').map(Number);
    return { ms, windowId, nodes, webViews, descendants, nav, library, qaBooks };
  });
  need(samples.length === 5, 'Thiếu mẫu AX khi giữ kết nối');
  return samples;
}

function build(dir, type) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const jdk = process.env.JAVA_HOME;
  need(jdk && sdk, 'Cần nạp scripts/dev-env.ps1 để đo ' + type);
  const android = path.join(sdk, 'platforms', 'android-35', 'android.jar');
  // D8 của Build Tools 35.0.0 cảnh báo chỉ hỗ trợ đến API 34.
  const d8 = need(['36.0.0','35.0.0'].map(v => path.join(sdk,'build-tools',v,'lib','d8.jar'))
    .find(file => fs.existsSync(file)), 'Thiếu D8 trong Android Build Tools');
  const jar = path.join(dir, 'ax.jar');
  const classes = [type, 'QaForeground'].map(name => path.join(dir,name + '.class'));
  command(path.join(jdk, 'bin', 'javac.exe'), [
    '--release', '8', '-encoding', 'UTF-8', '-proc:none', '-cp', android, '-d', dir,
    path.join(import.meta.dirname, type + '.java'), path.join(import.meta.dirname, 'QaForeground.java'),
  ]);
  command(path.join(jdk, 'bin', 'java.exe'), [
    '-cp', d8, 'com.android.tools.r8.D8', '--min-api', '35', '--lib', android,
    '--output', jar, ...classes,
  ]);
  return jar;
}

// JAR riêng trên overlay của AVD, dùng lại trong cùng một ca. Không cài APK.
export function installHelper(a, type) {
  need(['AxHold','V9Back','AxDump'].includes(type), 'Sai công cụ UiAutomation');
  const verify = () => {
    if (a.usb) {
      need(type === 'V9Back' || type === 'AxDump', 'AxHold chỉ dùng AVD w4qa do harness mở');
      need(a.name === qaPkg && typeof a.verifyDevice === 'function',
        'Trên thiết bị thật chỉ cho phép helper ' + type + ' cho gói .w4qa đã xác minh');
      a.verifyDevice();
      return;
    }
    const allowed = a.name === qaPkg || (type === 'V9Back' && a.name === pkg);
    need(allowed && a.ownsPort?.(), 'Cần AVD w4qa hoặc V9 trên AVD audit do harness mở');
    assertAvd(a.adb);
  };
  verify();
  const dir = fs.mkdtempSync(plain(path.join(os.tmpdir(), 'ash-ax-')));
  const remote = '/data/local/tmp/ash_ax_' + randomUUID();
  const file = remote + '/ax.jar';
  const close = () => {
    verify();
    a.shell('rm', '-f', file);
    a.shell('rmdir', remote);
  };
  try {
    const jar = build(dir, type);
    verify();
    a.shell('mkdir', '-m', '700', remote);
    try {
      a.adb(['push', jar, file]);
      a.shell('chmod', '400', file);
      const run = (...args) => {
        verify();
        return a.adb(['shell', 'CLASSPATH=' + file + ':/system/framework/uiautomator.jar',
          'app_process', '/system/bin', type, ...args], false, 20000);
      };
      return { remote, run, close };
    } catch (e) {
      close();
      throw e;
    }
  } finally {
    for (const name of [type + '.class', 'QaForeground.class', 'ax.jar']) fs.rmSync(path.join(dir, name), { force: true });
    fs.rmdirSync(dir);
  }
}

export function holdTree(a) {
  const helper = installHelper(a, 'AxHold');
  try {
    const output = helper.run();
    need(a.active(), 'Mất foreground sau khi đo AX');
    return parseAxSamples(output);
  } finally { helper.close(); }
}
