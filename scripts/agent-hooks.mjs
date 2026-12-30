import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isForbiddenTrackedPath } from './check-tracked-secrets.mjs';

const PATH_ARGUMENT_KEYS = new Set([
  'path',
  'targetfile',
  'absolutepath',
  'filepath',
  'directorypath',
  'searchpath',
  'targetdirectory',
  'searchdirectory',
  'file',
  'sourcepath',
  'destinationpath',
  'cwd',
  'scriptpath',
]);

const COMMAND_ARGUMENT_KEYS = new Set(['commandline', 'command', 'cmd', 'verify']);

const MCP_CODE_ARGUMENT_KEYS = new Set(['code', 'script']);

const RTK_VALUE_FLAGS = new Set(['-c', '--config', '--max-lines', '--max-width', '--format']);

const ENV_VALUE_FLAGS = new Set([
  '-u',
  '--unset',
  '-C',
  '--chdir',
  '-S',
  '--split-string',
  '-P',
  '--altpath',
]);

const SECRET_COMMAND_TOKEN_RE =
  /(?:^|[\s"'`=:(<,/\\])(?:\.env(?:\.(?!example(?=$|[\s"'`),;|&<>]))[A-Za-z0-9_.-]+)?|keystore\.properties|[^"'`\s;|&<>]+\.(?:jks|keystore)|data[\\/]+secrets(?:[\\/][^\s"'`),;|&<>]*)?)(?=$|[\s"'`),;|&<>])/i;

const MCP_FORBIDDEN_DATA_CODE_RE =
  /['"`](?:(?:\.\.?[\\/])+|\.[\\/]|[\\/])data(?:[\\/][^'"`]*)?['"`]|['"`]data[\\/][^'"`]*['"`]|\b(?:listdir|scandir|walk|chdir|Path|open|readdir|readdirSync|readFile|readFileSync|stat|statSync|lstat|lstatSync|exists|existsSync|opendir|opendirSync|rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|copyFile|copyFileSync|rename|renameSync|join|resolve)\s*\([^)\r\n]*['"`](?:\.[\\/])?data['"`]|[A-Za-z0-9_.-]+\.sqlite(?:-(?:wal|shm|journal))?\b/i;

const MCP_SHELL_LANGUAGES = new Set([
  '',
  'sh',
  'bash',
  'zsh',
  'shell',
  'powershell',
  'pwsh',
  'ps1',
  'cmd',
  'bat',
  'fish',
]);

const DESTRUCTIVE_FILE_VERBS = new Set([
  'remove-item',
  'ri',
  'del',
  'erase',
  'rd',
  'rmdir',
  'rm',
  'clear-content',
  'clc',
  'move-item',
  'mi',
  'mv',
  'rename-item',
  'rni',
]);

const DIR_CREATE_VERBS = new Set([
  'mkdir',
  'md',
  'new-item',
  'ni',
  'set-content',
  'sc',
  'add-content',
  'ac',
  'out-file',
  'touch',
  'tee',
]);

const COPY_DEST_VERBS = new Set([
  'copy-item',
  'cpi',
  'cp',
  'copy',
  'robocopy',
  'xcopy',
  'move-item',
  'mi',
  'mv',
]);

const DIR_CREATE_NON_PATH_VALUE_FLAGS = new Set([
  '-itemtype',
  '-type',
  '-value',
  '-encoding',
  '-width',
  '-mode',
  '-m',
  '-credential',
]);

const COPY_NON_PATH_VALUE_FLAGS = new Set([
  '-filter',
  '-include',
  '-exclude',
  '-credential',
  '-r',
  '-w',
  '-mt',
]);

const WRITE_TOOL_NAME_RE =
  /(?:write_file|write_to_file|edit_file|replace_file|apply_patch|apply_edits)/i;

const DRIVE_ROOT_SPRAWL_RE = /^[A-Za-z]:\/(?:ash[-_]|anesthesia[-_])/i;

const SIBLING_SPRAWL_NAME_RE =
  /^(?:ash-wt(?:$|[-_])|ash-qa(?:$|[-_])|ash-test(?:$|[-_])|ash-technical-audit$|ash-usability(?:$|[-_]))/i;

const DATA_READ_VERBS = new Set([
  'get-content',
  'gc',
  'cat',
  'type',
  'more',
  'less',
  'head',
  'tail',
  'get-childitem',
  'gci',
  'dir',
  'ls',
  'sqlite3',
  'read',
  'smart',
  'tree',
  'diff',
  'find',
  'copy-item',
  'cpi',
  'cp',
  'copy',
]);

const DATA_READ_NON_PATH_VALUE_FLAGS = new Set([
  '-totalcount',
  '-head',
  '-tail',
  '-last',
  '-first',
  '-encoding',
  '-filter',
  '-include',
  '-exclude',
  '-depth',
  '-n',
  '-c',
  '--lines',
  '--bytes',
  '--max-depth',
  '-name',
  '-iname',
]);

const SEARCH_PATTERN_VERBS = new Set([
  'rg',
  'grep',
  'egrep',
  'fgrep',
  'findstr',
  'select-string',
  'sls',
]);

const SEARCH_NON_PATH_VALUE_FLAGS = new Set([
  '-g',
  '--glob',
  '--iglob',
  '-t',
  '--type',
  '-T',
  '--type-not',
  '-A',
  '-B',
  '-C',
  '--context',
  '-m',
  '--max-count',
  '--max-depth',
  '--max-filesize',
  '--threads',
  '-j',
  '--color',
  '--colors',
  '--encoding',
  '--dfa-size-limit',
  '--regex-size-limit',
  '--replace',
  '-r',
  '-d',
  '-include',
  '-exclude',
  '-context',
  '-culture',
]);

function normalizeArgKey(key) {
  return String(key).toLowerCase().replace(/[_-]/g, '');
}

const ISSUE_BRANCH_RE = /^(?:feat|fix|chore|docs|ci|refactor|test|hotfix)\/(\d+)(?:-|$)/i;

function normalizeSlashes(rawPath) {
  let cleaned = String(rawPath).trim().replace(/^['"]|['"]$/g, '');
  if (/^file:\/\/\/[A-Za-z]:/i.test(cleaned)) {
    cleaned = cleaned.slice('file:///'.length);
  } else if (/^file:\/\/\//i.test(cleaned)) {
    // Preserve leading `/` for POSIX file:///home/... URIs.
    cleaned = cleaned.slice('file://'.length);
  } else if (/^file:\/\//i.test(cleaned)) {
    cleaned = cleaned.slice('file://'.length);
  }
  return cleaned.replace(/\\/g, '/');
}

function isWindowsStylePath(normPath) {
  return process.platform === 'win32' || /^[A-Za-z]:(?:\/|$)/.test(normPath);
}

function isAbsoluteNormPath(normPath) {
  return normPath.startsWith('/') || /^[A-Za-z]:\//.test(normPath);
}

function normalizePosixOrWinDrive(normPath) {
  const driveMatch = normPath.match(/^([A-Za-z]:)(\/.*)?$/);
  if (driveMatch) {
    const drive = driveMatch[1];
    const rest = driveMatch[2] || '/';
    const collapsed = path.posix.normalize(rest);
    if (collapsed === '/') {
      return `${drive}/`;
    }
    return `${drive}${collapsed}`.replace(/\/+$/, '');
  }
  return path.posix.normalize(normPath);
}

/**
 * Normalize a candidate path against `repoRoot` (and optional subdirectory `baseCwd`),
 * collapsing `.` / `..` segments and preserving POSIX `/` on `file:///...` URIs so
 * `isForbiddenTrackedPath` matches traversal and relative subdirectory inputs cleanly.
 *
 * @param {string} rawPath
 * @param {string | undefined} repoRoot
 * @param {string | undefined} [baseCwd]
 * @returns {string}
 */
export function normalizeCandidatePath(rawPath, repoRoot, baseCwd) {
  const normRaw = normalizeSlashes(rawPath);
  if (!normRaw) {
    return '';
  }

  const normRoot = repoRoot
    ? normalizePosixOrWinDrive(normalizeSlashes(repoRoot)).replace(/\/+$/, '')
    : '';

  let effectiveBase = '';
  if (baseCwd) {
    const normBase = normalizeSlashes(baseCwd);
    if (isAbsoluteNormPath(normBase)) {
      effectiveBase = normalizePosixOrWinDrive(normBase).replace(/\/+$/, '');
    } else if (normRoot) {
      effectiveBase = normalizePosixOrWinDrive(`${normRoot}/${normBase}`).replace(/\/+$/, '');
    }
  } else if (normRoot) {
    effectiveBase = normRoot;
  }

  let resolved;
  if (isAbsoluteNormPath(normRaw)) {
    resolved = normalizePosixOrWinDrive(normRaw);
  } else if (effectiveBase) {
    resolved = normalizePosixOrWinDrive(`${effectiveBase}/${normRaw}`);
  } else {
    resolved = path.posix.normalize(normRaw);
  }
  resolved = resolved.replace(/\/+$/, '');

  if (normRoot) {
    const cmpInsensitive = isWindowsStylePath(resolved) || isWindowsStylePath(normRoot);
    const cmpPath = cmpInsensitive ? resolved.toLowerCase() : resolved;
    const cmpRoot = cmpInsensitive ? normRoot.toLowerCase() : normRoot;
    if (cmpPath === cmpRoot) {
      return '';
    }
    if (cmpPath.startsWith(`${cmpRoot}/`)) {
      return resolved.slice(normRoot.length + 1).replace(/^\.\//, '');
    }
  }

  return resolved.replace(/^\.\//, '');
}

function resolveAbsoluteNormalizedPath(rawPath, repoRoot, baseCwd) {
  const normRaw = normalizeSlashes(rawPath);
  if (!normRaw) {
    return '';
  }

  const normRoot = repoRoot
    ? normalizePosixOrWinDrive(normalizeSlashes(repoRoot)).replace(/\/+$/, '')
    : '';

  let effectiveBase = '';
  if (baseCwd) {
    const normBase = normalizeSlashes(baseCwd);
    if (isAbsoluteNormPath(normBase)) {
      effectiveBase = normalizePosixOrWinDrive(normBase).replace(/\/+$/, '');
    } else if (normRoot) {
      effectiveBase = normalizePosixOrWinDrive(`${normRoot}/${normBase}`).replace(/\/+$/, '');
    }
  } else if (normRoot) {
    effectiveBase = normRoot;
  }

  let resolved;
  if (isAbsoluteNormPath(normRaw)) {
    resolved = normalizePosixOrWinDrive(normRaw);
  } else if (effectiveBase) {
    resolved = normalizePosixOrWinDrive(`${effectiveBase}/${normRaw}`);
  } else {
    resolved = path.posix.normalize(normRaw);
  }
  return resolved.replace(/\/+$/, '');
}

function getWorkspaceParentAndWorktreeRoot(repoRoot) {
  const normRoot = repoRoot
    ? normalizePosixOrWinDrive(normalizeSlashes(repoRoot)).replace(/\/+$/, '')
    : '';
  if (!normRoot) {
    return { parentDir: '', allowedWorktreeRoot: '' };
  }
  const immediateParent = path.posix.dirname(normRoot).replace(/\/+$/, '');
  if (path.posix.basename(immediateParent).toLowerCase() === '_ash-worktrees') {
    return {
      parentDir: path.posix.dirname(immediateParent).replace(/\/+$/, ''),
      allowedWorktreeRoot: immediateParent,
    };
  }
  return {
    parentDir: immediateParent,
    allowedWorktreeRoot: `${immediateParent}/_ash-worktrees`,
  };
}

function checkDisallowedSprawlPath(rawPath, context = {}) {
  if (!rawPath) return null;
  const absTarget = resolveAbsoluteNormalizedPath(rawPath, context.workspaceRoot, context.baseCwd);
  if (!absTarget) return null;

  if (DRIVE_ROOT_SPRAWL_RE.test(absTarget)) {
    return {
      decision: 'deny',
      reason: `Chặn tạo thư mục thử nghiệm/QA ở gốc ổ đĩa ('${rawPath}'). Hãy đặt sandbox tạm trong 'artifacts/work/' hoặc '../_ash-worktrees/_sandbox/' (AGENTS.md / git-github-workflow.md).`,
    };
  }

  const { parentDir } = getWorkspaceParentAndWorktreeRoot(context.workspaceRoot || context.baseCwd);
  if (parentDir && parentDir !== '/' && !/^[A-Za-z]:$/.test(parentDir)) {
    const cmpInsensitive = isWindowsStylePath(absTarget) || isWindowsStylePath(parentDir);
    const cmpAbs = cmpInsensitive ? absTarget.toLowerCase() : absTarget;
    const cmpParent = cmpInsensitive ? parentDir.toLowerCase() : parentDir;
    if (cmpAbs.startsWith(`${cmpParent}/`)) {
      const topSegment = absTarget.slice(parentDir.length + 1).split('/')[0];
      if (SIBLING_SPRAWL_NAME_RE.test(topSegment)) {
        return {
          decision: 'deny',
          reason: `Chặn tạo thư mục ngang hàng kho chính ('${rawPath}'). Mọi worktree và sandbox tạm ngoài kho bắt buộc đặt trong '../_ash-worktrees/' (AGENTS.md / git-github-workflow.md).`,
        };
      }
    }
  }

  return null;
}

function checkDisallowedWorktreeAdd(args, context = {}) {
  const subIdx = args.findIndex((a) => !a.startsWith('-'));
  if (subIdx < 0 || args[subIdx].toLowerCase() !== 'add') {
    return null;
  }

  const valueFlags = new Set(['-b', '-B', '--reason']);
  let targetPath = '';
  let afterDoubleDash = false;
  for (let i = subIdx + 1; i < args.length; i += 1) {
    const tok = args[i];
    if (!afterDoubleDash && tok === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith('-')) {
      if (valueFlags.has(tok)) {
        i += 1;
      }
      continue;
    }
    targetPath = tok;
    break;
  }

  if (!targetPath) return null;

  const effectiveBase = context.gitCwd || context.baseCwd || context.repoRoot;
  let effectiveRoot = context.workspaceRoot || context.repoRoot || context.gitCwd;
  if (context.gitCwd && effectiveRoot) {
    const cmpInsensitive = isWindowsStylePath(context.gitCwd) || isWindowsStylePath(effectiveRoot);
    const cmpGit = cmpInsensitive ? context.gitCwd.toLowerCase() : context.gitCwd;
    const cmpRoot = cmpInsensitive ? effectiveRoot.toLowerCase() : effectiveRoot;
    if (cmpGit !== cmpRoot && !cmpGit.startsWith(`${cmpRoot}/`)) {
      effectiveRoot = context.gitCwd;
    }
  }
  const absTarget = resolveAbsoluteNormalizedPath(targetPath, effectiveRoot, effectiveBase);
  const { allowedWorktreeRoot } = getWorkspaceParentAndWorktreeRoot(effectiveRoot);
  if (!absTarget || !allowedWorktreeRoot) {
    return null;
  }

  const cmpInsensitive = isWindowsStylePath(absTarget) || isWindowsStylePath(allowedWorktreeRoot);
  const cmpAbs = cmpInsensitive ? absTarget.toLowerCase() : absTarget;
  const cmpAllowed = cmpInsensitive ? allowedWorktreeRoot.toLowerCase() : allowedWorktreeRoot;
  const isInsideAllowed = cmpAbs.startsWith(`${cmpAllowed}/`) && cmpAbs.length > cmpAllowed.length + 1;

  if (!isInsideAllowed) {
    return {
      decision: 'deny',
      reason: `Chặn git worktree add ra ngoài thư mục chuẩn '_ash-worktrees/' ('${targetPath}'). Hãy đặt worktree tại '../_ash-worktrees/wt-<issue>-<slug>' (AGENTS.md / git-github-workflow.md).`,
    };
  }

  return null;
}

function evaluateDirCreateSprawlPaths(args, context) {
  let explicitPath = '';
  let explicitName = '';
  const candidates = [];
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (!afterDoubleDash && tok === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith('-')) {
      const lower = tok.toLowerCase();
      const inlinePath = tok.match(/^--?(?:path|literalpath|filepath)[:=](.+)$/i);
      if (inlinePath) {
        explicitPath = inlinePath[1];
        candidates.push(inlinePath[1]);
        continue;
      }
      const inlineName = tok.match(/^--?name[:=](.+)$/i);
      if (inlineName) {
        explicitName = inlineName[1];
        continue;
      }
      if (lower === '-path' || lower === '-literalpath' || lower === '-filepath') {
        if (args[i + 1]) {
          explicitPath = args[i + 1];
          candidates.push(args[i + 1]);
        }
        i += 1;
        continue;
      }
      if (lower === '-name') {
        if (args[i + 1]) {
          explicitName = args[i + 1];
        }
        i += 1;
        continue;
      }
      if (DIR_CREATE_NON_PATH_VALUE_FLAGS.has(lower)) {
        i += 1;
        continue;
      }
      continue;
    }
    candidates.push(tok);
  }

  if (explicitPath && explicitName) {
    candidates.push(`${explicitPath}/${explicitName}`);
  } else if (explicitName) {
    candidates.push(explicitName);
  }

  for (const cand of candidates) {
    const verdict = checkDisallowedSprawlPath(cand, context);
    if (verdict) return verdict;
  }
  return null;
}

function evaluateCopyDestSprawlPaths(args, context, cmd = '') {
  const explicitDests = [];
  const positionals = [];
  let hasExplicitSource = false;
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (!afterDoubleDash && tok === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith('-')) {
      const lower = tok.toLowerCase();
      const inlineDest = tok.match(/^--?(?:destination|destinationpath)[:=](.+)$/i);
      if (inlineDest) {
        explicitDests.push(inlineDest[1]);
        continue;
      }
      if (/^--?(?:path|literalpath)[:=].+$/i.test(tok)) {
        hasExplicitSource = true;
        continue;
      }
      if (lower === '-destination' || lower === '-destinationpath' || lower === '-t' || lower === '--target-directory') {
        if (args[i + 1]) explicitDests.push(args[i + 1]);
        i += 1;
        continue;
      }
      if (lower === '-path' || lower === '-literalpath') {
        hasExplicitSource = true;
        i += 1;
        continue;
      }
      if (COPY_NON_PATH_VALUE_FLAGS.has(lower)) {
        i += 1;
        continue;
      }
      continue;
    }
    if (/^\/[A-Za-z0-9:+-]+$/.test(tok)) {
      continue;
    }
    positionals.push(tok);
  }

  let dests = [];
  if (explicitDests.length > 0) {
    dests = explicitDests;
  } else if (cmd === 'robocopy' && positionals.length >= 2) {
    dests = [positionals[1]];
  } else if (hasExplicitSource && positionals.length >= 1) {
    dests = [positionals[0]];
  } else if (positionals.length >= 2) {
    dests = [positionals[positionals.length - 1]];
  }

  for (const dest of dests) {
    const verdict = checkDisallowedSprawlPath(dest, context);
    if (verdict) return verdict;
  }
  return null;
}

function stripSymbolSuffix(raw) {
  const trimmed = raw.trim();
  const idx = trimmed.indexOf('::');
  return idx >= 0 ? trimmed.slice(0, idx).trim() : trimmed;
}

function stripLineRangeSuffix(raw) {
  return raw.trim().replace(/:\d[\d,-]*$/, '');
}

function tryParseJson(val) {
  if (typeof val !== 'string') {
    return null;
  }
  try {
    const parsed = JSON.parse(val);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function extractApplyPatchPaths(rawPatch) {
  if (typeof rawPatch !== 'string' || !rawPatch) {
    return [];
  }
  const found = [];
  const headerRe = /^[ \t]*\*\*\*\s+(?:(?:Add|Update|Delete)\s+File|Move to):\s*(.+?)\s*$/gm;
  let match;
  while ((match = headerRe.exec(rawPatch)) !== null) {
    if (match[1]) {
      found.push(match[1].trim());
    }
  }
  return found;
}

function extractCandidateGlobs(args, toolName = '') {
  const globs = [];
  const seen = new Set();
  const pushGlob = (val) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      globs.push(trimmed);
    }
  };

  const lowerTool = String(toolName).toLowerCase();
  if (lowerTool === 'find_by_name' || lowerTool === 'glob') {
    if (args && typeof args === 'object' && !Array.isArray(args)) {
      for (const [k, v] of Object.entries(args)) {
        if (normalizeArgKey(k) === 'pattern') pushGlob(v);
      }
    }
  }

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const nodeType = typeof node.type === 'string' ? node.type.trim().toLowerCase() : '';
    for (const [key, val] of Object.entries(node)) {
      const lower = normalizeArgKey(key);
      if (lower === 'glob' && typeof val === 'string') {
        pushGlob(val);
        continue;
      }
      if (lower === 'pattern' && nodeType === 'glob' && typeof val === 'string') {
        pushGlob(val);
        continue;
      }
      if (lower === 'queries' || lower === 'arguments') {
        if (typeof val === 'string') {
          const parsed = tryParseJson(val);
          if (parsed) visit(parsed);
        } else if (typeof val === 'object' && val !== null) {
          visit(val);
        }
      }
    }
  };

  visit(args);
  return globs;
}

function checkForbiddenGlobPattern(rawGlob, repoRoot, baseCwd) {
  const norm = normalizeSlashes(rawGlob);
  if (!norm) return null;

  const directNorm = normalizeCandidatePath(norm, repoRoot, baseCwd);
  const directReason = isForbiddenTrackedPath(directNorm);
  if (directReason !== null) {
    return { path: directNorm || rawGlob, reason: directReason };
  }

  const stripped = norm.replace(/^(?:\*\*\/|\*\/|\.\/)+/, '');
  const strippedReason = isForbiddenTrackedPath(stripped);
  if (strippedReason !== null) {
    return { path: stripped, reason: strippedReason };
  }
  if (/^data(?:\/|\*|$)/i.test(stripped) || /(?:^|\/)data(?:\/|\*|$)/i.test(norm)) {
    // Only flag repo-root `data` globs (when baseCwd resolves inside repo root or glob uses `**/data`).
    const baseRel = normalizeCandidatePath(baseCwd || '', repoRoot);
    if (!baseRel || /^\*\*\//.test(norm) || /^data(?:\/|\*|$)/i.test(norm)) {
      return { path: rawGlob, reason: 'production-data-dir' };
    }
  }
  if (/\.sqlite(?:\*|$|-(?:wal|shm|journal))/i.test(stripped)) {
    return { path: rawGlob, reason: 'sqlite-database-file' };
  }
  return null;
}

/**
 * Recursively collect candidate filesystem path strings from structured tool args
 * (including JSON-string `Arguments`/`edits` in lazy MCP mode and Codex `apply_patch`
 * file headers while ignoring prose fields).
 *
 * @param {unknown} args
 * @param {string} [toolName]
 * @returns {string[]}
 */
export function extractCandidatePaths(args, toolName = '') {
  const paths = [];
  const seen = new Set();

  const pushPath = (val) => {
    if (typeof val !== 'string') {
      return;
    }
    const trimmed = val.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      paths.push(trimmed);
    }
  };

  if (String(toolName).toLowerCase() === 'apply_patch') {
    if (typeof args === 'string') {
      for (const p of extractApplyPatchPaths(args)) pushPath(p);
      return paths;
    }
    if (args && typeof args === 'object' && !Array.isArray(args)) {
      for (const key of ['patch', 'input', 'diff', 'raw']) {
        if (typeof args[key] === 'string') {
          for (const p of extractApplyPatchPaths(args[key])) pushPath(p);
        }
      }
    }
  }

  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }

    for (const [key, val] of Object.entries(node)) {
      const lower = normalizeArgKey(key);
      if (PATH_ARGUMENT_KEYS.has(lower)) {
        pushPath(val);
        continue;
      }
      if (lower === 'paths' && Array.isArray(val)) {
        for (const item of val) pushPath(item);
        continue;
      }
      if (lower === 'outlines' && Array.isArray(val)) {
        for (const item of val) pushPath(item);
        continue;
      }
      if (lower === 'symbols' && Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === 'string') pushPath(stripSymbolSuffix(item));
        }
        continue;
      }
      if (lower === 'lineranges' && Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === 'string') pushPath(stripLineRangeSuffix(item));
        }
        continue;
      }
      if (lower === 'glob' && typeof val === 'string') {
        pushPath(val);
        continue;
      }
      if (
        lower === 'slices' ||
        lower === 'edits' ||
        lower === 'queries' ||
        lower === 'arguments'
      ) {
        if (typeof val === 'string') {
          const parsed = tryParseJson(val);
          if (parsed) visit(parsed);
        } else if (typeof val === 'object' && val !== null) {
          visit(val);
        }
      }
    }
  };

  visit(args);
  return paths;
}

/**
 * Extract shell command strings from tool arguments (`CommandLine`, `command`,
 * `cmd`, `verify`, `commands[].command`, including JSON-string `arguments`/`commands`).
 *
 * @param {unknown} args
 * @returns {string[]}
 */
export function extractCandidateCommands(args) {
  const cmds = [];
  const seen = new Set();

  const pushCmd = (val) => {
    if (typeof val !== 'string') {
      return;
    }
    const trimmed = val.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      cmds.push(trimmed);
    }
  };

  const visit = (node) => {
    if (!node || typeof node !== 'object') {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    for (const [key, val] of Object.entries(node)) {
      const lower = normalizeArgKey(key);
      if (COMMAND_ARGUMENT_KEYS.has(lower)) {
        pushCmd(val);
        continue;
      }
      if (lower === 'commands' || lower === 'arguments') {
        if (typeof val === 'string') {
          const parsed = tryParseJson(val);
          if (parsed) visit(parsed);
        } else if (typeof val === 'object' && val !== null) {
          visit(val);
        }
      }
    }
  };

  visit(args);
  return cmds;
}

function extractSubprocessCommandsFromCode(code) {
  const extracted = [];
  // 1. String commands passed to exec/execSync/system/popen/spawn(..., { shell: true })
  const strExecRe =
    /\b(?:exec|execSync|system|popen)\s*\(\s*(['"`])([\s\S]*?)\1/g;
  let m;
  while ((m = strExecRe.exec(code)) !== null) {
    if (m[2] && m[2].trim()) {
      extracted.push(m[2].trim());
    }
  }

  // 2. Array commands like subprocess.run(['git', 'push', 'origin', 'main'])
  const arrExecRe =
    /\b(?:run|Popen|call|check_call|check_output)\s*\(\s*\[([^\]]+)\]/g;
  while ((m = arrExecRe.exec(code)) !== null) {
    const tokens = [];
    const litRe = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
    let tm;
    while ((tm = litRe.exec(m[1])) !== null) {
      tokens.push(tm[2]);
    }
    if (tokens.length > 0) {
      extracted.push(tokens.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' '));
    }
  }

  // 3. Node spawn/spawnSync/execFile/execFileSync('cmd', ['arg1', 'arg2'])
  const nodeSpawnRe =
    /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*(['"`])([^'"`]+)\1\s*(?:,\s*\[([^\]]*)\])?/g;
  while ((m = nodeSpawnRe.exec(code)) !== null) {
    const tokens = [m[2]];
    if (m[3]) {
      const litRe = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
      let tm;
      while ((tm = litRe.exec(m[3])) !== null) {
        tokens.push(tm[2]);
      }
    }
    extracted.push(tokens.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' '));
  }

  return extracted;
}

function extractMcpCodePayloads(toolName, args) {
  if (!/^(?:mcp_|mcp__|call_mcp_tool$)/i.test(String(toolName))) {
    return [];
  }
  const payloads = [];
  const visit = (node, inheritedLang = '') => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, inheritedLang);
      return;
    }
    let localLang = inheritedLang;
    for (const [k, v] of Object.entries(node)) {
      const lk = normalizeArgKey(k);
      if ((lk === 'language' || lk === 'lang' || lk === 'runtime') && typeof v === 'string') {
        localLang = v.trim().toLowerCase();
      }
    }
    for (const [key, val] of Object.entries(node)) {
      const lower = normalizeArgKey(key);
      if (MCP_CODE_ARGUMENT_KEYS.has(lower) && typeof val === 'string' && val.trim()) {
        payloads.push({ code: val, language: localLang });
        continue;
      }
      if (lower === 'arguments') {
        if (typeof val === 'string') {
          const parsed = tryParseJson(val);
          if (parsed) visit(parsed, localLang);
        } else if (typeof val === 'object' && val !== null) {
          visit(val, localLang);
        }
      }
    }
  };
  visit(args, '');
  return payloads;
}

function splitShellSegments(commandLine) {
  const segments = [];
  let current = '';
  let quote = null;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < commandLine.length) {
        current += ch + commandLine[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ';' || ch === '\n' || ch === '\r' || ch === '|') {
      if (current.trim()) segments.push(current.trim());
      current = '';
      if (ch === '|' && commandLine[i + 1] === '|') {
        i += 1;
      }
      continue;
    }
    if (ch === '&') {
      if (commandLine[i + 1] === '&') {
        if (current.trim()) segments.push(current.trim());
        current = '';
        i += 1;
        continue;
      }
      if (current.trim()) segments.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenizeSegment(segment) {
  const tokens = [];
  let current = '';
  let quote = null;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < segment.length) {
        current += segment[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function baseCommandName(token) {
  return path.posix.basename(token.replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase();
}

function skipEnvPrefixes(tokens, startIdx = 0) {
  let idx = startIdx;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    const base = baseCommandName(tok);
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok) || /^\$env:/i.test(tok)) {
      idx += 1;
      continue;
    }
    if (base === 'env') {
      idx += 1;
      while (idx < tokens.length) {
        const et = tokens[idx];
        if (et === '--') {
          idx += 1;
          break;
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(et)) {
          idx += 1;
          continue;
        }
        if (ENV_VALUE_FLAGS.has(et)) {
          idx += 2;
          continue;
        }
        if (et.startsWith('-')) {
          idx += 1;
          continue;
        }
        break;
      }
      continue;
    }
    break;
  }
  return idx;
}

/**
 * Strip leading environment assignments (`env -i -u VAR FOO=1`) and transparent CLI
 * wrappers (`rtk`, `rtk bypass`, `rtk proxy`, including nested layers), while flagging
 * any attempt to install RTK's shell-interception hook (`rtk init` / `rtk hook`).
 *
 * @param {readonly string[]} tokens
 * @returns {{ tokens: string[]; forbiddenRtkHook: boolean }}
 */
function inspectAndUnwrapCommandTokens(tokens) {
  if (tokens.length === 0) return { tokens: [], forbiddenRtkHook: false };
  let idx = 0;
  while (idx < tokens.length) {
    idx = skipEnvPrefixes(tokens, idx);
    if (idx >= tokens.length) break;
    if (baseCommandName(tokens[idx]) === 'rtk') {
      idx += 1;
      while (idx < tokens.length) {
        const rtkTok = tokens[idx];
        if (rtkTok === '--') {
          idx += 1;
          break;
        }
        if (RTK_VALUE_FLAGS.has(rtkTok)) {
          idx += 2;
          continue;
        }
        if (rtkTok.startsWith('-')) {
          idx += 1;
          continue;
        }
        break;
      }
      if (idx < tokens.length) {
        const sub = tokens[idx].toLowerCase();
        if (sub === 'init' || sub === 'hook') {
          return { tokens: [], forbiddenRtkHook: true };
        }
        if (sub === 'proxy' || sub === 'bypass') {
          idx += 1;
        }
      }
      continue;
    }
    break;
  }
  return { tokens: tokens.slice(idx), forbiddenRtkHook: false };
}

function unwrapCommandTokens(tokens) {
  return inspectAndUnwrapCommandTokens(tokens).tokens;
}

function unwrapGitCommand(tokens) {
  const inner = unwrapCommandTokens(tokens);
  if (inner.length === 0 || baseCommandName(inner[0]) !== 'git') {
    return null;
  }
  let idx = 1;
  let gitDirOverride = '';
  while (idx < inner.length) {
    const tok = inner[idx];
    if (tok === '-C') {
      if (inner[idx + 1]) {
        gitDirOverride = inner[idx + 1];
      }
      idx += 2;
      continue;
    }
    if (tok.startsWith('-C') && tok.length > 2) {
      gitDirOverride = tok.slice(2);
      idx += 1;
      continue;
    }
    if (tok === '-c' || tok === '--git-dir' || tok === '--work-tree' || tok === '--namespace') {
      idx += 2;
      continue;
    }
    if (tok.startsWith('-')) {
      idx += 1;
      continue;
    }
    return { subcommand: tok.toLowerCase(), args: inner.slice(idx + 1), gitDirOverride };
  }
  return null;
}

/**
 * Exclude prose-only flag values (e.g., `git commit -m`, `git log --grep`,
 * `gh ... --title/--body/--notes`) from secret-token scanning while keeping
 * real file flags (`-F`, `--body-file`, `--notes-file`) and positional paths guarded.
 *
 * @param {readonly string[]} tokens
 * @returns {string[]}
 */
function filterNonProseTokens(tokens) {
  if (tokens.length === 0) return [];
  const gitParsed = unwrapGitCommand(tokens);
  if (gitParsed) {
    const { subcommand, args } = gitParsed;
    const kept = [];
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i];
      if (subcommand === 'commit' || subcommand === 'tag') {
        if (a === '--message' || /^-[A-Za-z]*m$/.test(a)) {
          i += 1;
          continue;
        }
        if (a.startsWith('--message=') || /^-[A-Za-z]*m.+/.test(a)) {
          continue;
        }
      } else if (subcommand === 'log') {
        if (a === '--grep') {
          i += 1;
          continue;
        }
        if (a.startsWith('--grep=')) {
          continue;
        }
      }
      kept.push(a);
    }
    return kept;
  }

  const inner = unwrapCommandTokens(tokens);
  if (inner.length > 0 && baseCommandName(inner[0]) === 'gh') {
    const ghProseFlags = new Set(['--title', '-t', '--body', '-b', '--notes', '-n', '--reason']);
    const kept = [];
    for (let i = 1; i < inner.length; i += 1) {
      const a = inner[i];
      if (ghProseFlags.has(a)) {
        i += 1;
        continue;
      }
      if (/^--(?:title|body|notes|reason)=/i.test(a)) {
        continue;
      }
      kept.push(a);
    }
    return kept;
  }

  return [...inner];
}

function runQuickGit(cwd, args) {
  const res = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 2000,
  });
  return res.status === 0 ? (res.stdout ?? '').trim() : '';
}

function evaluateGitSubcommand(subcommand, args, context = {}) {
  if (subcommand === 'push') {
    let hasTags = false;
    let isDryRun = false;
    const positionals = [];
    const valueFlags = new Set(['--repo', '--receive-pack', '--exec', '-o', '--push-option']);

    for (let i = 0; i < args.length; i += 1) {
      const a = args[i];
      if (valueFlags.has(a)) {
        i += 1;
        continue;
      }
      if (
        a === '--force' ||
        a === '--force-with-lease' ||
        a.startsWith('--force-with-lease=') ||
        a === '--force-if-includes' ||
        /^-[A-Za-z]*f[A-Za-z]*$/.test(a)
      ) {
        return {
          decision: 'deny',
          reason: 'Chặn git push --force để bảo vệ lịch sử nhánh từ xa (AGENTS.md §3 / Git workflow).',
        };
      }
      if (a === '--no-verify') {
        return {
          decision: 'deny',
          reason: 'Chặn git push --no-verify để không vượt qua Local Git Hooks.',
        };
      }
      if (a === '--tags') {
        hasTags = true;
        continue;
      }
      if (a === '--dry-run' || a === '-n') {
        isDryRun = true;
        continue;
      }
      if (a.startsWith('-')) {
        continue;
      }
      positionals.push(a);
    }

    const refArgs = positionals.length >= 2 ? positionals.slice(1) : [];
    for (const rawRef of refArgs) {
      if (rawRef.startsWith('+')) {
        return {
          decision: 'deny',
          reason: 'Chặn refspec force-push (+...) trong git push để bảo vệ lịch sử từ xa.',
        };
      }
      const target = rawRef.includes(':') ? rawRef.split(':').slice(1).join(':') : rawRef;
      if (/^(?:refs\/heads\/)?main$/i.test(target)) {
        return {
          decision: 'deny',
          reason: 'Chặn push trực tiếp vào nhánh main; hãy đẩy nhánh tính năng và mở Pull Request.',
        };
      }
      if (/^refs\/tags\//i.test(target)) {
        hasTags = true;
      }
    }

    if (refArgs.length === 0 && !hasTags) {
      const branch =
        context.currentBranch ??
        (context.repoRoot ? runQuickGit(context.repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']) : '');
      if (branch === 'main') {
        return {
          decision: 'deny',
          reason:
            'Chặn git push trực tiếp khi đang checkout nhánh main; hãy chuyển sang nhánh tính năng và mở Pull Request.',
        };
      }
    }

    if (hasTags && !isDryRun) {
      return {
        decision: 'force_ask',
        reason: 'Yêu cầu PO phê duyệt trước khi đẩy Git tag phát hành lên remote.',
      };
    }
    return null;
  }

  if (subcommand === 'reset' && args.includes('--hard')) {
    return {
      decision: 'deny',
      reason: 'Chặn git reset --hard để tránh mất thay đổi cục bộ và phá lịch sử làm việc.',
    };
  }

  if (
    subcommand === 'gc' &&
    args.some((a, i) => a.startsWith('--prune=now') || (a === '--prune' && args[i + 1] === 'now'))
  ) {
    return {
      decision: 'deny',
      reason: 'Chặn git gc --prune=now để bảo toàn lịch sử đối tượng Git.',
    };
  }

  if (subcommand === 'filter-branch' || subcommand === 'filter-repo') {
    return {
      decision: 'deny',
      reason: `Chặn git ${subcommand} để bảo toàn toàn vẹn lịch sử commit & SHA.`,
    };
  }

  if (subcommand === 'clean' && args.some((a) => a === '--force' || /^-[A-Za-z]*f[A-Za-z]*$/.test(a))) {
    return {
      decision: 'deny',
      reason: 'Chặn git clean -f để tránh xóa nhầm tệp untracked (.agents/, data/, artifacts/).',
    };
  }

  if (
    subcommand === 'commit' &&
    args.some((a) => a === '--no-verify' || /^-[A-Za-z]*n[A-Za-z]*$/.test(a))
  ) {
    return {
      decision: 'deny',
      reason: 'Chặn git commit --no-verify / -n để không bỏ qua pre-commit guard.',
    };
  }

  if (subcommand === 'tag') {
    const listOrVerifyFlags = new Set([
      '-l',
      '--list',
      '-v',
      '--verify',
      '--contains',
      '--no-contains',
      '--points-at',
      '--merged',
      '--no-merged',
      '--format',
      '--sort',
    ]);
    const isReadOnlyFlag = args.some(
      (a) => listOrVerifyFlags.has(a) || a.startsWith('--format=') || a.startsWith('--sort=') || /^-n\d*$/.test(a),
    );
    const hasMutatingFlag = args.some((a) =>
      ['-a', '--annotate', '-s', '--sign', '-u', '--local-user', '-f', '--force', '-d', '--delete'].includes(a),
    );
    const hasPositional = args.some((a) => !a.startsWith('-'));
    if (hasMutatingFlag || (!isReadOnlyFlag && hasPositional)) {
      return {
        decision: 'force_ask',
        reason: 'Yêu cầu PO phê duyệt trước khi tạo, ghi đè hoặc xóa Git tag phát hành.',
      };
    }
  }

  if (subcommand === 'worktree') {
    const wtVerdict = checkDisallowedWorktreeAdd(args, context);
    if (wtVerdict) return wtVerdict;
  }

  return null;
}

function checkShellPathCandidate(rawArg, context) {
  if (!rawArg) return null;
  const normalized = normalizeCandidatePath(rawArg, context.workspaceRoot, context.baseCwd);
  const forbiddenReason = isForbiddenTrackedPath(normalized);
  if (forbiddenReason !== null) {
    return {
      decision: 'deny',
      reason: formatForbiddenPathReason(normalized || rawArg, forbiddenReason),
    };
  }
  const globHit = checkForbiddenGlobPattern(rawArg, context.workspaceRoot, context.baseCwd);
  if (globHit !== null) {
    return {
      decision: 'deny',
      reason: formatForbiddenPathReason(globHit.path, globHit.reason),
    };
  }
  return null;
}

function evaluateSearchVerbPaths(args, context) {
  let hasExplicitPattern = false;
  let afterDoubleDash = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (!afterDoubleDash && tok === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith('-')) {
      const lower = tok.toLowerCase();
      if (lower === '-e' || lower === '--regexp' || lower === '-pattern') {
        hasExplicitPattern = true;
        i += 1;
        continue;
      }
      if (/^(?:--regexp=|-pattern[:=])/i.test(tok) || (/^-e.+/i.test(tok) && !lower.startsWith('-enc') && !lower.startsWith('-exc'))) {
        hasExplicitPattern = true;
        continue;
      }
      if (lower === '-f' || lower === '--file' || lower === '-path' || lower === '-literalpath') {
        if (lower === '-f' || lower === '--file') hasExplicitPattern = true;
        const verdict = checkShellPathCandidate(args[i + 1], context);
        if (verdict) return verdict;
        i += 1;
        continue;
      }
      const inlinePathMatch = tok.match(/^--?(?:file|path|literalpath)[:=](.+)$/i);
      if (inlinePathMatch) {
        if (/^--?file[:=]/i.test(tok)) hasExplicitPattern = true;
        const verdict = checkShellPathCandidate(inlinePathMatch[1], context);
        if (verdict) return verdict;
        continue;
      }
      if (lower === '-g' || lower === '--glob' || lower === '--iglob') {
        const globVal = args[i + 1];
        if (globVal && !globVal.startsWith('!')) {
          const globHit = checkForbiddenGlobPattern(globVal, context.workspaceRoot, context.baseCwd);
          if (globHit) {
            return {
              decision: 'deny',
              reason: formatForbiddenPathReason(globHit.path, globHit.reason),
            };
          }
        }
        i += 1;
        continue;
      }
      const inlineGlobMatch = tok.match(/^--?i?glob=(.+)$/i);
      if (inlineGlobMatch && !inlineGlobMatch[1].startsWith('!')) {
        const globHit = checkForbiddenGlobPattern(inlineGlobMatch[1], context.workspaceRoot, context.baseCwd);
        if (globHit) {
          return {
            decision: 'deny',
            reason: formatForbiddenPathReason(globHit.path, globHit.reason),
          };
        }
        continue;
      }
      if (SEARCH_NON_PATH_VALUE_FLAGS.has(tok) || SEARCH_NON_PATH_VALUE_FLAGS.has(lower)) {
        i += 1;
        continue;
      }
      continue;
    }

    if (!hasExplicitPattern) {
      hasExplicitPattern = true;
      continue;
    }
    const verdict = checkShellPathCandidate(tok, context);
    if (verdict) return verdict;
  }

  return null;
}

function evaluateDataReadVerbPaths(args, context) {
  let afterDoubleDash = false;
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (!afterDoubleDash && tok === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && tok.startsWith('-')) {
      const lower = tok.toLowerCase();
      const inlinePathMatch = tok.match(
        /^--?(?:path|literalpath|filepath|sourcepath|destination|destinationpath|file|f)[:=](.+)$/i,
      );
      if (inlinePathMatch) {
        const verdict = checkShellPathCandidate(inlinePathMatch[1], context);
        if (verdict) return verdict;
        continue;
      }
      if (
        lower === '-path' ||
        lower === '-literalpath' ||
        lower === '-filepath' ||
        lower === '-sourcepath' ||
        lower === '-destination' ||
        lower === '-destinationpath' ||
        lower === '--file' ||
        lower === '-f'
      ) {
        const verdict = checkShellPathCandidate(args[i + 1], context);
        if (verdict) return verdict;
        i += 1;
        continue;
      }
      if (tok === '-L') {
        i += 1;
        continue;
      }
      if (DATA_READ_NON_PATH_VALUE_FLAGS.has(lower)) {
        i += 1;
        continue;
      }
      continue;
    }

    const verdict = checkShellPathCandidate(tok, context);
    if (verdict) return verdict;
  }
  return null;
}

function evaluateNonGitSegment(tokens, context = {}) {
  if (tokens.length === 0) return null;
  const unwrapped = inspectAndUnwrapCommandTokens(tokens);
  if (unwrapped.forbiddenRtkHook) {
    return {
      decision: 'deny',
      reason:
        'Chặn cài đặt shell-interception hook của RTK (rtk init/hook); chỉ gọi rtk tường minh cho build/test trên PowerShell 5.1.',
    };
  }

  const inner = unwrapped.tokens;
  if (inner.length === 0) return null;

  // Check shell input redirections (`<data/ui-prefs.json` or `< data/ui-prefs.json`) and
  // output redirections into disallowed drive-root / sibling sprawl paths across any command.
  for (let i = 0; i < inner.length; i += 1) {
    const tok = inner[i];
    if (tok === '<' || tok === '0<') {
      const verdict = checkShellPathCandidate(inner[i + 1], context);
      if (verdict) return verdict;
      i += 1;
      continue;
    }
    const redirMatch = tok.match(/^0?<(?![<=&])(.+)$/);
    if (redirMatch) {
      const verdict = checkShellPathCandidate(redirMatch[1], context);
      if (verdict) return verdict;
    }
    if (tok === '>' || tok === '>>' || tok === '1>' || tok === '1>>' || tok === '2>' || tok === '2>>') {
      const sprawlVerdict = checkDisallowedSprawlPath(inner[i + 1], context);
      if (sprawlVerdict) return sprawlVerdict;
      i += 1;
      continue;
    }
    const outRedirMatch = tok.match(/^[12]?>>?(?![>&])(.+)$/);
    if (outRedirMatch) {
      const sprawlVerdict = checkDisallowedSprawlPath(outRedirMatch[1], context);
      if (sprawlVerdict) return sprawlVerdict;
    }
  }

  const cmd = baseCommandName(inner[0]);

  if (cmd === 'adb') {
    const rest = [];
    for (let i = 1; i < inner.length; i += 1) {
      const t = inner[i];
      if (t === '-s' || t === '-t' || t === '-H' || t === '-P') {
        i += 1;
        continue;
      }
      if (t.startsWith('-')) continue;
      rest.push(t.toLowerCase());
    }
    const sub = rest[0] ?? '';
    if (sub === 'uninstall' || sub === 'reboot' || sub === 'wipe') {
      return {
        decision: 'force_ask',
        reason: `Thao tác adb ${sub} trên thiết bị Android thật bắt buộc có phê duyệt của PO.`,
      };
    }
    if (sub === 'shell') {
      const shellCmd = rest.slice(1).join(' ');
      if (/\bpm\s+clear\b/.test(shellCmd) || /\breboot\b/.test(shellCmd)) {
        return {
          decision: 'force_ask',
          reason: 'Thao tác adb shell pm clear / reboot trên thiết bị thật bắt buộc có phê duyệt của PO.',
        };
      }
    }
  }

  if (cmd === 'gh') {
    const ghValueFlags = new Set([
      '-R',
      '--repo',
      '--hostname',
      '--jq',
      '-q',
      '--template',
      '-t',
    ]);
    const nonFlags = [];
    for (let i = 1; i < inner.length; i += 1) {
      const t = inner[i];
      if (ghValueFlags.has(t)) {
        i += 1;
        continue;
      }
      if (t.startsWith('-')) {
        continue;
      }
      nonFlags.push(t.toLowerCase());
    }
    if (nonFlags[0] === 'release' && ['create', 'delete', 'edit', 'upload'].includes(nonFlags[1] ?? '')) {
      return {
        decision: 'force_ask',
        reason: `Thao tác gh release ${nonFlags[1]} bắt buộc có phê duyệt của PO.`,
      };
    }
    if (nonFlags[0] === 'pr' && nonFlags[1] === 'merge') {
      return {
        decision: 'force_ask',
        reason: 'Thao tác gh pr merge vào main bắt buộc có phê duyệt trực tiếp của PO.',
      };
    }
  }

  if (SEARCH_PATTERN_VERBS.has(cmd)) {
    const verdict = evaluateSearchVerbPaths(inner.slice(1), context);
    if (verdict) return verdict;
  }

  if (DATA_READ_VERBS.has(cmd)) {
    const verdict = evaluateDataReadVerbPaths(inner.slice(1), context);
    if (verdict) return verdict;
  }

  if (DIR_CREATE_VERBS.has(cmd)) {
    const sprawlVerdict = evaluateDirCreateSprawlPaths(inner.slice(1), context);
    if (sprawlVerdict) return sprawlVerdict;
  }

  if (COPY_DEST_VERBS.has(cmd)) {
    const sprawlVerdict = evaluateCopyDestSprawlPaths(inner.slice(1), context, cmd);
    if (sprawlVerdict) return sprawlVerdict;
  }

  if (DESTRUCTIVE_FILE_VERBS.has(cmd)) {
    const targetDataOrPortable = inner.slice(1).some((rawArg) => {
      const candidate = rawArg.startsWith('-')
        ? (rawArg.match(/^--?(?:path|literalpath)[:=](.+)$/i)?.[1] ?? '')
        : rawArg;
      if (!candidate) return false;
      const norm = normalizeSlashes(candidate).toLowerCase();
      return /(?:^|\/)(?:data|dist-portable)(?:\/|$)/.test(norm);
    });
    if (targetDataOrPortable) {
      return {
        decision: 'force_ask',
        reason: 'Yêu cầu PO phê duyệt trước khi xóa/di chuyển thư mục data/ hoặc dist-portable/.',
      };
    }
  }

  return null;
}

function formatForbiddenPathReason(normPath, reasonCode) {
  if (
    reasonCode === 'env-secret-file' ||
    reasonCode === 'android-keystore-properties' ||
    reasonCode === 'android-keystore-binary'
  ) {
    return `Chặn theo nguyên tắc Zero-Secret Exposure: không đọc/ghi/in tệp bí mật '${normPath}' (${reasonCode}).`;
  }
  return `Chặn truy cập ranh giới dữ liệu production/CSDL '${normPath}' (${reasonCode}); xem AGENTS.md §3.`;
}

function resolveWorkspaceRoot(payload, cwdOverride) {
  return cwdOverride || payload?.workspacePaths?.[0] || payload?.cwd || process.cwd();
}

/**
 * Evaluate Antigravity (`toolCall.{name,args}`) or OpenAI Codex (`tool_name`, `tool_input`)
 * `PreToolUse` stdin payload and return a strict `{ decision, reason? }` object.
 *
 * @param {Record<string, unknown>} payload
 * @param {{ cwd?: string; currentBranch?: string }} [options]
 * @returns {{ decision: 'allow' | 'deny' | 'force_ask'; reason?: string }}
 */
export function evaluatePreToolUse(payload, options = {}) {
  const workspaceRoot = resolveWorkspaceRoot(payload, options.cwd);
  const toolName = String(payload?.toolCall?.name ?? payload?.tool_name ?? '');
  const rawInput = payload?.toolCall?.args ?? payload?.tool_input ?? {};
  const args =
    typeof rawInput === 'string' ? (tryParseJson(rawInput) ?? { patch: rawInput }) : rawInput;
  const argsCwd =
    typeof args?.cwd === 'string'
      ? args.cwd
      : typeof args?.Cwd === 'string'
        ? args.Cwd
        : typeof args?.workdir === 'string'
          ? args.workdir
          : undefined;
  const toolBaseCwd = argsCwd || payload?.cwd || workspaceRoot;

  // 1. Check candidate file/directory paths and glob patterns via single-source-of-truth rules.
  const nestedMcpToolName =
    toolName === 'call_mcp_tool' && typeof (args?.ToolName ?? args?.toolName) === 'string'
      ? String(args.ToolName ?? args.toolName)
      : '';
  const isWriteTool = WRITE_TOOL_NAME_RE.test(toolName) || WRITE_TOOL_NAME_RE.test(nestedMcpToolName);
  for (const rawPath of extractCandidatePaths(args, toolName)) {
    const normalized = normalizeCandidatePath(rawPath, workspaceRoot, toolBaseCwd);
    const forbiddenReason = isForbiddenTrackedPath(normalized);
    if (forbiddenReason !== null) {
      return {
        decision: 'deny',
        reason: formatForbiddenPathReason(normalized || rawPath, forbiddenReason),
      };
    }
    if (isWriteTool) {
      const sprawlVerdict = checkDisallowedSprawlPath(rawPath, {
        workspaceRoot,
        baseCwd: toolBaseCwd,
      });
      if (sprawlVerdict) {
        return sprawlVerdict;
      }
    }
  }

  for (const rawGlob of extractCandidateGlobs(args, toolName)) {
    const globHit = checkForbiddenGlobPattern(rawGlob, workspaceRoot, toolBaseCwd);
    if (globHit !== null) {
      return {
        decision: 'deny',
        reason: formatForbiddenPathReason(globHit.path, globHit.reason),
      };
    }
  }

  // 2. Check dynamic code/script snippets passed to MCP execution tools (e.g., Context Mode)
  //    and route shell/subprocess code through full Step 3 command evaluation.
  const candidateCommands = extractCandidateCommands(args);
  for (const { code, language } of extractMcpCodePayloads(toolName, args)) {
    if (SECRET_COMMAND_TOKEN_RE.test(code) || MCP_FORBIDDEN_DATA_CODE_RE.test(code)) {
      return {
        decision: 'deny',
        reason:
          'Chặn thực thi mã qua MCP truy cập tệp bí mật, CSDL SQLite hoặc thư mục data/ theo Zero-Secret Exposure.',
      };
    }
    if (MCP_SHELL_LANGUAGES.has(language)) {
      candidateCommands.push(code);
    } else {
      for (const subCmd of extractSubprocessCommandsFromCode(code)) {
        candidateCommands.push(subCmd);
      }
    }
  }

  // 3. Check shell commands (`deny` strictly precedes `force_ask`).
  let pendingForceAsk = null;
  for (const cmdLine of candidateCommands) {
    for (const patchedPath of extractApplyPatchPaths(cmdLine)) {
      const normalized = normalizeCandidatePath(patchedPath, workspaceRoot, toolBaseCwd);
      const forbiddenReason = isForbiddenTrackedPath(normalized);
      if (forbiddenReason !== null) {
        return {
          decision: 'deny',
          reason: formatForbiddenPathReason(normalized || patchedPath, forbiddenReason),
        };
      }
    }

    for (const seg of splitShellSegments(cmdLine)) {
      const tokens = tokenizeSegment(seg);
      for (const tok of filterNonProseTokens(tokens)) {
        if (SECRET_COMMAND_TOKEN_RE.test(tok)) {
          return {
            decision: 'deny',
            reason:
              'Chặn lệnh tham chiếu trực tiếp tệp bí mật / keystore / data/secrets theo Zero-Secret Exposure.',
          };
        }
      }

      const gitParsed = unwrapGitCommand(tokens);
      const gitCwd = gitParsed?.gitDirOverride
        ? resolveAbsoluteNormalizedPath(gitParsed.gitDirOverride, workspaceRoot, toolBaseCwd)
        : toolBaseCwd;
      const verdict = gitParsed
        ? evaluateGitSubcommand(gitParsed.subcommand, gitParsed.args, {
            repoRoot: toolBaseCwd,
            workspaceRoot,
            baseCwd: toolBaseCwd,
            gitCwd,
            currentBranch: options.currentBranch,
          })
        : evaluateNonGitSegment(tokens, {
            workspaceRoot,
            baseCwd: toolBaseCwd,
          });
      if (!verdict) continue;
      if (verdict.decision === 'deny') {
        return verdict;
      }
      if (verdict.decision === 'force_ask' && !pendingForceAsk) {
        pendingForceAsk = verdict;
      }
    }
  }

  if (pendingForceAsk) {
    return pendingForceAsk;
  }

  return { decision: 'allow' };
}

/**
 * Format a `PreToolUse` verdict into OpenAI Codex strict `hookSpecificOutput` JSON.
 * Note: OpenAI Codex CLI (`codex-rs/hooks`) only accepts `permissionDecision: "deny"`
 * (or `"allow"`); `"ask"` is rejected as unsupported and fails open. Therefore both
 * `'deny'` and `'force_ask'` map to `'deny'` on Codex with an explicit Gate 2 reason.
 *
 * @param {{ decision: 'allow' | 'deny' | 'force_ask'; reason?: string }} verdict
 * @returns {Record<string, unknown>}
 */
export function formatCodexPreToolUseResult(verdict) {
  if (!verdict || verdict.decision === 'allow') {
    return {};
  }
  const baseReason =
    verdict.reason ?? 'Chặn bởi chính sách bảo mật PreToolUse của Anesthesia Study Hub.';
  const reason =
    verdict.decision === 'force_ask'
      ? `[Cổng 2 — Yêu cầu PO phê duyệt trực tiếp] ${baseReason}`
      : baseReason;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  };
}

/**
 * Build a compact `< 300ms`, zero-network `SessionStart` message matching
 * Antigravity strict protojson `{ injectSteps: [{ systemMessage: { systemMessage } }] }`.
 *
 * @param {Record<string, unknown>} payload
 * @param {{ cwd?: string }} [options]
 * @returns {{ injectSteps: Array<{ systemMessage: { systemMessage: string } }> }}
 */
export function buildSessionStartResult(payload, options = {}) {
  const startCwd = resolveWorkspaceRoot(payload, options.cwd);
  const repoRoot = runQuickGit(startCwd, ['rev-parse', '--show-toplevel']) || startCwd;
  // Đọc nhánh và số thay đổi trong một lần, kể cả khi kho chưa có commit.
  const status = runQuickGit(repoRoot, ['status', '--porcelain=v2', '--branch', '--no-ahead-behind']);
  const branch = status.match(/^# branch\.head (.+)$/m)?.[1] || 'unknown';
  const dirtyCount = status ? status.split(/\r?\n/).filter(line => !line.startsWith('# ')).length : 'chưa xác định';
  const lastCommit = runQuickGit(repoRoot, ['log', '-1', '--format=%h %s']) || 'unknown';
  const latestTag = runQuickGit(repoRoot, ['describe', '--tags', '--abbrev=0']) || 'chưa xác định';
  const hooksPath = runQuickGit(repoRoot, ['config', '--get', 'core.hooksPath']) || 'unset';
  const worktreeRaw = runQuickGit(repoRoot, ['worktree', 'list', '--porcelain']);
  const totalWorktrees = worktreeRaw
    ? worktreeRaw.split(/\r?\n/).filter((line) => line.startsWith('worktree ')).length
    : 1;
  const extraWorktrees = Math.max(0, totalWorktrees - 1);

  const issueMatch = branch.match(ISSUE_BRANCH_RE);
  const issueNote = issueMatch
    ? `Issue #${issueMatch[1]} (suy từ nhánh ${branch})`
    : 'Xem Issues đang mở tại https://github.com/nqquang1412/anesthesia-study-hub/issues';

  const summaryLines = [
    `[ASH SessionStart] Nhánh: ${branch} | ${issueNote}`,
    `HEAD: ${lastCommit} | Tag: ${latestTag} | Thay đổi chưa commit: ${dirtyCount} | core.hooksPath: ${hooksPath}`,
    'Đọc đầu phiên: docs/HANDOFF.md và docs/RUNBOOK.md (tham chiếu thêm: docs/PRODUCT.md, docs/ARCHITECTURE.md, docs/DECISIONS.md).',
    'Ràng buộc: PO-20 tiếng Việt, Zero-Secret (.env.local/keystore.properties/*.jks), bảo toàn data/ & Schema v1. Kiểm tra Cổng 1 và Cổng 2, CI và đánh giá độc lập trên SHA cuối trước khi gộp.',
  ];
  if (extraWorktrees > 2) {
    summaryLines.push(
      `Cảnh báo vệ sinh: đang tồn ${extraWorktrees} git worktree phụ (> 2). Hãy đặt worktree trong ../_ash-worktrees/ và dọn bằng .\\scripts\\manage-workspace-hygiene.ps1 -Action audit.`,
    );
  }
  const summary = summaryLines.join('\n');

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: summary,
        },
      },
    ],
  };
}

/**
 * CLI entrypoint for `.agents/hooks.json`. Always exits `0` on valid JSON response
 * because Antigravity treats non-zero exit codes in workspace hooks as fail-open errors.
 *
 * @param {string[]} [argv]
 * @param {{ stdinText?: string; stdout?: { write: (chunk: string) => unknown }; stderr?: { write: (chunk: string) => unknown }; cwd?: string }} [options]
 * @returns {number}
 */
export function runAgentHooksCli(argv = process.argv.slice(2), options = {}) {
  const mode = argv[0];
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const rawStdin = options.stdinText ?? fs.readFileSync(0, 'utf8');

  let payload = {};
  if (rawStdin.trim()) {
    try {
      payload = JSON.parse(rawStdin);
    } catch (err) {
      stderr.write(`[agent-hooks] Invalid JSON on stdin: ${String(err)}\n`);
      stdout.write(
        mode === 'session-start' || mode === 'codex-pre-tool-use'
          ? '{}\n'
          : '{"decision":"allow"}\n',
      );
      return 0;
    }
  }

  if (mode === 'pre-tool-use') {
    const out = evaluatePreToolUse(payload, { cwd: options.cwd });
    stdout.write(`${JSON.stringify(out)}\n`);
    return 0;
  }

  if (mode === 'codex-pre-tool-use') {
    const out = formatCodexPreToolUseResult(evaluatePreToolUse(payload, { cwd: options.cwd }));
    stdout.write(`${JSON.stringify(out)}\n`);
    return 0;
  }

  if (mode === 'session-start') {
    const out = buildSessionStartResult(payload, { cwd: options.cwd });
    stdout.write(`${JSON.stringify(out)}\n`);
    return 0;
  }

  stderr.write(
    `Usage: node scripts/agent-hooks.mjs <pre-tool-use|codex-pre-tool-use|session-start> (got: ${String(mode)})\n`,
  );
  stdout.write('{}\n');
  return 0;
}

function isMainEntry(metaUrl, argv1) {
  if (!argv1) return false;
  const pathImpl = process.platform === 'win32' ? path.win32 : path.posix;
  const metaPath = pathImpl.normalize(fileURLToPath(metaUrl));
  const entryPath = pathImpl.normalize(pathImpl.resolve(argv1));
  return process.platform === 'win32'
    ? metaPath.toLowerCase() === entryPath.toLowerCase()
    : metaPath === entryPath;
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  process.exit(runAgentHooksCli());
}
