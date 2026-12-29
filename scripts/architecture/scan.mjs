// Chạy trong tiến trình riêng để hai commit không dùng chung bộ nhớ đệm phân giải module.
import { cruise } from 'dependency-cruiser';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';

const tsConfig = extractTSConfig('tsconfig.json');
async function graph(includeTypes) {
  const result = await cruise(['src'], {
    outputType: 'json',
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: includeTypes,
    includeOnly: '^src/.*[.]tsx?$',
    exclude: '[.]test[.]tsx?$',
    doNotFollow: { path: 'node_modules' },
    validate: true,
    ruleSet: {
      forbidden: [{ name: 'no-circular', severity: 'warn', from: {}, to: { circular: true } }],
    },
  }, {}, { tsConfig });
  const { modules, summary } = JSON.parse(result.output);
  const files = new Set(modules.map(m => m.source));
  const edges = modules.flatMap(m => m.dependencies.map(d => {
    if (d.couldNotResolve || !files.has(d.resolved)) throw new Error('Đồ thị thiếu tệp đích');
    return { from: m.source, to: d.resolved, circular: d.circular };
  }));
  if (!files.size || edges.length !== summary.totalDependenciesCruised) {
    throw new Error('Không đủ dữ liệu phụ thuộc');
  }
  return { files: files.size, edges, cycles: summary.violations.length };
}

const values = await graph(false);
const types = await graph(true);
if (values.files !== types.files) throw new Error('Khác phạm vi tệp giữa hai lần đo');
process.stdout.write(JSON.stringify({ ...values, cyclesWithTypes: types.cycles }));
