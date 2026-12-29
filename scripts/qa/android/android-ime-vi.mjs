import fs from 'node:fs';
import path from 'node:path';
import { clean, delay, Missing, need } from '../shared/common.mjs';
import { qaPkg } from './android-host.mjs';
import { closeIme } from './android-ime.mjs';
import { goHome } from './android-home.mjs';
import { imeFrame, inputNodes, unobstructed } from '../shared/ime-measure.mjs';
import { find } from '../shared/measure.mjs';
import { gboardProfile, typeGboard } from './gboard-typer.mjs';

export const viTargetText = 'Gây mê hồi sức';
export const viLayouts = Object.freeze({
  telex: 'Gaay mee hooif suwcs',
  vni: 'Ga6y me6 ho62i su71c',
});

export const viFields = Object.freeze([
  { id: 'reader-tag', flow: 'reader', index: 0, label: 'Thẻ thuật ngữ', action: 'Lưu highlight', applicable: true },
  { id: 'reader-note', flow: 'reader', index: 1, label: 'Ghi chú lề', action: 'Lưu highlight', applicable: true },
  { id: 'handbook-title', flow: 'editor', index: 0, label: 'Tên học liệu', action: 'Lưu và kích hoạt', applicable: true },
  { id: 'card-front', flow: 'card', index: 0, label: 'Mặt trước thẻ (Editor thẻ)', action: 'Lưu thẻ', applicable: true },
  { id: 'palette-search', flow: 'palette', index: 0, label: 'Tìm nhanh (CommandPalette)', action: null, applicable: true },
  {
    id: 'devine-height', flow: 'devine', index: 0, label: 'Chiều cao (Devine)', action: 'Tính kết quả',
    applicable: false, status: 'NOT_APPLICABLE',
    reason: 'Devine chỉ nhận ô số (Chiều cao), không áp dụng kiểm thử bộ gõ tiếng Việt Telex/VNI',
  },
]);

const keyboardOf = a => a.shell('settings', 'get', 'secure', 'default_input_method').trim();
const subtypeOf = a => a.shell('settings', 'get', 'secure', 'selected_input_method_subtype').trim();
const imeState = a => imeFrame(a.shell('dumpsys', 'input_method'), a.shell('dumpsys', 'window'), a.info);

export function parseImeLayout(flags, required = false) {
  const args = flags.filter(f => f.startsWith('--ime-layout='));
  if (!args.length) {
    need(!required, 'Ca IME-VI bắt buộc truyền -ImeLayout telex|vni (--ime-layout=telex|vni)');
    return null;
  }
  need(args.length === 1, 'Chỉ truyền một -ImeLayout');
  const layout = args[0].slice('--ime-layout='.length).toLowerCase();
  need(Object.hasOwn(viLayouts, layout), 'Sai -ImeLayout (chỉ nhận telex hoặc vni)');
  return layout;
}

export function evaluateViField({
  observed,
  expected = viTargetText,
  imeAutoType = false,
  beforeMarker,
  afterMarker,
  paletteUnexpected = false,
  gapDp,
  fullyVisible,
  buttonAbove,
  clickable,
  hasAction,
  keyboardBefore,
  keyboardAfter,
}) {
  const reasons = [];
  const textMatch = typeof observed === 'string' && observed.normalize('NFC') === expected.normalize('NFC');
  if (!textMatch && !imeAutoType) reasons.push(`Văn bản lệch kỳ vọng NFC ("${observed ?? ''}" !== "${expected}")`);
  const noShortcutTriggered = Boolean(!paletteUnexpected && (!beforeMarker || beforeMarker === afterMarker));
  if (!noShortcutTriggered) reasons.push('Phím tắt hoặc điều hướng bị kích hoạt trong khi đang ghép tiếng Việt');
  const geometryPass = Boolean(fullyVisible && Number.isFinite(gapDp) && gapDp >= 8);
  if (!geometryPass) reasons.push(`Ô nhập bị che hoặc khoảng hở < 8 dp (gapDp=${Number.isFinite(gapDp) ? gapDp.toFixed(1) : 'n/a'})`);
  const buttonPass = !hasAction || Boolean(buttonAbove && clickable !== false);
  if (!buttonPass) reasons.push('Nút hành động bị IME che hoặc không chạm được');
  const keyboardUnchanged = !keyboardBefore || keyboardBefore === keyboardAfter;
  if (!keyboardUnchanged) reasons.push('IME mặc định đã thay đổi trong lúc đo');
  const otherChecksPass = noShortcutTriggered && geometryPass && buttonPass && keyboardUnchanged;
  const unreliableTap = imeAutoType && !textMatch && noShortcutTriggered && keyboardUnchanged;
  const status = unreliableTap ? 'NOT_TESTED'
    : otherChecksPass && textMatch ? 'PASS' : 'PRODUCT_BUG_REPRODUCED';
  if (status === 'NOT_TESTED') reasons.push('auto-type lệch kỳ vọng — cần PO gõ tay xác nhận');
  return {
    textMatch,
    noShortcutTriggered,
    geometryPass,
    buttonPass,
    keyboardUnchanged,
    status,
    reasons,
  };
}

function screenMarker(nodes, flow) {
  if (flow === 'reader') {
    const hasSheet = find(nodes, /^Tạo hoặc chỉnh sửa highlight và ghi chú lề$/)
      || (find(nodes, /^Đóng khung ghi chú highlight$/) && nodes.some(n => n.label === 'Lưu highlight'));
    return hasSheet ? 'reader-highlight' : 'other';
  }
  if (flow === 'editor') return find(nodes, /^Tên học liệu$/) ? 'handbook-editor' : 'other';
  if (flow === 'card') return find(nodes, /^Lưu thẻ$/) ? 'card-editor' : 'other';
  if (flow === 'palette') return find(nodes, /^Đóng bảng lệnh nhanh$|^Tìm nhanh/) ? 'palette' : 'other';
  return 'unknown';
}

function hasUnexpectedPalette(nodes, flow) {
  if (flow === 'palette') return false;
  return Boolean(find(nodes, /^Đóng bảng lệnh nhanh$/));
}

function selectViInput(nodes, field) {
  if (field.flow === 'reader') return inputNodes(nodes, 'reader')[field.index];
  if (field.flow === 'editor') return inputNodes(nodes, 'editor')[field.index];
  const edits = nodes.filter(n => n.cls === 'EditText' && n.visible);
  return edits[field.index] ?? null;
}

async function openViField(a, field, pause) {
  if (field.flow === 'reader') {
    await a.reader();
    await a.draft({ allowScroll: true });
    return;
  }
  if (field.flow === 'editor') {
    const navNodes = await a.dump();
    const directOsce = navNodes.find(n => n.visible && n.clickable &&
      (/^(OSCE|OSCE & Sổ tay)$/.test(n.label) || /^(OSCE|OSCE & Sổ tay)$/.test(n.desc || '')));
    if (directOsce) {
      a.tapXY(directOsce.b);
      await pause(650);
    } else {
      await a.tap(/^Thêm$/, navNodes);
      await a.tap(/^OSCE & Sổ tay$/);
    }
    await a.tap(/^Sổ tay$/);
    await a.tap(/^Thêm mục$/);
    await pause(500);
    return;
  }
  if (field.flow === 'card') {
    const list = await a.manage();
    await a.tap(/^Tạo thẻ mới$/, list);
    await a.tap(/^Thẻ cơ bản$/);
    await pause(500);
    return;
  }
  if (field.flow === 'palette') {
    await a.tap(/^(Tìm nhanh|Mở bảng lệnh nhanh)$/);
    await pause(500);
    return;
  }
  throw new Missing('Không hỗ trợ luồng ' + field.flow);
}

async function dismissViDraft(a, field, pause) {
  try { await closeIme(a, pause); } catch {}
  const nodes = await a.dump();
  if (field.flow === 'reader') {
    const cancel = nodes.find(n => n.visible && n.clickable && /^Hủy$|^Đóng khung ghi chú highlight$/.test(n.label));
    if (cancel) { a.tapXY(cancel.b); await pause(550); }
    const after = await a.dump();
    const discard = after.find(n => n.visible && n.clickable && /^Bỏ thay đổi$/.test(n.label));
    if (discard) { a.tapXY(discard.b); await pause(550); }
    return;
  }
  if (field.flow === 'card' || field.flow === 'editor') {
    const cancel = nodes.find(n => n.visible && n.clickable && /^(Hủy|Đóng|Lưu và rời)$/.test(n.label));
    if (cancel) { a.tapXY(cancel.b); await pause(550); }
    const after = await a.dump();
    const discard = after.find(n => n.visible && n.clickable && /^(Bỏ thay đổi|Rời|Hủy bỏ)$/.test(n.label));
    if (discard) { a.tapXY(discard.b); await pause(550); }
    return;
  }
  if (field.flow === 'palette') {
    const close = nodes.find(n => n.visible && n.clickable && /^Đóng/.test(n.label));
    if (close) { a.tapXY(close.b); await pause(450); }
  }
}

async function readGboardInput(a, field) {
  const nodes = await a.dump();
  const input = selectViInput(nodes, field);
  need(input?.focused && nodes.filter(n => n.cls === 'EditText' && n.focused).length === 1,
    'Chưa xác nhận đúng ô đang focus để tự gõ · ' + field.label);
  return { value: input.value, frame: imeState(a), keyboard: keyboardOf(a) };
}

async function pollViField(a, field, { pause, pollMs, timeoutMs, stableMs, imeAutoType }) {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  let stableSince = 0;
  while (Date.now() < deadline) {
    await pause(pollMs);
    const typedNodes = await a.dump();
    const cur = selectViInput(typedNodes, field);
    const val = imeAutoType ? cur?.value : String(cur?.value ?? cur?.label ?? '').trim();
    if (typeof val === 'string' && (imeAutoType || val.length > 0) && val === lastVal) {
      if (Date.now() - stableSince >= stableMs) return { observed: val, typedNodes };
    } else {
      lastVal = val;
      stableSince = Date.now();
    }
  }
  const action = imeAutoType ? 'nội dung ổn định sau khi tự gõ' : 'PO gõ tay';
  throw new Missing(`Hết thời gian chờ ${action} (${Math.round(timeoutMs / 1000)} s)`);
}

function measureViInput(a, field, { observed, typedNodes }, {
  beforeMarker, initialBounds, openState, initialKeyboard, imeAutoType,
}) {
  const typedState = imeState(a);
  const curNode = selectViInput(typedNodes, field);
  const profile = { width: a.info.width, height: a.info.height, densityDpi: a.info.dpi };
  const tol = Math.max(1, Math.ceil(profile.densityDpi / 160));
  const imeTopPx = typedState.imeTopPx ?? openState.imeTopPx;
  const gapDp = curNode && imeTopPx ? (imeTopPx - curNode.b[3]) * 160 / profile.densityDpi : NaN;
  const fullyVisible = Boolean(
    curNode && imeTopPx &&
    unobstructed(curNode.b, typedNodes, profile, imeTopPx) &&
    // Chỉ so chiều cao: IME che từ dưới lên. Chiều ngang có thể hẹp lại hợp lệ khi ô hiện nút xóa (⌫)
    // sau khi có chữ (Tìm nhanh NP05J: 1288 → 1160 px, run 06196e1e) — không phải bị che.
    curNode.b[3] - curNode.b[1] >= initialBounds[3] - initialBounds[1] - tol,
  );
  const btn = field.action
    ? typedNodes.find(n => n.cls === 'Button' && n.label === field.action && n.visible)
    : null;
  const buttonAbove = btn && imeTopPx ? unobstructed(btn.b, typedNodes, profile, imeTopPx) : null;
  const afterMarker = screenMarker(typedNodes, field.flow);
  const paletteUnexpected = hasUnexpectedPalette(typedNodes, field.flow);
  const kbAfter = keyboardOf(a);

  const evalRes = evaluateViField({
    observed, imeAutoType,
    beforeMarker,
    afterMarker,
    paletteUnexpected,
    gapDp,
    fullyVisible,
    buttonAbove,
    clickable: field.flow === 'editor' ? true : (btn?.clickable ?? false),
    hasAction: Boolean(field.action),
    keyboardBefore: initialKeyboard,
    keyboardAfter: kbAfter,
  });

  return {
    observed,
    gapDp: Number.isFinite(gapDp) ? Number(gapDp.toFixed(2)) : null,
    imeTopPx,
    fullyVisible,
    buttonAbove,
    textMatch: evalRes.textMatch,
    noShortcutTriggered: evalRes.noShortcutTriggered,
    keyboardUnchanged: evalRes.keyboardUnchanged,
    geometryPass: evalRes.geometryPass,
    buttonPass: evalRes.buttonPass,
    status: evalRes.status,
    ...(evalRes.reasons.length ? { reason: evalRes.reasons.join(' · ') } : {}),
  };
}

export async function runImeVi(
  a,
  c,
  layout,
  { pause = delay, pollMs = 1000, timeoutMs = 240000, stableMs = 3000, log = console.log,
    imeAutoType = false, keyDelayMs = 150 } = {},
) {
  need(Object.hasOwn(viLayouts, layout), 'Sai bố cục IME-VI (chỉ nhận telex hoặc vni)');
  need(
    a.usb && a.name === qaPkg && a.info?.api === 36 && typeof a.verifyDevice === 'function',
    'IME-VI chỉ chạy trên thiết bị thật NP05J Android 16 (API 36) gói .w4qa',
  );
  a.verifyDevice();
  const initialKeyboard = keyboardOf(a);
  if (!imeAutoType) need(/^[\w.]+\/[\w.$]+$/.test(initialKeyboard), 'Thiếu IME mặc định trên thiết bị thật');

  const sequence = viLayouts[layout];
  const inputMode = imeAutoType ? 'auto-tap-gboard' : 'manual';
  const calibrationProfile = imeAutoType ? gboardProfile.id : null;
  const inputNote = imeAutoType
    ? 'Gõ tự động bằng `input tap` lên phím Gboard (engine Telex/VNI của Gboard), không phải tay người.'
    : 'PO gõ tay trên Gboard.';
  const subtype = { before: subtypeOf(a), after: null };
  const promptFile = path.join(c.folder, 'IME-VI-prompts.md');
  const writePrompt = line => fs.appendFileSync(promptFile, line + '\n', 'utf8');
  fs.writeFileSync(
    promptFile,
    `# IME-VI (${layout.toUpperCase()}) · Gboard trên NP05J\n\n` +
    `- Chuỗi phím gõ: \`${sequence}\`\n- Kỳ vọng NFC: \`${viTargetText}\`\n- IME mặc định: \`${initialKeyboard}\`\n- Laban Key: NOT_TESTED (ngoài phạm vi theo PO 19/12)\n\n`,
    'utf8',
  );

  const report = c.result.imeVi = {
    layout,
    sequence,
    inputMode,
    inputNote,
    calibrationProfile,
    selected_input_method_subtype: subtype,
    expected: viTargetText,
    keyboard: initialKeyboard,
    labanKey: 'NOT_TESTED',
    promptsFile: `${c.result.key}/IME-VI-prompts.md`,
    fields: [],
  };

  writePrompt(`- inputMode: \`${inputMode}\`\n- calibrationProfile: \`${calibrationProfile ?? 'không áp dụng'}\``);
  writePrompt(`- selected_input_method_subtype trước: \`${subtype.before}\`\n- ${inputNote}\n`);
  try {
    await runViFields(a, c, report, writePrompt, { pause, pollMs, timeoutMs, stableMs, log, imeAutoType, keyDelayMs });
  } finally {
    subtype.after = subtypeOf(a);
    writePrompt(`\n- selected_input_method_subtype sau: \`${subtype.after}\``);
  }

  const applicable = report.fields.filter(f => f.applicable !== false);
  const missing = applicable.filter(f => f.status === 'NOT_TESTED');
  if (applicable.some(f => f.status === 'PRODUCT_BUG_REPRODUCED')) return true;
  need(!missing.length, `${missing.length} ô IME-VI (${layout}) chưa hoàn tất đo`);
  return false;
}

async function runViFields(a, c, report, writePrompt, options) {
  const { pause, timeoutMs, log, imeAutoType, keyDelayMs } = options;
  const { layout, sequence, keyboard: initialKeyboard } = report;
  if (!a.active()) await a.start();
  await goHome(a, c, pause, closeIme);

  for (const field of viFields) {
    if (!field.applicable) {
      const entry = { ...field };
      report.fields.push(entry);
      c.step('vi-' + field.id, { status: entry.status, reason: entry.reason });
      continue;
    }

    const row = {
      id: field.id,
      flow: field.flow,
      label: field.label,
      action: field.action,
      status: 'NOT_TESTED',
      reason: 'Chưa đo',
    };
    report.fields.push(row);

    try {
      await goHome(a, c, pause, closeIme);
      await openViField(a, field, pause);
      const beforeNodes = await a.dump();
      const targetNode = selectViInput(beforeNodes, field);
      need(targetNode?.visible, 'Thiếu ô nhập ' + field.label);
      const beforeMarker = screenMarker(beforeNodes, field.flow);
      const initialBounds = targetNode.b;

      a.tapXY(targetNode.b);
      await pause(850);
      const openState = imeState(a);
      need(openState.open && Number.isInteger(openState.imeTopPx), 'IME Gboard chưa mở cho ô ' + field.label);
      row.openImage = c.shot(`${field.id}-open`, a.png());

      const instruction = imeAutoType
        ? `[IME-VI/${layout.toUpperCase()}] Tự gõ trên Gboard ở ô "${field.label}".`
        : `[IME-VI/${layout.toUpperCase()}] Ô "${field.label}" đang focus. Hãy gõ trên Gboard: ${sequence} -> "${viTargetText}". KHÔNG bấm Enter/Lưu; chờ 3 giây sau khi gõ xong (hạn ${Math.round(timeoutMs / 1000)} s).`;
      log(instruction);
      writePrompt(`- **${field.id}** (${field.label}): ${instruction}`);

      const context = { beforeMarker, initialBounds, openState, initialKeyboard, imeAutoType };
      for (let attempt = 1; attempt <= (imeAutoType ? 2 : 1); attempt++) {
        if (imeAutoType) {
          row.attempts = attempt;
          await typeGboard(a, sequence, layout, () => readGboardInput(a, field), {
            previous: row.firstAttempt?.observed, pause, keyDelayMs,
          });
        }
        const sample = await pollViField(a, field, options);
        const result = measureViInput(a, field, sample, context);
        // Không chạm tọa độ cũ nếu phím tắt đã chuyển màn hoặc IME đã đổi.
        if (imeAutoType && attempt === 1 && !result.textMatch && result.noShortcutTriggered && result.keyboardUnchanged) {
          row.firstAttempt = { ...result, image: c.shot(`${field.id}-typed-1`, a.png()) };
          continue;
        }
        delete row.reason;
        Object.assign(row, result);
        row.typedImage = c.shot(`${field.id}-typed`, a.png());
        break;
      }

      await closeIme(a, pause);
      row.closedImage = c.shot(`${field.id}-closed`, a.png());
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
      if (!imeAutoType || row.status !== 'PRODUCT_BUG_REPRODUCED') {
        row.status = 'NOT_TESTED';
        row.reason = clean(e);
      } else row.cleanupWarning = clean(e);
    } finally {
      // Chỉ đối chiếu hình học lượt đầu khi lần gõ lại đã xác nhận đúng văn bản.
      if (row.textMatch && row.firstAttempt && (!row.firstAttempt.geometryPass || !row.firstAttempt.buttonPass)
          && row.status === 'PASS') {
        row.status = 'PRODUCT_BUG_REPRODUCED';
        row.reason = 'Lần gõ đầu · ' + row.firstAttempt.reason.split(' · auto-type')[0];
      }
      try {
        await dismissViDraft(a, field, pause);
        await goHome(a, c, pause, closeIme);
      } catch (e) {
        row.cleanupWarning = clean(e);
      }
    }
    c.step('vi-' + field.id, {
      status: row.status,
      reason: row.reason,
      textMatch: row.textMatch,
      noShortcutTriggered: row.noShortcutTriggered,
      gapDp: row.gapDp,
    });
  }
}
