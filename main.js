const { app, BrowserWindow, Menu, ipcMain, dialog } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
let helper, win;

function python() {
  const venv = path.join(__dirname, 'ai', 'venv', 'bin', 'python');
  return fs.existsSync(venv) ? venv : 'python3';
}
const AUTOSAVE = () => path.join(app.getPath('userData'), 'autosave.artist.json');

// File access for the page, limited to what the editor needs (the page itself has no Node access)
ipcMain.handle('fs:read', (_e, p) => fs.promises.readFile(p));
ipcMain.handle('fs:exists', (_e, list) => list.map(p => fs.existsSync(p)));
ipcMain.handle('proj:save', async (_e, name, text) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: 'Artist Studio project', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, text);
  return r.filePath;
});
ipcMain.handle('proj:open', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Artist Studio project', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], text: await fs.promises.readFile(r.filePaths[0], 'utf8') };
});
ipcMain.handle('proj:autosave', async (_e, text) => {
  const f = AUTOSAVE();
  await fs.promises.writeFile(f + '.tmp', text);
  await fs.promises.rename(f + '.tmp', f);
  return true;
});
ipcMain.handle('proj:loadauto', async () => {
  try { return await fs.promises.readFile(AUTOSAVE(), 'utf8'); } catch (e) { return null; }
});

app.whenReady().then(() => {
  helper = spawn(python(), [path.join(__dirname, 'ai', 'server.py')], { stdio: 'inherit' });
  // Without an Edit menu macOS ignores Cmd+C / Cmd+V / Cmd+A inside the window
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  win = new BrowserWindow({
    width: 1320, height: 920, title: 'Artist Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  win.loadFile('index1.html');
  // right-click copy / paste menu for text boxes and selected text
  win.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable && !p.selectionText) return;
    Menu.buildFromTemplate([
      { role: 'cut', enabled: p.isEditable }, { role: 'copy' }, { role: 'paste', enabled: p.isEditable },
      { type: 'separator' }, { role: 'selectAll' },
    ]).popup();
  });
});
app.on('window-all-closed', () => { if (helper) helper.kill(); app.quit(); });
