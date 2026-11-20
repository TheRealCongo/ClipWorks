// The install window's only bridge to the main process (main.js: firstRun).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('installer', {
  defaults: () => ipcRenderer.invoke('installer:defaults'),
  browse: (from) => ipcRenderer.invoke('installer:browse', from),
  models: (gpu) => ipcRenderer.invoke('installer:models', gpu),
  install: (opts) => ipcRenderer.invoke('installer:install', opts),
  cancel: () => ipcRenderer.send('installer:cancel'),
  onProgress: (fn) => ipcRenderer.on('installer:progress', (_e, done, total, text) => fn(done, total, text))
});
