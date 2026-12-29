import fs from 'node:fs';
import path from 'node:path';

// Số byte sau object ID. JNI_GLOBAL còn một ID có độ rộng phụ thuộc header.
const roots = {
  0xff: ['UNKNOWN',0], 0x01: ['JNI_GLOBAL'], 0x02: ['JNI_LOCAL',8],
  0x03: ['JAVA_FRAME',8], 0x04: ['NATIVE_STACK',4], 0x05: ['STICKY_CLASS',0],
  0x06: ['THREAD_BLOCK',4], 0x07: ['MONITOR_USED',0], 0x08: ['THREAD_OBJECT',8],
  0x89: ['INTERNED_STRING',0], 0x8a: ['FINALIZING',0], 0x8b: ['DEBUGGER',0],
  0x8c: ['REFERENCE_CLEANUP',0], 0x8d: ['VM_INTERNAL',0], 0x8e: ['JNI_MONITOR',8],
};
const hex = id => '0x' + id.toString(16);
const referenceTypes = new Set(['WeakReference','SoftReference','FinalizerReference','PhantomReference']
  .map(name => 'java.lang.ref.' + name));

function check(value, reason) {
  if (!value) throw new Error('HPROF · ' + reason);
}

// Giữ offset trong Buffer. Không sao chép mảng, nội dung String hay danh sách
// mọi cạnh của heap. Giải mã các cạnh theo layout dùng chung khi BFS cần tới.
function indexHeap(buf, rootsOnly = false) {
  const header = buf.indexOf(0);
  const version = buf.toString('ascii',0,header);
  check(header > 0 && (/^JAVA PROFILE 1\.0\.[12]$/.test(version) || (rootsOnly && version === 'JAVA PROFILE 1.0.3')),
    'cần tệp chuẩn sau hprof-conv');
  let pos = header + 1, end = buf.length;
  function take(n) {
    const at = pos;
    pos += n;
    check(pos <= end, 'bản ghi bị cắt hoặc sai độ dài');
    return at;
  }
  const u1 = () => buf[take(1)];
  const u2 = () => buf.readUInt16BE(take(2));
  const u4 = () => buf.readUInt32BE(take(4));
  const width = u4();
  check(width === 4 || width === 8, 'ID phải dài 4 hoặc 8 byte');
  take(8); // timestamp
  const readId = width === 4 ? at => buf.readUInt32BE(at) : at => buf.readBigUInt64BE(at);
  const id = () => readId(take(width));
  const sizes = { 2:width, 4:1, 5:2, 6:4, 7:8, 8:1, 9:2, 10:4, 11:8 };
  function size(type) {
    check(sizes[type], 'kiểu dữ liệu không hợp lệ');
    return sizes[type];
  }
  const strings = new Map(), names = new Map(), classes = new Map(), objects = new Map(), gc = new Map();
  function classDump(key) {
    const parent = id(), edges = [], fields = [];
    if (parent) edges.push({ to:parent, field:'<super>' });
    for (const field of ['<classLoader>','<signers>','<protectionDomain>']) {
      const to = id();
      if (to) edges.push({ to, field });
    }
    take(2 * width + 4); // reserved × 2 và kích thước instance trong VM
    function value(label) {
      const type = u1();
      if (type !== 2) return take(size(type));
      const to = id();
      if (to) edges.push({ to, ...label });
    }
    for (let n = u2(); n; n--) value({ field:'<constant ' + u2() + '>' });
    for (let n = u2(); n; n--) value({ nameId:id() });
    for (let n = u2(); n; n--) fields.push({ nameId:id(), type:u1() });
    const cls = { key, parent, edges, fields };
    classes.set(key,cls);
    objects.set(key,cls);
  }
  function subrecord() {
    const tag = u1();
    if (tag === 0xfe) return take(4 + width); // HEAP_DUMP_INFO
    const key = id();
    if (roots[tag]) {
      const [kind, extra] = roots[tag];
      if (key && !gc.get(key)) gc.set(key,'ROOT_' + kind);
      return take(extra ?? width);
    }
    if (tag === 0x90) {
      if (rootsOnly && key && !gc.has(key)) gc.set(key,null);
      return;
    }
    take(4); // stack trace serial
    if (tag === 0x20) return classDump(key);
    if (tag === 0x21) {
      const classId = id(), length = u4(), at = take(length);
      if (!rootsOnly) objects.set(key,{ key, classId, length, at });
    } else if (tag === 0x22) {
      const count = u4(), classId = id(), at = take(count * width);
      if (!rootsOnly) objects.set(key,{ key, classId, count, at });
    } else if (tag === 0x23 || (rootsOnly && tag === 0xc3)) {
      const count = u4(), type = u1();
      check(type !== 2, 'sai kiểu PRIMITIVE_ARRAY_DUMP');
      if (tag === 0x23) take(count * size(type)); // 0xc3 không lưu dữ liệu
    } else throw new Error('HPROF · chưa hỗ trợ subrecord ' + hex(tag));
  }
  let segmented = false;
  while (pos < buf.length) {
    const tag = u1();
    take(4);
    const length = u4();
    end = pos + length;
    check(end <= buf.length, 'tệp bị cắt');
    if (!rootsOnly && tag === 0x01) {
      const key = id();
      strings.set(key,buf.toString('utf8',pos,end));
      pos = end;
    } else if (!rootsOnly && tag === 0x02) {
      take(4);
      const key = id();
      take(4);
      names.set(key,id());
    } else if (tag === 0x0c || tag === 0x1c) {
      if (tag === 0x1c) segmented = true;
      while (pos < end) subrecord();
    } else if (tag === 0x2c) segmented = false;
    else pos = end; // bản ghi cấp cao khác có length
    check(pos === end, 'sai độ dài record');
    end = buf.length;
  }
  check(!segmented && classes.size && gc.size, 'thiếu HEAP_DUMP_END, CLASS_DUMP hoặc GC root');
  if (rootsOnly) return gc;
  const name = key => {
    const value = strings.get(key);
    check(value !== undefined, 'thiếu STRING');
    return value;
  };
  const className = key => name(names.get(key)).replaceAll('/','.').replace(/^L(.+);$/,'$1');
  for (const cls of classes.values()) {
    cls.name = className(cls.key);
    for (const edge of cls.edges) if (edge.nameId !== undefined) edge.field = 'static ' + name(edge.nameId);
  }
  function layout(cls) {
    if (cls.layout) return cls.layout;
    const fields = [], seen = new Set();
    let length = 0, kind, weak = false;
    // HPROF ghi trường lớp con trước, tiếp theo lần lượt các lớp cha.
    for (let cur = cls; cur; cur = classes.get(cur.parent)) {
      check(!seen.has(cur.key), 'chu trình kế thừa');
      seen.add(cur.key);
      if (cur.name === 'android.app.Activity') kind = 'Activity';
      if (cur.name === 'android.webkit.WebView') kind = 'WebView';
      if (referenceTypes.has(cur.name)) weak = true;
      for (const f of cur.fields) {
        fields.push({ name:name(f.nameId), type:f.type, offset:length });
        length += size(f.type);
      }
      check(!cur.parent || classes.has(cur.parent), 'thiếu CLASS_DUMP lớp cha');
    }
    const refs = fields.filter(f => f.type === 2 && !(weak && f.name === 'referent'));
    return cls.layout = { length, kind, refs, fields };
  }
  const activities = [], webViews = [];
  for (const obj of objects.values()) {
    if (obj.edges) continue;
    if (obj.count !== undefined) {
      obj.name = className(obj.classId);
      continue;
    }
    const cls = classes.get(obj.classId);
    check(cls, 'thiếu CLASS_DUMP của instance');
    obj.name = cls.name;
    obj.layout = layout(cls);
    check(obj.length === obj.layout.length, 'kích thước INSTANCE_DUMP không khớp layout');
    if (obj.layout.kind === 'Activity') activities.push(obj);
    if (obj.layout.kind === 'WebView') webViews.push(obj);
  }
  function field(obj, key) {
    const f = obj?.layout?.fields.find(f => f.name === key);
    if (f?.type === 2) return objects.get(readId(obj.at + f.offset));
    if (f?.type === 4 || f?.type === 8) return buf[obj.at + f.offset] !== 0;
  }
  function visit(obj, push) {
    if (obj.edges) {
      for (const e of obj.edges) push(e.to,e.field);
    } else if (obj.count !== undefined) {
      for (let i = 0; i < obj.count; i++) {
        const to = readId(obj.at + i * width);
        if (to) push(to,'[' + i + ']');
      }
    } else {
      for (const f of obj.layout.refs) {
        const to = readId(obj.at + f.offset);
        if (to) push(to,f.name);
      }
    }
  }
  return { objects, gc, activities, webViews, field, visit };
}

function findCurrent({ activities, webViews, field }) {
  const unique = list => list.length === 1 ? list[0] : undefined;
  const live = activities.filter(a => field(a,'mDestroyed') !== true);
  const activity = unique(live.filter(a => field(a,'mResumed') === true)) ??
    unique(live.filter(a => field(a,'mDestroyed') === false));
  if (!activity) return {};
  for (const key of ['mWebView','webView']) {
    const view = field(activity,key);
    if (webViews.includes(view)) return { activity, webView:view };
  }
  // Android có thể bọc mContext trong nhiều lớp ContextWrapper.
  const webView = unique(webViews.filter(view => {
    const seen = new Set();
    for (let ctx = field(view,'mContext'); ctx && !seen.has(ctx); ctx = field(ctx,'mBase')) {
      if (ctx === activity) return true;
      seen.add(ctx);
    }
    return false;
  }));
  return { activity, webView };
}

function shortestPaths({ objects, gc, visit }) {
  const queue = [];
  function enqueue(key, parent, field) {
    const obj = objects.get(key);
    if (!obj || obj.parentPath !== undefined) return;
    obj.parentPath = parent;
    obj.via = field;
    queue.push(obj);
  }
  for (const [key, root] of gc) enqueue(key,null,root);
  for (let i = 0; i < queue.length; i++) {
    const obj = queue[i];
    visit(obj,(key,field) => enqueue(key,obj,field));
  }
}

export function analyzeHeap(buffer, androidRoots) {
  const graph = indexHeap(buffer);
  // hprof-conv gộp nhiều nhãn Android vào UNKNOWN, kể cả UNREACHABLE.
  // Chỉ đối chiếu nhãn, mọi cạnh vẫn đọc từ bản chuẩn.
  if (androidRoots) {
    for (const [key, kind] of graph.gc) {
      check(androidRoots.has(key), 'hai bản heap không cùng tập GC root');
      if (kind !== 'ROOT_UNKNOWN') continue;
      const original = androidRoots.get(key);
      if (original) graph.gc.set(key,original);
      else graph.gc.delete(key);
    }
  }
  const { activities, webViews, field } = graph;
  const { activity, webView } = findCurrent(graph);
  shortestPaths(graph);
  const groups = new Map(), instances = [];
  let unreachable = 0;
  for (const obj of [...activities,...webViews]) {
    if (obj === activity || obj === webView) continue;
    const item = { kind:obj.layout.kind, id:hex(obj.key), className:obj.name, path:null };
    if (item.kind === 'Activity') item.destroyed = field(obj,'mDestroyed');
    instances.push(item);
    if (obj.parentPath === undefined) {
      unreachable++;
      continue;
    }
    const steps = [];
    for (let cur = obj; cur; cur = cur.parentPath) {
      steps.push({ id:hex(cur.key), className:cur.name, via:cur.via });
    }
    item.path = steps.reverse();
    const chain = item.path.map(({ via, className },i) =>
      (i ? via.replace(/^\[\d+\]$/,'[]') : via) + ' → ' + className).join(' · ');
    groups.set(chain,(groups.get(chain) ?? 0) + 1);
  }
  return {
    androidRootsChecked: !!androidRoots,
    current: { activity:activity ? hex(activity.key) : null, webView:webView ? hex(webView.key) : null },
    counts: { activities:activities.length, webViews:webViews.length, paths:instances.length - unreachable, unreachable },
    groups: Array.from(groups,([chain,count]) => ({ chain,count })).sort((a,b) => b.count - a.count),
    instances,
  };
}

export function rootsMarkdown({ current, counts, groups, androidRootsChecked }) {
  const { activities, webViews, paths, unreachable } = counts;
  const lines = ['# HEAP · Đường ngắn nhất từ GC root', '',
    'Tổng cộng ' + activities + ' Activity và ' + webViews + ' WebView. Hiện hành theo thứ tự là ' +
    [current.activity,current.webView].map(id => id ?? 'chưa xác định').join(' và ') + '.',
    'Sau khi loại đối tượng hiện hành đã nhận diện, tìm thấy ' + paths + ' đường. Có ' + unreachable + ' đối tượng chưa thấy đường mạnh.'];
  if (!current.activity || !current.webView) lines.push('**Chưa đủ dấu hiệu nhận diện. Danh sách có thể còn đối tượng hiện hành.**');
  if (!androidRootsChecked && groups.some(g => g.chain.startsWith('ROOT_UNKNOWN'))) {
    lines.push('Chưa đối chiếu bản Android. ROOT_UNKNOWN có thể là UNREACHABLE sau hprof-conv.');
  }
  lines.push('', '## 5 chuỗi phổ biến nhất', '');
  for (const { count, chain } of groups.slice(0,5)) lines.push('- ' + count + ' × `' + chain + '`');
  lines.push('', 'Xem từng ID và chỉ số mảng trong [JSON](hprof-roots.json).');
  return lines.join('\n') + '\n';
}

export function writeRoots(file, androidFile) {
  const androidRoots = androidFile ? indexHeap(fs.readFileSync(androidFile),true) : null;
  const report = analyzeHeap(fs.readFileSync(file),androidRoots);
  const out = path.join(path.dirname(file),'hprof-roots');
  fs.writeFileSync(out + '.json',JSON.stringify(report,null,2) + '\n');
  fs.writeFileSync(out + '.md',rootsMarkdown(report));
  return report;
}

if (import.meta.main) {
  const [file, androidFile] = process.argv.slice(2);
  check(file && [file,androidFile].every(f => !f || path.extname(f).toLowerCase() === '.hprof'),
    'node scripts/qa/android/hprof-roots.mjs <ash.hprof> [ash.android.hprof]');
  console.log(rootsMarkdown(writeRoots(file,androidFile)));
}
