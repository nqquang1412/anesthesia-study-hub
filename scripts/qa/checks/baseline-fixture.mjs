import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { plain, root } from '../shared/common.mjs';

// Mỗi test chỉ dọn thư mục riêng vừa tạo trong artifacts của worktree.
export function fixtureDir(t) {
  const parent = plain(path.join(root, 'artifacts'));
  fs.mkdirSync(parent, { recursive: true });
  const dir = fs.mkdtempSync(path.join(parent, 'test-baseline-'));
  t.after(() => {
    assert.equal(path.dirname(plain(dir)), parent);
    assert.match(path.basename(dir), /^test-baseline-[\w-]+$/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
