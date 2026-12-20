import { clean, delay, Missing, need } from './common.mjs';
import { verifyQaAvd } from './android-adbd.mjs';
import { qaPkg } from './android-host.mjs';
import { listTargets } from './cdp.mjs';
import { bug, preflightDialog, preflightTitle } from './android-rm07.mjs';

// Biểu thức duy nhất gửi tới WebView. Không đọc nội dung tệp hoặc dữ liệu khôi phục.
export function preflightWidths() {
  if (!/^https?:\/\/tauri\.localhost$/.test(location.origin) || document.visibilityState !== 'visible') return null;
  const dialogs = document.querySelectorAll('dialog.restore-preflight[open]');
  if (dialogs.length !== 1) return null;
  const dialog = dialogs[0], body = dialog.querySelector('[data-testid="restore-preflight-body"]');
  if (!body || !dialog.getClientRects().length || !body.getClientRects().length) return null;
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
  return { method:'cdp-dom', ...result, status:Object.values(result).every(w => w.scrollWidth <= w.clientWidth)
    ? 'PASS' : bug };
}

// Chỉ lỗi khám phá/đọc CDP mới cho phép dùng cây UI. Không hạ lỗi guard, PID hay dọn forward.
class CdpUnavailable extends Missing {
  constructor(reason,cdp) {
    super(reason);
    this.cdp = cdp;
  }
}

function tauriTarget(t) {
  if (!['page','webview'].includes(t?.type) || typeof t.url !== 'string') return false;
  return /^(?:https?:\/\/)?tauri\.localhost(?:[/?#]|$)/i.test(t.url);
}

function pageId(t) {
  // Một số WebView chỉ đưa ID trong đường dẫn. Không dùng host/cổng do target cung cấp.
  const id = t.id ?? (typeof t.webSocketDebuggerUrl === 'string' &&
    t.webSocketDebuggerUrl.match(/\/devtools\/page\/([\w-]+)$/)?.[1]);
  return (typeof id === 'string' || Number.isSafeInteger(id)) && /^[\w-]+$/.test(id) ? String(id) : null;
}

async function readCdp(port,list,read,checkPid) {
  const cdp = {};
  let ids;
  for (let attempt = 1; attempt <= 2; attempt++) {
    let targets;
    try { targets = await list(port,2000); }
    catch { throw new CdpUnavailable('WebView QA không cung cấp CDP',cdp); }
    const pages = targets.filter(tauriTarget);
    ids = [...new Set(pages.map(pageId).filter(Boolean))];
    Object.assign(cdp,{ attempts:attempt, targets:targets.length, blank:targets.filter(t => t?.url === 'about:blank').length,
      tauri:pages.length, candidates:ids.length });
    if (ids.length || attempt === 2) break;
    await delay(250);
    checkPid();
  }
  if (!ids.length) throw new CdpUnavailable('Không có trang Tauri với ID hợp lệ trên socket QA',cdp);
  if (ids.length > 8) throw new CdpUnavailable('Quá nhiều trang Tauri trên socket QA',cdp);
  const matches = [];
  for (const id of ids) {
    checkPid();
    try {
      const value = await read(port,id);
      if (value != null) matches.push(widthResult(value));
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
      throw new CdpUnavailable('Không đọc được DOM trên trang Tauri',cdp);
    }
  }
  cdp.preflight = matches.length;
  if (matches.length !== 1) throw new CdpUnavailable('Cần đúng một trang Tauri hiển thị preflight',cdp);
  return { ...matches[0], cdp };
}

// Giữ nguyên allowlist NP05J. Chỉ dùng socket CDP nếu WebView AVD QA đã mở sẵn.
// Không bật debugging, không kết nối URL do trang trả về, không tái dùng cổng cũ.
export async function readWidths(a, list = listTargets, read = evaluate) {
  need(!a.usb, 'Không có CDP trong allowlist NP05J');
  verifyQaAvd(a);
  a.assertForeground();
  const pid = a.shell('pidof',qaPkg);
  need(/^[1-9]\d*$/.test(pid), 'Không xác minh được PID của WebView QA');
  const checkPid = () => {
    a.assertForeground();
    need(a.shell('pidof',qaPkg) === pid, 'PID QA đã đổi khi đo DOM');
  };
  const port = a.adb(['forward','tcp:0','localabstract:webview_devtools_remote_' + pid]);
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Sai cổng CDP tạm của AVD');
  try {
    return await readCdp(Number(port),list,read,checkPid);
  } finally {
    verifyQaAvd(a);
    a.adb(['forward','--remove','tcp:' + port]);
    checkPid();
  }
}

export function preflightBoundsResult(nodes) {
  const dialog = preflightDialog(nodes);
  const start = nodes.indexOf(dialog);
  need(!dialog.incomplete && dialog.subtreeEnd > start + 1 && dialog.subtreeEnd <= nodes.length,
    'Thiếu cây con đầy đủ của dialog preflight');
  const descendants = nodes.slice(start + 1,dialog.subtreeEnd);
  const children = descendants.filter(n => n.visible);
  need((preflightTitle.test(dialog.label) || children.some(n => preflightTitle.test(n.label))) &&
    children.some(n => n.label === 'Giữ dữ liệu hiện tại'), 'Chưa xác minh được các node con của preflight');
  const [l,t,r,b] = dialog.b;
  const outside = children.filter(({ b:[x,y,right,bottom] }) => x < l || y < t || right > r || bottom > b).length;
  const horizontal = [dialog,...descendants].filter(n => n.horizontal).length;
  return { method:'uiautomator-bounds', checked:children.length, outside, horizontal,
    status:outside || horizontal ? bug : 'PASS' };
}

export async function measurePreflightWidths(a,nodes,readDom = readWidths) {
  try { return await readDom(a); }
  catch (e) {
    if (!(e instanceof CdpUnavailable)) throw e;
    const fallback = { method:'uiautomator-bounds', cdp:e.cdp, cdpReason:clean(e) };
    try { return { ...fallback, ...preflightBoundsResult(nodes) }; }
    catch (err) {
      if (!(err instanceof Missing)) throw err;
      return { ...fallback, status:'NOT_TESTED', reason:clean(err) };
    }
  }
}
