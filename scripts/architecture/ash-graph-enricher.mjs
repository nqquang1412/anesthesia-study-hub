import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isForbiddenTrackedPath } from '../check-tracked-secrets.mjs';
import {
  scanIpcBridge,
  scanMarkdownCodeLinks,
  scanSqliteTables,
} from './ipc-bridge.mjs';

const ENRICHER_ORIGIN = 'ash-enricher';

function parseLineNum(sourceLocation) {
  if (typeof sourceLocation !== 'string') return 0;
  const m = sourceLocation.match(/^L(\d+)/);
  return m ? Number(m[1]) : 0;
}

function findGraphifyExecutable() {
  const candidates = [
    path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'graphify.exe' : 'graphify'),
    'graphify',
  ];
  for (const bin of candidates) {
    const res = spawnSync(bin, ['--help'], { stdio: 'ignore', windowsHide: true });
    if (res.status === 0) return bin;
  }
  return null;
}

/**
 * Enrich a Graphify NetworkX node-link `graph.json` object in-place (idempotently)
 * with 100% deterministic `TS <-> Tauri IPC (152 commands) <-> Rust crates <-> SQLite`
 * and `docs/ -> code` edges (`0` LLM tokens).
 *
 * @param {Record<string, unknown>} graphObj
 * @param {string} [repoRoot]
 */
export function enrichGraphData(graphObj, repoRoot = process.cwd()) {
  const edgesKey = Array.isArray(graphObj.links) ? 'links' : 'edges';
  const baseNodes = (Array.isArray(graphObj.nodes) ? graphObj.nodes : []).filter(
    (n) => n && n._origin !== ENRICHER_ORIGIN,
  );
  const baseEdges = (Array.isArray(graphObj[edgesKey]) ? graphObj[edgesKey] : []).filter(
    (e) => e && e._origin !== ENRICHER_ORIGIN,
  );

  // Index existing AST nodes by `source_file` and `(source_file, label.toLowerCase())`
  const nodesByFile = new Map();
  const nodeById = new Set();
  for (const node of baseNodes) {
    nodeById.add(node.id);
    const sf = typeof node.source_file === 'string' ? node.source_file.replace(/\\/g, '/') : '';
    if (!sf) continue;
    if (!nodesByFile.has(sf)) nodesByFile.set(sf, []);
    nodesByFile.get(sf).push(node);
  }
  for (const list of nodesByFile.values()) {
    list.sort((a, b) => parseLineNum(a.source_location) - parseLineNum(b.source_location));
  }

  const newNodes = [];
  const newEdges = [];
  const edgeKeys = new Set(
    baseEdges.map((e) => `${e.source}\0${e.target}\0${e.relation}`),
  );

  const ensureNode = (node) => {
    const sf = typeof node.source_file === 'string' ? node.source_file.replace(/\\/g, '/') : '';
    if (sf && isForbiddenTrackedPath(sf) !== null) {
      throw new Error(`Từ chối thêm node từ đường dẫn nhạy cảm vào đồ thị: ${sf}`);
    }
    if (!nodeById.has(node.id)) {
      nodeById.add(node.id);
      newNodes.push({
        _origin: ENRICHER_ORIGIN,
        community: 0,
        file_type: 'code',
        norm_label: String(node.label || node.id).toLowerCase(),
        ...node,
      });
    }
    return node.id;
  };

  const ensureFileAnchorNode = (relFile) => {
    const list = nodesByFile.get(relFile);
    if (list && list.length > 0) {
      return list[0].id;
    }
    const safeId = `ash_file_${relFile.replace(/[^A-Za-z0-9_]/g, '_').toLowerCase()}`;
    return ensureNode({
      id: safeId,
      label: path.posix.basename(relFile),
      file_type: relFile.endsWith('.md') ? 'doc' : 'code',
      source_file: relFile,
      source_location: 'L1',
    });
  };

  const findNearestAstNode = (relFile, line, preferredLabel = '') => {
    const list = nodesByFile.get(relFile);
    if (!list || list.length === 0) {
      return ensureFileAnchorNode(relFile);
    }
    if (preferredLabel) {
      const exact = list.find(
        (n) => String(n.label || '').toLowerCase() === preferredLabel.toLowerCase(),
      );
      if (exact) return exact.id;
    }
    let best = list[0];
    for (const candidate of list) {
      const cLine = parseLineNum(candidate.source_location);
      if (cLine > 0 && cLine <= line) {
        best = candidate;
      } else if (cLine > line) {
        break;
      }
    }
    return best.id;
  };

  const addEdge = (source, target, relation, sourceFile, line) => {
    if (!source || !target || source === target) return;
    const key = `${source}\0${target}\0${relation}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    newEdges.push({
      source,
      target,
      relation,
      _origin: ENRICHER_ORIGIN,
      confidence: 'EXTRACTED',
      confidence_score: 1,
      context: relation,
      source_file: sourceFile,
      source_location: line ? `L${line}` : null,
      weight: 1,
    });
  };

  // 1. Inject 152 Tauri IPC command bridges (`TS caller -> ipc_cmd -> Rust handler -> crate module`)
  const ipc = scanIpcBridge(repoRoot);
  if (!ipc.skipped) {
    const libRegistryNode = findNearestAstNode('src-tauri/src/lib.rs', 436, 'restrict_legacy_ipc');

    // Index crate files by crate prefix (`crates/ash-core/src/<seg>/...`) for fast crate delegation edges
    const crateModuleAnchor = (crateExpr) => {
      const parts = crateExpr.split('::');
      const crateDir = parts[0].replace(/_/g, '-');
      const subSeg = parts[1] || 'lib';
      const candidates = [
        `crates/${crateDir}/src/${subSeg}.rs`,
        `crates/${crateDir}/src/${subSeg}/mod.rs`,
        `crates/${crateDir}/src/lib.rs`,
      ];
      for (const c of candidates) {
        if (nodesByFile.has(c) || fs.existsSync(path.join(repoRoot, c))) {
          return findNearestAstNode(c, 1, parts[parts.length - 1]);
        }
      }
      return null;
    };

    for (const reg of ipc.registered) {
      const def = ipc.rustDefinitions.get(reg.name);
      const ipcNodeId = ensureNode({
        id: `ash_ipc_${reg.name}`,
        label: reg.name,
        file_type: 'code',
        metadata: { kind: 'tauri_ipc_command', rust_path: reg.rustPath },
        source_file: def ? def.file : reg.libFile,
        source_location: def ? `L${def.line}` : `L${reg.libLine}`,
      });

      addEdge(ipcNodeId, libRegistryNode, 'registered_in_tauri_handler', reg.libFile, reg.libLine);

      if (def) {
        const rustFnNode = findNearestAstNode(def.file, def.line, reg.name);
        addEdge(ipcNodeId, rustFnNode, 'handled_by_rust_command', def.file, def.line);
        for (const crateExpr of def.crateRefs.slice(0, 12)) {
          const targetCrateNode = crateModuleAnchor(crateExpr);
          if (targetCrateNode) {
            addEdge(rustFnNode, targetCrateNode, 'delegates_to_crate', def.file, def.line);
          }
        }
      }

      const callers = ipc.tsCallers.get(reg.name) || [];
      for (const caller of callers) {
        const tsCallerNode = findNearestAstNode(caller.file, caller.line);
        addEdge(tsCallerNode, ipcNodeId, 'invokes_tauri_ipc', caller.file, caller.line);
      }
    }
  }

  // 2. Inject SQLite table nodes (`Schema v1`, `resources/schema.sql`, `pdf_search_cache`) & query edges
  const sqliteTables = scanSqliteTables(repoRoot);
  for (const tbl of sqliteTables) {
    const tblNodeId = ensureNode({
      id: `ash_sqlite_table_${tbl.name}`,
      label: tbl.name,
      file_type: 'code',
      metadata: { kind: 'sqlite_table' },
      source_file: tbl.file,
      source_location: `L${tbl.line}`,
    });
    const schemaDefNode = findNearestAstNode(tbl.file, tbl.line);
    addEdge(tblNodeId, schemaDefNode, 'defined_in_schema', tbl.file, tbl.line);
    for (const q of tbl.queriedBy) {
      const rustQueryNode = findNearestAstNode(q.file, q.line);
      addEdge(rustQueryNode, tblNodeId, 'queries_sqlite_table', q.file, q.line);
    }
  }

  // 3. Inject verified Markdown documentation -> source file edges
  const docLinks = scanMarkdownCodeLinks(repoRoot);
  for (const link of docLinks) {
    const docNodeId = ensureNode({
      id: `ash_doc_${link.docFile.replace(/[^A-Za-z0-9_]/g, '_').toLowerCase()}`,
      label: link.docFile,
      file_type: 'doc',
      source_file: link.docFile,
      source_location: 'L1',
    });
    const targetNodeId = ensureFileAnchorNode(link.targetFile);
    addEdge(docNodeId, targetNodeId, 'documents_source', link.docFile, link.line);
  }

  graphObj.nodes = [...baseNodes, ...newNodes];
  graphObj[edgesKey] = [...baseEdges, ...newEdges];

  return {
    totalNodes: graphObj.nodes.length,
    totalEdges: graphObj[edgesKey].length,
    addedNodes: newNodes.length,
    addedEdges: newEdges.length,
    ipcCommands: ipc.registered.length,
    ipcTsCovered: ipc.tsCallers.size,
    sqliteTables: sqliteTables.length,
    docLinks: docLinks.length,
  };
}

export function runGraphBuildCli(argv = process.argv.slice(2)) {
  const repoRoot = process.cwd();
  const shouldExtract = argv.includes('--extract');
  const outRoot = path.join(repoRoot, 'artifacts', 'graphify');
  const graphPath = path.join(outRoot, 'graphify-out', 'graph.json');

  if (shouldExtract || !fs.existsSync(graphPath)) {
    const bin = findGraphifyExecutable();
    if (!bin) {
      console.error(
        '[ash-graph-enricher] Không tìm thấy binary `graphify` trên PATH (cài bằng `uv tool install "graphifyy[mcp,sql]"`).',
      );
      return 1;
    }
    fs.mkdirSync(outRoot, { recursive: true });
    const res = spawnSync(
      bin,
      ['extract', repoRoot, '--code-only', '--cargo', '--out', outRoot],
      { stdio: 'inherit', windowsHide: true },
    );
    if (res.status !== 0) {
      return res.status ?? 1;
    }
  }

  if (!fs.existsSync(graphPath)) {
    console.error(`[ash-graph-enricher] Thiếu tệp đồ thị tại ${graphPath}`);
    return 1;
  }

  const tmpPath = `${graphPath}.tmp`;
  try {
    const graphObj = JSON.parse(fs.readFileSync(graphPath, 'utf8'));
    const stats = enrichGraphData(graphObj, repoRoot);
    const edgesKey = Array.isArray(graphObj.links) ? 'links' : 'edges';

    // Verify zero secret or production `data/` paths across BOTH nodes and edges
    for (const item of [...(graphObj.nodes || []), ...(graphObj[edgesKey] || [])]) {
      const sf = typeof item?.source_file === 'string' ? item.source_file.replace(/\\/g, '/') : '';
      if (sf && isForbiddenTrackedPath(sf) !== null) {
        fs.rmSync(graphPath, { force: true });
        console.error(`[ash-graph-enricher] Phát hiện đường dẫn bị cấm trong graph.json: ${sf}`);
        return 1;
      }
    }

    fs.writeFileSync(tmpPath, JSON.stringify(graphObj), 'utf8');
    fs.renameSync(tmpPath, graphPath);

    console.log(
      `ASH_GRAPH_ENRICH_PASS=True nodes=${stats.totalNodes} (+${stats.addedNodes}) edges=${stats.totalEdges} (+${stats.addedEdges}) ipc=${stats.ipcCommands} tsCovered=${stats.ipcTsCovered} sqliteTables=${stats.sqliteTables} docLinks=${stats.docLinks}`,
    );
    return 0;
  } catch (err) {
    fs.rmSync(graphPath, { force: true });
    console.error('[ash-graph-enricher] Lỗi làm giàu đồ thị:', err?.message ?? String(err));
    return 1;
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

if (import.meta.main) {
  process.exitCode = runGraphBuildCli();
}
