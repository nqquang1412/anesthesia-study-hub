import { atRule, parse, type Root } from 'postcss';

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
const { readFileSync } = await loadBuiltin('fs');
const { posix: path } = await loadBuiltin('path');

export function expandCssImports(read: (file: string) => string | undefined): string {
  function expand(file: string, parents: string[]): Root {
    if (parents.includes(file)) throw new Error(`Vòng lặp CSS: ${[...parents, file].join(' → ')}`);
    const source = read(file);
    if (source === undefined) throw new Error(`Thiếu tệp CSS: ${file}`);

    const sheet = parse(source, { from: file });
    for (const rule of [...sheet.nodes]) {
      if (rule.type !== 'atrule' || rule.name !== 'import') continue;
      if (/^["']tailwindcss["'](?:\s|$)/.test(rule.params)) continue;

      const match = /^(["'])(\.\.?\/[^"']+\.css)\1(?:\s+layer\(([\w-]+)\))?$/.exec(rule.params);
      if (!match) throw new Error(`Import CSS không hỗ trợ: ${rule.params}`);
      const [, , target, layer] = match;
      const child = path.join(path.dirname(file), target);
      if (child.startsWith('../') || child.includes('\\')) throw new Error(`Ngoài src/styles: ${target}`);
      const content = expand(child, [...parents, file]);
      rule.replaceWith(layer ? atRule({ name: 'layer', params: layer }).append(content) : content);
    }
    return sheet;
  }

  return expand('tokens.css', []).toString();
}

export function cssSection(css: string, start: string, end?: string): string {
  const from = css.indexOf(start);
  const to = end === undefined ? css.length : css.indexOf(end);
  if (from < 0 || to <= from || !css.slice(from + start.length, to).trim()) {
    throw new Error(`Đoạn CSS rỗng, thiếu hoặc đảo mốc: ${start} → ${end ?? 'hết tệp'}`);
  }
  return css.slice(from, to);
}

// Đọc nguồn trước khi Vitest thay stylesheet bằng module rỗng.
export function readSourceCss(relPath: string): string {
  if (!/^src\/[\w./-]+\.css$/.test(relPath) || relPath.includes('..')) {
    throw new Error(`Đường dẫn CSS không hợp lệ: ${relPath}`);
  }
  return readFileSync(relPath, 'utf8');
}

export const tokensCss = expandCssImports(file => readFileSync(`src/styles/${file}`, 'utf8'));
export const keyboardHintsCss = cssSection(tokensCss, ':root:not([data-kbd="1"])', 'dialog.cmd-dialog');
