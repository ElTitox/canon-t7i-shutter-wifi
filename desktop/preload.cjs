const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('camera', {
  discover: () => ipcRenderer.invoke('camera:discover'),
  history: () => ipcRenderer.invoke('camera:history'),
  inspect: host => ipcRenderer.invoke('camera:inspect', host),
  save: () => ipcRenderer.invoke('camera:save'),
  savePdf: includeOwner => ipcRenderer.invoke('camera:save-pdf', includeOwner),
  showFile: () => ipcRenderer.invoke('camera:show-file'),
  openProject: () => ipcRenderer.invoke('project:open'),
  onPairing: callback => ipcRenderer.on('camera:pairing', () => callback()),
});
