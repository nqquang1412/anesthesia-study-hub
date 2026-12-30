// Chạy trong tiến trình riêng để hai commit không dùng chung bộ nhớ đệm phân giải module.
import { cruise } from 'dependency-cruiser';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';

const tsConfig = extractTSConfig('tsconfig.json');
const source = /^src\/.*[.]tsx?$/;
const aliases = Object.keys(tsConfig.options.paths ?? {}).filter(key => key !== '*');

function internalImport(name) {
  // Ảnh chụp Git chỉ có TS/TSX. Không đòi cài npm hay chép tài nguyên Vite để đo.
  const path = name.split('?', 1)[0];
  if (/\.(css|scss|sass|less|svg|png|jpe?g|webp|gif|ico|avif|woff2?|ttf|otf|json|txt|md|html|wasm|pdf)$/i.test(path)) return false;
  if (/^\.{1,2}(\/|$)/.test(path)) return true;
  return aliases.some(alias => {
    const [prefix, suffix] = alias.split('*');
    return suffix === undefined ? path === alias : path.startsWith(prefix) && path.endsWith(suffix);
  });
}

async function graph(includeTypes) {
  const result = await cruise(['src'], {
    outputType: 'json',
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: includeTypes,
    exclude: '[.]test[.]tsx?$',
    // includeOnly lọc theo tên đã phân giải, làm mất cả import tương đối lỗi.
    doNotFollow: { path: '^(?!src(?:/|$))' },
    validate: true,
    ruleSet: {
      forbidden: [{ name: 'no-circular', severity: 'warn', from: {}, to: { circular: true } }],
    },
  }, {}, { tsConfig });
  const { modules, summary } = JSON.parse(result.output);
  const files = new Set(modules.filter(m => !m.couldNotResolve && source.test(m.source)).map(m => m.source));
  const edges = [];
  let ignored = 0;
  for (const { source: from, dependencies } of modules) {
    for (const dep of dependencies) {
      if (dep.couldNotResolve && internalImport(dep.module)) {
        return { unresolved: { from, to: dep.module } };
      }
      if (dep.couldNotResolve || !source.test(dep.resolved)) {
        ignored++;
        continue;
      }
      if (!files.has(dep.resolved)) throw new Error('Đồ thị thiếu tệp đích');
      edges.push({ from, to: dep.resolved, circular: dep.circular });
    }
  }
  if (!files.size || edges.length + ignored !== summary.totalDependenciesCruised) {
    throw new Error('Không đủ dữ liệu phụ thuộc');
  }
  return { files: files.size, edges, cycles: summary.violations.length };
}

async function scan() {
  const values = await graph(false);
  if (values.unresolved) return values;
  const types = await graph(true);
  if (types.unresolved) return types;
  if (values.files !== types.files) throw new Error('Khác phạm vi tệp giữa hai lần đo');
  return { ...values, cyclesWithTypes: types.cycles };
}

process.stdout.write(JSON.stringify(await scan()));
