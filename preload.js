'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('pulse', {
  /* настройки */
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  resetSettings: () => ipcRenderer.invoke('settings:reset'),
  onSettings: (cb) => subscribe('settings:changed', cb),

  /* метрики */
  onMetrics: (cb) => subscribe('metrics', cb),

  /* режим перемещения */
  onEditMode: (cb) => subscribe('overlay:edit-mode', cb),
  getEditMode: () => ipcRenderer.invoke('overlay:edit-state'),
  setEditMode: (on) => ipcRenderer.send('overlay:set-edit', Boolean(on)),

  /* геометрия */
  reportSize: (w, h) => ipcRenderer.send('overlay:size', { w, h }),
  place: (where) => ipcRenderer.invoke('overlay:place', where),
  moveToDisplay: (id) => ipcRenderer.invoke('overlay:display', id),
  listDisplays: () => ipcRenderer.invoke('display:list'),

  /* окно и приложение */
  openSettings: () => ipcRenderer.send('app:open-settings'),
  toggleOverlay: () => ipcRenderer.send('overlay:toggle-visible'),
  quit: () => ipcRenderer.send('app:quit'),
  setAutostart: (on) => ipcRenderer.invoke('app:autostart', on),
});
