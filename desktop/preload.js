'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('PosDesktop', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('pos:getInfo'),
  openDataFolder: () => ipcRenderer.invoke('pos:openDataFolder'),
  backupNow: () => ipcRenderer.invoke('pos:backupNow'),
  getPrinters: () => ipcRenderer.invoke('pos:getPrinters'),
  savePdf: defaultFileName => ipcRenderer.invoke('pos:savePdf', defaultFileName),
  printSilent: deviceName => ipcRenderer.invoke('pos:printSilent', deviceName),
  toggleFullscreen: () => ipcRenderer.invoke('pos:toggleFullscreen'),
  isFullscreen: () => ipcRenderer.invoke('pos:isFullscreen'),
  quit: () => ipcRenderer.invoke('pos:quit'),
});
