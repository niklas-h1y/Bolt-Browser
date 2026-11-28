const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('splitDivider', { resize: delta => ipcRenderer.send('split:resize', Number(delta) || 0), key: input => ipcRenderer.send('split:key', input) });
