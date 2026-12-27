'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('boltAI', {
  chat: prompt => ipcRenderer.invoke('boltai:chat', prompt),
  summarize: () => ipcRenderer.invoke('boltai:summarize'),
  clearChat: () => ipcRenderer.invoke('boltai:clear'),
  status: () => ipcRenderer.invoke('boltai:status'),
  close: async () => {
    await ipcRenderer.invoke('boltai:sidebar-toggle', false);
    ipcRenderer.send('boltai:window-hide');
  },
  onProgress: callback => ipcRenderer.on('boltai:setup-progress', (_event, value) => callback(value)),
  onDelta: callback => ipcRenderer.on('boltai:delta', (_event, value) => callback(value)),\n  onReasoningDelta: callback => ipcRenderer.on('boltai:reasoning-delta', (_event, value) => callback(value))
});
