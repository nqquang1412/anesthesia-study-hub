import { clean, delay, Missing, need } from '../shared/common.mjs';
import { verifyQaAvd } from './android-adbd.mjs';
import { qaPkg } from './android-host.mjs';
import { listTargets } from '../shared/cdp.mjs';
import { bug, preflightDialog, preflightTitle } from './android-rm07.mjs';

// V10 chỉ gửi biểu thức này. Không đọc nội dung tệp hoặc dữ liệu khôi phục.
export function preflightWidths() {
  if (!/^https?:\/\/tauri\.localhost$/.test(location.origin) || document.visibilityState !== 'visible') return null;
  const dialogs = document.querySelectorAll('dialog.restore-preflight[open]');
  if (dialogs.length !== 1) return null;
  const dialog = dialogs[0], body = dialog.querySelector('[data-testid="restore-preflight-body"]');
  if (!body || !dialog.getClientRects().length || !body.getClientRects().length) return null;
  const widths = el => ({ scrollWidth:el.scrollWidth, clientWidth:el.clientWidth });
  return { dialog:widths(dialog), body:widths(body) };
}

export async function evaluateCdp(port,id,params) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/devtools/page/' + id);
  let timer;
  try {
    return await new Promise((resolve,reject) => {
      const fail = () => reject(new Missing('Không đọc được phản hồi CDP'));
      timer = setTimeout(fail,params.timeout ? params.timeout + 3000 : 3000);
      ws.onerror = ws.onclose = fail;
      ws.onopen = () => {
        try { ws.send(JSON.stringify({ id:1, method:'Runtime.evaluate', params })); }
        catch { fail(); }
      };
      ws.onmessage = ({ data }) => {
        try {
          const response = JSON.parse(data);
          if (response.id !== 1) return;
          // null chỉ còn nghĩa là trang không khớp. V10 vẫn dự phòng bằng cây UI
          // khi CDP báo lỗi, nhưng cdpReason phân biệt lỗi đọc DOM với thiếu trang.
          if (response.error || response.result?.exceptionDetails || !response.result?.result) return fail();
          resolve(response.result.result.value ?? null);
        } catch { fail(); }
      };
    });
  } finally {
    clearTimeout(timer);
    ws.close();
  }
}

const evaluate = (port,id) => evaluateCdp(port,id,{
  expression:'(' + preflightWidths.toString() + ')()', returnByValue:true,
});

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
export class CdpUnavailable extends Missing {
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

export function pageIds(targets,cdp = {}) {
  const pages = targets.filter(tauriTarget);
  const ids = [...new Set(pages.map(pageId).filter(Boolean))];
  Object.assign(cdp,{ targets:targets.length, blank:targets.filter(t => t?.url === 'about:blank').length,
    tauri:pages.length, candidates:ids.length });
  return ids;
}

// probe chỉ trả dữ liệu khi trang đang hiển thị đúng trạng thái cần đo.
export async function selectPage(port,list,probe,checkPid,screen) {
  const cdp = {};
  for (let attempt = 1; attempt <= 2; attempt++) {
    checkPid();
    cdp.attempts = attempt;
    let ids;
    try { ids = pageIds(await list(port,2000),cdp); }
    catch { throw new CdpUnavailable('WebView QA không cung cấp CDP',cdp); }
    if (ids.length > 8) throw new CdpUnavailable('Quá nhiều trang Tauri trên socket QA',cdp);
    const matches = [];
    for (const id of ids) {
      checkPid();
      try {
        const value = await probe(port,id);
        if (value != null) matches.push({ id,value });
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        throw new CdpUnavailable('Không đọc được DOM trên trang Tauri',cdp);
      }
    }
    cdp[screen] = matches.length;
    if (matches.length === 1) return { ...matches[0],cdp };
    if (matches.length > 1 || attempt === 2 || (ids.length && screen === 'preflight')) {
      throw new CdpUnavailable(ids.length ? 'Cần đúng một trang Tauri hiển thị ' + screen
        : 'Không có trang Tauri với ID hợp lệ trên socket QA',cdp);
    }
    await delay(250);
  }
}

// Giữ nguyên allowlist NP05J. Chỉ dùng socket CDP nếu WebView AVD QA đã mở sẵn.
// Không bật debugging, không kết nối URL do trang trả về, không tái dùng cổng cũ.
export async function withWebView(a,work,{ preserveReadError = false } = {}) {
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
  let primary;
  try {
    return await work(Number(port),checkPid);
  } catch (e) {
    primary = e;
    throw e;
  } finally {
    try {
      verifyQaAvd(a);
      a.adb(['forward','--remove','tcp:' + port]);
    } catch {
      if (a.run) a.run.cleanupError = 'Không xác nhận được đã gỡ forward CDP';
      throw new Error('Không xác nhận được đã gỡ forward CDP');
    }
    try { checkPid(); }
    catch (e) {
      // Axe phải dừng nếu mất PID. V10 giữ lỗi đọc và chặn dự phòng qua cleanupError.
      if (!primary || !preserveReadError) throw e;
      primary.cleanupError = clean(e);
    }
  }
}

export async function readWidths(a, list = listTargets, read = evaluate) {
  return withWebView(a,async (port,checkPid) => {
    const probe = async (port,id) => {
      const value = await read(port,id);
      return value == null ? null : widthResult(value);
    };
    const { value,cdp } = await selectPage(port,list,probe,checkPid,'preflight');
    return { ...value,cdp };
  },{ preserveReadError:true });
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
    ...(outside || horizontal ? { status:bug } : { status:'NOT_TESTED',
      reason:'Dự phòng uiautomator-bounds không đo được scrollWidth trong WebView' }) };
}

export async function measurePreflightWidths(a,nodes,readDom = readWidths) {
  try { return await readDom(a); }
  catch (e) {
    if (!(e instanceof CdpUnavailable) || e.cleanupError) throw e;
    const fallback = { method:'uiautomator-bounds', cdp:e.cdp, cdpReason:clean(e) };
    try { return { ...fallback, ...preflightBoundsResult(nodes) }; }
    catch (err) {
      if (!(err instanceof Missing)) throw err;
      return { ...fallback, status:'NOT_TESTED', reason:clean(err) };
    }
  }
}
