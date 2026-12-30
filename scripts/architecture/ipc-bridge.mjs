import fs from 'node:fs';
import path from 'node:path';
import { isForbiddenTrackedPath } from '../check-tracked-secrets.mjs';

function walkFiles(rootDir, exts) {
  if (!fs.existsSync(rootDir)) return [];
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const ent of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === 'target' || ent.name === '.tauri') {
          continue;
        }
        stack.push(full);
      } else if (exts.some((ext) => ent.name.endsWith(ext))) {
        results.push(full);
      }
    }
  }
  return results.sort();
}

function toPosixRel(repoRoot, fullPath) {
  return path.relative(repoRoot, fullPath).replace(/\\/g, '/');
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Replace `// ...` and `/* ... * /` comments (or SQL `-- ...`) with spaces while
 * preserving every `\r` and `\n` byte-for-byte so line numbers and offsets stay exact.
 *
 * @param {string} source
 * @param {'rust' | 'ts' | 'sql'} lang
 * @returns {string}
 */
export function stripCommentsPreservingNewlines(source, lang) {
  const len = source.length;
  const out = new Array(len);
  let i = 0;

  const blankRange = (start, endExclusive) => {
    for (let k = start; k < endExclusive; k += 1) {
      const code = source.charCodeAt(k);
      out[k] = code === 10 || code === 13 ? source[k] : ' ';
    }
  };

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    // SQL `--` line comments
    if (lang === 'sql' && ch === '-' && next === '-') {
      const start = i;
      i += 2;
      while (i < len && source.charCodeAt(i) !== 10) i += 1;
      blankRange(start, i);
      continue;
    }

    // `//` line comments (Rust & TS)
    if (lang !== 'sql' && ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < len && source.charCodeAt(i) !== 10) i += 1;
      blankRange(start, i);
      continue;
    }

    // `/* ... */` block comments (nested in Rust, flat in TS/SQL)
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < len && depth > 0) {
        if (lang === 'rust' && source[i] === '/' && source[i + 1] === '*') {
          depth += 1;
          i += 2;
          continue;
        }
        if (source[i] === '*' && source[i + 1] === '/') {
          depth -= 1;
          i += 2;
          continue;
        }
        i += 1;
      }
      blankRange(start, i);
      continue;
    }

    // Rust raw strings `r#"..."#` / `br#"..."#`
    if (lang === 'rust' && (ch === 'r' || (ch === 'b' && next === 'r'))) {
      let p = ch === 'b' ? i + 2 : i + 1;
      let hashes = 0;
      while (p < len && source[p] === '#') {
        hashes += 1;
        p += 1;
      }
      if (p < len && source[p] === '"') {
        for (let k = i; k <= p; k += 1) out[k] = source[k];
        i = p + 1;
        while (i < len) {
          out[i] = source[i];
          if (source[i] === '"') {
            let matched = true;
            for (let h = 1; h <= hashes; h += 1) {
              if (source[i + h] !== '#') {
                matched = false;
                break;
              }
            }
            if (matched) {
              for (let h = 1; h <= hashes; h += 1) {
                out[i + h] = source[i + h];
              }
              i += hashes + 1;
              break;
            }
          }
          i += 1;
        }
        continue;
      }
    }

    // Quoted strings (`"..."` everywhere; `'...'` & `` `...` `` in TS/SQL; char literal `'x'` in Rust)
    if (
      ch === '"' ||
      ((lang === 'ts' || lang === 'sql') && (ch === "'" || (lang === 'ts' && ch === '`')))
    ) {
      const quote = ch;
      out[i] = ch;
      i += 1;
      while (i < len) {
        const c = source[i];
        out[i] = c;
        if (c === '\\' && quote !== "'" && i + 1 < len) {
          out[i + 1] = source[i + 1];
          i += 2;
          continue;
        }
        if (lang === 'ts' && quote === "'" && c === '\\' && i + 1 < len) {
          out[i + 1] = source[i + 1];
          i += 2;
          continue;
        }
        i += 1;
        if (c === quote) break;
      }
      continue;
    }

    // Rust single-char literal `'x'` or `'\n'` (without treating Rust lifetimes `'a` as strings)
    if (lang === 'rust' && ch === "'") {
      const charLit = source.slice(i, i + 8).match(/^'(?:\\.|[^'\\\r\n])'/);
      if (charLit) {
        for (let k = 0; k < charLit[0].length; k += 1) {
          out[i + k] = source[i + k];
        }
        i += charLit[0].length;
        continue;
      }
    }

    out[i] = ch;
    i += 1;
  }

  return out.join('');
}

function findBalancedBracketEnd(text, openContentStart) {
  let depth = 1;
  for (let i = openContentStart; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Linear-time bounded scanner for TypeScript `invoke(...)` and `request(...)` calls
 * (supports multi-line & nested generics `<Record<string, () => void>>` without
 * matching `.request(...)` method calls or `if (request < limit)` comparisons).
 *
 * @param {string} cleanTsText
 * @returns {Array<{ helper: string; command: string; index: number }>}
 */
export function scanTsStaticIpcCalls(cleanTsText) {
  const hits = [];
  const identRe = /(?<!\.)\b(invoke|request)\b/g;
  const maxGenericChars = 512;
  let match;

  while ((match = identRe.exec(cleanTsText)) !== null) {
    const helper = match[1];
    const callStart = match.index;
    let pos = callStart + helper.length;

    while (pos < cleanTsText.length && /\s/.test(cleanTsText[pos])) pos += 1;

    if (cleanTsText[pos] === '<') {
      const genericLimit = Math.min(cleanTsText.length, pos + maxGenericChars);
      let angleDepth = 1;
      let braceDepth = 0;
      let parenDepth = 0;
      pos += 1;
      let validGeneric = false;

      while (pos < genericLimit) {
        const ch = cleanTsText[pos];
        const next = cleanTsText[pos + 1] || '';
        // Skip arrow `=>` so `() => void` inside generics or `if (request < max) () => ('x')` never miscounts `>`
        if (ch === '=' && next === '>') {
          pos += 2;
          continue;
        }
        if (ch === '{') {
          braceDepth += 1;
        } else if (ch === '}') {
          if (braceDepth === 0) break;
          braceDepth -= 1;
        } else if (ch === '(') {
          parenDepth += 1;
        } else if (ch === ')') {
          if (parenDepth === 0) break;
          parenDepth -= 1;
        } else if (ch === ';' && braceDepth === 0) {
          break;
        } else if (ch === '<') {
          angleDepth += 1;
        } else if (ch === '>') {
          angleDepth -= 1;
          if (angleDepth === 0) {
            pos += 1;
            validGeneric = true;
            break;
          }
        }
        pos += 1;
      }

      if (!validGeneric) continue;
      while (pos < cleanTsText.length && /\s/.test(cleanTsText[pos])) pos += 1;
    }

    if (cleanTsText[pos] !== '(') continue;
    pos += 1;
    while (pos < cleanTsText.length && /\s/.test(cleanTsText[pos])) pos += 1;

    const quote = cleanTsText[pos];
    if (quote !== "'" && quote !== '"' && quote !== '`') continue;
    const argSlice = cleanTsText.slice(pos + 1, pos + 96);
    const closeQuoteIdx = argSlice.indexOf(quote);
    if (closeQuoteIdx <= 0) continue;
    const cmdCandidate = argSlice.slice(0, closeQuoteIdx);
    if (!/^[a-z][a-z0-9_]*$/.test(cmdCandidate)) continue;

    hits.push({
      helper,
      command: cmdCandidate,
      index: callStart,
    });
  }

  return hits;
}

/**
 * Scan Tauri IPC registrations in `src-tauri/src/lib.rs`, Rust handlers in
 * `src-tauri/src/commands/**`, and static TypeScript callers in `src/**`.
 *
 * @param {string} [repoRoot]
 */
export function scanIpcBridge(repoRoot = process.cwd()) {
  const libRsPath = path.join(repoRoot, 'src-tauri', 'src', 'lib.rs');
  if (!fs.existsSync(libRsPath)) {
    return {
      skipped: true,
      registered: [],
      rustDefinitions: new Map(),
      tsCallers: new Map(),
      duplicateRegistrations: [],
      missingRustDefinitions: [],
      unknownStaticInvokes: [],
    };
  }

  const libRsRaw = fs.readFileSync(libRsPath, 'utf8');
  const libRsText = stripCommentsPreservingNewlines(libRsRaw, 'rust');
  const marker = 'tauri::generate_handler![';
  const startIdx = libRsText.indexOf(marker);
  if (startIdx < 0) {
    throw new Error('Không tìm thấy khối tauri::generate_handler![ trong src-tauri/src/lib.rs');
  }
  const bodyStart = startIdx + marker.length;
  const closeIdx = findBalancedBracketEnd(libRsText, bodyStart);
  if (closeIdx < 0) {
    throw new Error('Khối tauri::generate_handler![ trong src-tauri/src/lib.rs chưa được đóng');
  }

  const bodySlice = libRsText.slice(bodyStart, closeIdx);
  const registered = [];
  const seenReg = new Set();
  const duplicateRegistrations = [];

  let itemStart = 0;
  let attrDepth = 0;
  for (let idx = 0; idx <= bodySlice.length; idx += 1) {
    const ch = idx < bodySlice.length ? bodySlice[idx] : ',';
    if (ch === '[') attrDepth += 1;
    else if (ch === ']' && attrDepth > 0) attrDepth -= 1;
    if (ch !== ',' || attrDepth > 0) continue;

    const rawEntry = bodySlice.slice(itemStart, idx);
    const firstNonWs = rawEntry.search(/\S/);
    const entryOffset = bodyStart + itemStart + (firstNonWs >= 0 ? firstNonWs : 0);
    itemStart = idx + 1;

    // Strip any leading `#[cfg(...)]` attributes on individual handler entries
    const withoutAttrs = rawEntry.replace(/^(?:\s*#\[[^\]]*\]\s*)+/, '').trim();
    if (!withoutAttrs) continue;
    const segments = withoutAttrs.split('::').map((s) => s.trim()).filter(Boolean);
    if (
      segments.length === 0 ||
      !segments.every((seg) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(seg))
    ) {
      continue;
    }
    const name = segments[segments.length - 1];
    if (seenReg.has(name)) {
      duplicateRegistrations.push(name);
    }
    seenReg.add(name);
    registered.push({
      name,
      rustPath: segments.join('::'),
      libFile: 'src-tauri/src/lib.rs',
      libLine: lineNumberAt(libRsText, entryOffset),
    });
  }

  // 2. Scan `src-tauri/src/commands/**/*.rs` for `#[tauri::command]` fns and `command!(name);` macros.
  const commandsDir = path.join(repoRoot, 'src-tauri', 'src', 'commands');
  const rustDefinitions = new Map();
  for (const fullFile of walkFiles(commandsDir, ['.rs'])) {
    const relFile = toPosixRel(repoRoot, fullFile);
    const rawText = fs.readFileSync(fullFile, 'utf8');
    const text = stripCommentsPreservingNewlines(rawText, 'rust');
    const lines = text.split(/\r?\n/);

    // Collect crate delegations referenced in this command module (`ash_core::...`, `ash_sync::...`, etc.)
    const crateRefs = new Set();
    const crateRe = /\b(ash_core|ash_storage|ash_sync|ash_android_bridge)(?:::[A-Za-z0-9_]+)+/g;
    let cm;
    while ((cm = crateRe.exec(text)) !== null) {
      crateRefs.add(cm[0]);
    }

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*#\[tauri::command\b/.test(line)) {
        for (let j = i; j < Math.min(i + 12, lines.length); j += 1) {
          const fnMatch = lines[j].match(/\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
          if (fnMatch) {
            rustDefinitions.set(fnMatch[1], {
              name: fnMatch[1],
              file: relFile,
              line: j + 1,
              kind: 'fn',
              crateRefs: [...crateRefs],
            });
            break;
          }
        }
      }
      const macroMatch = line.match(/^\s*command!\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\)\s*;/);
      if (macroMatch) {
        rustDefinitions.set(macroMatch[1], {
          name: macroMatch[1],
          file: relFile,
          line: i + 1,
          kind: 'macro',
          crateRefs: [...crateRefs],
        });
      }
    }
  }

  const missingRustDefinitions = registered
    .filter((item) => !rustDefinitions.has(item.name))
    .map((item) => item.name);

  // 3. Scan non-test TypeScript files under `src/` for static `invoke(...)` and `request(...)` calls.
  const srcDir = path.join(repoRoot, 'src');
  const tsCallers = new Map();
  const unknownStaticInvokes = [];

  for (const fullFile of walkFiles(srcDir, ['.ts', '.tsx'])) {
    const relFile = toPosixRel(repoRoot, fullFile);
    if (/\.test\.tsx?$/.test(relFile)) continue;
    const rawText = fs.readFileSync(fullFile, 'utf8');
    const cleanText = stripCommentsPreservingNewlines(rawText, 'ts');
    const recordedAt = new Set();

    for (const hit of scanTsStaticIpcCalls(cleanText)) {
      if (hit.command.startsWith('plugin:')) continue;
      const line = lineNumberAt(cleanText, hit.index);
      if (!seenReg.has(hit.command)) {
        unknownStaticInvokes.push({
          command: hit.command,
          file: relFile,
          line,
          helper: hit.helper,
        });
        continue;
      }
      if (!tsCallers.has(hit.command)) {
        tsCallers.set(hit.command, []);
      }
      recordedAt.add(`${hit.command}:${line}`);
      tsCallers.get(hit.command).push({ file: relFile, line, helper: hit.helper });
    }

    // Also link indirect/wrapper or ternary references to known registered IPC commands
    // in uncommented code (e.g., `action('resource_pin', ...)`).
    const litRe = /(['"`])([a-z][a-z0-9_]{3,})\1/g;
    let match;
    while ((match = litRe.exec(cleanText)) !== null) {
      const cmdName = match[2];
      if (!seenReg.has(cmdName)) continue;
      const line = lineNumberAt(cleanText, match.index);
      const key = `${cmdName}:${line}`;
      if (recordedAt.has(key)) continue;
      recordedAt.add(key);
      if (!tsCallers.has(cmdName)) {
        tsCallers.set(cmdName, []);
      }
      tsCallers.get(cmdName).push({ file: relFile, line, helper: 'indirect' });
    }
  }

  return {
    skipped: false,
    registered,
    rustDefinitions,
    tsCallers,
    duplicateRegistrations,
    missingRustDefinitions,
    unknownStaticInvokes,
  };
}

/**
 * Verify static Tauri IPC integrity between `src/` and `src-tauri/`.
 *
 * @param {string} [repoRoot]
 */
export function verifyIpcIntegrity(repoRoot = process.cwd()) {
  const scan = scanIpcBridge(repoRoot);
  if (scan.skipped) {
    return {
      skipped: true,
      ok: true,
      registeredCount: 0,
      tsCoveredCount: 0,
      duplicateRegistrations: [],
      missingRustDefinitions: [],
      unknownStaticInvokes: [],
    };
  }
  const ok =
    scan.registered.length > 0 &&
    scan.duplicateRegistrations.length === 0 &&
    scan.missingRustDefinitions.length === 0 &&
    scan.unknownStaticInvokes.length === 0;
  return {
    skipped: false,
    ok,
    registeredCount: scan.registered.length,
    tsCoveredCount: scan.tsCallers.size,
    duplicateRegistrations: scan.duplicateRegistrations,
    missingRustDefinitions: scan.missingRustDefinitions,
    unknownStaticInvokes: scan.unknownStaticInvokes,
  };
}

/**
 * Scan SQLite table definitions (`Schema v1`, `resources/schema.sql`, `pdf_search_cache.sqlite`)
 * and map Rust modules across `crates/` and `src-tauri/` that query them.
 *
 * @param {string} [repoRoot]
 */
export function scanSqliteTables(repoRoot = process.cwd()) {
  const coreDir = path.join(repoRoot, 'crates', 'ash-core');
  const tables = new Map();

  for (const fullFile of walkFiles(coreDir, ['.rs', '.sql'])) {
    const relFile = toPosixRel(repoRoot, fullFile);
    if (relFile.includes('/tests/')) continue;
    const rawText = fs.readFileSync(fullFile, 'utf8');
    const cleanText = stripCommentsPreservingNewlines(
      rawText,
      relFile.endsWith('.sql') ? 'sql' : 'rust',
    );
    const lines = cleanText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(
        /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z][a-z0-9_]*)/i,
      );
      if (m) {
        const tableName = m[1].toLowerCase();
        if (!tables.has(tableName)) {
          tables.set(tableName, {
            name: tableName,
            file: relFile,
            line: i + 1,
            queriedBy: [],
          });
        }
      }
    }
  }

  if (tables.size === 0) return [];

  const tableNames = [...tables.keys()];
  const queryPattern = new RegExp(
    `\\b(?:FROM|INTO|UPDATE|JOIN|TABLE)\\s+(${tableNames.join('|')})\\b`,
    'gi',
  );

  for (const rootSub of ['crates', 'src-tauri/src']) {
    const absSub = path.join(repoRoot, rootSub);
    for (const fullFile of walkFiles(absSub, ['.rs'])) {
      const relFile = toPosixRel(repoRoot, fullFile);
      if (relFile.includes('/tests/')) continue;
      const rawText = fs.readFileSync(fullFile, 'utf8');
      const text = stripCommentsPreservingNewlines(rawText, 'rust');
      let m;
      const seenInFile = new Set();
      while ((m = queryPattern.exec(text)) !== null) {
        const tbl = m[1].toLowerCase();
        const entry = tables.get(tbl);
        const hitLine = lineNumberAt(text, m.index);
        if (!entry || (entry.file === relFile && entry.line === hitLine) || seenInFile.has(tbl)) {
          continue;
        }
        seenInFile.add(tbl);
        entry.queriedBy.push({
          file: relFile,
          line: hitLine,
        });
      }
    }
  }

  return [...tables.values()];
}

/**
 * Scan Markdown documentation (`AGENTS.md`, `README.md`, `docs/`) for verified
 * relative links to repository code/docs files (strictly bounded inside `repoRoot`).
 *
 * @param {string} [repoRoot]
 */
export function scanMarkdownCodeLinks(repoRoot = process.cwd()) {
  const resolvedRoot = path.resolve(repoRoot);
  let realRoot = resolvedRoot;
  try {
    realRoot = fs.realpathSync(resolvedRoot);
  } catch {
    // Keep resolvedRoot if realpath is unavailable
  }

  const isStrictlyInsideRoot = (candidate, baseRoot) => {
    const rel = path.relative(baseRoot, candidate);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  };

  const docFiles = [];
  for (const top of ['AGENTS.md', 'README.md']) {
    const full = path.join(resolvedRoot, top);
    if (fs.existsSync(full)) docFiles.push(full);
  }
  const docsDir = path.join(resolvedRoot, 'docs');
  for (const full of walkFiles(docsDir, ['.md'])) {
    const rel = toPosixRel(resolvedRoot, full);
    if (rel.startsWith('docs/design/ui-v2.1/codex/')) continue;
    docFiles.push(full);
  }

  const links = [];
  const mdLinkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;

  for (const docFull of docFiles) {
    const docRel = toPosixRel(resolvedRoot, docFull);
    const text = fs.readFileSync(docFull, 'utf8');
    let m;
    while ((m = mdLinkRe.exec(text)) !== null) {
      const rawTarget = m[2];
      if (
        rawTarget.startsWith('http://') ||
        rawTarget.startsWith('https://') ||
        rawTarget.startsWith('mailto:') ||
        rawTarget.startsWith('#')
      ) {
        continue;
      }
      const [pathPart, anchor = ''] = rawTarget.split('#', 2);
      if (!pathPart) continue;
      const resolved = path.resolve(path.dirname(docFull), pathPart);
      if (!isStrictlyInsideRoot(resolved, resolvedRoot)) {
        continue;
      }
      if (!fs.existsSync(resolved)) {
        continue;
      }
      let realTarget = resolved;
      try {
        realTarget = fs.realpathSync(resolved);
      } catch {
        continue;
      }
      if (!isStrictlyInsideRoot(realTarget, realRoot)) {
        continue;
      }
      if (fs.statSync(realTarget).isDirectory()) {
        continue;
      }
      const targetRel = toPosixRel(realRoot, realTarget);
      if (
        targetRel.startsWith('artifacts/') ||
        isForbiddenTrackedPath(targetRel) !== null
      ) {
        continue;
      }
      links.push({
        docFile: docRel,
        line: lineNumberAt(text, m.index),
        targetFile: targetRel,
        anchor,
      });
    }
  }

  return links;
}
