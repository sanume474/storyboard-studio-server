const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('serverWindowAPI', {
  minimize: () => ipcRenderer.invoke('win:minimize'),
  toggleMaximize: () => ipcRenderer.invoke('win:toggleMaximize'),
  close: () => ipcRenderer.invoke('win:close'),
  restartServer: () => ipcRenderer.invoke('server:restart'),
  shutdownServer: () => ipcRenderer.invoke('server:shutdown'),
  checkUpdate: () => ipcRenderer.invoke('server:checkUpdate'),
  openExternal: (url) => ipcRenderer.invoke('server:openExternal', url),
});
