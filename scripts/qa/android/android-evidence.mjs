// Chỉ dựng lại trường có cấu trúc. Không nối lại thông điệp tự do, kể cả dòng tiếp theo.
const activity = 'app.anesthesiastudyhub.rs.MainActivity';
const markers = new Set(['ASH_QA_V9','ASH_QA_MARK','ASH_QA_EXIT','ASH_QA_DKA','ASH_QA_DKA_PREP','ASH_QA_DKA_REOPEN','ASH_QA_PBACK']);
const windowEvent = /^wm_(?:(?:create|restart|resume|pause|stop|finish|destroy|relaunch)_activity|on_(?:create|restart|start|resume|paused|stop|destroy)_called)$/;

export function nativeFrame(line) {
  const frame = line.match(/^\s*(?:native:\s*)?(#\d{1,3})\s+pc\s+([\da-f]{8,16})\s+(\S+)(?:\s|$)/i);
  if (!frame || !/^(?:\/|\[anon:|[\w.-]+\.so$)/.test(frame[3])) return;
  const lib = frame[3].split(/[\/!]/).at(-1);
  const known = /^(?:lib(?:ash_app|c|art|android_runtime|log|utils|base|binder|webviewchromium|stdc\+\+|c\+\+_shared)\.so|linker64)$/.test(lib);
  const id = known && line.match(/\(Build\s*Id:\s*([a-f\d]{8,64})\)/i)?.[1];
  return frame[1] + ' pc ' + frame[2] + ' ' + (known ? lib : '[omitted]') +
    (id ? ' (BuildId: ' + id + ')' : '');
}

// scopedLog đã xác minh PID, component, gói và mốc của lượt đo.
export function evidenceMessage({ tag, message: m, mark }, name) {
  if (mark) return markers.has(tag) ? m : undefined;
  if (tag === 'AshLifecycle') {
    return m.match(/^(?:on(?:Create|Start|Resume|Pause|Stop|Destroy|Restart|NewIntent|SaveInstanceState|WebViewCreate)|removeIpc|destroyWebView|firstNavigation|resumed|paused|stopped|destroyed)\b/)?.[0];
  }
  if (tag === 'RustStdoutStderr') {
    if (/\bExitRequested:\s*đã chặn thoát\b/u.test(m)) return 'ExitRequested: đã chặn thoát';
    if (/\bActivityRequested:\s*\S+/.test(m)) return 'ActivityRequested: [omitted]';
  }
  if (tag === 'ActivityManager') {
    const start = m.match(/^Start proc (\d+):([^/\s]+)\//);
    if (start?.[2] === name) return 'Start proc ' + start[1] + ':' + name + '/[omitted]';
    const death = m.match(/^Process (\S+) \(pid (\d+)\) has died\b/);
    if (death?.[1] === name) return death[0];
    if (m.match(/^ANR in ([^\s(]+)/)?.[1] === name) return 'ANR in ' + name;
  }
  if (tag === 'ActivityTaskManager') {
    const action = m.match(/^(?:Displayed|Fully drawn|Resumed)\s+([^\s:]+)/);
    if (action && [name + '/' + activity, name + '/.MainActivity'].includes(action[1])) return action[0];
  }
  if (tag === 'am_anr' || tag === 'am_crash') {
    const event = m.match(/^\[\s*(\d+)\s*,\s*(\d+)\s*,/);
    if (event) return '[' + event[1] + ',' + event[2] + ',' + name + ',[omitted]]';
  }
  if (windowEvent.test(tag)) {
    if (tag === 'wm_finish_activity') {
      const component = m.match(/^\[\d+,\s*-?\d+,\s*\d+,\s*([^,\s]+),/)?.[1];
      if (component === name + '/' + activity || (name + '.MainActivity' === activity && component === name + '/.MainActivity')) {
        return '[[omitted],' + component + ',[omitted]]';
      }
      return;
    }
    const fields = m.split(/[\s,\[\]{}]+/);
    const component = tag.startsWith('wm_on_')
      ? (m.split(',')[1]?.trim() === activity && activity)
      : fields.find(f => f === name + '/' + activity || f === name + '/.MainActivity');
    if (component) return '[[omitted],' + component + ',[omitted]]';
  }
  if (tag === 'chromium') {
    return m.match(/\b(?:ERR_(?:CONNECTION_REFUSED|INTERNET_DISCONNECTED|FAILED)|Render process gone|Renderer process crash(?:ed)?)\b/i)?.[0];
  }
  if (tag === 'DEBUG') {
    if (/^\*\*\* \*\*\* \*\*\*/.test(m)) return '*** *** ***';
    const victim = m.match(/^pid:\s*(\d+),/i);
    if (victim) return 'pid: ' + victim[1] + ',';
    const frame = nativeFrame(m);
    if (frame) return frame;
  }
  if (['DEBUG','libc','AndroidRuntime'].includes(tag)) {
    const signals = m.match(/\b(?:FORTIFY|Fatal signal(?: \d{1,2}\b)?|SIGABRT|FATAL EXCEPTION|Abort message|ANR)\b/gi);
    if (!signals) return;
    const pid = m.match(/\bpid\s*[:=]?\s*(\d+)\b/i)?.[1];
    return [...new Set(signals)].join(' ') + (pid ? ' pid ' + pid : '');
  }
}

export function threadRows(value, pid) {
  return value.toString().split(/\r?\n/).flatMap(line => {
    const row = line.match(/^\s*(\d+)\s+(\d+)\s+/);
    return row?.[1] === pid ? [pid + ' ' + row[2] + ' [omitted]'] : [];
  });
}

export function stackRows(value, pid, name) {
  const text = value.toString();
  if (/permission denied|failed to|not allowed|not permitted/i.test(text)) return [];
  const frames = [];
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^\s*(?:-+\s+pid\s+|pid:\s*)(\d+)\b/i);
    const cmd = line.match(/^\s*Cmd(?:\s*line)?:\s*(\S+)/i);
    if ((header && header[1] !== pid) || (cmd && cmd[1] !== name)) return [];
    const frame = nativeFrame(line);
    if (frame) frames.push(frame + ' [omitted]');
  }
  return frames;
}

// API 35 in giờ địa phương của AVD. Không ghép PID và reason từ hai bản ghi khác nhau.
export function exitRecord(value, pid, name, since, until) {
  const records = value.toString().split(/^\s*ApplicationExitInfo #\d+:\s*/m).slice(1);
  for (const record of records) {
    const time = record.match(/^\s*timestamp=(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\s+pid=(\d+)\b/m);
    const process = record.match(/^\s*process=(\S+)\s+reason=(\d{1,2})\b/m);
    if (time?.[2] !== pid || process?.[1] !== name || time[1] < since || time[1] > until + '.999') continue;
    const reason = Number(process[2]);
    return { reason, text:'ApplicationExitInfo timestamp=' + time[1] + ' pid=' + pid + ' process=' + name +
      ' reason=' + reason + ' [omitted]' };
  }
}
