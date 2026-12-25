const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { File } = require('node:buffer');
const { createHash } = require('node:crypto');
const { Inbox } = require('../inbox.js');
const { verifyUploadedFile } = require('../upload-integrity.js');

const workerPromise = import('../uploader/worker.js');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=', 'base64');

test('guest upload writes byte and dimension metadata that verifies the Dropbox-synced photo', async (t) => {
  const worker = await workerPromise;
  const originalFetch = global.fetch;
  const uploads = [];
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async (url, options) => {
    if (String(url).includes('/oauth2/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    const args = JSON.parse(new Headers(options.headers).get('Dropbox-API-Arg'));
    const body = typeof options.body === 'string'
      ? Buffer.from(options.body)
      : Buffer.from(options.body instanceof ArrayBuffer ? options.body : await new Response(options.body).arrayBuffer());
    const contentHash = await worker.dropboxContentHash(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
    uploads.push({ path: args.path, mode: args.mode, body });
    return Response.json({ path_display: args.path, size: body.length, content_hash: contentHash });
  };

  const form = new FormData();
  form.append('name', 'Integrity Guest');
  form.append('phone', '');
  form.append('magnet', 'square');
  form.append('idx', '0');
  form.append('total', '1');
  form.append('file', new File([png], 'source.png', { type: 'image/png' }));
  const response = await worker.default.fetch(new Request('https://artist.test/upload', { method: 'POST', body: form }), {});
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).width, 1);
  assert.deepEqual(uploads.map((u) => u.mode), ['add', 'overwrite', 'add']);
  assert.deepEqual(uploads[0].body, png);

  const metadata = JSON.parse(uploads[1].body.toString());
  assert.equal(metadata.bytes, png.length);
  assert.equal(metadata.width, 1);
  assert.equal(metadata.height, 1);
  assert.equal(metadata.dropbox.bytes, png.length);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artist-upload-integrity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const guest = path.join(root, 'Integrity Guest');
  fs.mkdirSync(guest);
  fs.writeFileSync(path.join(guest, 'Integrity Guest_001.png'), uploads[0].body);
  fs.writeFileSync(path.join(guest, 'Integrity Guest_001.png.artist-studio.json'), JSON.stringify(metadata));
  fs.writeFileSync(path.join(guest, '_contact.txt'), 'Name: Integrity Guest\nMagnet type: square\nPhotos in this upload: 1\nUpload metadata version: 1\n');

  const inbox = new Inbox({ ledger: path.join(root, 'ledger.json'), quietMs: 0, now: () => Number.MAX_SAFE_INTEGER });
  const [job] = inbox.ready(root);
  assert.ok(job);
  assert.equal(job.uploadManifestVersion, 1);
  const check = await verifyUploadedFile(uploads[0].body, 1, 1, job.photoMetadata[job.photos[0]]);
  assert.equal(check.ok, true);
  assert.equal(check.bytesMatch, true);
  assert.equal(check.dimensionsMatch, true);

  const altered = Buffer.from(uploads[0].body);
  altered[altered.length - 1] ^= 1;
  const failed = await verifyUploadedFile(altered, 1, 1, metadata);
  assert.equal(failed.ok, false);
  assert.equal(failed.bytesMatch, false);
});

test('guest upload fails when Dropbox returns a mismatched stored-file hash', async (t) => {
  const worker = await workerPromise;
  const originalFetch = global.fetch;
  const uploads = [];
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async (url, options) => {
    if (String(url).includes('/oauth2/token')) return Response.json({ access_token: 'test-token', expires_in: 3600 });
    uploads.push(new Headers(options.headers).get('Dropbox-API-Arg'));
    return Response.json({ path_display: '/Mismatch Guest/Mismatch Guest_001.png', size: png.length, content_hash: '0'.repeat(64) });
  };

  const form = new FormData();
  form.append('name', 'Mismatch Guest');
  form.append('magnet', 'square');
  form.append('idx', '0');
  form.append('total', '1');
  form.append('file', new File([png], 'source.png', { type: 'image/png' }));
  const response = await worker.default.fetch(new Request('https://artist.test/upload', { method: 'POST', body: form }), {});

  assert.equal(response.status, 502);
  assert.equal(uploads.length, 1, 'metadata and contact manifest must not be written');
});

test('versioned inbox uploads wait for sidecar verification metadata', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artist-upload-pending-'));
  try {
    const guest = path.join(root, 'Pending Guest');
    fs.mkdirSync(guest);
    fs.writeFileSync(path.join(guest, 'Pending Guest_001.png'), png);
    fs.writeFileSync(path.join(guest, '_contact.txt'), 'Photos in this upload: 1\nUpload metadata version: 1\n');

    const inbox = new Inbox({ ledger: path.join(root, 'ledger.json'), quietMs: 0, now: () => Number.MAX_SAFE_INTEGER });
    assert.deepEqual(inbox.ready(root), []);
    assert.match(inbox.report(root).lines[0], /waiting for upload verification data/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('versioned inbox waits for declared photos and permits explicit retry after failure', async (t) => {
  const worker = await workerPromise;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'artist-upload-retry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const guest = path.join(root, 'Retry Guest');
  fs.mkdirSync(guest);
  const digest = createHash('sha256').update(png).digest('hex');
  const metadata = {
    version: 1,
    bytes: png.length,
    sha256: digest,
    width: 1,
    height: 1,
    dropbox: {
      bytes: png.length,
      content_hash: await worker.dropboxContentHash(png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)),
    },
  };
  const writePhoto = (name) => {
    fs.writeFileSync(path.join(guest, name), png);
    fs.writeFileSync(path.join(guest, name + '.artist-studio.json'), JSON.stringify(metadata));
  };
  fs.writeFileSync(path.join(guest, '_contact.txt'), 'Photos in this upload: 2\nUpload metadata version: 1\n');
  writePhoto('Retry Guest_001.png');

  const inbox = new Inbox({ ledger: path.join(root, 'ledger.json'), quietMs: 0, now: () => Number.MAX_SAFE_INTEGER });
  assert.deepEqual(inbox.ready(root), [], 'one valid photo must not satisfy a two-photo manifest');
  assert.match(inbox.report(root).lines[0], /waiting for photos: 1 of 2/);

  writePhoto('Retry Guest_002.png');
  const [job] = inbox.ready(root);
  assert.ok(job);
  inbox.fail(job);
  assert.deepEqual(inbox.ready(root), [], 'failed jobs must not reopen automatically');
  inbox.retry(job);
  const [retried] = inbox.ready(root);
  assert.ok(retried, 'explicit retry must make the job available again');
  inbox.markDone(retried);
  assert.deepEqual(inbox.ready(root), [], 'completed photo filenames must not reopen');
});

test('upload verification rejects mismatched resolution but accepts EXIF orientation swaps', async () => {
  const worker = await workerPromise;
  const bytes = new Uint8Array([1, 2, 3]);
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  const metadata = {
    version: 1, bytes: 3, sha256, width: 4000, height: 3000,
    dropbox: { bytes: 3, content_hash: await worker.dropboxContentHash(bytes.buffer) },
  };
  assert.equal((await verifyUploadedFile(bytes, 3000, 4000, metadata)).ok, true);
  assert.equal((await verifyUploadedFile(bytes, 2000, 1500, metadata)).ok, false);
});

test('Dropbox upload parser reads JPEG dimensions and safely rejects malformed input', async () => {
  const worker = await workerPromise;
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xd0, 0x0f, 0xa0, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00]);
  assert.deepEqual(worker.imageDimensions(jpeg.buffer, 'image/jpeg'), { width: 4000, height: 720 });
  assert.equal(worker.imageDimensions(new Uint8Array([0xff, 0xd8]).buffer, 'image/jpeg'), null);
});

test('Dropbox content hash follows its 4 MiB block-hash algorithm', async () => {
  const worker = await workerPromise;
  const data = Buffer.alloc(4 * 1024 * 1024 + 3, 0x5a);
  const blocks = [];
  for (let offset = 0; offset < data.length; offset += 4 * 1024 * 1024) {
    blocks.push(createHash('sha256').update(data.subarray(offset, offset + 4 * 1024 * 1024)).digest());
  }
  const expected = createHash('sha256').update(Buffer.concat(blocks)).digest('hex');
  assert.equal(await worker.dropboxContentHash(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)), expected);
});
