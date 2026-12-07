// 只暴露少量受控接口给网页，不开放 Node 能力
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cvDesktop', {
  isDesktop: true,
  platform: process.platform,
  /** items: [{ id, name, size, mime }] */
  prefetch: (items) => ipcRenderer.send('cv:prefetch', items),
  startDrag: (items) => ipcRenderer.send('cv:start-drag', items),
  copy: (items) => ipcRenderer.invoke('cv:copy', items),
  reveal: (item) => ipcRenderer.invoke('cv:reveal', item),
  info: () => ipcRenderer.invoke('cv:info'),
  changeServer: () => ipcRenderer.send('cv:change-server'),
  onToast: (cb) => ipcRenderer.on('cv:toast', (_e, msg) => cb(msg)),
});

contextBridge.exposeInMainWorld('cvSetup', {
  connect: (url) => ipcRenderer.invoke('cv:connect', url),
});
