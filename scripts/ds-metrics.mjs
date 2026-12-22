import { readFileSync, writeFileSync } from 'node:fs';
import { readSources } from './ds-source.mjs';
import { d2, measure } from './ds-measure.mjs';
import { advance, check, currentMilestones, debtFile, serialize, snapshot, trustedLock } from './ds-ratchet.mjs';

const result = await measure(readSources());
const lock = JSON.parse(readFileSync(debtFile, 'utf8'));
const previous = await trustedLock();
const signals = currentMilestones();
const prune = process.argv.includes('--prune');
const actual = snapshot(result, [...new Set([...advance(previous, signals), ...(lock.started ?? [])])]);
const issues = check(result, prune ? actual : lock, previous, signals);
const { files, defs, debts, counts, z, spaces, heights, classes } = result;
const css = files.filter(file => file.endsWith('.css')).length;
const sum = (list, fn) => list.filter(fn).length;
const count = rule => sum(debts, d => d.rule === rule);
const delta = (a, b) => `${a} (Δ ${a - b})`;
const ratio = (a, b) => `${a}/${b} (${b ? (100 * a / b).toFixed(2) : '0'}%)`;
const valid = sum(z, d => d.valid);
const touch = sum(heights, d => d.name === 'min-h-touch');
console.log(`RM-15c · ${files.length} tệp (${css} CSS, ${files.length - css} TS/TSX) · Δ so với RM-15b`);
console.log(`Token ${delta(defs.size, 147)} · unused ${sum(issues, d => d.rule === 'unused')} · RM-31 ${delta(count('RM-31'), 5)}`);
console.log(`z-index token ${ratio(valid, z.length)} · literal/khác ${z.length - valid} · CSS/utility/inline ${['css', 'utility', 'inline'].map(k => sum(z, d => d.kind === k)).join('/')}`);
for (const [key, n] of Object.entries(counts)) {
  const detail = key === 'radius' ? ` trên ${result.radiusDeclarations} khai báo` : '';
  console.log(`${key} ${delta(n, key === 'easing' ? 2 : d2[key])} / trần ${d2[key]} · ${result.records[key].length} lượt${detail}`);
}
console.log(`Spacing CSS literal ${ratio(spaces.literal, spaces.total)} · nền 103/730 · hỗn hợp ${delta(spaces.mixed, 77)}`);
console.log(`style={{ ${delta(count('style'), 467)} · biểu thức khác ${count('style-expression')} · stylelint ${count('stylelint')} · hex ${count('hex')}`);
console.log(`min-h-touch ${ratio(touch, heights.length)} · CSS/utility/inline ${['css', 'utility', 'inline'].map(k => sum(heights, d => d.kind === k)).join('/')}`);
const utilities = Object.groupBy(classes.filter(d => /^(?:rounded(?:-.+)?|min-h-(?:12|touch|\[48px\]))$/.test(d.name)), d => d.name);
console.log(Object.keys(utilities).sort().map(k => `${k}=${utilities[k].length}`).join(' '));
console.log('AC mở · RM-16 radius ≤ 7, RM-19 duration ≤ 5, RM-17d ≤ 60 style động, min-h-touch ≥ 90% (#186 width ≤ 6 đã đạt)');
for (const [file, groups] of Object.entries(actual.sites)) {
  console.log(file, Object.entries(groups).map(([rule, ids]) => `${rule}=${ids.length}`).join(' '));
}
function format(d) {
  return `${d.file ?? 'src'}:${d.line ?? '-'} [${d.rule}] ${d.prop ?? ''} ${d.value}`;
}
if (process.argv.includes('--details')) for (const site of debts) console.log(format(site));
if (issues.length) {
  for (const issue of issues) console.error(format(issue));
  process.exitCode = 1;
} else if (prune) {
  writeFileSync(debtFile, serialize(actual));
  console.log('Đã đối chiếu mốc Git và chỉ bỏ nợ đã xử lý.');
} else console.log('Đạt kiểm tra nợ giao diện và stylelint.');
