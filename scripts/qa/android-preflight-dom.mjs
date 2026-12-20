import { Missing, need } from './common.mjs';
import { verifyQaAvd } from './android-adbd.mjs';
import { qaPkg } from './android-host.mjs';
import { listTargets } from './cdp.mjs';

// Biểu thức duy nhất gửi tới WebView. Không đọc nội dung tệp hoặc dữ liệu khôi phục.
export function preflightWidths() {
  if (!/^https?:\/\/tauri\.localhost$/.test(location.origin)) return null;
  const dialogs = document.querySelectorAll('dialog.restore-preflight[open]');
  if (dialogs.length !== 1) return null;
  const dialog = dialogs[0], body = dialog.querySelector('[data-testid="restore-preflight-body"]');
  if (!body || !dialog.getClientRects().length) return null;
  const widths = el => ({ scrollWidth:el.scrollWidth, clientWidth:el.clientWidth });
  return { dialog:widths(dialog), body:widths(body) };
}

async function evaluate(port,id) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/devtools/page/' + id);
  let timer;
  try {
    return await new Promise((resolve,reject) => {
      const fail = () => reject(new Missing('Không đọc được kích thước DOM qua CDP'));
      timer = setTimeout(fail,3000);
      ws.onerror = ws.onclose = fail;
      ws.onopen = () => ws.send(JSON.stringify({ id:1, method:'Runtime.evaluate',
        params:{ expression:'(' + preflightWidths.toString() + ')()', returnByValue:true } }));
      ws.onmessage = ({ data }) => {
        try {
          const response = JSON.parse(data);
          if (response.id === 1) resolve(response.result?.result?.value ?? null);
        } catch { fail(); }
      };
    });
  } finally {
    clearTimeout(timer);
    ws.close();
  }
}

export function widthResult(value) {
  const result = {};
  for (const key of ['dialog','body']) {
    const { scrollWidth, clientWidth } = value?.[key] ?? {};
    need([scrollWidth,clientWidth].every(x => Number.isSafeInteger(x) && x > 0), 'Thiếu kích thước DOM preflight');
    result[key] = { scrollWidth, clientWidth };
  }
  return { ...result, status:Object.values(result).every(w => w.scrollWidth <= w.clientWidth)
    ? 'PASS' : 'PRODUCT_BUG_REPRODUCED' };
}

// Giữ nguyên allowlist NP05J. Chỉ dùng socket CDP nếu WebView AVD QA đã mở sẵn.
// Không bật debugging, không kết nối URL do trang trả về, không tái dùng cổng cũ.
export async function readWidths(a, list = listTargets, read = evaluate) {
  need(!a.usb, 'Không có CDP trong allowlist NP05J');
  verifyQaAvd(a);
  a.assertForeground();
  const pid = a.shell('pidof',qaPkg);
  need(/^[1-9]\d*$/.test(pid), 'Không xác minh được PID của WebView QA');
  const port = a.adb(['forward','tcp:0','localabstract:webview_devtools_remote_' + pid]);
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Sai cổng CDP tạm của AVD');
  try {
    let targets;
    try { targets = await list(Number(port),2000); }
    catch { throw new Missing('WebView QA không cung cấp CDP'); }
    const pages = targets.filter(t => t.type === 'page' && /^https?:\/\/tauri\.localhost(?:\/|$)/.test(t.url) &&
      typeof t.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(t.id));
    need(pages.length === 1, 'Không xác minh được trang Tauri duy nhất');
    a.assertForeground();
    need(a.shell('pidof',qaPkg) === pid, 'PID QA đã đổi trước khi đo DOM');
    const value = await read(Number(port),pages[0].id);
    a.assertForeground();
    need(a.shell('pidof',qaPkg) === pid, 'PID QA đã đổi khi đo DOM');
    return widthResult(value);
  } finally {
    verifyQaAvd(a);
    a.adb(['forward','--remove','tcp:' + port]);
  }
}
