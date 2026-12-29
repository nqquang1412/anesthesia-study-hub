import { delay, Missing, need, themes } from '../shared/common.mjs';
import { displayState, setDisplay, withDisplay } from './android-display.mjs';
import { profiles, deviceProfiles } from '../shared/ime-measure.mjs';
import { applyTheme } from './android-matrix.mjs';
import { measure, studioBounds } from '../shared/measure.mjs';
import { barFrames } from '../shared/sysbar-measure.mjs';
import { measurePreflightWidths } from './android-preflight-dom.mjs';
import { bug, cellVerdict, checkTheme, collect, verdict, verifyTarget, withObsidian, withPreflight, withStudio } from './android-rm07.mjs';

export function v10Report(target) {
  const planned = target === 'avd' ? profiles : [deviceProfiles[0]];
  return { profiles:planned.map(requested => ({
    requested, actual:null, status:'NOT_TESTED',
    cells:themes.map(theme => ({ theme, status:'NOT_TESTED',
      studio:{ status:'NOT_TESTED' }, preflight:{ status:'NOT_TESTED', widths:{ status:'NOT_TESTED' } } })),
  })) };
}

export function actualProfile(state) {
  const [width,height] = (state.size.override ?? state.size.physical).split('x').map(Number);
  const dpi = Number(state.density.override ?? state.density.physical);
  const fontScale = state.font === 'null' ? 1 : Number(state.font);
  const profile = [...profiles,...deviceProfiles].find(p => p.width === width && p.height === height &&
    p.densityDpi === dpi && p.fontScale === fontScale);
  return { width,height,dpi,fontScale,widthDp:width*160/dpi,profile:profile?.key ?? null };
}

export function insetGap(bounds,frame,dpi) {
  need(frame && frame[1] === 0 && frame[3] > 0 && Number.isFinite(dpi) && dpi > 0 &&
    bounds?.length === 4 && bounds.every(Number.isFinite) && bounds[2] > bounds[0] && bounds[3] > bounds[1],
    'Thiếu frame statusBars hoặc bounds dialog');
  const gapPx = bounds[1]-frame[3], gapDp = gapPx*160/dpi;
  return { bounds,frame,gapPx,gapDp,status:gapDp >= 8 ? 'PASS' : bug };
}

function capture(a,c,row,name,actual) {
  a.assertForeground();
  const current = actualProfile(displayState(a.shell));
  need(current.profile && current.profile === actual.profile, 'Cấu hình đã đổi trước khi đo');
  row.file = c.shot(name,a.png());
  return barFrames(a.shell('dumpsys','window','-a'),current).status;
}

async function measureCell(a,c,row,actual,pause) {
  const { studio,preflight,theme } = row;
  const tag = actual.profile + '-' + theme;
  await applyTheme(a,c,theme,pause);
  checkTheme(await a.dump(),theme);
  await collect(studio,() => withStudio(a,c,pause,async nodes => {
    const frame = capture(a,c,studio,tag + '-weakspots',actual);
    // Điểm yếu chính là dialog.studio-dialog trong Studio.tsx.
    studio.inset = insetGap(studioBounds(nodes),frame,actual.dpi);
    studio.weakspots = measure(nodes,frame);
    studio.status = studio.weakspots.bug ? bug : studio.inset.status;
  }));
  await collect(preflight,() => withPreflight(a,c,pause,async (nodes,bounds) => {
    const frame = capture(a,c,preflight,tag + '-preflight',actual);
    const { widths } = preflight;
    widths.required = actual.widthDp < 400;
    if (!a.usb) {
      widths.method = 'cdp-dom';
      await collect(widths,async () => Object.assign(widths,await measurePreflightWidths(a,nodes)));
    } else Object.assign(widths,{ method:'not-required', reason:'NP05J ≥ 400 dp, allowlist không có CDP' });
    preflight.inset = insetGap(bounds,frame,actual.dpi);
    preflight.status = cellVerdict([preflight.inset.status,...(widths.required ? [widths.status] : [])]);
  }));
  row.status = cellVerdict([studio.status,preflight.status]);
}

export async function runV10(a,c,pause = delay,runCell = measureCell) {
  const { target } = c.result;
  const report = c.result.v10 ??= v10Report(target);
  verifyTarget(a,target);
  if (!a.active()) await a.start();
  const work = async before => {
    report.before = before;
    for (const profile of report.profiles) {
      const { requested } = profile;
      try {
        if (!a.usb) await setDisplay(a,requested,pause);
        profile.actual = actualProfile(displayState(a.shell));
        need(profile.actual.profile === requested.key, 'Kích thước, dpi hoặc font_scale không khớp');
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        profile.actual = actualProfile(displayState(a.shell));
        profile.reason = 'Chưa xác minh được cấu hình, dừng thao tác với tọa độ cũ';
        break;
      }
      await withObsidian(a,c,profile,async () => {
        for (const row of profile.cells) {
          row.actual = profile.actual;
          await collect(row,() => runCell(a,c,row,profile.actual,pause));
          c.step(profile.actual.profile + '-' + row.theme,{ status:row.status });
        }
      },pause);
      profile.status = verdict(profile.cells.map(r => r.status));
    }
  };
  if (a.usb) await work(displayState(a.shell));
  else {
    report.displayRestored = false;
    let failure;
    await withDisplay(a,async before => {
      try { await work(before); }
      catch (e) { failure = e; }
    },pause);
    report.displayRestored = true;
    if (failure) throw failure;
  }
  const status = verdict(report.profiles.map(p => p.status));
  need(status !== 'NOT_TESTED', 'V10 thiếu số đo · xem v10.profiles trong JSON');
  return status === bug;
}

export function v10Summary(report) {
  const dp = value => value?.gapDp?.toFixed(2) ?? 'NOT_TESTED';
  return ['', '## V10 · RM-07', '',
    '| Yêu cầu | Thực đo · px / dpi / font | Theme | Điểm yếu (Studio) · dp | Preflight · dp | Chiều rộng · cách đo | Kết quả |',
    '|---|---|---|---|---|---|---|',
    ...report.profiles.flatMap(p => p.cells.map(r => {
      const x = r.actual ?? p.actual;
      const metrics = x ? x.width + '×' + x.height + ' / ' + x.dpi + ' / ' + x.fontScale : 'NOT_TESTED';
      return '| ' + [p.requested.key,metrics,r.theme,dp(r.studio.inset),dp(r.preflight.inset),
        [r.preflight.widths.status,r.preflight.widths.method].filter(Boolean).join(' · '),r.status].join(' | ') + ' |';
    }))];
}
