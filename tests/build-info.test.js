const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildMetadata, SOURCE_FILES, sourceFingerprint } = require('../build-info.js');

function createSourceTree(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artist-studio-build-info-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of SOURCE_FILES) {
    const filePath = path.join(root, file);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, `fixture:${file}`);
  }
  return root;
}

test('build metadata identifies the commit, modified checkout, and exact runtime-source fingerprint', (t) => {
  const root = createSourceTree(t);
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'artist-studio-test@example.invalid'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Artist Studio Test'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['commit', '--quiet', '-m', 'test fixture'], { cwd: root });

  const clean = buildMetadata(root);
  assert.match(clean.commit, /^[0-9a-f]{40}$/);
  assert.equal(clean.workingTree, 'clean');
  assert.match(clean.fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(clean.buildId, `${clean.commit.slice(0, 12)}-${clean.fingerprint.slice(0, 12)}`);

  fs.appendFileSync(path.join(root, 'index.html'), '\nmodified fixture');
  const modified = buildMetadata(root);
  assert.equal(modified.commit, clean.commit);
  assert.equal(modified.workingTree, 'modified');
  assert.notEqual(modified.fingerprint, clean.fingerprint);
  assert.notEqual(modified.buildId, clean.buildId);
  assert.equal(sourceFingerprint(root), modified.fingerprint);
});
