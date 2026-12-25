const { app, BrowserWindow, Menu, ipcMain, dialog, Notification, shell, nativeImage } = require('electron');
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Inbox } = require('./inbox.js');
const { buildMetadata } = require('./build-info.js');

// Main-process responsibilities:
// 1. Create secure Electron windows and expose only allow-listed file operations.
// 2. Persist settings, autosaves, projects, and guest-upload ledger data.
// 3. Watch the configured Dropbox inbox and open one layout window per upload.
// 4. Start the local AI helper used for subject detection and image extension.
const ICON = path.join(__dirname, 'assets', 'icon.png');
const mac = process.platform === 'darwin';
let helper = null, inbox = null, checking = false;
const jobs = new Map();                                    // window id -> the guest upload that window is handling
let settings = { watch: true, inbox: '', projectsDir: path.join(os.homedir(), 'Documents', 'Artist Studio Projects') };

const sessionFile = () => path.join(app.getPath('userData'), 'autosave.artist.json');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() { try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; } catch (e) { /* first run */ } }
function saveSettings() {
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 1)); } catch (e) { /* not fatal */ }
  buildMenu();
}
function python() {
  const venv = path.join(__dirname, 'ai', 'venv', 'bin', 'python');
  return fs.existsSync(venv) ? venv : 'python3';
}

// ---- file access for the page (the page itself has no Node access) ----
ipcMain.handle('fs:read', (_e, p) => fs.promises.readFile(p));
ipcMain.handle('fs:exists', (_e, list) => list.map(p => fs.existsSync(p)));
ipcMain.handle('color:srgb-profile', async () => {
  const profilePath = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
  try {
    return Uint8Array.from(await fs.promises.readFile(profilePath));
  } catch (error) {
    throw new Error('Could not read the macOS sRGB ICC profile.', { cause: error });
  }
});
// Decode HEIC/HEIF to full-resolution PNG for Chromium; never rewrite the source photo.
ipcMain.handle('image:heic-to-png', async (_e, sourcePath, sourceBytes) => {
  const hasPath = typeof sourcePath === 'string' && sourcePath.length > 0;
  if (hasPath && !/\.(heic|heif)$/i.test(sourcePath)) throw new Error('Expected a HEIC or HEIF photo.');
  if (!hasPath && !(sourceBytes instanceof ArrayBuffer) && !ArrayBuffer.isView(sourceBytes)) {
    throw new Error('The HEIC photo could not be read.');
  }
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'artist-studio-heic-'));
  const inputPath = hasPath ? sourcePath : path.join(tempDir, 'source.heic');
  const outputPath = path.join(tempDir, 'decoded.png');
  try {
    if (!hasPath) await fs.promises.writeFile(inputPath, Buffer.from(sourceBytes));
    await new Promise((resolve, reject) => {
      execFile('/usr/bin/sips', ['-s', 'format', 'png', inputPath, '--out', outputPath], (error) => {
        if (error) reject(new Error('macOS could not decode this HEIC/HEIF photo.'));
        else resolve();
      });
    });
    return new Uint8Array(await fs.promises.readFile(outputPath));
  } finally {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
});
ipcMain.handle('proj:save', async (e, name, text) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(settings.projectsDir, name), filters: [{ name: 'Artist Studio project', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, text);
  return r.filePath;
});
ipcMain.handle('proj:open', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { defaultPath: settings.projectsDir, properties: ['openFile'], filters: [{ name: 'Artist Studio project', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], text: await fs.promises.readFile(r.filePaths[0], 'utf8') };
});
async function writeAtomic(f, text) {
  await fs.promises.mkdir(path.dirname(f), { recursive: true });
  await fs.promises.writeFile(f + '.tmp', text);
  await fs.promises.rename(f + '.tmp', f);
}
// a guest-upload window keeps saving into its own project file; every other window uses the session file
ipcMain.handle('proj:autosave', async (e, text) => { const job = jobs.get(e.sender.id); await writeAtomic(job ? job.projectPath : sessionFile(), text); return true; });
ipcMain.handle('proj:loadauto', async () => { try { return await fs.promises.readFile(sessionFile(), 'utf8'); } catch (e) { return null; } });
ipcMain.handle('proj:write', async (_e, filePath, text) => { await writeAtomic(filePath, text); return filePath; });
ipcMain.handle('job:get', (e) => jobs.get(e.sender.id) || null);
ipcMain.handle('job:done', (e) => { const job = jobs.get(e.sender.id); if (job && inbox) inbox.markDone(job); return true; });
ipcMain.handle('job:failed', (e) => { const job = jobs.get(e.sender.id); if (job && inbox) inbox.fail(job); return true; });
ipcMain.handle('job:retry', (e) => {
  const job = jobs.get(e.sender.id);
  if (!job || !inbox) return false;
  inbox.retry(job);
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win) win.close();
  setTimeout(() => checkInbox(true), 100);
  return true;
});
ipcMain.handle('notify', (_e, title, body) => { if (Notification.isSupported()) new Notification({ title, body }).show(); return true; });

// ---- windows: one Artist Studio window per guest upload, plus the normal one ----
function createWindow(job) {
  const win = new BrowserWindow({
    width: 1320, height: 920, icon: ICON, title: job ? 'Artist Studio – ' + job.name : 'Artist Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  const id = win.webContents.id;
  if (job) jobs.set(id, job);
  win.on('closed', () => jobs.delete(id));
  win.loadFile('index.html');
  win.webContents.on('page-title-updated', (ev) => ev.preventDefault());
  win.webContents.on('context-menu', (_e, p) => {            // right-click copy / paste for text boxes and selected text
    if (!p.isEditable && !p.selectionText) return;
    Menu.buildFromTemplate([{ role: 'cut', enabled: p.isEditable }, { role: 'copy' }, { role: 'paste', enabled: p.isEditable }, { type: 'separator' }, { role: 'selectAll' }]).popup();
  });
  return win;
}

// ---- watching the synced Dropbox folder for finished guest uploads ----
const safeFile = (s) => String(s).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Guest';
function projectPathFor(job) {
  fs.mkdirSync(settings.projectsDir, { recursive: true });
  const base = safeFile(job.name) + ' - ' + job.magnet;
  let p = path.join(settings.projectsDir, base + '.json'), n = 2;
  while (fs.existsSync(p)) p = path.join(settings.projectsDir, base + ' (' + n++ + ').json');
  return p;
}
async function prepareJob(job) {
  job.photos = job.photos.concat(job.heic).sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true, sensitivity: 'base' }));
  job.projectPath = projectPathFor(job);
  return job;
}
async function checkInbox(force) {
  if (checking || (!force && !settings.watch) || !settings.inbox || !inbox) return 0;
  checking = true;
  let opened = 0;
  try {
    for (const job of inbox.ready(settings.inbox)) {
      try {
        await prepareJob(job);
        createWindow(job);
        opened++;
        await new Promise((r) => setTimeout(r, 2000));        // open them one after another
      } catch (e) {
        inbox.fail(job);
        console.error('could not prepare guest upload:', e);
      }
    }
  } catch (e) { console.error('inbox check failed:', e); } finally { checking = false; }
  return opened;
}
// where Dropbox usually lives on a Mac (newer macOS keeps it in Library/CloudStorage)
function dropboxCandidates() {
  const home = os.homedir(), roots = [path.join(home, 'Dropbox')];
  try { for (const d of fs.readdirSync(path.join(home, 'Library', 'CloudStorage'))) if (/^Dropbox/i.test(d)) roots.push(path.join(home, 'Library', 'CloudStorage', d)); } catch (e) { /* none */ }
  const out = [];
  for (const r of roots) {
    if (!fs.existsSync(r)) continue;
    out.push(r);
    try { for (const d of fs.readdirSync(path.join(r, 'Apps'), { withFileTypes: true })) if (d.isDirectory()) out.push(path.join(r, 'Apps', d.name)); } catch (e) { /* no Apps folder */ }
  }
  return out;
}
function autoDetectInbox() {
  if (settings.inbox || !inbox) return;
  const hits = dropboxCandidates().filter((p) => inbox.guestFolders(p).length > 0);
  if (hits.length === 1) { settings.inbox = hits[0]; saveSettings(); }
}
const uploadsState = () => ({ inbox: settings.inbox, watch: !!settings.watch, projectsDir: settings.projectsDir });
ipcMain.handle('uploads:state', () => uploadsState());
ipcMain.handle('uploads:choose', async () => {
  const cands = dropboxCandidates();
  const f = await chooseFolder('Choose the Dropbox folder that holds the guest folders', settings.inbox || cands.find((p) => /Apps/.test(p)) || cands[0] || path.join(os.homedir(), 'Dropbox'));
  if (f) { settings.inbox = f; saveSettings(); checkInbox(); }
  return uploadsState();
});
ipcMain.handle('uploads:watch', (_e, on) => { settings.watch = !!on; saveSettings(); if (settings.watch) checkInbox(); return uploadsState(); });
ipcMain.handle('uploads:check', async () => {
  if (!settings.inbox) return { ok: false, text: 'No uploads folder chosen yet. Use File → Choose uploads folder…' };
  const rep = inbox.report(settings.inbox);
  const opened = await checkInbox(true);
  return { ok: true, text: 'Looked in ' + settings.inbox + ': ' + rep.lines.join(' | ') + (opened ? ' → opened ' + opened + ' window' + (opened > 1 ? 's' : '') + '.' : '') };
});

// ---- menus ----
async function chooseFolder(title, current) {
  const r = await dialog.showOpenDialog({ title, defaultPath: current || os.homedir(), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}
function showBuildInformation() {
  const build = buildMetadata(app.getAppPath());
  return dialog.showMessageBox({
    type: 'info',
    title: 'Artist Studio build information',
    message: 'Artist Studio',
    detail: `Version: ${app.getVersion()}\nBuild ID: ${build.buildId}\nGit commit: ${build.commit}\nGit working tree: ${build.workingTree}\nRuntime source SHA-256: ${build.fingerprint}\nApplication path: ${app.getAppPath()}\nElectron: ${process.versions.electron}`,
  });
}
function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    {
      label: 'Uploads', submenu: [
        { label: settings.inbox ? 'Uploads folder: ' + settings.inbox : 'No uploads folder chosen yet', enabled: false },
        { label: 'Choose uploads folder…', click: async () => { const f = await chooseFolder('Choose the synced Dropbox folder that guests upload into', settings.inbox || path.join(os.homedir(), 'Dropbox')); if (f) { settings.inbox = f; saveSettings(); checkInbox(); } } },
        { label: 'Watch for new uploads', type: 'checkbox', checked: !!settings.watch, click: (m) => { settings.watch = m.checked; saveSettings(); if (settings.watch) checkInbox(); } },
        { label: 'Check for new uploads now', click: () => checkInbox() },
        { type: 'separator' },
        { label: 'Start Artist Studio at login', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked }) },
        { label: 'Open projects folder', click: () => { fs.mkdirSync(settings.projectsDir, { recursive: true }); shell.openPath(settings.projectsDir); } },
        { label: 'Choose projects folder…', click: async () => { const f = await chooseFolder('Where should guest projects be saved?', settings.projectsDir); if (f) { settings.projectsDir = f; saveSettings(); } } },
      ],
    },
    { label: 'Help', submenu: [{ label: 'Build information…', click: showBuildInformation }] },
    { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
}

app.whenReady().then(() => {
  loadSettings();
  if (mac) app.setAboutPanelOptions({ applicationName: 'Artist Studio', applicationVersion: app.getVersion() });
  inbox = new Inbox({ ledger: path.join(app.getPath('userData'), 'inbox-ledger.json'), quietMs: 25000 });
  autoDetectInbox();
  helper = spawn(python(), [path.join(__dirname, 'ai', 'server.py')], { stdio: 'inherit' });
  if (mac && app.dock) { try { app.dock.setIcon(nativeImage.createFromPath(ICON)); } catch (e) { /* cosmetic */ } }
  buildMenu();
  createWindow(null);
  setTimeout(checkInbox, 3000);
  setInterval(checkInbox, 15000);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(null); });
});
// Like other Mac apps, closing the last window keeps Artist Studio running so it can keep watching; quit with Cmd+Q
app.on('window-all-closed', () => { if (!mac) app.quit(); });
app.on('before-quit', () => { if (helper) helper.kill(); });
