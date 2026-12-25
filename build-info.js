const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SOURCE_FILES = [
  'build-info.js',
  'main.js',
  'preload.js',
  'index.html',
  'inbox.js',
  'upload-integrity.js',
  'pdf-icc.js',
  'uploader/worker.js',
  'ai/server.py',
  'package.json',
  'package-lock.json',
];

function sourceFingerprint(appPath) {
  const hash = crypto.createHash('sha256');
  for (const file of SOURCE_FILES) {
    hash.update(file);
    hash.update('\0');
    hash.update(fs.readFileSync(path.join(appPath, file)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function buildMetadata(appPath) {
  const fingerprint = sourceFingerprint(appPath);
  let commit = 'unavailable';
  let workingTree = 'unavailable';

  try {
    commit = execFileSync('git', ['-C', appPath, 'rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    }).trim();
    const status = execFileSync('git', ['-C', appPath, 'status', '--porcelain', '--untracked-files=normal'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,
    });
    workingTree = status.trim() ? 'modified' : 'clean';
  } catch {
    // The source fingerprint remains useful when Git metadata is unavailable.
  }

  const buildId = `${commit === 'unavailable' ? 'nogit' : commit.slice(0, 12)}-${fingerprint.slice(0, 12)}`;
  return { buildId, commit, fingerprint, workingTree };
}

module.exports = { buildMetadata, sourceFingerprint, SOURCE_FILES };
