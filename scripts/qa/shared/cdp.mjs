import { once } from 'node:events';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import http from 'node:http';
import net from 'node:net';
import { clean, delay, Missing, qaDir } from './common.mjs';

export async function freePort(preferred = 9333, fallback = true) {
  const server = net.createServer();
  server.listen(preferred, '127.0.0.1');
  try { await once(server, 'listening'); }
  catch (e) {
    if (preferred && ['EADDRINUSE','EACCES'].includes(e.code)) {
      if (!fallback) throw new Missing(`Cổng CDP cố định ${preferred} đang bận hoặc bị chặn`);
      return freePort(0);
    }
    throw e;
  }
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

export function launchOptions(work, profile, port, parent = process.env, method = 'env') {
  // Trên Windows tên biến không phân biệt hoa thường. Chỉ thay môi trường con.
  const env = { ...parent };
  for (const key of Object.keys(env)) {
    if (/^WEBVIEW2_(ADDITIONAL_BROWSER_ARGUMENTS|USER_DATA_FOLDER)$/i.test(key)) delete env[key];
  }
  // Từ #123 app tự đặt data_directory (<root>/data/webview) và mở WebView ẩn legacy-prefs; biến này sẽ ghi đè
  // thư mục của CẢ HAI WebView (khác tùy chọn CDP) làm WebView2 từ chối → chỉ đặt cho bản cũ (profile khác null).
  if (profile) env.WEBVIEW2_USER_DATA_FOLDER = profile;
  if (method === 'env') env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=' + port;
  return { cwd: work, stdio: ['ignore','ignore','pipe'], env };
}

// PowerShell giữ giá trị gốc trong bộ nhớ, tự phục hồi cả khi Node mất kết nối.
function policyGuard(port) {
  return spawn('powershell.exe', ['-NoProfile','-NonInteractive','-File',
    path.join(qaDir, 'windows', 'cdp-policy.ps1'), '-Port', String(port)], { windowsHide: true });
}

export async function withCdpPolicy(port, launch, start = policyGuard) {
  const guard = start(port);
  await once(guard, 'spawn');
  const closed = once(guard, 'close');
  let error = '', ready = false;
  guard.stderr.setEncoding('utf8').on('data', chunk => { error = (error + chunk).slice(0, 500); });
  const lines = createInterface({ input: guard.stdout });
  try {
    for await (const line of lines) {
      if (line !== 'READY') throw new Error('Phản hồi policy HKCU không hợp lệ');
      ready = true;
      return await launch();
    }
    throw new Missing('Không khởi tạo được policy HKCU');
  } finally {
    guard.stdin.end();
    const [code] = await closed;
    if (code !== 0) {
      if (ready) throw new Error('Không xác nhận được khôi phục policy HKCU · kiểm tra ash-app.exe');
      if (error.includes('ash-app.exe running')) throw new Missing('Đã có ash-app.exe đang chạy');
      if (error.includes('CDP policy busy')) throw new Missing('Một lượt QA khác đang giữ policy HKCU');
      throw new Missing('Không đặt được policy HKCU · kiểm tra quyền ghi AdditionalBrowserArguments');
    }
  }
}

export function checkPortFlag(status, method) {
  if (status === 'ready') return;
  if (status === 'ignored' && method === 'tauri-config') throw new Missing('WebView2 không nhận đúng --remote-debugging-port từ EXE QA');
  if (status === 'ignored') throw new Missing(method === 'policy-hkcu'
    ? 'WebView2 không nhận đúng --remote-debugging-port từ policy HKCU'
    : 'webview2 bỏ qua WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS; thử -CdpViaPolicy');
  throw new Missing(status === 'exited' ? 'EXE QA thoát trước khi kiểm tra CDP' : 'Thiếu tiến trình con WebView2 sau 15 s');
}

export const tauriPage = url => /^https:\/\/tauri\.localhost(?:\/|$)/.test(url);

// GET trực tiếp tới loopback, không theo chuyển hướng hoặc gửi header của fetch.
export function listTargets(port, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', agent: false,
      signal: AbortSignal.timeout(timeout) }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200) {
        res.destroy();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 1048576) res.destroy(new Error('Phản hồi CDP quá lớn'));
      });
      res.on('end', () => {
        try {
          const targets = JSON.parse(body);
          if (Array.isArray(targets)) return resolve(targets);
        } catch { /* Không đưa nội dung trả về vào log. */ }
        reject(new Error('Sai JSON CDP'));
      });
    });
    req.on('error', reject);
  });
}

export async function waitForTauri(child, port, read = listTargets, pause = delay) {
  const deadline = Date.now() + 45000;
  let stderr = '', last = 'chưa có phản hồi';
  child.stderr.setEncoding('utf8').on('data', chunk => {
    stderr = (stderr + chunk).slice(0, 2048);
  });
  const failure = reason => {
    const detail = /token|secret|authorization|bearer|password/i.test(stderr)
      ? '<đã ẩn>' : clean(stderr).slice(0, 250) || '<trống>';
    return new Missing(`${reason} · 127.0.0.1:${port}/json/list · ${last} · stderr: ${detail}`);
  };
  for (;;) {
    if (child.exitCode !== null || child.signalCode) throw failure('EXE QA exit ' + (child.signalCode || child.exitCode));
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw failure('Không có WebView2 Tauri sau 45 s');
    try {
      const targets = await read(port, Math.min(2000, remaining));
      if (targets.some(t => tauriPage(t?.url))) return;
      last = `HTTP 200 · ${targets.length} target, chưa có Tauri`;
    } catch (e) { last = e.code || clean(e); }
    await pause(400);
  }
}
