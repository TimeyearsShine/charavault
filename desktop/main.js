// CharaVault 桌面客户端（Electron）
// 界面直接加载你服务器上的 CharaVault 网页；桌面端额外提供：
//   · 把图片 / 语音直接拖出窗口（拖进聊天软件、PS、文件夹等）
//   · Ctrl+C 复制图片到剪贴板
const { app, BrowserWindow, ipcMain, Menu, shell, clipboard, ClipboardItem, nativeImage, session, dialog, protocol, net, nativeTheme } = require('electron');
const { pathToFileURL } = require('node:url');

// 本地素材库里的文件通过 cvlocal:// 提供给页面（需在 app ready 之前注册）
protocol.registerSchemesAsPrivileged([
  { scheme: 'cvlocal', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
]);
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const isMac = process.platform === 'darwin';
const os = require('node:os');
// Windows 11 22H2（build 22621）起支持云母（Mica）材质
const winBuild = process.platform === 'win32' ? Number(os.release().split('.')[2]) || 0 : 0;
const canMica = winBuild >= 22621;
const useMica = () => canMica && readSettings().mica !== false;
const TITLE_H = 60; // 与网页顶栏同高
const overlay = (dark) => ({ color: '#00000000', symbolColor: dark ? '#c9ccd6' : '#3a3d4a', height: TITLE_H });
// 开发调试：用独立的数据目录启动第二个实例
if (process.env.CV_USER_DATA) app.setPath('userData', process.env.CV_USER_DATA);
if (process.env.CV_PICTURES) app.setPath('pictures', process.env.CV_PICTURES);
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
    // 无边框：系统标题栏、菜单栏隐藏，由网页顶栏充当标题栏，右上角保留系统的最小化 / 最大化 / 关闭按钮
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 18, y: 22 } } : { titleBarOverlay: overlay(s.dark !== false) }),
    ...(useMica() ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' } : { backgroundColor: s.dark === false ? '#f5f5f8' : '#0d0e12' }),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      additionalArguments: [...(canMica ? ['--cv-can-mica'] : []), ...(useMica() ? ['--cv-mica'] : [])],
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
  const synced = localPathFor(id);
  if (synced) return Promise.resolve(synced);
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

/* ---------------- 本地素材库（一键下载 / 自动同步） ---------------- */
// 文件按 作品/角色/皮肤/分区/文件名 保存到用户选择的文件夹；
// 之后查看原图、播放语音、拖出、复制都直接读本地文件，不再从服务器 / 网盘读取。
const libraryDir = () => readSettings().libraryDir || '';
const defaultLibraryDir = () => path.join(app.getPath('pictures'), 'CharaVault素材库');
const hostKey = () => {
  try {
    return new URL(serverOrigin()).host.replace(/[^\w.-]+/g, '_');
  } catch {
    return 'default';
  }
};
const indexFile = () => path.join(libraryDir(), '.charavault', `index-${hostKey()}.json`);
let index = null; // id -> { path, size }
function loadIndex() {
  if (index) return index;
  try {
    index = JSON.parse(fs.readFileSync(indexFile(), 'utf8'));
  } catch {
    index = {};
  }
  return index;
}
function saveIndex() {
  if (!libraryDir() || !index) return;
  fs.mkdirSync(path.dirname(indexFile()), { recursive: true });
  fs.writeFileSync(indexFile(), JSON.stringify(index));
}
/** 素材在本地素材库中的完整路径（不存在则返回 null） */
function localPathFor(id) {
  if (!libraryDir()) return null;
  const e = loadIndex()[id];
  if (!e) return null;
  const p = path.join(libraryDir(), e.path);
  try {
    if (fs.statSync(p).size === e.size) return p;
  } catch {}
  return null;
}

const sync = { running: false, again: false, total: 0, done: 0, downloaded: 0, moved: 0, failed: 0, current: '', lastAt: 0, error: '' };
const syncState = () => ({ ...sync, libraryDir: libraryDir(), defaultDir: defaultLibraryDir(), autoSync: !!readSettings().autoSync, synced: libraryDir() ? Object.keys(loadIndex()).length : 0 });
const emitSync = () => win && !win.isDestroyed() && win.webContents.send('cv:sync', syncState());

async function downloadTo(id, dest) {
  const res = await session.defaultSession.fetch(`${serverOrigin()}/api/assets/${id}/file`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const tmp = dest + '.part';
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  await fs.promises.writeFile(tmp, Buffer.from(await res.arrayBuffer()));
  await fs.promises.rename(tmp, dest);
}

async function syncNow() {
  if (!serverOrigin()) return syncState();
  // 还没选文件夹时，使用默认位置（图片\CharaVault素材库），点下载即可开始
  if (!libraryDir()) (writeSettings({ libraryDir: defaultLibraryDir() }), (index = null));
  if (sync.running) return (sync.again = true), syncState();
  Object.assign(sync, { running: true, again: false, total: 0, done: 0, downloaded: 0, moved: 0, failed: 0, current: '', error: '' });
  emitSync();
  try {
    const r = await session.defaultSession.fetch(`${serverOrigin()}/api/sync/manifest`, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status === 401 ? '请先登录' : `HTTP ${r.status}`);
    const { items } = await r.json();
    const idx = loadIndex();
    sync.total = items.length;
    const todo = [];
    for (const it of items) {
      const want = path.join(libraryDir(), it.path);
      const have = idx[it.id] && path.join(libraryDir(), idx[it.id].path);
      let ok = false;
      if (have) {
        try {
          ok = fs.statSync(have).size === it.size;
        } catch {}
      }
      if (ok && have !== want) {
        // 在网页里改了名字 / 分区 / 皮肤：本地文件跟着移动
        try {
          fs.mkdirSync(path.dirname(want), { recursive: true });
          fs.renameSync(have, want);
          idx[it.id] = { path: it.path, size: it.size };
          sync.moved++;
        } catch {
          ok = false;
        }
      }
      if (ok) sync.done++;
      else todo.push(it);
    }
    emitSync();
    let last = Date.now();
    const worker = async () => {
      for (let it; (it = todo.shift()); ) {
        sync.current = it.path;
        try {
          await downloadTo(it.id, path.join(libraryDir(), it.path));
          idx[it.id] = { path: it.path, size: it.size };
          sync.downloaded++;
        } catch {
          sync.failed++;
        }
        sync.done++;
        if (Date.now() - last > 400) (last = Date.now()), emitSync();
        if (sync.downloaded % 20 === 0) saveIndex();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    saveIndex();
  } catch (e) {
    sync.error = e.message;
  }
  Object.assign(sync, { running: false, current: '', lastAt: Date.now() });
  emitSync();
  if (sync.again) setTimeout(syncNow, 500);
  return syncState();
}

/* ---------------- 字体：安装到当前用户 ---------------- */
// 只装给当前用户，不需要管理员权限，也不碰系统自带字体。装过哪些记在 fonts.json，移除时只动自己装的。
const FONT_EXT = /\.(ttf|otf|ttc|otc)$/i;
const fontDir = () => (isMac ? path.join(app.getPath('home'), 'Library', 'Fonts') : path.join(process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Fonts'));
const fontsFile = () => path.join(app.getPath('userData'), 'fonts.json');
function readFonts() {
  try {
    return JSON.parse(fs.readFileSync(fontsFile(), 'utf8'));
  } catch {
    return {};
  }
}
const writeFonts = (all) => fs.writeFileSync(fontsFile(), JSON.stringify(all, null, 2));
const installedIds = () => Object.entries(readFonts()[hostKey()] || {}).filter(([, f]) => fs.existsSync(f.file)).map(([id]) => Number(id));

// 登记到注册表并通知正在运行的软件。要处理的内容从标准输入以 JSON 传入，不拼进命令里。
const FONT_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace CV -Name Font -MemberDefinition '
[DllImport("gdi32.dll", CharSet=CharSet.Unicode)] public static extern int AddFontResourceW(string f);
[DllImport("gdi32.dll", CharSet=CharSet.Unicode)] public static extern bool RemoveFontResourceW(string f);
[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeoutW(IntPtr h, uint m, IntPtr w, IntPtr l, uint f, uint t, out IntPtr r);'
$job = [Console]::In.ReadToEnd() | ConvertFrom-Json
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts')
foreach ($f in $job.remove) { [void][CV.Font]::RemoveFontResourceW($f.file); $key.DeleteValue($f.reg, $false) }
foreach ($f in $job.add) { $key.SetValue($f.reg, $f.file); if ([CV.Font]::AddFontResourceW($f.file) -eq 0) { $key.DeleteValue($f.reg, $false); Write-Output ('FAIL ' + $f.id) } }
$key.Close()
$r = [IntPtr]::Zero
[void][CV.Font]::SendMessageTimeoutW([IntPtr]0xffff, 0x1D, [IntPtr]::Zero, [IntPtr]::Zero, 2, 300, [ref]$r)
Write-Output 'DONE'`;
function registerFonts(job) {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((ok, no) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', FONT_PS], { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', no);
    p.on('close', () => (/DONE/.test(out) ? ok([...out.matchAll(/FAIL (\d+)/g)].map((m) => Number(m[1]))) : no(new Error(err.trim().split('\n')[0] || '系统没有接受字体'))));
    // 全部转成 ASCII，避免系统代码页影响中文路径
    p.stdin.end(JSON.stringify(job).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
  });
}

let fontQueue = Promise.resolve();
const inTurn = (fn) => (fontQueue = fontQueue.then(fn, fn));

async function installFonts(items) {
  const failed = [], add = [];
  const have = new Set(installedIds());
  fs.mkdirSync(fontDir(), { recursive: true });
  for (const it of items) {
    if (have.has(Number(it.id))) continue;
    try {
      if (!FONT_EXT.test(it.name || '')) throw new Error('不是字体文件');
      const src = await ensureLocal(it);
      const buf = await fs.promises.readFile(src);
      if (!['00010000', '4f54544f', '74727565', '74746366'].includes(buf.toString('hex', 0, 4))) throw new Error('不是有效的字体文件');
      // 文件名带上编号，不会覆盖用户自己装的同名字体
      const file = path.join(fontDir(), `CharaVault_${Number(it.id)}_${safeName(it.name)}`);
      await fs.promises.writeFile(file, buf);
      add.push({ id: Number(it.id), file, reg: `${String(it.full || it.name).replace(/[\\\u0000-\u001f]/g, ' ').slice(0, 120)} [CharaVault ${Number(it.id)}] (TrueType)` });
    } catch (e) {
      failed.push({ id: Number(it.id), error: e.message });
    }
  }
  if (add.length) {
    let bad;
    try {
      bad = await registerFonts({ add, remove: [] });
    } catch (e) {
      for (const f of add) fs.rmSync(f.file, { force: true });
      throw e;
    }
    const all = readFonts();
    const mine = (all[hostKey()] ||= {});
    for (const f of add) {
      if (bad.includes(f.id)) fs.rmSync(f.file, { force: true }), failed.push({ id: f.id, error: '系统没有接受这个字体' });
      else mine[f.id] = { file: f.file, reg: f.reg };
    }
    writeFonts(all);
  }
  return { installed: installedIds(), failed };
}

async function removeFonts(ids) {
  const all = readFonts();
  const mine = all[hostKey()] || {};
  const list = ids.map(Number).filter((id) => mine[id]).map((id) => ({ id, ...mine[id] }));
  if (list.length) {
    await registerFonts({ add: [], remove: list });
    for (const f of list) {
      delete mine[f.id];
      try {
        fs.rmSync(f.file, { force: true });
      } catch {} // 正被别的软件占用时文件会留下，但已经不再登记为系统字体
    }
    writeFonts(all);
  }
  return { installed: installedIds(), failed: [] };
}

/* ---------------- IPC ---------------- */
ipcMain.handle('cv:font-state', () => ({ installed: installedIds() }));
ipcMain.handle('cv:font-install', (e, items) => {
  if (!fromServer(e) || !Array.isArray(items)) throw new Error('无效的请求');
  return inTurn(() => installFonts(items.slice(0, 1000)));
});
ipcMain.handle('cv:font-remove', (e, ids) => {
  if (!fromServer(e) || !Array.isArray(ids)) throw new Error('无效的请求');
  return inTurn(() => removeFonts(ids));
});
ipcMain.handle('cv:sync-state', () => syncState());
ipcMain.handle('cv:sync-now', (e) => (fromServer(e) ? syncNow() : syncState()));
ipcMain.handle('cv:sync-config', (e, cfg) => {
  if (!fromServer(e)) return syncState();
  if (cfg && typeof cfg.autoSync === 'boolean') writeSettings({ autoSync: cfg.autoSync });
  return syncState();
});
ipcMain.handle('cv:sync-choose', async (e) => {
  if (!fromServer(e)) return syncState();
  const r = await dialog.showOpenDialog(win, { title: '选择本地素材库文件夹', properties: ['openDirectory', 'createDirectory'], defaultPath: libraryDir() || app.getPath('pictures') });
  if (r.canceled || !r.filePaths[0]) return syncState();
  writeSettings({ libraryDir: r.filePaths[0] });
  index = null;
  return syncState();
});
ipcMain.handle('cv:sync-open', (e) => {
  if (!fromServer(e)) return;
  const d = libraryDir() || defaultLibraryDir();
  fs.mkdirSync(d, { recursive: true });
  return shell.openPath(d);
});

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
// 开关云母效果（重建窗口后生效，这里直接重启应用）
ipcMain.on('cv:mica', (e, on) => {
  if (!fromServer(e) || !canMica) return;
  writeSettings({ mica: !!on });
  app.relaunch();
  app.quit();
});
// 网页切换深色 / 浅色时，同步窗口按钮颜色与云母色调
ipcMain.on('cv:theme', (e, dark) => {
  if (!win || win.isDestroyed()) return;
  dark = !!dark;
  if (readSettings().dark !== dark) writeSettings({ dark });
  nativeTheme.themeSource = dark ? 'dark' : 'light';
  if (!isMac) win.setTitleBarOverlay(overlay(dark));
  if (!useMica()) win.setBackgroundColor(dark ? '#0d0e12' : '#f5f5f8');
});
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
    // 查看原图 / 播放语音：已下载到本地的文件直接读本地
    protocol.handle('cvlocal', (req) => {
      const id = Number(new URL(req.url).pathname.split('/').pop());
      const p = localPathFor(id);
      if (!p) return new Response('not found', { status: 404 });
      return net.fetch(pathToFileURL(p).toString());
    });
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/api/assets/*/file*', 'https://*/api/assets/*/file*'] }, (d, cb) => {
      const m = /^(https?:\/\/[^/]+)\/api\/assets\/(\d+)\/file(\?.*)?$/.exec(d.url);
      if (!m || m[1] !== serverOrigin() || /download=1/.test(m[3] || '') || d.method !== 'GET' || !localPathFor(Number(m[2]))) return cb({});
      cb({ redirectURL: `cvlocal://file/${m[2]}` });
    });
    createWindow();
    app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
  });
  app.on('window-all-closed', () => !isMac && app.quit());
}

process.on('uncaughtException', (err) => {
  dialog.showErrorBox('CharaVault 出错了', String(err && err.stack ? err.stack : err));
});
