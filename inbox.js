// Finds finished guest uploads in the synced Dropbox folder and turns each one into a "job"
// (who, round or square, which photos). Pure Node, no Electron, so it can be tested on its own.
const fs = require('fs');
const path = require('path');

const IMG = /\.(jpe?g|png|webp|gif|bmp)$/i;
const HEIC = /\.(heic|heif)$/i;
const CONTACT = /^_contact( \(\d+\))?\.txt$/i;
const UPLOAD_META_SUFFIX = '.artist-studio.json';
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

function parseContact(text) {
  const o = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([^:]+):\s*(.*)$/.exec(line);
    if (m) o[m[1].trim().toLowerCase()] = m[2].trim();
  }
  const mt = o['magnet type'] || '';
  return {
    name: o.name || '', phone: o.phone || '',
    magnet: /round/i.test(mt) ? 'round' : /square/i.test(mt) ? 'square' : '',
    total: parseInt(o['photos in this upload'] || '0', 10) || 0,
    uploadManifestVersion: parseInt(o['upload metadata version'] || '0', 10) || 0,
    uploaded: o.uploaded || '',
  };
}

function validUploadMetadata(value) {
  return value && value.version === 1 &&
    Number.isSafeInteger(value.bytes) && value.bytes >= 0 &&
    /^[a-f\d]{64}$/i.test(value.sha256 || '') &&
    value.dropbox && value.dropbox.bytes === value.bytes &&
    /^[a-f\d]{64}$/i.test(value.dropbox.content_hash || '') &&
    ((Number.isSafeInteger(value.width) && value.width > 0 && Number.isSafeInteger(value.height) && value.height > 0) ||
      (value.width == null && value.height == null));
}

class Inbox {
  // quietMs: how long a folder must stop changing before it counts as finished (Dropbox syncs file by file)
  constructor({ ledger, quietMs = 25000, now = () => Date.now(), useCtime = true }) {
    this.ledgerPath = ledger; this.quietMs = quietMs; this.now = now; this.useCtime = useCtime;
    this.inflight = new Set();
    this.failed = new Set();
    try { this.done = JSON.parse(fs.readFileSync(ledger, 'utf8')); } catch (e) { this.done = {}; }
  }
  saveLedger() {
    try { fs.mkdirSync(path.dirname(this.ledgerPath), { recursive: true }); fs.writeFileSync(this.ledgerPath, JSON.stringify(this.done, null, 1)); } catch (e) { /* not fatal */ }
  }
  scanFolder(dir, folderName) {
    let files;
    try { files = fs.readdirSync(dir); } catch (e) { return null; }
    const stat0 = f => { try { return fs.statSync(path.join(dir, f)); } catch (e) { return null; } };
    const stat = f => { const st = stat0(f); return st && { mtimeMs: this.useCtime ? Math.max(st.mtimeMs, st.ctimeMs) : st.mtimeMs }; };
    const contacts = files.filter(f => CONTACT.test(f)).map(f => ({ f, t: (stat(f) || { mtimeMs: 0 }).mtimeMs })).sort((a, b) => b.t - a.t);
    if (!contacts.length) return null;                                  // not a guest folder
    let info; try { info = parseContact(fs.readFileSync(path.join(dir, contacts[0].f), 'utf8')); } catch (e) { return null; }
    const newest = Math.max(0, ...files.map(f => (stat(f) || { mtimeMs: 0 }).mtimeMs));
    const done = new Set(this.done[dir] || []);
    const fresh = files.filter(f => IMG.test(f) && !done.has(f)).sort(natural);
    const freshHeic = files.filter(f => HEIC.test(f) && !done.has(f)).sort(natural);
    const metadata = {}, invalidMetadata = [];
    for (const f of fresh.concat(freshHeic)) {
      const metaPath = path.join(dir, f + UPLOAD_META_SUFFIX);
      if (!fs.existsSync(metaPath)) continue;
      try {
        const value = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (validUploadMetadata(value)) metadata[f] = value;
        else invalidMetadata.push(f);
      } catch (e) { invalidMetadata.push(f); }
    }
    return {
      dir, folderName, info, newest, fresh, freshHeic, metadata, invalidMetadata,
      skipped: files.filter(f => !IMG.test(f) && !HEIC.test(f) && !CONTACT.test(f) && !f.endsWith(UPLOAD_META_SUFFIX) && !f.startsWith('.')),
    };
  }
  guestFolders(root) {
    const out = [];
    const dirsOf = p => { try { return fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')); } catch (e) { return []; } };
    const hasContact = p => { try { return fs.readdirSync(p).some(f => CONTACT.test(f)); } catch (e) { return false; } };
    for (const d of dirsOf(root)) {
      const p = path.join(root, d.name);
      if (hasContact(p)) out.push({ dir: p, name: d.name });
      else for (const d2 of dirsOf(p)) { const p2 = path.join(p, d2.name); if (hasContact(p2)) out.push({ dir: p2, name: d2.name }); }
    }
    return out;
  }
  // a plain-language explanation of what is in the folder, shown when you click "Check for new uploads now"
  report(root) {
    const guests = this.guestFolders(root), lines = [];
    let exists = true; try { fs.readdirSync(root); } catch (e) { exists = false; }
    if (!exists) return { ready: 0, lines: ['The folder ' + root + ' cannot be read. Choose it again.'] };
    if (!guests.length) return { ready: 0, lines: ['No guest folders found in ' + root + '. A guest folder is a folder that contains a _contact.txt file, which the upload form creates with the first photo. Choose the folder that contains the guest folders (for example Dropbox/Apps/<your app name>), and make sure Dropbox has finished syncing.'] };
    let ready = 0;
    for (const g of guests) {
      const s = this.scanFolder(g.dir, g.name); if (!s) continue;
      const n = s.fresh.length + s.freshHeic.length, age = Math.round((this.now() - s.newest) / 1000);
      const metadataMissing = n - Object.keys(s.metadata).length - s.invalidMetadata.length;
      let st;
      if (!n) st = 'already handled';
      else if (age * 1000 < this.quietMs) st = n + ' photo(s), still syncing (changed ' + age + ' s ago)';
      else if (s.info.uploadManifestVersion === 1 && metadataMissing > 0) st = 'waiting for upload verification data (' + (n - metadataMissing) + ' of ' + n + ')';
      else if (s.info.uploadManifestVersion === 1 && s.invalidMetadata.length) st = 'invalid upload verification data for ' + s.invalidMetadata.length + ' photo(s)';
      else if (s.info.uploadManifestVersion === 1 && s.info.total && n < s.info.total) st = 'waiting for photos: ' + n + ' of ' + s.info.total + ' have arrived';
      else if (s.info.total && n < s.info.total && age * 1000 < this.quietMs * 6) st = 'waiting for photos: ' + n + ' of ' + s.info.total + ' have arrived';
      else { st = 'ready (' + n + ' photo' + (n === 1 ? '' : 's') + ', ' + (s.info.uploadManifestVersion === 1 ? 'upload files verified on arrival' : 'legacy upload, no file verification metadata') + ', ' + (s.info.magnet || 'no magnet type chosen, square will be used') + ')'; ready++; }
      lines.push(g.name + ': ' + st);
    }
    return { ready, lines };
  }
  // jobs that are finished, new, and not already being handled
  ready(root) {
    const jobs = [];
    for (const g of this.guestFolders(root)) {
      const s = this.scanFolder(g.dir, g.name);
      if (!s || (!s.fresh.length && !s.freshHeic.length)) continue;
      const age = this.now() - s.newest, count = s.fresh.length + s.freshHeic.length;
      if (age < this.quietMs) continue;                                   // still syncing
      if (s.info.uploadManifestVersion === 1 &&
          (s.invalidMetadata.length || Object.keys(s.metadata).length !== count)) continue;
      if (s.info.uploadManifestVersion === 1 && s.info.total && count < s.info.total) continue;
      if (s.info.total && count < s.info.total && age < this.quietMs * 6) continue;   // wait a while for missing photos
      const files = s.fresh.concat(s.freshHeic);
      const key = s.dir + '|' + files.join(',');
      if (this.inflight.has(key) || this.failed.has(key)) continue;
      this.inflight.add(key);
      jobs.push({
        id: key, folder: s.dir, folderName: s.folderName,
        name: s.info.name || s.folderName, phone: s.info.phone, magnet: s.info.magnet || 'square', magnetKnown: !!s.info.magnet,
        total: s.info.total, uploaded: s.info.uploaded, files,
        photos: s.fresh.map(f => path.join(s.dir, f)), heic: s.freshHeic.map(f => path.join(s.dir, f)),
        uploadManifestVersion: s.info.uploadManifestVersion,
        photoMetadata: Object.fromEntries(Object.entries(s.metadata).map(([f, metadata]) => [path.join(s.dir, f), metadata])),
        missing: s.info.total && count < s.info.total ? s.info.total - count : 0,
      });
    }
    return jobs;
  }
  markDone(job) {
    this.done[job.folder] = Array.from(new Set((this.done[job.folder] || []).concat(job.files)));
    this.inflight.delete(job.id);
    this.failed.delete(job.id);
    this.saveLedger();
  }
  fail(job) {
    this.inflight.delete(job.id);
    this.failed.add(job.id);
  }
  retry(job) {
    this.failed.delete(job.id);
  }
}
module.exports = { Inbox, parseContact, validUploadMetadata };
