// 只暴露少量受控接口给网页，不开放 Node 能力
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cvDesktop', {
  isDesktop: true,
  platform: process.platform,
  /** Windows 11 云母背景（主进程决定，网页据此使用半透明背景） */
  mica: process.argv.includes('--cv-mica'),
  canMica: process.argv.includes('--cv-can-mica'),
  setMica: (on) => ipcRenderer.send('cv:mica', on),
  setTheme: (dark) => ipcRenderer.send('cv:theme', dark),
  /** items: [{ id, name, size, mime }] */
  prefetch: (items) => ipcRenderer.send('cv:prefetch', items),
  startDrag: (items) => ipcRenderer.send('cv:start-drag', items),
  copy: (items) => ipcRenderer.invoke('cv:copy', items),
  reveal: (item) => ipcRenderer.invoke('cv:reveal', item),
  info: () => ipcRenderer.invoke('cv:info'),
  changeServer: () => ipcRenderer.send('cv:change-server'),
  onToast: (cb) => ipcRenderer.on('cv:toast', (_e, msg) => cb(msg)),
  // 字体：安装到这台电脑 / 移除。items: [{ id, name, size, full }]，返回 { installed: [id], failed: [{ id, error }] }
  fontState: () => ipcRenderer.invoke('cv:font-state'),
  fontInstall: (items) => ipcRenderer.invoke('cv:font-install', items),
  fontRemove: (ids) => ipcRenderer.invoke('cv:font-remove', ids),
  // 本地素材库
  syncState: () => ipcRenderer.invoke('cv:sync-state'),
  syncNow: () => ipcRenderer.invoke('cv:sync-now'),
  syncConfig: (cfg) => ipcRenderer.invoke('cv:sync-config', cfg),
  syncChoose: () => ipcRenderer.invoke('cv:sync-choose'),
  syncOpen: () => ipcRenderer.invoke('cv:sync-open'),
  onSync: (cb) => ipcRenderer.on('cv:sync', (_e, st) => cb(st)),
});

contextBridge.exposeInMainWorld('cvSetup', {
  connect: (url) => ipcRenderer.invoke('cv:connect', url),
});
