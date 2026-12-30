import fs from 'node:fs';
import path from 'node:path';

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

  const libRsText = fs.readFileSync(libRsPath, 'utf8');
  const marker = 'tauri::generate_handler![';
  const startIdx = libRsText.indexOf(marker);
  if (startIdx < 0) {
    throw new Error('Không tìm thấy khối tauri::generate_handler![ trong src-tauri/src/lib.rs');
  }
  const bodyStart = startIdx + marker.length;
  const closeIdx = libRsText.indexOf(']', bodyStart);
  if (closeIdx < 0) {
    throw new Error('Khối tauri::generate_handler![ trong src-tauri/src/lib.rs chưa được đóng');
  }

  const baseLine = lineNumberAt(libRsText, bodyStart);
  const bodyLines = libRsText.slice(bodyStart, closeIdx).split(/\r?\n/);
  const registered = [];
  const seenReg = new Set();
  const duplicateRegistrations = [];

  for (let idx = 0; idx < bodyLines.length; idx += 1) {
    const cleaned = bodyLines[idx].replace(/\/\/.*$/, '').trim().replace(/,$/, '').trim();
    if (!cleaned) continue;
    const segments = cleaned.split('::').map((s) => s.trim()).filter(Boolean);
    const name = segments[segments.length - 1];
    if (!name) continue;
    if (seenReg.has(name)) {
      duplicateRegistrations.push(name);
    }
    seenReg.add(name);
    registered.push({
      name,
      rustPath: cleaned,
      libFile: 'src-tauri/src/lib.rs',
      libLine: baseLine + idx,
    });
  }

  // 2. Scan `src-tauri/src/commands/**/*.rs` for `#[tauri::command]` fns and `command!(name);` macros.
  const commandsDir = path.join(repoRoot, 'src-tauri', 'src', 'commands');
  const rustDefinitions = new Map();
  for (const fullFile of walkFiles(commandsDir, ['.rs'])) {
    const relFile = toPosixRel(repoRoot, fullFile);
    const text = fs.readFileSync(fullFile, 'utf8');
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
        for (let j = i; j < Math.min(i + 10, lines.length); j += 1) {
          const fnMatch = lines[j].match(/\bfn\s+([A-Za-z0-9_]+)\b/);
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
      const macroMatch = line.match(/^\s*command!\s*\(\s*([A-Za-z0-9_]+)\s*\)\s*;/);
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
  const invokeRe =
    /\b(invoke|request)\s*(?:<[\s\S]*?>)?\s*\(\s*(['"`])([a-z][a-z0-9_]*)\2/g;

  for (const fullFile of walkFiles(srcDir, ['.ts', '.tsx'])) {
    const relFile = toPosixRel(repoRoot, fullFile);
    if (/\.test\.tsx?$/.test(relFile)) continue;
    const text = fs.readFileSync(fullFile, 'utf8');
    const recordedAt = new Set();
    let match;
    while ((match = invokeRe.exec(text)) !== null) {
      const helper = match[1];
      const cmdName = match[3];
      if (cmdName.startsWith('plugin:')) continue;
      const line = lineNumberAt(text, match.index);
      if (!seenReg.has(cmdName)) {
        unknownStaticInvokes.push({ command: cmdName, file: relFile, line, helper });
        continue;
      }
      if (!tsCallers.has(cmdName)) {
        tsCallers.set(cmdName, []);
      }
      recordedAt.add(`${cmdName}:${line}`);
      tsCallers.get(cmdName).push({ file: relFile, line, helper });
    }

    // Also link indirect/wrapper or ternary references to known registered IPC commands
    // (e.g., `action('resource_pin', ...)` or `validate ? 'resource_validate' : 'resource_save'`).
    const litRe = /(['"`])([a-z][a-z0-9_]{3,})\1/g;
    while ((match = litRe.exec(text)) !== null) {
      const cmdName = match[2];
      if (!seenReg.has(cmdName)) continue;
      const line = lineNumberAt(text, match.index);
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
    const lines = fs.readFileSync(fullFile, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(
        /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z][a-z0-9_]*)/i,
      );
      if (m) {
        const tableName = m[1];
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
      const text = fs.readFileSync(fullFile, 'utf8');
      let m;
      const seenInFile = new Set();
      while ((m = queryPattern.exec(text)) !== null) {
        const tbl = m[1].toLowerCase();
        const entry = tables.get(tbl);
        if (!entry || entry.file === relFile || seenInFile.has(tbl)) continue;
        seenInFile.add(tbl);
        entry.queriedBy.push({
          file: relFile,
          line: lineNumberAt(text, m.index),
        });
      }
    }
  }

  return [...tables.values()];
}

/**
 * Scan Markdown documentation (`AGENTS.md`, `README.md`, `docs/`) for verified
 * relative links to repository code/docs files.
 *
 * @param {string} [repoRoot]
 */
export function scanMarkdownCodeLinks(repoRoot = process.cwd()) {
  const docFiles = [];
  for (const top of ['AGENTS.md', 'README.md']) {
    const full = path.join(repoRoot, top);
    if (fs.existsSync(full)) docFiles.push(full);
  }
  const docsDir = path.join(repoRoot, 'docs');
  for (const full of walkFiles(docsDir, ['.md'])) {
    const rel = toPosixRel(repoRoot, full);
    if (rel.startsWith('docs/design/ui-v2.1/codex/')) continue;
    docFiles.push(full);
  }

  const links = [];
  const mdLinkRe = /\[([^\]]+)\]\(([^)\s]+)\)/g;

  for (const docFull of docFiles) {
    const docRel = toPosixRel(repoRoot, docFull);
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
      if (!resolved.toLowerCase().startsWith(path.resolve(repoRoot).toLowerCase())) {
        continue;
      }
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        continue;
      }
      const targetRel = toPosixRel(repoRoot, resolved);
      if (
        targetRel.startsWith('data/') ||
        targetRel.startsWith('artifacts/') ||
        targetRel.startsWith('.env')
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
