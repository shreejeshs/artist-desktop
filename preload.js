const { contextBridge, ipcRenderer, webUtils } = require('electron');

// This is the renderer's only Node/Electron bridge.  It deliberately exposes
// named functions rather than ipcRenderer itself so the page never gets direct
// access to Node APIs or arbitrary operating-system commands.
contextBridge.exposeInMainWorld('artistDesk', {
  pathFor: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch (e) { return file && file.path || ''; } },
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  srgbProfile: () => ipcRenderer.invoke('color:srgb-profile'),
  convertHeic: (p, bytes) => ipcRenderer.invoke('image:heic-to-png', p, bytes),
  exists: (list) => ipcRenderer.invoke('fs:exists', list),
  saveText: (name, text) => ipcRenderer.invoke('proj:save', name, text),
  openText: () => ipcRenderer.invoke('proj:open'),
  autosave: (text) => ipcRenderer.invoke('proj:autosave', text),
  loadAuto: () => ipcRenderer.invoke('proj:loadauto'),
  writeProject: (filePath, text) => ipcRenderer.invoke('proj:write', filePath, text),
  getJob: () => ipcRenderer.invoke('job:get'),
  jobDone: () => ipcRenderer.invoke('job:done'),
  jobFailed: () => ipcRenderer.invoke('job:failed'),
  retryJob: () => ipcRenderer.invoke('job:retry'),
  notify: (title, body) => ipcRenderer.invoke('notify', title, body),
  uploadsState: () => ipcRenderer.invoke('uploads:state'),
  uploadsChoose: () => ipcRenderer.invoke('uploads:choose'),
  uploadsWatch: (on) => ipcRenderer.invoke('uploads:watch', on),
  uploadsCheck: () => ipcRenderer.invoke('uploads:check'),
});
