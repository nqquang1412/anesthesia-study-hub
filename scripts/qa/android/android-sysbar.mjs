import { delay, Missing, need, themes } from '../shared/common.mjs';
import { dashboard, goHome } from './android-home.mjs';
import { closeIme } from './android-ime.mjs';
import { androidMatrixOrder, visitPortraitTheme } from './android-matrix.mjs';
import { bug, checkTheme, collect, verdict, verifyTarget, withObsidian, withPreflight, withStudio } from './android-rm07.mjs';
import { appearance, barFrames, measureBars, scoreBars, surfaceTone } from '../shared/sysbar-measure.mjs';
import { find } from '../shared/measure.mjs';
import { activeQuestion } from './android-v5.mjs';

const rm07 = ['dashboard','reader','studio','preflight'];
const missingBarEvidence = 'Thiếu cờ, frame hoặc điểm ảnh hợp lệ';
export function sysbarReport() {
  const cells = themes.flatMap(theme => [...androidMatrixOrder,'studio','preflight','paletteClosed'].map(screen => ({
    theme, screen, matrix:androidMatrixOrder.includes(screen), rm07:rm07.includes(screen), status:'NOT_TESTED',
  })));
  return { cells, probe:{ obsidian:null, ivory:null, aprNamedLight:false }, firstSwitch:'NOT_TESTED',
    firstAfterInstall:'NOT_TESTED', themeRestored:false };
}

export function readerState(nodes) {
  need(find(nodes,/^Nội dung PDF:.*QA synthetic/), 'Chưa mở Reader QA');
  const immersive = !find(nodes,/^(Thanh tiêu đề di động|Điều hướng di động)$/);
  if (!immersive) return { immersive };
  const label = find(nodes,/^(?:Hiển thị trang PDF: )?(Gốc|Giấy ấm|Đêm OLED)(?: ·|,)/)?.label;
  const readingTone = label?.includes('Đêm OLED') ? 'night' : label?.includes('Giấy ấm') ? 'sepia' : label ? 'original' : null;
  need(readingTone, 'Thiếu sắc độ Reader trong thanh công cụ');
  return { immersive, readingTone };
}

function verifyScreen(screen,nodes,mode) {
  if (screen === 'question') need(activeQuestion(nodes,1), 'Thiếu dấu hiệu nhận dạng màn question');
  else if (screen === 'general') checkTheme(nodes,mode);
  else if (screen === 'dashboard' || screen === 'paletteClosed') {
    need(dashboard(nodes) && !find(nodes,/^Đóng bảng lệnh nhanh$/), 'Chưa về Tổng quan');
  } else if (screen === 'reader') return readerState(nodes);
  else {
    const marker = {
      setup:/^(Thiết lập phiên học|Mẫu đề và bộ lọc|Bắt đầu phiên Gia sư|Bộ lọc)$/,
      explanation:/^(Mức nhớ FSRS-5 cho câu này|Đánh giá FSRS-5 sau câu hỏi|Bạn nhớ câu này ở mức nào\?|Đúng rồi|Chưa đúng, đáp án là |Chưa trả lời, đáp án là |Bạn chọn |Đáp án (chưa )?chính xác)/,
      shelf:/^Mở sách (?:Tr\. [\d.]+ )?Giáo trình.*QA synthetic/,
      front:/^Hiện đáp án/,
      back:/^(Đã hiện đáp án|Chấm mức độ nhớ FSRS-5|1 · Lại )/,
      osce:/^(Lưu đồ OSCE|Danh mục học liệu|Tạo trạm)$/,
      backup:/^(Sao lưu dữ liệu|Sao lưu ngay|Sao lưu tự động hằng ngày|Khôi phục từ tệp ZIP)$/,
      palette:/^Đóng bảng lệnh nhanh$/,
      studio:/^Đóng phân tích$/,
      preflight:/^Giữ dữ liệu hiện tại$/,
    }[screen];
    need(marker && find(nodes,marker), 'Thiếu dấu hiệu nhận dạng màn ' + screen);
  }
}

export function probeWindow(a) {
  const dump = a.shell('dumpsys','window','-a');
  let flags = appearance(dump,a.info);
  const frames = barFrames(dump,a.info);
  let source = 'window -a';
  if (!flags.available) {
    const plain = a.shell('dumpsys','window');
    if (/\bmCurrentFocus=/.test(plain)) {
      const alternate = appearance(plain,a.info);
      // Không suy ra 0 nếu bản dump còn lại có trường cờ nhưng không giải mã được.
      if (alternate.available || (!flags.fieldPresent && alternate.fieldPresent)) {
        flags = alternate;
        source = 'window';
      }
    }
  }
  return { source, flags, frames };
}

// Chứng cứ chỉ sống trong một báo cáo của một đích. Bước 0 lấy Obsidian trước Ivory.
function resolveOmission(flags) {
  if (flags?.windowFrameValid && !flags.fieldPresent) {
    Object.assign(flags, { status:false, navigation:false, available:true, flagSource:'apr-omitted-zero' });
  }
}

function updateCell(report,row) {
  row.status = verdict(Object.values(row.bars).map(b => b.status));
  if (row.status === 'NOT_TESTED') row.reason = missingBarEvidence;
  else delete row.reason;
  if (row.screen === 'general' && row.theme === 'ivory') {
    report.firstSwitch = row.status;
    if (report.freshInstall && report.initialObsidian) report.firstAfterInstall = row.status;
  }
}

export function calibrateAppearance(report,flags) {
  const { probe } = report;
  if (!probe.aprNamedLight && flags.available && flags.formats.includes('apr/name') && (flags.status || flags.navigation)) {
    probe.aprNamedLight = true;
    resolveOmission(probe.obsidian?.flags);
    resolveOmission(probe.ivory?.flags);
    // Nếu cờ sáng xuất hiện muộn, không cần giữ ảnh hay dump thô trong RAM.
    for (const row of report.cells) {
      if (!row.file || !row.bars || (row.reason && row.reason !== missingBarEvidence)) continue;
      resolveOmission(row.appearance);
      scoreBars(row.bars,usableFlags(probe,row.appearance),row.surfaceTone);
      updateCell(report,row);
    }
  }
  if (probe.aprNamedLight) resolveOmission(flags);
}

// Chỉ nhận cờ khi cùng trường đọc được ở cả hai mẫu đối chứng.
// Cờ không đổi giữa hai mẫu vẫn là bằng chứng để phát hiện lỗi lần đổi đầu.
export function usableFlags(probe,flags) {
  const result = {};
  for (const bar of ['status','navigation']) {
    result[bar] = ['obsidian','ivory'].every(mode => probe[mode]?.flags[bar] != null)
      ? flags[bar] : null;
  }
  if (flags.flagSource) result.flagSource = flags.flagSource;
  return result;
}

export async function runSysbar(a,c,pause = delay) {
  const report = c.result.sysbar ??= sysbarReport();
  verifyTarget(a,c.result.target);
  if (!a.active()) await a.start();
  await withObsidian(a,c,report,async () => {
    await goHome(a,c,pause,closeIme);
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    checkTheme(await a.dump(),'obsidian');
    report.probe.obsidian = probeWindow(a);
    calibrateAppearance(report,report.probe.obsidian.flags);
    c.step('SYSBAR · Bước 0 · Obsidian',report.probe.obsidian);

    for (const mode of themes) {
      let themeVerified = false;
      const cell = screen => report.cells.find(r => r.theme === mode && r.screen === screen);
      const capture = async (row,nodes) => {
        const { screen } = row;
        const state = verifyScreen(screen,nodes,mode);
        if (screen === 'general') themeVerified = true;
        if (state) row.reader = state;
        row.surfaceTone = surfaceTone(mode,screen,state);
        await pause(550);
        const sample = probeWindow(a);
        const firstSwitch = screen === 'general' && mode === 'ivory';
        if (firstSwitch) report.probe.ivory = sample;
        calibrateAppearance(report,sample.flags);
        if (firstSwitch) {
          c.step('SYSBAR · Bước 0 · Ivory sau lần đổi đầu',sample);
        }
        const flags = usableFlags(report.probe,sample.flags);
        row.appearance = sample.flags;
        const image = a.png();
        row.bars = measureBars(image,sample.frames,flags,row.surfaceTone,screen,a.info);
        row.file = c.shot(mode + '-' + screen,image);
        updateCell(report,row);
      };
      const snap = async (screen,open) => {
        const row = cell(screen);
        await collect(row,async () => {
          const nodes = await open();
          if (screen === 'palette') await closeIme(a,pause);
          await capture(row,nodes ?? await a.dump());
        });
        c.step(mode + '-' + screen,{ status:row.status });
        need(themeVerified,'Chưa xác minh được theme ' + mode);
      };
      const extras = async screen => {
        if (screen === 'paletteClosed') {
          if (cell('palette').file) await snap(screen,() => a.dump());
          return;
        }
        const row = cell(screen);
        const visit = screen === 'studio' ? withStudio : withPreflight;
        await collect(row,() => visit(a,c,pause,nodes => capture(row,nodes)));
        c.step(mode + '-' + screen,{ status:row.status });
      };
      try {
        await visitPortraitTheme(a,c,mode,pause,snap,extras);
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        for (const row of report.cells.filter(r => r.theme === mode && !r.file)) row.reason ??= 'Chưa xác minh theme hoặc điều hướng';
      }
    }
  },pause);
  const status = verdict(report.cells.map(row => row.status));
  need(status !== 'NOT_TESTED', 'SYSBAR thiếu bằng chứng · xem từng thanh và Bước 0');
  return status === bug;
}

export function sysbarSummary(report) {
  const count = rows => rows.filter(r => r.status === 'PASS').length + '/' + rows.length;
  const bar = b => b ? [b.isLight ?? 'NOT_TESTED',b.contrast?.toFixed(2) ?? '—',b.deltaE2000?.toFixed(2) ?? '—',
    b.pixels === bug ? 'FAIL' : b.pixels].join(' / ') : 'NOT_TESTED';
  return ['', '## SYSBAR · Matrix ' + count(report.cells.filter(r => r.matrix)) +
    ' · RM-07 ' + count(report.cells.filter(r => r.rm07)), '',
    'Đổi lần đầu Obsidian → Ivory ' + report.firstSwitch + ' · sau cài mới ' + report.firstAfterInstall +
      ' · khôi phục Obsidian ' + report.themeRestored,
    '', '| Theme | Màn | Tone | Status · isLight / CR / ΔE00 / pixel | Nav · isLight / CR / ΔE00 / pixel | Kết quả |',
    '|---|---|---|---|---|---|',
    ...report.cells.map(r => '| ' + [r.theme,r.screen,r.surfaceTone ?? '—',bar(r.bars?.status),bar(r.bars?.navigation),r.status].join(' | ') + ' |')];
}
