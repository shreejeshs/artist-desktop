const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('artistDesk', {
  pathFor: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch (e) { return file && file.path || ''; } },
  readFile: (p) => ipcRenderer.invoke('fs:read', p),
  exists: (list) => ipcRenderer.invoke('fs:exists', list),
  saveText: (name, text) => ipcRenderer.invoke('proj:save', name, text),
  openText: () => ipcRenderer.invoke('proj:open'),
  autosave: (text) => ipcRenderer.invoke('proj:autosave', text),
  loadAuto: () => ipcRenderer.invoke('proj:loadauto'),
});
