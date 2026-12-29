import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { need, plain, qa, root, save, sha256 } from '../shared/common.mjs';
import { builds, checkPdfium, pdfiumHash, qaOverlay } from './qa-exe.mjs';

const port = Number(process.argv[2]);
const ref = process.argv[3];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const refSha = git('rev-parse', '--verify', '--end-of-options', (ref || 'HEAD') + '^{commit}');
need(/^[a-f0-9]{40}$/.test(refSha), 'Sai SHA của ref');
const cache = plain(path.join(root, 'artifacts', 'qa-cdp'));
const dest = plain(path.join(builds, refSha.slice(0, 7) + '-cdp'));
const audit = path.join(qa, 'app');
checkPdfium(audit);
fs.mkdirSync(cache, { recursive: true });
const temp = fs.mkdtempSync(path.join(cache, 'build-'));
const work = ref ? path.join(temp, 'src') : root;
const overlayPath = path.join(temp, 'tauri.qa-overlay.json');
const target = plain(path.join(cache, 'target'));
const env = { CARGO_TARGET_DIR: target, ASH_QA_OVERLAY: overlayPath };
for (const key of Object.keys(process.env)) {
  if (!/^(ASH_GOOGLE_|ASH_PRIVATE_QBANK_ZIP$|TAURI_CONFIG$|CARGO_TARGET_DIR$|ASH_QA_OVERLAY$)/i.test(key)) {
    env[key] = process.env[key];
  }
}
const options = { cwd: work, env, stdio: 'inherit' };
const npm = args => execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], options);

try {
  if (ref) {
    // Worktree detached của clone cục bộ, không ghi cả metadata vào .git của checkout chính.
    git('clone', '--shared', '--no-checkout', '--quiet', root, work);
    git('-C', work, 'checkout', '--quiet', '--detach', refSha);
  }
  need(!fs.existsSync(path.join(work, '.env.local')), 'Dùng -Ref HEAD để build sạch, không nạp OAuth');
  const config = JSON.parse(fs.readFileSync(path.join(work, 'src-tauri/tauri.conf.json'), 'utf8'));
  const overlay = qaOverlay(config, port);
  save(overlayPath, overlay);
  if (!fs.existsSync(path.join(work, 'node_modules/.bin/tauri.cmd'))) {
    npm(['ci', '--prefer-offline', '--no-audit', '--no-fund']);
  }
  const args = ['run', 'tauri', '--', 'build', '--config', '%ASH_QA_OVERLAY%', '--no-bundle'];
  npm(args);
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    '. ./scripts/assert-dist-offline.ps1; Assert-DistOfflineOnly -DistDir ./dist'], options);
  const exe = plain(path.join(target, 'release/ash-app.exe'));
  const binary = fs.readFileSync(exe);
  need(overlay.app.windows.every(w => binary.includes(w.additionalBrowserArgs)), 'EXE thiếu đối số WebView2 của overlay');
  const exeSha256 = sha256(exe);
  fs.mkdirSync(dest, { recursive: true });
  for (const file of ['ash-app.exe', 'pdfium.dll', 'ash-project-root.txt', 'build.json']) {
    plain(path.join(dest, file));
  }
  fs.copyFileSync(exe, path.join(dest, 'ash-app.exe'));
  fs.copyFileSync(path.join(audit, 'pdfium.dll'), path.join(dest, 'pdfium.dll'));
  checkPdfium(dest);
  need(sha256(path.join(dest, 'ash-app.exe')) === exeSha256, 'Sai SHA-256 sau khi chép EXE');
  fs.writeFileSync(path.join(dest, 'ash-project-root.txt'), path.resolve(qa, 'qa-root'));
  save(path.join(dest, 'build.json'), { exeKind: 'qa-cdp-build', refSha, version: config.version,
    port, exeSha256, pdfiumSha256: pdfiumHash, command: 'npm ' + args.join(' ').replace('%ASH_QA_OVERLAY%', overlayPath), overlay });
  console.log(dest, exeSha256);
} finally {
  if (path.dirname(temp) === cache && path.basename(temp).startsWith('build-')) {
    fs.rmSync(plain(temp), { recursive: true, force: true, maxRetries: 3 });
  }
}
