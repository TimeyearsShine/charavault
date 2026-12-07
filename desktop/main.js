// CharaVault 桌面客户端（Electron）
// 界面直接加载你服务器上的 CharaVault 网页；桌面端额外提供：
//   · 把图片 / 语音直接拖出窗口（拖进聊天软件、PS、文件夹等）
//   · Ctrl+C 复制图片到剪贴板
const { app, BrowserWindow, ipcMain, Menu, shell, clipboard, ClipboardItem, nativeImage, session, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const isMac = process.platform === 'darwin';
// 开发调试：用独立的数据目录启动第二个实例
if (process.env.CV_USER_DATA) app.setPath('userData', process.env.CV_USER_DATA);
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const cacheDir = () => path.join(app.getPath('temp'), 'CharaVault-files');
const appIcon = () => nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png'));

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return {};
  }
}
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
  return s;
}
const serverUrl = () => (readSettings().serverUrl || '').replace(/\/+$/, '');
const serverOrigin = () => {
  try {
    return new URL(serverUrl()).origin;
  } catch {
    return '';
  }
};

let win = null;

/* ---------------- 窗口 ---------------- */
function createWindow() {
  const s = readSettings();
  const b = s.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1440,
    height: b.height || 900,
    x: b.x,
    y: b.y,
    minWidth: 960,
    minHeight: 620,
    title: 'CharaVault',
    icon: appIcon(),
    backgroundColor: '#0d0e12',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  if (s.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());

  const saveBounds = () => {
    if (!win || win.isDestroyed()) return;
    writeSettings({ bounds: win.isMaximized() ? readSettings().bounds : win.getBounds(), maximized: win.isMaximized() });
  };
  win.on('close', saveBounds);

  // 新窗口：同源（如「在新标签页打开原文件」）用应用内窗口，其余交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (serverOrigin() && url.startsWith(serverOrigin())) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: appIcon() } };
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // 服务器连不上时回到设置页
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = 被新的跳转打断，忽略
    loadSetup(`无法连接到 ${url}（${desc}）`);
  });

  if (serverUrl()) win.loadURL(serverUrl());
  else loadSetup();
}

function loadSetup(error) {
  win.loadFile(path.join(__dirname, 'setup.html'), { query: { server: serverUrl(), error: error || '' } });
}

function buildMenu() {
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '文件',
      submenu: [
        { label: '更换服务器地址…', click: () => loadSetup() },
        { label: '打开缓存文件夹', click: () => (fs.mkdirSync(cacheDir(), { recursive: true }), shell.openPath(cacheDir())) },
        { label: '清空拖拽缓存', click: clearCache },
        { type: 'separator' },
        isMac ? { role: 'close', label: '关闭窗口' } : { role: 'quit', label: '退出' },
      ],
    },
    { label: '编辑', submenu: [{ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' }, { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' }] },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '刷新' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    { label: '帮助', submenu: [{ label: `CharaVault 桌面版 v${app.getVersion()}`, enabled: false }] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ---------------- 文件缓存（拖出 / 复制用） ---------------- */
const safeName = (s) => String(s || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 150) || 'file';
const pending = new Map(); // id -> Promise<path>

/** 把素材原文件下载到本地缓存，返回本地路径。使用登录后的 Cookie。 */
function ensureLocal(item) {
  const id = Number(item.id);
  if (!Number.isInteger(id) || id <= 0 || !serverOrigin()) return Promise.reject(new Error('无效的素材'));
  const dest = path.join(cacheDir(), String(id), safeName(item.name));
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0 && (!item.size || fs.statSync(dest).size === Number(item.size))) return Promise.resolve(dest);
  if (pending.has(id)) return pending.get(id);
  const p = (async () => {
    const res = await session.defaultSession.fetch(`${serverOrigin()}/api/assets/${id}/file`);
    if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    return dest;
  })().finally(() => pending.delete(id));
  pending.set(id, p);
  return p;
}

function clearCache() {
  try {
    fs.rmSync(cacheDir(), { recursive: true, force: true });
  } catch {}
}

async function dragIcon(file) {
  try {
    const t = await nativeImage.createThumbnailFromPath(file, { width: 128, height: 128 });
    if (!t.isEmpty()) return t;
  } catch {}
  const img = nativeImage.createFromPath(file);
  if (!img.isEmpty()) return img.resize({ width: 128 });
  return appIcon().resize({ width: 64 });
}

const fromServer = (e) => serverOrigin() && e.senderFrame && e.senderFrame.url.startsWith(serverOrigin());

/* ---------------- IPC ---------------- */
// 鼠标按下时预先下载，真正拖动时就能立刻开始
ipcMain.on('cv:prefetch', (e, items) => {
  if (!fromServer(e) || !Array.isArray(items)) return;
  for (const it of items.slice(0, 50)) ensureLocal(it).catch(() => {});
});

// 把文件以系统原生拖拽的方式拖出窗口
ipcMain.on('cv:start-drag', async (e, items) => {
  if (!fromServer(e) || !Array.isArray(items) || !items.length) return;
  try {
    // 系统拖拽必须在鼠标仍按住时开始：文件若在 1.5 秒内没准备好，就先继续下载，提示稍后再拖
    const all = Promise.all(items.slice(0, 50).map(ensureLocal));
    const files = await Promise.race([all, new Promise((r) => setTimeout(() => r(null), 1500))]);
    if (!files) {
      all.catch(() => {});
      e.sender.send('cv:toast', '文件还在下载中，请稍等片刻再拖一次');
      return;
    }
    const icon = await dragIcon(files[0]);
    e.sender.startDrag(files.length === 1 ? { file: files[0], icon } : { file: files[0], files, icon });
  } catch (err) {
    e.sender.send('cv:toast', `拖出失败：${err.message}`);
  }
});

// 复制到剪贴板：图片复制为图像（可直接粘贴进聊天 / PS）；其他文件在 Windows 上复制为文件
ipcMain.handle('cv:copy', async (e, items) => {
  if (!fromServer(e) || !Array.isArray(items) || !items.length) return { ok: false };
  const files = await Promise.all(items.slice(0, 50).map(ensureLocal));
  const first = items[0];
  if (items.length === 1 && /^image\//.test(first.mime || '') && !/gif|svg/.test(first.mime)) {
    const img = nativeImage.createFromPath(files[0]);
    if (!img.isEmpty()) {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
      return { ok: true, as: 'image' };
    }
  }
  if (process.platform === 'win32') {
    // Windows：以文件形式放进剪贴板（资源管理器 / 聊天软件里可直接粘贴文件）
    try {
      const hdrop = Buffer.from(files.join('\0') + '\0\0', 'utf16le');
      await clipboard.write([new ClipboardItem({ 'electron application/osclipboard;format="FileNameW"': new Blob([hdrop]) })]);
      return { ok: true, as: 'file' };
    } catch {}
  }
  await clipboard.writeText(files.join('\n'));
  return { ok: true, as: 'path' };
});

// 在资源管理器 / 访达中显示
ipcMain.handle('cv:reveal', async (e, item) => {
  if (!fromServer(e)) return;
  shell.showItemInFolder(await ensureLocal(item));
});

ipcMain.handle('cv:info', () => ({ version: app.getVersion(), server: serverUrl(), platform: process.platform }));
ipcMain.on('cv:change-server', () => loadSetup());

// 设置页：测试并保存服务器地址
ipcMain.handle('cv:connect', async (_e, raw) => {
  let url = String(raw || '').trim();
  if (!url) return { ok: false, error: '请输入服务器地址' };
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    return { ok: false, error: '地址格式不正确' };
  }
  try {
    const r = await session.defaultSession.fetch(`${origin}/api/config`, { cache: 'no-store' });
    const j = await r.json();
    if (typeof j.maxUploadMB !== 'number') throw new Error();
  } catch {
    return { ok: false, error: `连接失败：${origin} 不是可用的 CharaVault 服务器` };
  }
  writeSettings({ serverUrl: origin });
  win.loadURL(origin);
  return { ok: true };
});

/* ---------------- 启动 ---------------- */
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    if (process.platform === 'win32') app.setAppUserModelId('app.charavault.desktop');
    buildMenu();
    createWindow();
    app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
  });
  app.on('window-all-closed', () => !isMac && app.quit());
}

process.on('uncaughtException', (err) => {
  dialog.showErrorBox('CharaVault 出错了', String(err && err.stack ? err.stack : err));
});
