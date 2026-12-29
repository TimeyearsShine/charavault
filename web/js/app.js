import {
  icon, $, $$, esc, h, api, toast, showMenu, closeMenu, confirmDialog, promptDialog, debounce, seeded,
  fmtSize, fmtDur, fmtDate, timeAgo, thumbUrl, fileUrl, KIND_ICON, KIND_NAME, CHAR_SECTIONS, IP_SECTIONS, SECTION_NAME,
  coverUrl, uploadCover, removeCover, pickImageFile, cropSquare, KIND_META, kindMeta, voiceInfo, onEnter, fontSample,
} from './lib.js';
import { openUpload, quickUpload, characterModal, ipModal, categoryModal, settingsModal, baiduImport, lightbox, toggleTransfers, renderTransfers, bulkImport, dropNotes, isUploading, uploadBgm, importBgmFolders, uploadFonts, splitFonts } from './dialogs.js';
import { morph, updateList, transition, visible, reduced, spring, leave } from './motion.js';

/* ================= 状态 ================= */
export const S = {
  me: null,
  cfg: {},
  lib: { ips: [], characters: [], skins: [], bgmCats: [], categories: [], tags: [], stats: {} },
  folds: JSON.parse(localStorage.getItem('cv-folds') || 'null') || Object.fromEntries(JSON.parse(localStorage.getItem('cv-collapsed') || '[]').map((id) => ['ip:' + id, true])),
  baidu: { enabled: false, bound: false },
  view: JSON.parse(sessionStorage.getItem('cv-view') || '{"type":"all"}'),
  q: '',
  kind: 'all',
  sort: localStorage.getItem('cv-sort') || 'newest',
  size: Number(localStorage.getItem('cv-size')) || 230,
  items: [],
  total: 0,
  loading: false,
  sel: new Set(),
  anchor: null,
  audio: null,
  playingId: null,
  online: false,
};
const loaded = new Set(); // 已加载过的缩略图，避免重绘闪烁
/** 桌面客户端（Electron）提供的接口；在浏览器里为 undefined */
const DESK = window.cvDesktop;
/** 与当前网页配套的客户端版本；更旧的客户端会在侧栏提示更新 */
const DESKTOP_VERSION = '1.9.0';
const deskItem = (a) => ({ id: a.id, name: a.name, size: a.size, mime: a.mime });
async function copySelected(ids = [...S.sel]) {
  if (!DESK || !ids.length) return;
  try {
    const r = await DESK.copy(ids.map(itemById).filter(Boolean).map(deskItem));
    if (r?.ok) toast(r.as === 'image' ? '图片已复制，可以直接粘贴' : `已复制 ${ids.length} 个文件`);
  } catch (e) {
    toast('复制失败：' + e.message, 'err');
  }
}
/* 桌面版本地素材库：同步状态 */
export function syncMiniHtml() {
  const st = S.sync;
  if (!DESK || !st) return '';
  if (!st.libraryDir) return `<div class="row"><span>${icon('download', 'sm')}本地素材库</span><a style="color:var(--accent);cursor:pointer" data-act="local">一键下载</a></div>`;
  if (!st.running && !st.error) return '';
  const text = st.running ? `下载中 ${st.done}/${st.total}` : st.error ? '<span style="color:var(--danger)">同步失败</span>' : `${st.synced} 个已下载`;
  return `<div class="row" data-act="local" style="cursor:pointer"><span>${icon('download', 'sm')}本地素材库</span><span>${text}</span></div>
    ${st.running && st.total ? `<div class="bar"><i style="width:${((st.done / st.total) * 100).toFixed(1)}%"></i></div>` : ''}`;
}
if (DESK) {
  DESK.onToast((m) => toast(m, 'err'));
  DESK.onSync?.((st) => {
    const wasRunning = S.sync?.running;
    S.sync = st;
    if (wasRunning !== st.running) renderSide();
    const box = document.getElementById('sync-mini');
    if (box) box.innerHTML = syncMiniHtml();
    window.dispatchEvent(new CustomEvent('cv:sync', { detail: st }));
    if (wasRunning && !st.running && st.error) toast('本地下载失败：' + st.error, 'err', 6000);
    if (wasRunning && !st.running && (st.downloaded || st.moved)) toast(`本地素材库已更新：下载 ${st.downloaded} 个${st.moved ? `，移动 ${st.moved} 个` : ''}${st.failed ? `，${st.failed} 个失败` : ''}`);
  });
  document.documentElement.classList.add('desktop', 'plat-' + DESK.platform);
  if (DESK.setTheme) document.documentElement.classList.add('frameless'); // 1.4.0 起无系统标题栏
  if (DESK.mica) document.documentElement.classList.add('mica');
  DESK.setTheme?.(document.documentElement.dataset.theme === 'dark');
}
const PAGE = 120;

/* ---- 折叠：侧栏分区、作品、BGM 分组共用。状态只存在本机，不跨设备同步 ---- */
const SHUT_BY_DEFAULT = new Set(['s:cat', 's:storage', 's:tag']);
const isShut = (key) => S.folds[key] ?? SHUT_BY_DEFAULT.has(key);
function setFold(key, shut) {
  S.folds[key] = shut;
  localStorage.setItem('cv-folds', JSON.stringify(S.folds));
  const el = $(`[data-key="${key}"]`);
  el?.classList.toggle('shut', shut);
  $(`[data-fold="${key}"]`, el || document)?.setAttribute('aria-expanded', !shut);
  // 收进去的歌不再保持选中，免得误操作看不见的素材
  if (shut && el?.classList.contains('bgrp') && $$('.card.sel', el).length) {
    for (const c of $$('.card.sel', el)) S.sel.delete(Number(c.dataset.id));
    updateCards();
    renderInspector();
    renderBatch();
  }
}
const openGroups = () => $$('#grid .bgrp[data-key]:not(.is-empty)');
function syncFoldAll() {
  const b = $('[data-act="fold-all"]');
  if (!b) return;
  const gs = openGroups();
  b.classList.toggle('hidden', !gs.length || !!S.q);
  b.textContent = gs.some((g) => !g.classList.contains('shut')) ? '全部收起' : '全部展开';
}

export const charById = (id) => S.lib.characters.find((c) => c.id === id);
export const catById = (id) => S.lib.categories.find((c) => c.id === id);
export const bgmById = (id) => S.lib.bgmCats.find((c) => c.id === id);
export const ipById = (id) => S.lib.ips.find((c) => c.id === id);
const itemById = (id) => S.items.find((a) => a.id === id);
/** 当前是否在“文件夹”视图（角色 / 精灵 / 作品），这些视图一次性加载全部素材 */
const isFolderView = () => ['character', 'ip'].includes(S.view.type);
const curChar = () => (S.view.type === 'character' ? charById(S.view.id) : null);
export const skinsOf = (charId) => S.lib.skins.filter((k) => k.characterId === charId);
export const skinById = (id) => S.lib.skins.find((k) => k.id === id);
/** 当前角色页选中的皮肤：'base' = 原皮，否则为皮肤 id */
const curSkin = () => (S.view.type === 'character' && S.view.skin && S.view.skin !== 'base' && skinById(S.view.skin) ? S.view.skin : 'base');
const skinName = (sk) => (sk === 'base' || !sk ? '原皮' : skinById(sk)?.name || '原皮');
/** 当前视图对应的上传预设：上传后自动放进这个文件夹 */
export function viewPreset(section) {
  const c = curChar();
  if (c) {
    const sk = c.kind !== 'character' ? 'base' : curSkin();
    const who = c.name + (sk !== 'base' ? ` · ${skinName(sk)}` : '');
    return { characterIds: [c.id], ipId: null, skinId: sk === 'base' ? null : sk, section: c.kind !== 'character' ? undefined : section || 'auto', label: who + (section ? ` · ${SECTION_NAME[section]}` : '') };
  }
  if (S.view.type === 'bgm') return { characterIds: [], section: 'bgm', bgmId: bgmById(S.view.id)?.id || null, label: `BGM${bgmById(S.view.id) ? ' · ' + bgmById(S.view.id).name : ''}` };
  if (S.view.type === 'ip') return { characterIds: [], ipId: S.view.id, section: section || 'other', label: (ipById(S.view.id)?.name || '') + ` · ${SECTION_NAME[section || 'other']}` };
  return null;
}

const SORTS = { newest: '最新添加', oldest: '最早添加', updated: '最近修改', name: '名称', size: '文件大小', rating: '评分' };
const KINDS = [['all', '全部', 'grid'], ['image', '图片', 'image'], ['audio', '音频', 'music'], ['video', '视频', 'video'], ['other', '其他', 'file']];

/* ================= 启动 ================= */
async function boot() {
  S.cfg = await api('/config').catch(() => ({}));
  try {
    S.me = await api('/me');
  } catch {
    return renderAuth();
  }
  renderShell();
  await Promise.all([loadLibrary(), loadBaidu()]);
  await loadItems({ swap: {} });
  connectEvents();
  if (DESK) {
    const v = (await DESK.info().catch(() => null))?.version || '0';
    S.oldDesktop = v.localeCompare(DESKTOP_VERSION, undefined, { numeric: true }) < 0 ? v : null;
    renderSide();
  }
  if (canInstall) {
    S.fontsOn = new Set((await DESK.fontState().catch(() => ({ installed: [] }))).installed);
    renderGrid({ animate: false });
  }
  if (DESK?.syncState) {
    S.sync = await DESK.syncState();
    renderSide();
    if (S.sync.autoSync) DESK.syncNow();
  }
  handleCallbackParams();
}

window.addEventListener('cv:unauthorized', () => {
  if (S.me) {
    S.me = null;
    renderAuth();
  }
});

function handleCallbackParams() {
  const p = new URLSearchParams(location.search);
  if (!p.has('baidu')) return;
  if (p.get('baidu') === 'ok') toast('百度网盘绑定成功');
  else toast(p.get('msg') || '百度网盘绑定失败', 'err', 5000);
  history.replaceState(null, '', '/');
  loadBaidu().then(() => settingsModal('baidu'));
}

/* ================= 登录 ================= */
function renderAuth(mode = 'login') {
  const reg = mode === 'register';
  const root = $('#root');
  root.innerHTML = `<div class="auth"><form class="auth-card" autocomplete="on">
    <div class="logo"><svg viewBox="0 0 24 24">${'<path d="M6 18.2 12 5.7l6 12.5M8.6 13.2h6.8"/>'}</svg></div>
    <h1>${reg ? '创建账号' : '欢迎回来'}</h1>
    <p class="sub">${reg ? '注册后即可在任意设备同步你的角色素材库' : '登录 CharaVault，管理你的角色素材'}</p>
    <div class="field"><label>用户名</label><input class="input" name="username" autocomplete="username" required></div>
    <div class="field"><label>密码</label><input class="input" name="password" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" required></div>
    ${reg ? '<div class="field"><label>确认密码</label><input class="input" name="password2" type="password" autocomplete="new-password" required></div>' : ''}
    <div class="form-error"></div>
    <button class="btn primary block" style="height:42px">${reg ? '注册并进入' : '登录'}</button>
    ${S.cfg.allowRegister ? `<div class="switch">${reg ? '已有账号？<a data-sw>去登录</a>' : '还没有账号？<a data-sw>立即注册</a>'}</div>` : ''}
  </form></div>`;
  const f = $('form', root);
  $('[data-sw]', root)?.addEventListener('click', () => renderAuth(reg ? 'login' : 'register'));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    const err = $('.form-error', f);
    if (reg && d.password !== d.password2) return (err.textContent = '两次输入的密码不一致');
    const btn = $('button.primary', f);
    btn.disabled = true;
    try {
      await api(reg ? '/auth/register' : '/auth/login', { method: 'POST', body: { username: d.username.trim(), password: d.password } });
      location.reload();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  };
  setTimeout(() => $('input', f).focus(), 50);
}

/* ================= 框架 ================= */
function renderShell() {
  $('#root').innerHTML = `<div class="app ${localStorage.getItem('cv-side') === 'off' ? 'side-off' : ''}">
    <aside class="sidebar" id="side"></aside>
    <main class="main">
      <header class="topbar" id="top"></header>
      <div class="content" id="content">
        <div id="hero"></div>
        <div class="toolbar2" id="toolbar"></div>
        <div class="content-inner"><div id="grid"></div><div class="load-more" id="more"></div></div>
      </div>
      <div id="player"></div>
      <div id="batch"></div>
    </main>
    <aside class="inspector closed" id="insp"></aside>
  </div>`;
  bindGlobal();
  renderSide();
  renderTop();
  renderToolbar();
}

/* ================= 数据加载 ================= */
export async function loadLibrary() {
  S.lib = await api('/library');
  // 当前查看的角色 / 分类被删除时回到全部
  if (
    (S.view.type === 'character' && !charById(S.view.id)) ||
    (S.view.type === 'category' && !catById(S.view.id)) ||
    (S.view.type === 'ip' && !ipById(S.view.id)) ||
    (S.view.type === 'bgm' && Number(S.view.id) && !bgmById(S.view.id))
  ) setView({ type: 'all' });
  renderSide();
  renderHero();
  renderTop();
}

export async function loadBaidu() {
  S.baidu = await api('/baidu/status').catch(() => ({ enabled: false }));
  renderSide();
}

function viewQuery() {
  const v = S.view;
  const q = { sort: S.sort, kind: S.kind, q: S.q };
  if (v.type === 'favorite') q.favorite = 1;
  if (v.type === 'uncategorized') q.category = 'none';
  if (v.type === 'nochar') q.character = 'none';
  if (v.type === 'trash') q.trash = 1;
  if (v.type === 'character') q.character = v.id;
  if (v.type === 'ip') q.ip = v.id;
  if (v.type === 'bgm') (q.bgm = v.id || 'any'), (q.kind = '');
  if (v.type === 'font') (q.font = 1), (q.kind = '');
  if (v.type === 'category') q.category = v.id;
  if (v.type === 'tag') q.tag = v.id;
  if (v.type === 'storage') q.storage = v.id;
  for (const k in q) if (q[k] === '' || q[k] === undefined || q[k] === 'all') delete q[k];
  return q;
}

/** 当前视图的标识；S.itemsKey 是页面上正在显示的那个 */
const viewKey = (v = S.view) => `${v.type}:${v.id ?? ''}`;
const cache = new Map(); // 看过的视图先用上次的数据立刻显示，再在后台更新
let reqSeq = 0;
export async function loadItems({ append = false, keepSel = false, swap } = {}) {
  if (append && isFolderView()) return;
  const seq = ++reqSeq;
  S.loading = true;
  const query = viewQuery();
  const limit = isFolderView() || ['bgm', 'font'].includes(S.view.type) ? 1000 : append ? PAGE : Math.max(PAGE, keepSel ? S.items.length : 0);
  let r;
  try {
    r = await api('/assets?' + new URLSearchParams({ ...query, offset: append ? S.items.length : 0, limit }));
  } catch (e) {
    if (seq === reqSeq) toast(e.message, 'err');
    if (!swap) r = null;
    else r = { items: [], total: 0 };
  }
  if (seq !== reqSeq) return;
  S.loading = false;
  if (r && !swap && S.itemsKey !== viewKey()) swap = {}; // 切换途中被后台刷新顶替，照样按切换处理
  if (!r) return;
  const items = append ? S.items.concat(r.items) : r.items;
  if (!append) {
    cache.delete(JSON.stringify(query));
    cache.set(JSON.stringify(query), { items, total: r.total });
    if (cache.size > 40) cache.delete(cache.keys().next().value);
  }
  if (!keepSel && !append) S.sel.clear();
  if (swap) return swapTo(items, r.total, swap);
  S.items = items;
  S.total = r.total;
  S.itemsKey = viewKey();
  for (const id of [...S.sel]) if (!itemById(id)) S.sel.delete(id);
  renderAll();
}

function renderAll(opt) {
  $('#content').classList.remove('pending');
  $('#content').dataset.page = S.view.type;
  renderHero();
  renderGrid(opt);
  renderTop();
  renderInspector();
  renderBatch();
}

/** 换到新视图：数据就绪后一次换完，不出现「标题先变、内容后变」的中间状态 */
function swapTo(items, total, { from, to, scroll = 0 }) {
  const box = $('#content');
  transition(() => {
    S.items = items;
    S.total = total;
    S.itemsKey = viewKey();
    box.classList.remove('pending');
    renderAll({ fresh: true });
    box.scrollTop = scroll;
  }, { from: visible(from, box) ? from : null, to: () => { const e = to?.(); return visible(e, box) ? e : null; } });
}

/** 刷新当前页面。连续触发会合并；上传进行中降低频率，避免每传完一个就刷一次 */
let rTimer = 0, rBusy = false, rAgain = false, rLast = 0;
export function refresh() {
  if (rTimer) return;
  rTimer = setTimeout(async () => {
    rTimer = 0;
    if (rBusy) return void (rAgain = true);
    rBusy = true;
    try {
      await loadLibrary();
      await loadItems({ keepSel: true });
      if (S.sync?.autoSync) autoSync();
    } catch {
      /* 网络中断时等下一次刷新 */
    }
    rBusy = false;
    rLast = performance.now();
    if (rAgain) (rAgain = false), refresh();
  }, Math.max(300, (isUploading() ? 1500 : 0) - (performance.now() - rLast)));
}
// 其他设备上传 / 修改后，自动把新文件下载到本地（稍等几秒，合并连续的变动）
const autoSync = debounce(() => DESK?.syncNow(), 4000);

function connectEvents() {
  const es = new EventSource('/api/events');
  es.onopen = () => setOnline(true);
  es.onerror = () => setOnline(false);
  es.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'baidu') loadBaidu();
    else refresh();
  };
}
function setOnline(v) {
  S.online = v;
  $('.sync-dot')?.classList.toggle('on', v);
}

export function setSkin(sk) {
  S.view = { ...S.view, skin: sk };
  S.sel.clear();
  sessionStorage.setItem('cv-view', JSON.stringify(S.view));
  renderSide();
  renderGrid();
  renderInspector();
  renderBatch();
}

const scrollMemo = new Map();
export function setView(v) {
  const prev = S.view;
  const box = $('#content');
  const same = viewKey(prev) === viewKey(v) && S.itemsKey === viewKey(v);
  if (same) return setSkin(v.skin ?? 'base');
  if (box && S.itemsKey === viewKey(prev)) scrollMemo.set(viewKey(prev), box.scrollTop);
  S.view = v;
  S.sel.clear();
  sessionStorage.setItem('cv-view', JSON.stringify(v));
  $('.app')?.classList.remove('nav-open');
  renderSide();
  if (!box) return;

  // 封面贯穿：角色卡 → 角色页大封面；从角色页返回作品页时反过来，并回到原来的滚动位置
  const swap = {};
  const back = v.type === 'ip' && prev.type === 'character' && charById(prev.id)?.ipId === v.id;
  if (v.type === 'character') (swap.from = $(`.member[data-id="${v.id}"] .m-cover`)), (swap.to = () => $('.hero-cover'));
  else if (back) (swap.from = $('.hero-cover')), (swap.to = () => $(`.member[data-id="${prev.id}"] .m-cover`)), (swap.scroll = scrollMemo.get(viewKey(v)) || 0);

  const hit = cache.get(JSON.stringify(viewQuery()));
  if (hit) {
    swapTo(hit.items, hit.total, swap);
    loadItems({ keepSel: true });
  } else {
    box.classList.add('pending');
    loadItems({ swap });
  }
}

/* ================= 侧边栏 ================= */
function avatarHtml(c, size) {
  const cv = coverUrl('char', c);
  const st = cv ? `background-image:url(${cv})` : `background:${c.color}`;
  return `<span class="avatar" style="${st};--c:${c.color}${size ? `;width:${size}px;height:${size}px` : ''}">${cv ? '' : esc(c.name.slice(0, 1))}</span>`;
}

function navItem({ type, id, label, ico, count, drop, more, avatar, cls = '', caret }) {
  const on = S.view.type === type && String(S.view.id ?? '') === String(id ?? '');
  return `<button class="nav-item ${cls} ${on ? 'on' : ''}" data-view="${type}" data-id="${esc(id ?? '')}" ${drop ? `data-drop="${drop}"` : ''}>
    ${caret ? `<span class="caret" data-fold="${caret}" aria-expanded="${!isShut(caret)}">${icon('down', 'sm')}</span>` : ''}
    ${avatar || icon(ico)}<span class="label">${esc(label)}</span>
    ${count ? `<span class="count">${count}</span>` : ''}
    ${more ? `<span class="more" data-more="${more}">${icon('more', 'sm')}</span>` : ''}</button>`;
}

function charNav(c, cls) {
  const skins = c.kind !== 'character' ? [] : skinsOf(c.id);
  const here = S.view.type === 'character' && S.view.id === c.id;
  const item = navItem({
    type: 'character', id: c.id, label: c.name, count: c.count, drop: `character:${c.id}`, more: `char:${c.id}`, cls,
    avatar: c.kind !== 'character' ? `<span class="avatar sprite" style="background:${coverUrl('char', c) ? `url(${coverUrl('char', c)}) center/cover` : c.color};--c:${c.color}">${coverUrl('char', c) ? '' : icon(kindMeta(c).icon, 'sm')}</span>` : avatarHtml(c),
  });
  if (!skins.length) return item;
  // 有皮肤时，在角色下列出「原皮」和各个皮肤
  const branch = (sk, label, count) =>
    `<button class="nav-item skin-item ${here && curSkin() === sk ? 'on' : ''}" data-view="character" data-id="${c.id}" data-skin="${sk}" data-drop="skin:${c.id}:${sk}">
      <span class="skin-dot" style="--c:${c.color}"></span><span class="label">${esc(label)}</span><span class="count">${count || ''}</span></button>`;
  const baseCount = c.count - skins.reduce((n, k) => n + k.count, 0);
  return item.replace('nav-item ' + cls + ' on', 'nav-item ' + cls + ' parent-on') + `<div class="skin-branch">${branch('base', '原皮', Math.max(0, baseCount))}${skins.map((k) => branch(k.id, k.name, k.count)).join('')}</div>`;
}

/** 侧边栏：作品 IP 及其下的角色、精灵 */
function ipTree(ip) {
  const key = 'ip:' + ip.id;
  const members = S.lib.characters.filter((c) => c.ipId === ip.id);
  const of = (k) => members.filter((c) => (c.kind || 'character') === k);
  const total = members.reduce((s, c) => s + c.count, 0) + ip.ownCount;
  const ipIcon = coverUrl('ip', ip)
    ? `<span class="avatar square" style="background-image:url(${coverUrl('ip', ip)});--c:${ip.color}"></span>`
    : `<span class="avatar square" style="background:${ip.color}">${icon('layers', 'sm')}</span>`;
  return `<div class="fold-sec ${isShut(key) ? 'shut' : ''}" data-key="${key}">${navItem({ type: 'ip', id: ip.id, label: ip.name, count: total, drop: `ip:${ip.id}`, more: `ip:${ip.id}`, avatar: ipIcon, caret: key, cls: 'ip-item' })}
    <div class="fold"><div class="tree">${of('character').map((c) => charNav(c, 'child')).join('')}
      ${['sprite', 'scene'].map((k) => (of(k).length ? `<div class="side-sub-h child">${KIND_META[k].name}</div>${of(k).map((c) => charNav(c, 'child')).join('')}` : '')).join('')}
      ${members.length ? '' : `<button class="nav-item child" data-act="new-char-in" data-ip="${ip.id}">${icon('plus', 'sm')}<span class="label muted">添加角色</span></button>`}</div></div></div>`;
}

/** 侧栏分区：标题整行可点，收起后只留标题 */
function sideSec(key, title, body, { act = '', views = [] } = {}) {
  const shut = isShut(key);
  return `<div class="side-sec fold-sec ${shut ? 'shut' : ''} ${views.includes(S.view.type) ? 'has-cur' : ''}" data-key="${key}">
    <div class="side-sec-h"><button class="fold-btn" data-fold="${key}" aria-expanded="${!shut}"><span>${title}</span><span class="caret">${icon('down', 'sm')}</span></button>${act}</div>
    <div class="fold"><div>${body}</div></div></div>`;
}

function renderSide() {
  const el = $('#side');
  if (!el) return;
  const { characters, categories, tags, stats } = S.lib;
  const st = stats || {};
  const b = S.baidu;
  morph(el, `
    <div class="brand"><button class="icon-btn" data-act="nav" title="收起侧栏（Ctrl+B）">${icon('panel')}</button><span class="spacer"></span>
      <button class="icon-btn" data-act="new-menu" title="新建">${icon('plus')}</button></div>
    <div class="side-scroll">
      <div class="side-sec first">
        ${navItem({ type: 'all', label: '全部素材', ico: 'grid', count: st.total - st.font })}
        ${navItem({ type: 'favorite', label: '收藏', ico: 'heart', count: st.favorites, drop: 'favorite' })}
        ${navItem({ type: 'font', label: '字体库', ico: 'type', count: st.font })}
        ${st.noCharacter || S.view.type === 'nochar' ? navItem({ type: 'nochar', label: '未关联角色', ico: 'users', count: st.noCharacter }) : ''}
        ${st.uncategorized || S.view.type === 'uncategorized' ? navItem({ type: 'uncategorized', label: '未分类', ico: 'inbox', count: st.uncategorized }) : ''}
        ${navItem({ type: 'trash', label: '回收站', ico: 'trash', count: st.trash, drop: 'trash' })}
      </div>
      ${sideSec('s:bgm', 'BGM', `
        ${navItem({ type: 'bgm', label: '全部 BGM', ico: 'music', count: st.bgm, drop: 'bgm:none' })}
        ${S.lib.bgmCats.map((c) => navItem({ type: 'bgm', id: c.id, label: c.name, ico: 'folder', count: c.count, drop: `bgm:${c.id}`, more: `bgm:${c.id}` })).join('')}
        ${S.lib.bgmCats.length && st.bgmNone ? navItem({ type: 'bgm', id: 'none', label: '未分类', ico: 'inbox', count: st.bgmNone, drop: 'bgm:none' }) : ''}`,
        { views: ['bgm'], act: `<button class="icon-btn" data-act="new-bgm" title="新建 BGM 分类">${icon('plus', 'sm')}</button>` })}
      ${sideSec('s:ip', '作品 IP', `
        ${S.lib.ips.map((ip) => ipTree(ip)).join('')}
        ${S.lib.ips.length ? '' : `<button class="nav-item" data-act="new-ip">${icon('plus')}<span class="label muted">创建第一个作品 IP</span></button>`}
        ${(() => {
          const loose = characters.filter((c) => !c.ipId);
          return loose.length ? `<div class="side-sub-h">未归属作品</div>${loose.map((c) => charNav(c, '')).join('')}` : '';
        })()}`, { views: ['ip', 'character'], act: `<button class="icon-btn" data-act="new-menu" title="新建">${icon('plus', 'sm')}</button>` })}
      ${sideSec('s:cat', '分类', categories.map((c) => navItem({ type: 'category', id: c.id, label: c.name, ico: c.icon, count: c.count, drop: `category:${c.id}`, more: `cat:${c.id}` })).join(''),
        { views: ['category'], act: `<button class="icon-btn" data-act="new-cat" title="新建分类">${icon('plus', 'sm')}</button>` })}
      ${sideSec('s:storage', '存储', `
        ${navItem({ type: 'storage', id: 'local', label: '服务器', ico: 'server', count: fmtSize(st.localBytes) })}
        ${b.bound ? navItem({ type: 'storage', id: 'baidu', label: '百度网盘', ico: 'cloud', count: b.total ? `${fmtSize(b.used)} / ${fmtSize(b.total)}` : '已绑定' })
          : b.enabled || b.isAdmin ? `<button class="nav-item" data-act="bind">${icon('cloud')}<span class="label">百度网盘</span><span class="count link">${b.enabled ? '去绑定' : '去配置'}</span></button>` : ''}
        ${b.bound && b.total ? `<div class="bar side-bar"><i style="width:${Math.min(100, (b.used / b.total) * 100).toFixed(1)}%"></i></div>` : ''}
        ${DESK && S.sync ? `<button class="nav-item" data-act="local">${icon('download')}<span class="label">本地素材库</span><span class="count">${S.sync.libraryDir ? S.sync.synced || '' : '未设置'}</span></button>` : ''}`, { views: ['storage'] })}
      ${tags.length ? sideSec('s:tag', '标签', `<div class="tag-cloud">
        ${tags.slice(0, 40).map((t) => `<button class="${S.view.type === 'tag' && S.view.id === t.name ? 'on' : ''}" data-tag="${esc(t.name)}">#${esc(t.name)}</button>`).join('')}</div>`, { views: ['tag'] }) : ''}
    </div>
    <div class="side-foot">
      ${S.oldDesktop ? `<button class="update-tip" data-act="get-desktop">${icon('download', 'sm')}<span>客户端有新版本<small>当前 ${esc(S.oldDesktop)}，点此下载 ${DESKTOP_VERSION}</small></span></button>` : ''}
      ${DESK ? `<div class="storage-mini" id="sync-mini">${syncMiniHtml()}</div>` : ''}
      <div class="user-row">
        <span class="avatar">${esc(S.me.username.slice(0, 1).toUpperCase())}</span>
        <b>${esc(S.me.username)}</b><span class="sync-dot ${S.online ? 'on' : ''}" title="多端实时同步"></span>
        <button class="icon-btn" data-act="theme" title="切换主题">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
        <button class="icon-btn" data-act="settings" title="设置">${icon('settings')}</button>
      </div>
    </div>`);
}

/* ================= 顶栏 / 工具栏 ================= */
function viewTitle() {
  const v = S.view;
  const map = { all: '全部素材', font: '字体库', favorite: '收藏', nochar: '未关联角色', uncategorized: '未分类', trash: '回收站' };
  if (map[v.type]) return map[v.type];
  if (v.type === 'character') return charById(v.id)?.name || '角色';
  if (v.type === 'ip') return ipById(v.id)?.name || '作品';
  if (v.type === 'bgm') return bgmById(v.id)?.name || (v.id === 'none' ? '未分类 BGM' : 'BGM');
  if (v.type === 'category') return catById(v.id)?.name || '分类';
  if (v.type === 'tag') return '#' + v.id;
  if (v.type === 'storage') return v.id === 'baidu' ? '百度网盘' : '服务器';
  return '';
}

function renderTop() {
  const el = $('#top');
  if (!el) return;
  if (!el.firstChild) {
    el.innerHTML = `<button class="icon-btn menu-btn" data-act="nav" title="展开侧栏（Ctrl+B）">${icon('panel')}</button>
      <div class="title"><span data-title></span><span class="n" data-n></span></div>
      <div class="spacer"></div>
      <label class="search">${icon('search', 'sm')}<input class="input" placeholder="搜索名称、标签、角色、备注…" data-search><span class="kbd">/</span></label>
      <button class="xfer hidden" id="xfer" data-act="xfer" title="传输列表"></button>
      <button class="btn primary" data-act="upload">${icon('upload')}<span class="hide-m">上传</span></button>`;
    const inp = $('[data-search]', el);
    inp.oninput = debounce(() => {
      S.q = inp.value.trim();
      loadItems();
    }, 280);
  }
  if (S.itemsKey !== viewKey()) return;
  $('[data-title]', el).textContent = viewTitle();
  $('[data-n]', el).textContent = S.total ? `${S.total} 项` : '';
}

function renderToolbar() {
  const el = $('#toolbar');
  el.innerHTML = `<div class="seg" data-kinds>${KINDS.map(([k, n, ic]) => `<button data-kind="${k}" class="${S.kind === k ? 'on' : ''}">${icon(ic, 'sm')}<span class="hide-m">${n}</span></button>`).join('')}</div>
    <div class="bgm-tools"><button class="btn ghost sm" data-act="new-bgm">${icon('plus', 'sm')}新建分类</button><button class="btn ghost sm" data-act="fold-all"></button></div>
    <div class="font-tools"><input class="input" data-font-text maxlength="60" placeholder="输入文字看效果，比如视频标题" value="${esc(S.fontText)}">
      ${canInstall ? `<button class="btn ghost sm" data-act="font-all"></button><label class="font-auto"><input type="checkbox" data-font-auto ${fontAuto() ? 'checked' : ''}>上传后自动安装</label>` : ''}</div>
    <div class="spacer"></div>
    <button class="btn ghost sm" data-act="sort">${icon('sort', 'sm')}${SORTS[S.sort]}</button>
    <input type="range" class="size-range" min="140" max="420" step="10" value="${S.size}" title="缩略图大小" data-size>`;
  $('[data-size]', el).oninput = (e) => {
    S.size = Number(e.target.value);
    localStorage.setItem('cv-size', S.size);
    renderGrid({ animate: false });
  };
  $('[data-font-text]', el).oninput = debounce((e) => {
    S.fontText = e.target.value.trim();
    localStorage.setItem('cv-font-text', S.fontText);
    renderGrid({ animate: false });
    renderInspector();
  }, 120);
  $('[data-font-auto]', el)?.addEventListener('change', (e) => localStorage.setItem('cv-font-auto', e.target.checked ? 'on' : 'off'));
  syncFoldAll();
  syncFontAll();
}

/* ================= 角色主页 ================= */
function renderHero() {
  const el = $('#hero');
  if (!el || S.itemsKey !== viewKey()) return; // 新视图的数据还没到，先保持原样
  if (S.view.type === 'ip') return renderIpHero(el);
  if (S.view.type !== 'character') return (el.innerHTML = '');
  const c = charById(S.view.id);
  if (!c) return (el.innerHTML = '');
  const sprite = c.kind !== 'character';
  const km = kindMeta(c);
  const ip = ipById(c.ipId);
  const cover = coverUrl('char', c) || '';
  morph(el, `<section class="hero">
    <div class="hero-body">
      <div class="hero-cover" data-act="cover-char" style="${cover ? `background-image:url(${cover})` : `background:linear-gradient(150deg, ${c.color}, #1a1a22)`}" title="更换封面">${cover ? '' : sprite ? icon(km.icon, 'lg') : esc(c.name.slice(0, 1))}<span class="cover-edit">${icon('image', 'sm')}${cover ? '更换封面' : '上传封面'}</span></div>
      <div class="hero-info">
        ${ip ? `<button class="crumb" data-view="ip" data-id="${ip.id}">${icon('layers', 'sm')}${esc(ip.name)}${icon('right', 'sm')}</button>` : ''}
        <h2><span class="swatch" style="background:${c.color}"></span>${esc(c.name)}${sprite ? `<span class="chip kind-chip">${icon(km.icon, 'sm')}${km.name}</span>` : ''}</h2>
        <div class="hero-desc ${c.description ? '' : 'ph'}">${c.description ? esc(c.description) : sprite ? `点击「编辑」写一下这个${km.name}的设定…` : '还没有写人设设定，点击「编辑」补充角色的性格、外貌、背景故事…'}</div>
        <div class="hero-stats"><span class="chip">${icon('grid', 'sm')}${c.count} 个素材</span><span class="chip">${icon('clock', 'sm')}更新于 ${timeAgo(c.updatedAt)}</span></div>
      </div>
      <div class="hero-actions">
        <button class="btn sm" data-act="upload">${icon('upload', 'sm')}上传</button>
        <button class="icon-btn" data-act="edit-char" title="编辑">${icon('edit')}</button>
      </div>
    </div></section>`);
}

function renderIpHero(el) {
  const ip = ipById(S.view.id);
  if (!ip) return (el.innerHTML = '');
  const members = S.lib.characters.filter((c) => c.ipId === ip.id);
  const nOf = (k) => members.filter((c) => (c.kind || 'character') === k).length;
  const cover = coverUrl('ip', ip) || '';
  morph(el, `<section class="hero">
    <div class="hero-body">
      <div class="hero-cover" data-act="cover-ip" style="${cover ? `background-image:url(${cover})` : `background:linear-gradient(150deg, ${ip.color}, #1a1a22)`}" title="更换封面">${cover ? '' : icon('layers', 'lg')}<span class="cover-edit">${icon('image', 'sm')}${cover ? '更换封面' : '上传封面'}</span></div>
      <div class="hero-info">
        <div class="crumb static">${icon('layers', 'sm')}作品 IP</div>
        <h2><span class="swatch" style="background:${ip.color}"></span>${esc(ip.name)}</h2>
        <div class="hero-desc ${ip.description ? '' : 'ph'}">${ip.description ? esc(ip.description) : '点击「编辑」写一下这个作品的世界观、简介…'}</div>
        <div class="hero-stats"><span class="chip">${icon('users', 'sm')}${nOf('character')} 个角色</span><span class="chip">${icon('paw', 'sm')}${nOf('sprite')} 只精灵</span><span class="chip">${icon('mountain', 'sm')}${nOf('scene')} 个场景</span><span class="chip">${icon('mountain', 'sm')}${ip.ownCount} 个公共素材</span></div>
      </div>
      <div class="hero-actions">
        <button class="btn sm" data-act="new-char-in" data-ip="${ip.id}">${icon('plus', 'sm')}角色</button>
        <button class="btn sm" data-act="new-sprite-in" data-ip="${ip.id}">${icon('plus', 'sm')}精灵</button>
        <button class="btn sm" data-act="new-scene-in" data-ip="${ip.id}">${icon('plus', 'sm')}场景</button>
        <button class="btn sm" data-act="bulk" title="选择一个总文件夹，里面每个子文件夹对应一个角色">${icon('folder', 'sm')}批量导入</button>
        <button class="icon-btn" data-act="edit-ip" title="编辑">${icon('edit')}</button>
      </div>
    </div></section>`);
}

/* ================= 网格 ================= */
function cardHeightRatio(a) {
  if ((a.kind === 'image' || a.kind === 'video') && a.hasThumb) return a.width && a.height ? Math.min(2.2, Math.max(0.45, a.height / a.width)) : 1;
  if (a.kind === 'audio') return 1 / 1.6;
  return 1 / 1.3;
}

function audioTile(a, big) {
  const c = charById(a.characterIds[0])?.color || '#8b6cff';
  const bars = seeded(a.id, big ? 48 : 32).map((v) => `<i style="height:${20 + v * 80}%;animation-delay:${(v * -1).toFixed(2)}s"></i>`).join('');
  const playing = S.playingId === a.id && S.audio && !S.audio.paused;
  return `<div class="audio-tile ${playing ? 'playing' : ''}" style="--c:${c}" data-audio="${a.id}">
    <div class="wave">${bars}</div>
    <div class="row"><button class="play-btn" data-play="${a.id}">${icon(playing ? 'pause' : 'play')}</button>
      <span style="font-size: var(--t-xs);opacity:.85">${esc((a.ext || '').toUpperCase())}</span><span class="dur">${fmtDur(a.duration)}</span></div></div>`;
}

function cardHtml(a) {
  let media;
  if ((a.kind === 'image' || a.kind === 'video') && a.hasThumb) {
    const u = thumbUrl(a);
    media = `<div class="media" style="aspect-ratio:${1 / cardHeightRatio(a)};${a.color ? `background:${a.color}` : ''}"><img src="${u}" loading="lazy" decoding="async" class="${loaded.has(u) ? 'loaded' : ''}" alt=""></div>`;
  } else if (a.kind === 'audio') media = `<div class="media">${audioTile(a)}</div>`;
  else if (a.kind === 'font') media = `<div class="media"><div class="file-tile font-tile">${fontPreview(a)}</div></div>`;
  else media = `<div class="media"><div class="file-tile"><div style="text-align:center">${icon(KIND_ICON[a.kind], 'lg')}<div class="ext">${esc(a.ext || '?')}</div></div></div></div>`;
  const chars = a.characterIds.map(charById).filter(Boolean);
  const badges = [];
  if (a.kind === 'video') badges.push(`<span class="badge">${icon('video')}${fmtDur(a.duration)}</span>`);
  if (a.status === 'uploading') badges.push(`<span class="badge">${icon('loader', 'spin')}同步中</span>`);
  return `<div class="card ${S.sel.has(a.id) ? 'sel' : ''}" data-id="${a.id}" draggable="true">
    ${media}
    <div class="badges">${badges.join('')}</div>
    <span class="check">${icon('check', 'sm')}</span>
    ${S.view.type === 'trash' ? '' : `<button class="fav ${a.favorite ? 'on' : ''}" data-fav="${a.id}" title="收藏">${icon('heart', 'sm')}</button>`}
    <div class="meta"><div class="name" title="${esc(a.name)}">${esc(a.name)}</div>
      <div class="sub"><span>${a.kind === 'image' && a.width ? `${a.width}×${a.height}` : KIND_NAME[a.kind]}</span><span>·</span><span>${fmtSize(a.size)}</span>
      <span class="dots">${(curChar() ? [] : chars).slice(0, 4).map((c) => `<i style="background:${c.color}" title="${esc(c.name)}"></i>`).join('')}</span></div></div>
  </div>`;
}

/* ---- BGM：歌单式列表 ---- */
const BGM_IDEAS = ['日常', '战斗', '温情', '悲伤', '紧张', '欢快', '片头片尾'];
/* ---- 字体库 ---- */
S.fontText = localStorage.getItem('cv-font-text') || '';
S.fontsOn = new Set(); // 已经由客户端装到这台电脑的字体
const canInstall = !!DESK?.fontInstall;
const fontAuto = () => localStorage.getItem('cv-font-auto') !== 'off';
const fontName = (a) => a.font?.family || a.name.replace(/\.[^.]+$/, '');
const fontFull = (a) => (a.font ? `${a.font.family}${a.font.style && a.font.style !== 'Regular' ? ' ' + a.font.style : ''}` : fontName(a));

/* 预览：默认用上传时生成的图；输入了自定义文字才加载字体本身，只加载看得见的 */
const faces = new Map(); // id → FontFace，最近用过的排在后面
const MAX_FACES = 50;
function fontPreview(a) {
  if (!S.fontText && a.hasThumb) return `<span class="fthumb" style="--t:url(${thumbUrl(a)})"></span>`;
  return `<span class="flive ${faces.has(a.id) ? 'ready' : ''}" data-font="${a.id}" style="font-family:'cv-f${a.id}',var(--font)">${esc(S.fontText || fontSample(a.font))}</span>`;
}
const faceQueue = [];
let faceBusy = 0;
function pumpFaces() {
  while (faceBusy < 3 && faceQueue.length) {
    const id = faceQueue.shift();
    if (faces.has(id) || !$(`.flive[data-font="${id}"]`)) continue;
    faceBusy++;
    const f = new FontFace(`cv-f${id}`, `url(/api/assets/${id}/file)`);
    f.load().then(() => {
      document.fonts.add(f);
      faces.set(id, f);
      for (const [old, face] of faces) {
        if (faces.size <= MAX_FACES) break;
        if ($$(`.flive[data-font="${old}"]`).some((e) => e._seen)) continue;
        document.fonts.delete(face);
        faces.delete(old);
        $$(`.flive[data-font="${old}"]`).forEach((e) => e.classList.remove('ready'));
      }
      $$(`.flive[data-font="${id}"]`).forEach((e) => e.classList.add('ready'));
    }).catch(() => $$(`.flive[data-font="${id}"]`).forEach((e) => ((e.textContent = '无法预览'), e.classList.add('ready')))).finally(() => (faceBusy--, pumpFaces()));
  }
}
const faceWatch = new IntersectionObserver((list) => {
  for (const { target: t, isIntersecting } of list) {
    t._seen = isIntersecting;
    const id = Number(t.dataset.font);
    const at = faceQueue.indexOf(id);
    if (isIntersecting && !faces.has(id) && at < 0) faceQueue.push(id);
    if (!isIntersecting && at >= 0) faceQueue.splice(at, 1);
  }
  pumpFaces();
}, { rootMargin: '120px' });
function watchFonts() {
  faceWatch.disconnect();
  $$('.flive').forEach((e) => faceWatch.observe(e));
}

/** 同一字体家族的不同字重收在一组；手动指定过分组的以手动为准 */
const groupName = (a) => a.fontGroup || fontName(a);
function fontGroups() {
  const by = new Map();
  for (const a of S.items) {
    const k = groupName(a);
    by.has(k) ? by.get(k).push(a) : by.set(k, [a]);
  }
  return [...by].map(([name, items]) => ({ key: 'f:' + encodeURIComponent(name), name, items: items.sort((p, q) => (p.font?.weight || 0) - (q.font?.weight || 0) || Number(!!p.font?.italic) - Number(!!q.font?.italic) || p.id - q.id) }));
}
function installBtn(ids, label = '安装') {
  if (!canInstall) return '';
  if (ids.some((id) => S.fontsBusy?.has(id))) return `<span class="fstate">${icon('loader', 'sm spin')}安装中</span>`;
  if (ids.every((id) => S.fontsOn.has(id))) return `<span class="fstate ok" title="剪辑软件里可以直接选到">${icon('check', 'sm')}已安装</span>`;
  return `<button class="btn sm" data-font-in="${ids.join(',')}">${label}</button>`;
}
function fontRow(a, inGroup, label) {
  const f = a.font;
  return `<div class="card frow ${S.sel.has(a.id) ? 'sel' : ''}" data-id="${a.id}" ${inGroup ? '' : `data-drop="font:${encodeURIComponent(groupName(a))}"`} draggable="true" title="${esc(a.name)}">
    <div class="fn"><b>${esc(inGroup ? label : fontName(a))}</b><small>${[inGroup ? '' : f?.style, f?.vf ? '可变字体' : '', f?.zh === false ? '无中文' : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
    <div class="fp">${fontPreview(a)}</div>
    <button class="fav ${a.favorite ? 'on' : ''}" data-fav="${a.id}" title="收藏">${icon('heart', 'sm')}</button>
    <div class="fa">${installBtn([a.id])}</div></div>`;
}
function fontHtml() {
  if (!S.items.length) return S.q ? emptyHtml() : `<div class="sec-empty" data-act="upload">${icon('type')}<span>把字体文件或整个文件夹拖进来，或点击上传（TTF、OTF、TTC）</span></div>`;
  const tip = canInstall ? '' : `<p class="font-tip">${DESK ? '更新客户端后，可以一键把字体装到这台电脑。' : '在桌面客户端里打开，可以一键把字体装到这台电脑，剪辑软件里就能直接选。'}<button data-act="get-desktop">${DESK ? '下载新版本' : '下载客户端'}</button></p>`;
  return `${tip}<div class="blist">${fontGroups().map((g) => {
    if (g.items.length < 2 && !g.items[0].fontGroup) return fontRow(g.items[0]);
    const mixed = g.items.some((a) => fontName(a) !== g.name); // 组里有别的字体时写全名
    const shut = !S.q && isShut(g.key);
    return `<section class="bgrp fold-sec ${shut ? 'shut' : ''}" data-key="${g.key}" data-drop="font:${encodeURIComponent(g.name)}">
      <div class="bgrp-h"><button class="fold-btn" ${S.q ? 'disabled' : `data-fold="${g.key}"`} aria-expanded="${!shut}"><span class="caret">${S.q ? '' : icon('down', 'sm')}</span><b>${esc(g.name)}</b><span class="n">${g.items.length}</span></button><button class="icon-btn sm more" data-font-more="${esc(g.name)}" title="分组操作">${icon('more', 'sm')}</button>${installBtn(g.items.map((a) => a.id), '整组安装')}</div>
      <div class="fold"><div>${g.items.map((a) => fontRow(a, true, mixed ? fontFull(a) : a.font?.style || a.name)).join('')}</div></div></section>`;
  }).join('')}</div>`;
}

/* 手动分组 */
async function setFontGroup(ids, name) {
  if (!ids.length) return;
  const r = await batch('fontGroup', name, ids);
  if (r) toast(name ? `已把 ${ids.length} 个字体放进「${name}」` : '已恢复自动分组');
  renderInspector();
}
function fontGroupMenu(anchor, ids) {
  const sel = S.items.filter((a) => ids.includes(a.id));
  const cur = new Set(sel.map(groupName));
  const names = S.items.length && S.items.every((a) => a.kind === 'font') ? fontGroups().map((g) => g.name).sort((a, b) => a.localeCompare(b, 'zh')) : [...cur];
  showMenu(anchor, [
    { label: '新建分组…', icon: 'plus', onClick: async () => {
      const n = (await promptDialog('新建字体分组', '', '例如：标题、字幕、手写'))?.trim();
      if (n) setFontGroup(ids, n);
    } },
    ...(sel.some((a) => a.fontGroup) ? [{ label: '恢复自动分组', icon: 'restore', onClick: () => setFontGroup(ids, null) }] : []),
    '-',
    ...names.map((n) => ({ label: n, icon: 'folder', checked: cur.size === 1 && cur.has(n), onClick: () => setFontGroup(ids, n) })),
  ]);
}
function fontGroupMore(anchor, name) {
  const items = S.items.filter((a) => groupName(a) === name);
  const ids = items.map((a) => a.id);
  showMenu(anchor, [
    { label: '重命名分组…', icon: 'edit', onClick: async () => {
      const n = (await promptDialog('重命名分组', name))?.trim();
      if (n && n !== name) setFontGroup(ids, n);
    } },
    ...(items.some((a) => a.fontGroup) ? [{ label: '恢复自动分组', icon: 'restore', onClick: () => setFontGroup(ids, null) }] : []),
  ]);
}

/* 安装：由客户端装给当前用户，剪辑软件即可选用 */
function fontRepaint() {
  if (S.view.type === 'font') renderGrid({ animate: false });
  if (S.sel.size === 1) renderInspector();
}
function syncFontAll() {
  const b = $('[data-act="font-all"]');
  if (!b) return;
  const n = S.view.type === 'font' ? S.items.filter((a) => !S.fontsOn.has(a.id)).length : 0;
  b.classList.toggle('hidden', !n || !!S.fontsBusy?.size);
  b.textContent = `全部安装（${n}）`;
}
async function installFonts(list) {
  list = list.filter((a) => !S.fontsOn.has(a.id) && !S.fontsBusy?.has(a.id));
  if (!canInstall || !list.length) return;
  S.fontsBusy = new Set([...(S.fontsBusy || []), ...list.map((a) => a.id)]);
  fontRepaint();
  try {
    const r = await DESK.fontInstall(list.map((a) => ({ id: a.id, name: a.name, size: a.size, full: a.font?.full })));
    S.fontsOn = new Set(r.installed);
    const done = list.filter((a) => S.fontsOn.has(a.id));
    if (done.length) toast(`已安装${done.length > 1 ? ` ${done.length} 个字体` : `「${fontFull(done[0])}」`}。剪辑软件里没看到的话，重启一下剪辑软件`, 'ok', 5000);
    const bad = r.failed.filter((x) => list.some((a) => a.id === x.id));
    if (bad.length) toast(`${bad.length} 个字体没装上：${bad[0].error}`, 'err', 6000);
  } catch (e) {
    toast('安装失败：' + e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'err', 6000);
  }
  for (const a of list) S.fontsBusy.delete(a.id);
  fontRepaint();
}
async function removeFont(a) {
  try {
    S.fontsOn = new Set((await DESK.fontRemove([a.id])).installed);
    toast(`已从这台电脑移除「${fontFull(a)}」，字体库里还在`);
  } catch (e) {
    toast('移除失败：' + e.message, 'err');
  }
  fontRepaint();
}
/** 在这台电脑上传的字体，传完顺手装好 */
const fresh = [];
const installFresh = debounce(() => installFonts(fresh.splice(0)), 900);
export function fontUploaded(a) {
  if (!canInstall || !fontAuto()) return;
  fresh.push(a);
  installFresh();
}

/** 「全部 BGM」按分类分组；搜索时只留有结果的组，并全部展开 */
const bgmGrouped = () => S.view.type === 'bgm' && !S.view.id && S.lib.bgmCats.length > 0;
function bgmGroups() {
  const by = new Map();
  for (const a of S.items) {
    const k = bgmById(a.bgmId) ? a.bgmId : 'none';
    by.has(k) ? by.get(k).push(a) : by.set(k, [a]);
  }
  const g = (id, name, count) => ({ key: 'g:' + id, id, name, items: by.get(id) || [], n: S.q ? (by.get(id) || []).length : count });
  const all = [...S.lib.bgmCats.map((c) => g(c.id, c.name, c.count)), g('none', '未分类', S.lib.stats.bgmNone)];
  return all.filter((x) => x.items.length || (x.id !== 'none' && !S.q));
}
/** 页面上从上到下的顺序：连续播放、Shift 选择、方向键都按它来 */
const inOrder = (openOnly) => (S.view.type === 'font' ? fontGroups().filter((g) => !openOnly || S.q || (g.items.length < 2 && !g.items[0].fontGroup) || !isShut(g.key)).flatMap((g) => g.items) : bgmGrouped() ? bgmGroups().filter((g) => !openOnly || S.q || !isShut(g.key)).flatMap((g) => g.items) : S.items);
const isPlaying = (id) => S.playingId === id && S.audio && !S.audio.paused;

function bgmRow(a) {
  const on = isPlaying(a.id);
  const title = a.ext && a.name.toLowerCase().endsWith('.' + a.ext) ? a.name.slice(0, -a.ext.length - 1) : a.name;
  return `<div class="card brow ${on ? 'playing' : ''} ${S.sel.has(a.id) ? 'sel' : ''}" data-id="${a.id}" data-audio="${a.id}" draggable="true" title="${esc(a.name)}">
    <button class="play-btn" data-play="${a.id}">${icon(on ? 'pause' : 'play')}</button>
    <span class="bt">${esc(title)}</span>
    <span class="bg">${a.tags.slice(0, 3).map((t) => '#' + esc(t)).join(' ')}</span>
    <button class="fav ${a.favorite ? 'on' : ''}" data-fav="${a.id}" title="收藏">${icon('heart', 'sm')}</button>
    <span class="bs">${fmtSize(a.size)}</span><span class="bd">${fmtDur(a.duration) || '--'}</span></div>`;
}

function bgmGroupHtml(g) {
  const more = g.id === 'none' ? '' : `<button class="icon-btn more" data-more="bgm:${g.id}" title="更多">${icon('more', 'sm')}</button>`;
  const drop = `data-key="${g.key}" data-drop="bgm:${g.id}"`;
  if (!g.items.length)
    return `<section class="bgrp is-empty" ${drop}><div class="bgrp-h"><button class="fold-btn" data-bgm-up="${g.id}"><span class="caret"></span><b>${esc(g.name)}</b><span class="sec-hint">拖入或点击上传</span></button>${more}</div></section>`;
  const shut = !S.q && isShut(g.key);
  return `<section class="bgrp fold-sec ${shut ? 'shut' : ''} ${g.items.some((a) => isPlaying(a.id)) ? 'has-playing' : ''}" ${drop}>
    <div class="bgrp-h"><button class="fold-btn" ${S.q ? 'disabled' : `data-fold="${g.key}"`} aria-expanded="${!shut}"><span class="caret">${S.q ? '' : icon('down', 'sm')}</span><b>${esc(g.name)}</b><span class="n">${g.n}</span><span class="eq" title="正在播放"><i></i><i></i><i></i></span></button>${more}</div>
    <div class="fold"><div>${g.items.map(bgmRow).join('')}</div></div></section>`;
}

function bgmHtml() {
  if (S.q && !S.items.length) return emptyHtml();
  if (bgmGrouped()) return `<div class="blist">${bgmGroups().map(bgmGroupHtml).join('')}</div>`;
  const cats = S.lib.bgmCats;
  const left = BGM_IDEAS.filter((n) => !cats.some((c) => c.name === n));
  const ideas = S.view.id || !left.length || cats.length ? '' : `<div class="bgm-ideas"><span class="muted">常用分类，点一下就建好：</span>${left.map((n) => `<button class="chip pick" data-act="bgm-idea" data-name="${n}">${icon('plus', 'sm')}${n}</button>`).join('')}</div>`;
  if (!S.items.length)
    return `${ideas}<div class="sec-empty" data-act="upload">${icon('music')}<span>把 BGM 拖进来，或点击上传。拖入整个文件夹会按子文件夹自动分类</span></div>`;
  return `${ideas}<div class="blist">${S.items.map(bgmRow).join('')}</div>`;
}

function emptyHtml() {
  const v = S.view.type;
  if (S.q) return `<div class="empty"><div class="ic">${icon('search')}</div><h3>没有找到「${esc(S.q)}」</h3><p>试试其他关键词，或清除筛选条件</p></div>`;
  if (v === 'trash') return `<div class="empty"><div class="ic">${icon('trash')}</div><h3>回收站是空的</h3><p>删除的素材会在这里保留，可以随时恢复</p></div>`;
  const tip = v === 'character' ? '上传这个角色的人设图、立绘、语音，或者把已有素材拖到左侧角色上' : '拖拽文件到窗口任意位置，或直接粘贴图片，即可上传';
  return `<div class="empty"><div class="ic">${icon('sparkle')}</div><h3>这里还没有素材</h3><p>${tip}</p>
    <button class="btn primary" data-act="upload">${icon('upload')}上传素材</button>
    ${S.baidu.bound ? `<button class="btn" data-act="import" style="margin-left:8px">${icon('cloud')}从百度网盘导入</button>` : ''}</div>`;
}

let lastCols = 0;
const colsFor = (width, gap) => Math.max(width < 640 ? 2 : 1, Math.floor((width + gap) / (S.size + gap)));
/** 瀑布流：新卡片放进最短的列；已有卡片留在原来的列，上传时不会满屏换位 */
const colMemo = new Map(); // 分区 → { cols, at: Map(素材 id → 列) }
function masonryHtml(items, width, key = '') {
  const gap = S.size < 180 ? 10 : 16;
  const cols = colsFor(width, gap);
  lastCols = cols;
  const metaH = S.size < 180 ? 0 : 46 / (width / cols);
  const cost = (a) => cardHeightRatio(a) + metaH;
  const place = (at) => {
    const h = Array(cols).fill(0);
    for (const a of items) if (at.has(a.id)) h[at.get(a.id)] += cost(a);
    for (const a of items) {
      if (at.has(a.id)) continue;
      let i = 0;
      for (let k = 1; k < cols; k++) if (h[k] < h[i] - 0.01) i = k;
      at.set(a.id, i);
      h[i] += cost(a);
    }
    return h;
  };
  const id = `${key}|${curSkin()}|${S.sort}`;
  let memo = colMemo.get(id);
  if (!memo || memo.cols !== cols) colMemo.set(id, (memo = { cols, at: new Map() }));
  const h = place(memo.at);
  // 删得多了会参差不齐，这时重新排一次
  if (Math.max(...h) - Math.min(...h) > 2.4 && items.length > cols) place((memo.at = new Map()));
  const buckets = Array.from({ length: cols }, () => []);
  for (const a of items) buckets[memo.at.get(a.id)].push(cardHtml(a));
  return `<div class="masonry ${S.size < 180 ? 'compact' : ''}" style="--gap:${gap}px">${buckets.map((b) => `<div class="col">${b.join('')}</div>`).join('')}</div>`;
}

/** 语音分区：能识别出时长和风格的排成表格（行 = 风格，列 = 时长），其余照常显示 */
function voiceHtml(items, width) {
  const parsed = items.map((a) => ({ a, v: voiceInfo(a.name) || voiceInfo(a.originalName) }));
  const hit = parsed.filter((x) => x.v);
  const rest = parsed.filter((x) => !x.v).map((x) => x.a);
  if (!hit.length) return masonryHtml(items, width, 'voice');
  const secs = [...new Set(hit.map((x) => x.v.sec))].sort((p, q) => p - q);
  const styles = [...new Set(hit.map((x) => x.v.style))].sort((p, q) => p.localeCompare(q, 'zh'));
  const cell = (a) => {
    const on = S.playingId === a.id && S.audio && !S.audio.paused;
    return `<div class="card vcell ${on ? 'playing' : ''} ${S.sel.has(a.id) ? 'sel' : ''}" data-id="${a.id}" data-audio="${a.id}" draggable="true" title="${esc(a.name)}">
      <button class="play-btn" data-play="${a.id}">${icon(on ? 'pause' : 'play')}</button><span>${fmtDur(a.duration) || '--'}</span></div>`;
  };
  return `<div class="vtable-wrap"><table class="vtable"><thead><tr><th></th>${secs.map((s) => `<th>${s} 秒</th>`).join('')}</tr></thead>
    <tbody>${styles.map((st) => `<tr><th>${esc(st)}</th>${secs.map((s) => `<td>${hit.filter((x) => x.v.sec === s && x.v.style === st).map((x) => cell(x.a)).join('') || '<i class="vnone"></i>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${rest.length ? `<div style="margin-top:14px">${masonryHtml(rest, width, 'voice')}</div>` : ''}`;
}

/** 一个分区：标题 + 网格；空分区收成一行，不占大片空白 */
function sectionHtml(key, name, ic, items, width, hint) {
  const head = `<span class="sec-ic">${icon(ic, 'sm')}</span><b>${esc(name)}</b>`;
  if (!items.length && !hint)
    return `<section class="folder-sec is-empty" data-sec="${key}"><div class="sec-h" data-upsec="${key}">${head}<span class="sec-hint">拖入或点击上传</span></div></section>`;
  return `<section class="folder-sec" data-sec="${key}">
    <div class="sec-h" data-drop-sec="${key}">${head}<span class="n">${items.length || ''}</span>
      <span class="spacer"></span><button class="btn ghost sm" data-upsec="${key}">${icon('upload', 'sm')}上传</button></div>
    ${items.length ? (key === 'voice' ? voiceHtml(items, width) : masonryHtml(items, width, key)) : `<div class="sec-empty" data-upsec="${key}">${icon('upload', 'sm')}<span>${esc(hint)}</span></div>`}
  </section>`;
}

/** 角色页顶部：原皮 / 皮肤 切换标签（标签上显示该分支第一张图作缩略图） */
function skinTabsHtml(c) {
  const sk = curSkin();
  const pickThumb = (id) => {
    const own = id === 'base' ? coverUrl('char', c) : coverUrl('skin', skinById(id));
    if (own) return `style="background-image:url(${own})"`;
    const imgs = S.items.filter((a) => (a.skinId || 'base') === id && a.hasThumb && a.kind === 'image');
    const best = imgs.find((a) => a.section === 'standing') || imgs.find((a) => a.section === 'turnaround') || imgs[0];
    return best ? `style="background-image:url(${thumbUrl(best)})"` : '';
  };
  const count = (id) => S.items.filter((a) => (a.skinId || 'base') === id).length;
  const tab = (id, name) => `<button class="skin-tab ${sk === id ? 'on' : ''}" data-skin-tab="${id}" data-drop="skin:${c.id}:${id}">
      <span class="st-thumb" ${pickThumb(id)}>${pickThumb(id) ? '' : icon(id === 'base' ? 'user' : 'sparkle', 'sm')}</span>
      <span class="st-name">${esc(name)}</span><span class="st-n">${count(id)}</span>
      ${id === 'base' ? '' : `<span class="more" data-more="skin:${id}">${icon('more', 'sm')}</span>`}</button>`;
  return `<div class="skin-tabs">${tab('base', '原皮')}${skinsOf(c.id).map((k) => tab(k.id, k.name)).join('')}
    <button class="skin-tab add" data-act="new-skin">${icon('plus', 'sm')}<span class="st-name">添加皮肤</span></button></div>`;
}

/** 作品 IP 页里的角色 / 精灵卡片 */
function memberCard(c) {
  const cv = coverUrl('char', c);
  const cover = cv ? `background-image:url(${cv})` : `background:linear-gradient(150deg, ${c.color}, #1a1a22)`;
  const nSkin = c.kind !== 'character' ? 0 : skinsOf(c.id).length;
  return `<button class="member" data-view="character" data-id="${c.id}" data-drop="character:${c.id}" style="--c:${c.color}">
    <div class="m-cover" style="${cover}">${cv ? '' : c.kind !== 'character' ? icon(kindMeta(c).icon, 'lg') : `<b>${esc(c.name.slice(0, 1))}</b>`}
      <span class="m-badge">${c.count}</span>${nSkin ? `<span class="m-skins">${icon('sparkle', 'sm')}${nSkin + 1}</span>` : ''}</div>
    <div class="m-name">${esc(c.name)}</div></button>`;
}

/** opt.fresh：换了视图，整块替换；opt.animate：卡片移动时是否滑动过去 */
export function renderGrid(opt = {}) {
  const el = $('#grid');
  if (!el || S.itemsKey !== viewKey()) return;
  const html = gridHtml(el.clientWidth || 800);
  $('#more').textContent = isFolderView() || !S.items.length ? '' : S.items.length < S.total ? '加载更多…' : S.total > 30 ? `已显示全部 ${S.total} 项` : '';
  if (opt.fresh) return (el.innerHTML = html), syncFoldAll(), syncFontAll(), watchFonts();
  updateList(el, html, $('#content'), { animate: opt.animate !== false, anchorSel: isFolderView() && !S.q ? '.folder-sec' : null });
  syncFoldAll();
  syncFontAll();
  watchFonts();
}

function gridHtml(width) {
  const c = curChar();

  // 角色文件夹：固定分区
  if (c && c.kind === 'character' && !S.q) {
    const sk = curSkin();
    const inSkin = S.items.filter((a) => (a.skinId || 'base') === sk);
    const by = (k) => inSkin.filter((a) => (CHAR_SECTIONS.some(([s]) => s === a.section) ? a.section : 'other') === k);
    return skinTabsHtml(c) + CHAR_SECTIONS.map(([k, n, ic]) => sectionHtml(k, n, ic, by(k), width)).join('');
  }
  // 精灵：直接放图
  if (c && c.kind !== 'character' && !S.q) {
    return sectionHtml('', '全部图片', kindMeta(c).icon, S.items, width, `把「${c.name}」的图片直接拖进来即可`);
  }
  // 作品 IP：角色、精灵、公共素材
  if (S.view.type === 'ip' && !S.q) {
    const members = S.lib.characters.filter((x) => x.ipId === S.view.id);
    const by = (k) => S.items.filter((a) => (IP_SECTIONS.some(([s]) => s === a.section) ? a.section : 'other') === k);
    const group = (k) => {
      const list = members.filter((x) => (x.kind || 'character') === k);
      const m = KIND_META[k];
      return `<section class="folder-sec"><div class="sec-h"><span class="sec-ic">${icon(k === 'character' ? 'users' : m.icon, 'sm')}</span><b>${m.name}</b><span class="n">${list.length || ''}</span></div>
        <div class="member-grid">${list.map(memberCard).join('')}<button class="member add" data-act="new-${k === 'character' ? 'char' : k}-in" data-ip="${S.view.id}"><div class="m-cover">${icon('plus', 'lg')}</div><div class="m-info"><b>新建${m.name}</b><span>${m.hint}</span></div></button></div></section>`;
    };
    return group('character') + group('sprite') + group('scene') + `
      ${IP_SECTIONS.map(([k, n, ic]) => sectionHtml(k, n, ic, by(k), width)).join('')}`;
  }

  if (S.view.type === 'bgm') return bgmHtml();
  if (S.view.type === 'font') return fontHtml();
  return S.items.length ? masonryHtml(S.items, width) : emptyHtml();
}

function updateCards() {
  for (const card of $$('#grid .card')) card.classList.toggle('sel', S.sel.has(Number(card.dataset.id)));
}

/* ================= 选择 ================= */
function select(id, e) {
  if (e && (e.ctrlKey || e.metaKey)) {
    S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id);
    S.anchor = id;
  } else if (e && e.shiftKey && S.anchor != null) {
    const ids = inOrder(true).map((a) => a.id);
    const [x, y] = [ids.indexOf(S.anchor), ids.indexOf(id)].sort((p, q) => p - q);
    S.sel = new Set(ids.slice(x, y + 1));
  } else {
    S.sel = new Set([id]);
    S.anchor = id;
  }
  updateCards();
  renderInspector();
  renderBatch();
}
export function clearSel() {
  S.sel.clear();
  updateCards();
  renderInspector();
  renderBatch();
}

/* ================= 打开 / 播放 ================= */
function openAsset(a) {
  if (a.kind === 'image') {
    const imgs = S.items.filter((x) => x.kind === 'image');
    lightbox(imgs, imgs.indexOf(a));
  } else if (a.kind === 'audio') togglePlay(a.id);
  else if (a.kind === 'video') lightbox([a], 0);
  else if (a.kind === 'font') installFonts([a]);
  else window.open(fileUrl(a, true));
}

export function togglePlay(id) {
  const a = itemById(id) || S.playlist?.find((x) => x.id === id);
  if (!a) return;
  if (S.view.type === 'bgm' && itemById(id)) S.playlist = inOrder(); // 切到别的页面后仍按这个列表接着放
  else if (a.section !== 'bgm') S.playlist = null;
  if (S.playingId === id && S.audio) {
    S.audio.paused ? S.audio.play() : S.audio.pause();
  } else {
    S.audio?.pause();
    S.audio = new Audio(fileUrl(a));
    S.playingId = id;
    S.audio._asset = a;
    S.audio.ontimeupdate = updatePlayerTime;
    S.audio.onplay = S.audio.onpause = syncPlayState;
    S.audio.onended = () => (syncPlayState(), playStep(1));
    S.audio.onerror = () => toast('音频加载失败', 'err');
    S.audio.play().catch(() => {});
  }
  renderPlayer();
}

/** 在当前播放列表里前后切换，到头就停 */
function playStep(d) {
  const list = S.playlist;
  const i = list ? list.findIndex((x) => x.id === S.playingId) : -1;
  const next = i >= 0 ? list[i + d] : null;
  if (next) togglePlay(next.id);
}

function syncPlayState() {
  const playing = S.audio && !S.audio.paused;
  for (const t of $$('[data-audio]')) {
    const on = Number(t.dataset.audio) === S.playingId && playing;
    t.classList.toggle('playing', on);
    const b = $('.play-btn', t);
    if (b) b.innerHTML = icon(on ? 'pause' : 'play');
  }
  for (const g of openGroups()) g.classList.toggle('has-playing', !!$('.brow.playing', g));
  const pb = $('#player .play-btn');
  if (pb) pb.innerHTML = icon(playing ? 'pause' : 'play');
}

/** 让容器里的浮条播完离场动画再消失 */
function leaveInner(el) {
  for (const c of [...el.children]) leave(c, 140);
}

function renderPlayer() {
  const el = $('#player');
  if (!S.audio || S.sel.size > 1) return leaveInner(el);
  const a = S.audio._asset;
  if ($('.player:not(.leaving)', el)?.dataset.id === String(a.id)) return syncPlayState();
  const still = !!$('.player:not(.leaving)', el);
  el.innerHTML = `<div class="player ${still ? 'still' : ''}" data-id="${a.id}">
    ${S.playlist ? `<button class="icon-btn" data-prev title="上一首">${icon('prev')}</button>` : ''}
    <button class="play-btn" data-pp>${icon(S.audio.paused ? 'play' : 'pause')}</button>
    ${S.playlist ? `<button class="icon-btn" data-next title="下一首">${icon('next')}</button>` : ''}
    <div class="pmid"><div class="pname">${esc(a.name)}</div><input type="range" min="0" max="1000" value="0" data-seek></div>
    <span class="ptime" data-ptime>0:00</span>
    <button class="icon-btn" data-pclose>${icon('x')}</button></div>`;
  $('[data-pp]', el).onclick = () => togglePlay(a.id);
  $('[data-prev]', el)?.addEventListener('click', () => playStep(-1));
  $('[data-next]', el)?.addEventListener('click', () => playStep(1));
  $('[data-seek]', el).oninput = (e) => S.audio.duration && (S.audio.currentTime = (e.target.value / 1000) * S.audio.duration);
  $('[data-pclose]', el).onclick = () => {
    S.audio.pause();
    S.audio = null;
    S.playingId = null;
    syncPlayState();
    renderPlayer();
  };
  syncPlayState();
}
function updatePlayerTime() {
  const a = S.audio;
  if (!a) return;
  const seek = $('[data-seek]');
  if (seek && a.duration && document.activeElement !== seek) seek.value = (a.currentTime / a.duration) * 1000;
  const t = $('[data-ptime]');
  if (t) t.textContent = `${fmtDur(a.currentTime)} / ${fmtDur(a.duration)}`;
}

/* ================= 修改 ================= */
export async function patchAsset(id, body) {
  try {
    const a = await api(`/assets/${id}`, { method: 'PATCH', body });
    const i = S.items.findIndex((x) => x.id === id);
    if (i >= 0) S.items[i] = a;
    renderGrid();
    return a;
  } catch (e) {
    toast(e.message, 'err');
  }
}

export async function batch(action, value, ids = [...S.sel]) {
  if (!ids.length) return;
  try {
    const r = await api('/assets/batch', { method: 'POST', body: { ids, action, value } });
    if (r.errors?.length) toast(`${r.errors.length} 项失败：${r.errors[0].error}`, 'err', 5000);
    return r;
  } catch (e) {
    toast(e.message, 'err');
  } finally {
    await loadLibrary();
    await loadItems({ keepSel: !['trash', 'restore', 'purge'].includes(action) });
  }
}

async function trashSelected(ids = [...S.sel]) {
  if (!ids.length) return;
  if (S.view.type === 'trash') {
    if (!(await confirmDialog('永久删除', `将永久删除 ${ids.length} 个素材，服务器 / 网盘中的文件也会被删除，无法恢复。`, { ok: '永久删除', danger: true }))) return;
    await batch('purge', null, ids);
    toast('已永久删除');
  } else {
    await batch('trash', null, ids);
    toast(`已移到回收站（${ids.length} 项）`);
  }
}

async function moveStorage(ids, to) {
  if (to === 'baidu' && !S.baidu.bound) return toast('请先在设置中绑定百度网盘', 'err');
  toast(to === 'baidu' ? '正在转存到百度网盘…' : '正在转存到服务器…', 'info', 2000);
  const r = await batch('move', to, ids);
  if (r && !r.errors?.length) toast('转存完成');
}

/* ================= 详情面板 ================= */
function charMenu(anchor, a, onPick) {
  const items = S.lib.characters.map((c) => ({ label: c.name, html: avatarHtml(c), checked: a?.characterIds.includes(c.id), onClick: () => onPick(c) }));
  if (items.length) items.push('-');
  items.push({ label: '新建角色…', icon: 'plus', onClick: () => characterModal() });
  showMenu(anchor, items);
}
function bgmMenu(anchor, current, onPick) {
  showMenu(anchor, [
    { label: '未分类', icon: 'inbox', checked: current === null, onClick: () => onPick(null) },
    ...S.lib.bgmCats.map((c) => ({ label: c.name, icon: 'folder', checked: current === c.id, onClick: () => onPick(c.id) })),
    '-',
    { label: '新建分类…', icon: 'plus', onClick: async () => { const id = await newBgmCat(); if (id) onPick(id); } },
  ]);
}
/** 新建 BGM 分类，返回 id；取消返回 null */
async function newBgmCat(name) {
  name ||= await promptDialog('新建 BGM 分类', '', '例如：战斗、日常、片头');
  if (!name) return null;
  try {
    const { id } = await api('/bgm-cats', { method: 'POST', body: { name } });
    await loadLibrary();
    renderGrid();
    return id;
  } catch (e) {
    toast(e.message, 'err');
    return null;
  }
}
function bgmItemMenu(anchor, id) {
  const c = bgmById(id);
  showMenu(anchor, [
    {
      label: '重命名', icon: 'edit',
      onClick: async () => {
        const name = await promptDialog('重命名 BGM 分类', c.name);
        if (!name) return;
        await api(`/bgm-cats/${id}`, { method: 'PATCH', body: { name } }).catch((e) => toast(e.message, 'err'));
        refresh();
      },
    },
    '-',
    {
      label: '删除分类', icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog('删除分类', `删除「${c.name}」？里面的 ${c.count} 首 BGM 会变为未分类，不会被删除。`, { ok: '删除', danger: true }))) return;
        await api(`/bgm-cats/${id}`, { method: 'DELETE' });
        toast('分类已删除');
        refresh();
      },
    },
  ]);
}

function catMenu(anchor, current, onPick) {
  showMenu(anchor, [
    { label: '不分类', icon: 'inbox', checked: current == null, onClick: () => onPick(null) },
    '-',
    ...S.lib.categories.map((c) => ({ label: c.name, icon: c.icon, checked: current === c.id, onClick: () => onPick(c.id) })),
  ]);
}

/** 素材可选的分区：属于普通角色 → 角色分区；只属于作品 → 作品分区；精灵没有分区 */
/** 素材所属角色有皮肤时，可选：原皮 + 各皮肤 */
function skinOpts(a) {
  const c = a.characterIds.map(charById).find((x) => x && x.kind === 'character' && skinsOf(x.id).length);
  return c ? [['base', '原皮'], ...skinsOf(c.id).map((k) => [k.id, k.name])] : null;
}

function secOpts(a) {
  const chars = a.characterIds.map(charById).filter(Boolean);
  if (chars.some((c) => c.kind === 'character')) return CHAR_SECTIONS;
  if (!chars.length && a.ipId) return IP_SECTIONS;
  return null;
}

export function renderInspector() {
  const el = $('#insp');
  if (!el) return;
  const typing = el.contains(document.activeElement) && document.activeElement.matches('input, textarea');
  if (typing && Number(el.dataset.for) === [...S.sel][0] && S.sel.size === 1) return;
  if (typing && !S.sel.size && !el.dataset.for) return; // 正在编辑文件夹信息
  if (!S.sel.size) {
    el.dataset.for = '';
    el.classList.remove('multi');
    // 像 Eagle 一样：没选中文件时，宽屏下右侧显示当前文件夹信息
    if (S.itemsKey !== viewKey()) return;
    if (innerWidth >= 1180) return renderFolderInfo(el);
    el.dataset.mode = '';
    el.classList.add('closed');
    return;
  }
  el.classList.remove('closed');
  el.classList.toggle('multi', S.sel.size > 1);
  if (S.sel.size > 1) return renderMulti(el);
  const a = itemById([...S.sel][0]);
  if (!a) return el.classList.add('closed');
  el.dataset.for = a.id;
  el.dataset.mode = '';
  const trash = S.view.type === 'trash';
  let preview;
  if (a.kind === 'image') preview = `<div class="preview" data-open>${a.hasThumb ? `<img src="${thumbUrl(a)}" alt="">` : `<img src="${fileUrl(a)}" alt="">`}</div>`;
  else if (a.kind === 'audio') preview = `<div class="preview audio">${audioTile(a, true)}</div>`;
  else if (a.kind === 'video') preview = `<div class="preview" style="cursor:default"><video src="${fileUrl(a)}" controls preload="metadata" ${a.hasThumb ? `poster="${thumbUrl(a)}"` : ''}></video></div>`;
  else if (a.kind === 'font') preview = `<div class="font-big">${fontPreview(a)}</div>`;
  else preview = `<div class="preview" style="cursor:default"><div class="file-tile" style="aspect-ratio:auto;padding:30px"><div style="text-align:center">${icon('file', 'lg')}<div class="ext">${esc(a.ext)}</div></div></div></div>`;
  const chars = a.characterIds.map(charById).filter(Boolean);
  const cat = catById(a.categoryId);
  const html = `<div class="insp-head"><b>详情</b>
      ${trash ? '' : `<button class="icon-btn ${a.favorite ? 'on' : ''}" data-i="fav" title="收藏">${icon('heart')}</button>`}
      <button class="icon-btn" data-i="more" title="更多">${icon('more')}</button>
      <button class="icon-btn" data-i="close" title="关闭">${icon('x')}</button></div>
    <div class="insp-body">
      ${preview}
      <div class="insp-name"><input class="input" value="${esc(a.name)}" data-f="name" ${trash ? 'disabled' : ''}></div>
      <div class="insp-row"><span class="stars">${[1, 2, 3, 4, 5].map((n) => `<button class="${n <= a.rating ? 'on' : ''}" data-star="${n}">${icon('star')}</button>`).join('')}</span>
        <span class="muted" style="font-size: var(--t-xs);margin-left:auto">${timeAgo(a.createdAt)}添加</span></div>

      ${a.kind === 'font' ? `<div class="insp-sec"><h4>分组</h4>
        <button class="btn block" style="justify-content:flex-start" data-i="fgroup">${icon('folder')}${esc(groupName(a))}<span style="margin-left:auto" class="muted">${a.fontGroup ? '' : '自动 '}${icon('right', 'sm')}</span></button></div>` : a.section === 'bgm' ? `<div class="insp-sec"><h4>BGM 分类</h4>
        <button class="btn block" style="justify-content:flex-start" data-i="bgm">${icon(bgmById(a.bgmId) ? 'folder' : 'inbox')}${esc(bgmById(a.bgmId)?.name || '未分类')}<span style="margin-left:auto" class="muted">${icon('right', 'sm')}</span></button></div>` : `
      <div class="insp-sec"><h4>角色</h4><div class="chips">
        ${chars.map((c) => `<span class="chip">${avatarHtml(c, 16)}${esc(c.name)}<button class="x" data-rmchar="${c.id}">${icon('x', 'sm')}</button></span>`).join('')}
        <button class="chip add" data-i="addchar">${icon('plus', 'sm')}关联角色</button></div></div>

      ${secOpts(a) ? `<div class="insp-sec"><h4>所在分区</h4>
        <button class="btn block" style="justify-content:flex-start" data-i="sec">${icon(secOpts(a).find(([k]) => k === (a.section || 'other'))?.[2] || 'folder')}${esc(SECTION_NAME[a.section] || '其他')}<span style="margin-left:auto" class="muted">${icon('right', 'sm')}</span></button></div>` : ''}

      ${skinOpts(a) ? `<div class="insp-sec"><h4>皮肤</h4>
        <button class="btn block" style="justify-content:flex-start" data-i="skin">${icon('sparkle')}${esc(skinName(a.skinId || 'base'))}<span style="margin-left:auto" class="muted">${icon('right', 'sm')}</span></button></div>` : ''}

      <div class="insp-sec"><h4>分类</h4>
        <button class="btn block" style="justify-content:flex-start" data-i="cat">${icon(cat?.icon || 'inbox')}${esc(cat?.name || '未分类')}<span style="margin-left:auto" class="muted">${icon('right', 'sm')}</span></button></div>`}

      <div class="insp-sec"><h4>标签</h4>
        <div class="tag-input" data-i="tagbox">${a.tags.map((t) => `<span class="chip">#${esc(t)}<button class="x" data-rmtag="${esc(t)}">${icon('x', 'sm')}</button></span>`).join('')}
        <input placeholder="${a.tags.length ? '' : '输入标签后回车'}" data-f="tag" list="cv-tags"></div>
        <datalist id="cv-tags">${S.lib.tags.map((t) => `<option value="${esc(t.name)}">`).join('')}</datalist></div>

      <div class="insp-sec"><h4>备注</h4><textarea class="textarea" data-f="note" placeholder="台词、出处、用途、注意事项…">${esc(a.note)}</textarea></div>

      <div class="insp-sec"><h4>信息</h4><dl class="kv">
        <dt>类型</dt><dd>${KIND_NAME[a.kind]} · ${esc((a.ext || '').toUpperCase())}</dd>
        ${a.originalName ? `<dt>原文件名</dt><dd title="${esc(a.originalName)}">${esc(a.originalName)}</dd>` : ''}
        ${a.font ? `<dt>字体</dt><dd>${esc(a.font.family)}</dd>${a.font.familyEn && a.font.familyEn !== a.font.family ? `<dt>英文名</dt><dd>${esc(a.font.familyEn)}</dd>` : ''}<dt>字重</dt><dd>${esc(a.font.style)}（${a.font.weight}）</dd><dt>中文</dt><dd>${a.font.zh ? '支持' : '不支持'}</dd>` : ''}
        <dt>大小</dt><dd>${fmtSize(a.size)}</dd>
        ${a.width ? `<dt>尺寸</dt><dd>${a.width} × ${a.height}</dd>` : ''}
        ${a.duration ? `<dt>时长</dt><dd>${fmtDur(a.duration)}</dd>` : ''}
        ${a.color ? `<dt>主色</dt><dd><span style="width:14px;height:14px;border-radius:4px;background:${a.color};display:inline-block"></span>${a.color}</dd>` : ''}
        <dt>存储</dt><dd>${icon(a.storage === 'baidu' ? 'cloud' : 'server', 'sm')}${a.storage === 'baidu' ? '百度网盘' : '服务器'}</dd>
        <dt>添加于</dt><dd>${fmtDate(a.createdAt)}</dd></dl></div>

      <div class="insp-sec actions-grid">
        ${trash
          ? `<button class="btn" data-i="restore">${icon('restore', 'sm')}恢复</button><button class="btn danger" data-i="delete">${icon('trash', 'sm')}永久删除</button>`
          : `${a.kind === 'font' && canInstall ? (S.fontsOn.has(a.id) ? `<button class="btn wide" data-i="font-out">${icon('x', 'sm')}从这台电脑移除</button>` : `<button class="btn primary wide" data-i="font-in" ${S.fontsBusy?.has(a.id) ? 'disabled' : ''}>${icon('download', 'sm')}安装到这台电脑</button>`) : ''}
             <a class="btn" href="${fileUrl(a, true)}" download>${icon('download', 'sm')}下载</a>
             <button class="btn" data-i="move">${icon('swap', 'sm')}${a.storage === 'baidu' ? '转存服务器' : '转存网盘'}</button>
             ${a.kind === 'image' && a.hasThumb ? `<button class="btn" data-i="cover">${icon('user', 'sm')}设为封面</button>` : ''}
             <button class="btn danger" data-i="delete">${icon('trash', 'sm')}删除</button>`}
      </div>
    </div>`;
  // 内容没变就不动；变了也保留滚动位置和已经加载好的预览图
  const sameItem = el._item === a.id && el.contains(el._body);
  if (sameItem && el._html === html) return;
  const top = sameItem ? el._body.scrollTop : 0;
  const img = sameItem && $('.preview img', el);
  el.innerHTML = html;
  const nimg = $('.preview img', el);
  if (img && nimg && img.getAttribute('src') === nimg.getAttribute('src')) nimg.replaceWith(img);
  Object.assign(el, { _item: a.id, _html: html, _body: $('.insp-body', el) });
  el._body.scrollTop = top;
  bindInspector(el, a);
  if (a.kind === 'font') watchFonts();
}

function bindInspector(el, a) {
  const on = (sel, ev, fn) => $(sel, el)?.addEventListener(ev, fn);
  on('[data-i=close]', 'click', clearSel);
  on('[data-i=fav]', 'click', async () => (await patchAsset(a.id, { favorite: !a.favorite })) && (loadLibrary(), renderInspector()));
  on('[data-open]', 'click', () => openAsset(a));
  on('[data-f=name]', 'change', (e) => e.target.value.trim() && patchAsset(a.id, { name: e.target.value.trim() }));
  on('[data-f=name]', 'keydown', (e) => e.key === 'Enter' && !e.isComposing && e.target.blur());
  on('[data-f=note]', 'change', (e) => patchAsset(a.id, { note: e.target.value }));
  for (const b of $$('[data-star]', el))
    b.onclick = async () => {
      const n = Number(b.dataset.star);
      await patchAsset(a.id, { rating: a.rating === n ? 0 : n });
      renderInspector();
    };
  for (const b of $$('[data-rmchar]', el))
    b.onclick = async () => {
      await patchAsset(a.id, { characterIds: a.characterIds.filter((x) => x !== Number(b.dataset.rmchar)) });
      loadLibrary();
      renderInspector();
    };
  on('[data-i=addchar]', 'click', (e) =>
    charMenu(e.currentTarget, a, async (c) => {
      const ids = a.characterIds.includes(c.id) ? a.characterIds.filter((x) => x !== c.id) : [...a.characterIds, c.id];
      await patchAsset(a.id, { characterIds: ids });
      loadLibrary();
      renderInspector();
    }),
  );
  on('[data-i=bgm]', 'click', (e) => bgmMenu(e.currentTarget, a.bgmId, (id) => batch('bgm', id, [a.id])));
  on('[data-i=fgroup]', 'click', (e) => fontGroupMenu(e.currentTarget, [a.id]));
  on('[data-i=font-in]', 'click', () => installFonts([a]));
  on('[data-i=font-out]', 'click', () => removeFont(a));
  on('[data-i=skin]', 'click', (e) =>
    showMenu(e.currentTarget, skinOpts(a).map(([id, n]) => ({
      label: n, icon: id === 'base' ? 'user' : 'sparkle', checked: (a.skinId || 'base') === id,
      onClick: async () => {
        await patchAsset(a.id, { skinId: id === 'base' ? null : id });
        loadLibrary();
        renderInspector();
      },
    }))),
  );
  on('[data-i=sec]', 'click', (e) =>
    showMenu(e.currentTarget, secOpts(a).map(([k, n, ic]) => ({
      label: n, icon: ic, checked: (a.section || 'other') === k,
      onClick: async () => {
        await patchAsset(a.id, { section: k });
        renderInspector();
      },
    }))),
  );
  on('[data-i=cat]', 'click', (e) =>
    catMenu(e.currentTarget, a.categoryId, async (id) => {
      await patchAsset(a.id, { categoryId: id });
      loadLibrary();
      renderInspector();
    }),
  );
  const tagInp = $('[data-f=tag]', el);
  on('[data-i=tagbox]', 'click', () => tagInp.focus());
  tagInp?.addEventListener('keydown', async (e) => {
    if (!e.isComposing && (e.key === 'Enter' || e.key === ',' || e.key === '，') && tagInp.value.trim()) {
      e.preventDefault();
      const names = tagInp.value.split(/[,，\s]+/).map((s) => s.replace(/^#/, '').trim()).filter(Boolean);
      tagInp.value = '';
      tagInp.blur();
      await patchAsset(a.id, { tags: [...new Set([...a.tags, ...names])] });
      loadLibrary();
      renderInspector();
      $('[data-f=tag]', el)?.focus();
    } else if (e.key === 'Backspace' && !tagInp.value && a.tags.length) {
      tagInp.blur();
      await patchAsset(a.id, { tags: a.tags.slice(0, -1) });
      loadLibrary();
      renderInspector();
      $('[data-f=tag]', el)?.focus();
    }
  });
  for (const b of $$('[data-rmtag]', el))
    b.onclick = async (e) => {
      e.stopPropagation();
      await patchAsset(a.id, { tags: a.tags.filter((t) => t !== b.dataset.rmtag) });
      loadLibrary();
      renderInspector();
    };
  on('[data-i=delete]', 'click', () => trashSelected([a.id]));
  on('[data-i=restore]', 'click', () => batch('restore', null, [a.id]).then(() => toast('已恢复')));
  on('[data-i=move]', 'click', () => moveStorage([a.id], a.storage === 'baidu' ? 'local' : 'baidu'));
  on('[data-i=cover]', 'click', (e) => {
    const go = (type, o, label) => setCoverFrom(type, o, fileUrl(a), label);
    const c = curChar();
    if (c) {
      const sk = curSkin();
      if (sk === 'base' || c.kind !== 'character') return go('char', c, c.name);
      return showMenu(e.currentTarget, [
        { header: '设为谁的封面？' },
        { label: `角色「${c.name}」`, html: avatarHtml(c), onClick: () => go('char', c, c.name) },
        { label: `皮肤「${skinName(sk)}」`, icon: 'sparkle', onClick: () => go('skin', skinById(sk), skinName(sk)) },
      ]);
    }
    if (S.view.type === 'ip') return go('ip', ipById(S.view.id), ipById(S.view.id).name);
    const chars = a.characterIds.length ? a.characterIds.map(charById).filter(Boolean) : S.lib.characters;
    showMenu(e.currentTarget, [
      { header: '设为谁的封面？' },
      ...chars.map((x) => ({ label: x.name, html: avatarHtml(x), onClick: () => go('char', x, x.name) })),
      ...(S.lib.ips.length ? ['-', ...S.lib.ips.map((ip) => ({ label: `作品：${ip.name}`, icon: 'layers', onClick: () => go('ip', ip, ip.name) }))] : []),
    ]);
  });
  on('[data-i=more]', 'click', (e) =>
    showMenu(e.currentTarget, [
      ...(DESK
        ? [
            { label: a.kind === 'image' ? '复制图片（Ctrl+C）' : '复制文件（Ctrl+C）', icon: 'link', onClick: () => copySelected([a.id]) },
            { label: '在文件夹中显示', icon: 'folder', onClick: () => DESK.reveal(deskItem(a)).catch((err) => toast(err.message, 'err')) },
            '-',
          ]
        : []),
      { label: '在新标签页打开原文件', icon: 'external', onClick: () => window.open(fileUrl(a)) },
      { label: '复制文件链接', icon: 'link', onClick: () => navigator.clipboard?.writeText(location.origin + fileUrl(a)).then(() => toast('已复制（需登录后才能访问）')) },
    ]),
  );
  for (const b of $$('[data-play]', el)) b.onclick = (e) => (e.stopPropagation(), togglePlay(a.id));
}

/** 当前文件夹（角色 / 精灵 / 作品）的信息面板 */
function renderFolderInfo(el) {
  const isIp = S.view.type === 'ip';
  const f = isIp ? ipById(S.view.id) : curChar();
  el.classList.remove('closed');
  const mode = 'folder:' + viewKey();
  const put = (html) => {
    if (el.dataset.mode === mode) return morph(el, html);
    el.innerHTML = html;
    el.dataset.mode = mode;
  };
  if (!f) {
    const all = S.items.length >= S.total;
    const n = (k) => S.items.filter((a) => a.kind === k).length;
    return put(`<div class="insp-head"><b>${esc(viewTitle())}</b></div><div class="insp-body"><div class="insp-sec" style="margin-top:0"><h4>基本信息</h4><dl class="kv">
      <dt>文件数</dt><dd>${S.total}</dd>${all ? `<dt>占用空间</dt><dd>${fmtSize(S.items.reduce((s, a) => s + a.size, 0))}</dd>${['image', 'audio', 'video', 'font', 'other'].filter(n).map((k) => `<dt>${KIND_NAME[k]}</dt><dd>${n(k)}</dd>`).join('')}` : ''}</dl></div>
      <p class="muted" style="font-size: var(--t-sm);margin:18px 0 0">选中一个素材可查看详情。</p></div>`);
  }
  const size = S.items.reduce((s, a) => s + a.size, 0);
  const typeName = isIp ? '作品' : kindMeta(f).name;
  const ip = !isIp && ipById(f.ipId);
  let breakdown = '';
  if (!isIp && f.kind === 'character') {
    const sks = skinsOf(f.id);
    const skinRows = sks.length
      ? `<div class="insp-sec"><h4>皮肤</h4><div class="sec-list">${[['base', '原皮'], ...sks.map((k) => [k.id, k.name])].map(([id, n]) => `<button class="sec-row ${curSkin() === id ? 'cur' : ''}" data-skin-tab="${id}">${icon(id === 'base' ? 'user' : 'sparkle', 'sm')}<span>${esc(n)}</span><b>${S.items.filter((a) => (a.skinId || 'base') === id).length}</b></button>`).join('')}</div></div>`
      : '';
    breakdown = skinRows + `<div class="insp-sec"><h4>分区 · ${esc(skinName(curSkin()))}</h4>`;
    const inSkin = S.items.filter((a) => (a.skinId || 'base') === curSkin());
    const cnt = (k) => inSkin.filter((a) => (CHAR_SECTIONS.some(([s]) => s === a.section) ? a.section : 'other') === k).length;
    breakdown += `<div class="sec-list">${CHAR_SECTIONS.map(([k, n, ic]) => `<button class="sec-row" data-jump="${k}">${icon(ic, 'sm')}<span>${n}</span><b>${cnt(k) || ''}</b></button>`).join('')}</div></div>`;
  } else if (isIp) {
    const members = S.lib.characters.filter((c) => c.ipId === f.id);
    breakdown = `<div class="insp-sec"><h4>成员</h4><div class="sec-list">${members.map((c) => `<button class="sec-row" data-view="character" data-id="${c.id}">${icon(kindMeta(c).icon, 'sm')}<span>${esc(c.name)}</span><b>${c.count || ''}</b></button>`).join('') || '<span class="muted" style="font-size: var(--t-sm)">还没有角色、精灵或场景</span>'}</div></div>`;
  }
  put(`<div class="insp-head"><b>${typeName}信息</b><button class="icon-btn" data-fi="edit" title="编辑">${icon('edit')}</button></div>
    <div class="insp-body">
      <div class="insp-name"><input class="input" value="${esc(f.name)}" data-fi="name"></div>
      <textarea class="textarea" data-fi="desc" rows="4" placeholder="描述">${esc(f.description || '')}</textarea>
      <div class="insp-sec"><h4>基本信息</h4><dl class="kv">
        <dt>类型</dt><dd>${typeName}</dd>
        ${ip ? `<dt>所属作品</dt><dd>${esc(ip.name)}</dd>` : ''}
        <dt>文件数</dt><dd>${S.items.length}</dd>
        <dt>占用空间</dt><dd>${fmtSize(size)}</dd>
        <dt>更新于</dt><dd>${fmtDate(f.updatedAt)}</dd></dl></div>
      ${breakdown}
      <div class="insp-sec actions-grid"><button class="btn" data-act="upload">${icon('upload', 'sm')}上传</button><button class="btn" data-fi="edit">${icon('edit', 'sm')}编辑</button></div>
    </div>`);
  const path = isIp ? `/ips/${f.id}` : `/characters/${f.id}`;
  const save = async (body) => {
    try {
      await api(path, { method: 'PATCH', body });
      loadLibrary();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  $('[data-fi=name]', el).onchange = (e) => e.target.value.trim() && save({ name: e.target.value.trim() });
  onEnter($('[data-fi=name]', el), () => document.activeElement.blur());
  $('[data-fi=desc]', el).onchange = (e) => save({ description: e.target.value });
  $$('[data-fi=edit]', el).forEach((b) => (b.onclick = () => (isIp ? ipModal(f) : characterModal(f))));
  $$('[data-jump]', el).forEach((b) => (b.onclick = () => $(`.folder-sec[data-sec="${b.dataset.jump}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
}

function renderMulti(el) {
  const sel = S.items.filter((a) => S.sel.has(a.id));
  const imgs = sel.filter((a) => a.hasThumb && a.kind !== 'font').slice(0, 3);
  const size = sel.reduce((s, a) => s + a.size, 0);
  el.dataset.for = el.dataset.mode = '';
  el.innerHTML = `<div class="insp-head"><b>已选择 ${sel.length} 项</b><button class="icon-btn" data-i="close">${icon('x')}</button></div>
    <div class="insp-body"><div class="multi-hero"><div class="stack">${imgs.map((a) => `<div style="background-image:url(${thumbUrl(a)})"></div>`).join('') || '<div></div><div></div><div></div>'}</div>
      <b>${sel.length} 个素材</b><div class="muted" style="font-size: var(--t-sm);margin-top:4px">共 ${fmtSize(size)}</div></div>
      <p class="muted" style="font-size: var(--t-sm);text-align:center">使用底部操作栏批量修改${S.view.type === 'font' ? '' : '，或把它们拖到左侧的角色 / 分类上'}</p></div>`;
  $('[data-i=close]', el).onclick = clearSel;
}

/* ================= 批量操作条 ================= */
function renderBatch() {
  const el = $('#batch');
  if (S.sel.size < 2) {
    leaveInner(el);
    renderPlayer();
    return;
  }
  $('#player').innerHTML = '';
  const still = !!$('.batchbar:not(.leaving)', el);
  const trash = S.view.type === 'trash';
  el.innerHTML = `<div class="batchbar ${still ? 'still' : ''}"><span class="n">${S.sel.size} 项</span><span class="sep"></span>
    ${trash
      ? `<button class="btn ghost sm" data-b="restore">${icon('restore', 'sm')}恢复</button><button class="btn ghost sm danger" data-b="delete">${icon('trash', 'sm')}永久删除</button>`
      : `<button class="btn ghost sm" data-b="fav">${icon('heart', 'sm')}收藏</button>
         ${S.view.type === 'font' ? `<button class="btn ghost sm" data-b="fgroup">${icon('folder', 'sm')}分组</button>` + (canInstall ? `<button class="btn ghost sm" data-b="font">${icon('download', 'sm')}安装</button>` : '') : S.view.type === 'bgm' ? `<button class="btn ghost sm" data-b="bgm">${icon('folder', 'sm')}分类</button>` : `<button class="btn ghost sm" data-b="char">${icon('users', 'sm')}角色</button>
         <button class="btn ghost sm" data-b="cat">${icon('folder', 'sm')}分类</button>`}
         <button class="btn ghost sm" data-b="tag">${icon('tag', 'sm')}标签</button>
         <button class="btn ghost sm" data-b="move">${icon('swap', 'sm')}转存</button>
         <button class="btn ghost sm danger" data-b="delete">${icon('trash', 'sm')}删除</button>`}
    <span class="sep"></span><button class="icon-btn" data-b="clear" title="取消选择">${icon('x')}</button></div>`;
  const ids = () => [...S.sel];
  const b = (k, fn) => $(`[data-b=${k}]`, el)?.addEventListener('click', fn);
  b('clear', clearSel);
  b('bgm', (e) => bgmMenu(e.currentTarget, undefined, (id) => batch('bgm', id).then(() => toast(`已移到「${bgmById(id)?.name || '未分类'}」`))));
  b('fgroup', (e) => fontGroupMenu(e.currentTarget, ids()));
  b('font', () => installFonts(S.items.filter((a) => S.sel.has(a.id))));
  b('restore', () => batch('restore').then(() => toast('已恢复')));
  b('delete', () => trashSelected());
  b('fav', () => {
    const allFav = S.items.filter((a) => S.sel.has(a.id)).every((a) => a.favorite);
    batch('favorite', !allFav).then(() => toast(allFav ? '已取消收藏' : '已收藏'));
  });
  b('char', (e) =>
    showMenu(e.currentTarget, [
      { header: '添加到角色' },
      ...S.lib.characters.map((c) => ({ label: c.name, html: avatarHtml(c), onClick: () => batch('addCharacter', c.id).then(() => toast(`已关联到「${c.name}」`)) })),
      ...(S.view.type === 'character' ? ['-', { label: `从「${charById(S.view.id)?.name}」移除`, icon: 'x', danger: true, onClick: () => batch('removeCharacter', S.view.id) }] : []),
      '-',
      { label: '新建角色…', icon: 'plus', onClick: () => characterModal() },
    ]),
  );
  b('cat', (e) => catMenu(e.currentTarget, undefined, (id) => batch('category', id).then(() => toast('分类已更新'))));
  b('tag', async () => {
    const v = await promptDialog(`为 ${S.sel.size} 个素材添加标签`, '', '多个标签用逗号分隔');
    if (!v) return;
    const list = ids();
    for (const t of v.split(/[,，\s]+/).filter(Boolean)) await batch('addTag', t.replace(/^#/, ''), list);
    toast('标签已添加');
  });
  b('move', (e) =>
    showMenu(e.currentTarget, [
      { label: '转存到百度网盘', icon: 'cloud', onClick: () => moveStorage(ids(), 'baidu') },
      { label: '转存到服务器', icon: 'server', onClick: () => moveStorage(ids(), 'local') },
    ]),
  );
}

/** 递归读取拖入的文件夹，返回 [{ file, dir }]，dir 为文件所在的文件夹名 */
async function readEntries(entries, dir = '') {
  const out = [];
  for (const en of entries) {
    if (en.isFile) out.push({ file: await new Promise((ok, no) => en.file(ok, no)), dir });
    else {
      const rd = en.createReader();
      // readEntries 每次最多返回 100 个，要读到空为止
      for (let part; (part = await new Promise((ok, no) => rd.readEntries(ok, no))).length; ) out.push(...(await readEntries(part, en.name)));
    }
  }
  return out;
}

/** 上传到指定 BGM 分类（id 为 none 或空时是未分类） */
const bgmPreset = (id) => ({ characterIds: [], section: 'bgm', bgmId: bgmById(Number(id))?.id || null, label: `BGM · ${bgmById(Number(id))?.name || '未分类'}` });

/* ================= 全局事件 ================= */
function bindGlobal() {
  const root = $('.app');

  // 点击委托
  root.addEventListener('click', async (e) => {
    const t = e.target;
    const fold = t.closest('[data-fold]');
    if (fold) return setFold(fold.dataset.fold, !isShut(fold.dataset.fold)), syncFoldAll();
    const fmore = t.closest('[data-font-more]');
    if (fmore) return fontGroupMore(fmore, fmore.dataset.fontMore);
    const fin = t.closest('[data-font-in]');
    if (fin) {
      const ids = new Set(fin.dataset.fontIn.split(',').map(Number));
      return installFonts(S.items.filter((a) => ids.has(a.id)));
    }
    const bup = t.closest('[data-bgm-up]');
    if (bup) return pickFiles((files) => uploadBgm(files, bgmPreset(bup.dataset.bgmUp)));
    const more = t.closest('[data-more]');
    if (more) {
      e.stopPropagation();
      const [kind, id] = more.dataset.more.split(':');
      return kind === 'char' ? charItemMenu(more, Number(id)) : kind === 'ip' ? ipItemMenu(more, Number(id)) : kind === 'skin' ? skinItemMenu(more, Number(id)) : kind === 'bgm' ? bgmItemMenu(more, Number(id)) : catItemMenu(more, Number(id));
    }
    const upsec = t.closest('[data-upsec]');
    if (upsec) return pickFiles((files) => quickUpload(files, viewPreset(upsec.dataset.upsec || undefined)));
    const nav = t.closest('[data-view]');
    if (nav) {
      const v = nav.dataset.id ? { type: nav.dataset.view, id: isNaN(nav.dataset.id) ? nav.dataset.id : Number(nav.dataset.id) } : { type: nav.dataset.view };
      if (nav.dataset.skin) v.skin = nav.dataset.skin === 'base' ? 'base' : Number(nav.dataset.skin);
      return setView(v);
    }
    const stab = t.closest('[data-skin-tab]');
    if (stab) return setSkin(stab.dataset.skinTab === 'base' ? 'base' : Number(stab.dataset.skinTab));
    const tag = t.closest('[data-tag]');
    if (tag) return setView(S.view.type === 'tag' && S.view.id === tag.dataset.tag ? { type: 'all' } : { type: 'tag', id: tag.dataset.tag });
    const kind = t.closest('[data-kind]');
    if (kind) {
      S.kind = kind.dataset.kind;
      $$('[data-kind]').forEach((b) => b.classList.toggle('on', b === kind));
      return loadItems();
    }
    const act = t.closest('[data-act]')?.dataset.act;
    if (act) return actions[act]?.(t.closest('[data-act]'));

    const play = t.closest('#grid [data-play]');
    if (play) return (e.stopPropagation(), togglePlay(Number(play.dataset.play)));
    const fav = t.closest('#grid [data-fav]');
    if (fav) {
      const a = itemById(Number(fav.dataset.fav));
      await patchAsset(a.id, { favorite: !a.favorite });
      loadLibrary();
      return renderInspector();
    }
    const card = t.closest('#grid .card');
    if (card) return select(Number(card.dataset.id), e);
    if (t.closest('#grid') || t.id === 'content' || t.classList.contains('content-inner')) clearSel();
  });

  $('#grid').addEventListener('dblclick', (e) => {
    const card = e.target.closest('.card');
    if (card && !e.target.closest('[data-play],[data-fav]')) openAsset(itemById(Number(card.dataset.id)));
  });
  $('#grid').addEventListener('load', (e) => {
    if (e.target.tagName === 'IMG') {
      e.target.classList.add('loaded');
      loaded.add(e.target.getAttribute('src'));
    }
  }, true);
  $('#grid').addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.closest('.media').innerHTML = `<div class="file-tile">${icon('image', 'lg')}</div>`;
  }, true);

  // 无限滚动
  $('#content').addEventListener('scroll', (e) => {
    const c = e.target;
    if (!S.loading && S.items.length < S.total && c.scrollTop + c.clientHeight > c.scrollHeight - 600) loadItems({ append: true });
  });

  // 尺寸变化重新排布
  new ResizeObserver(debounce(() => {
    const el = $('#grid');
    const gap = S.size < 180 ? 10 : 16;
    if (colsFor(el.clientWidth, gap) !== lastCols) renderGrid();
  }, 80)).observe($('#grid'));

  // 桌面版：按下鼠标时预先把原文件下载到本地缓存，拖出窗口时即可立刻交给系统
  if (DESK) {
    root.addEventListener('pointerdown', (e) => {
      S.nativeDrag = null;
      const card = e.target.closest?.('#grid .card');
      if (!card || e.button !== 0) return;
      const id = Number(card.dataset.id);
      const ids = S.sel.has(id) ? [...S.sel] : [id];
      DESK.prefetch(ids.map(itemById).filter(Boolean).map(deskItem));
    });
  }

  // 卡片拖拽：网页版用 HTML 拖拽（拖到侧边栏等处归类）；桌面版改为系统原生文件拖拽，可直接拖出窗口
  root.addEventListener('dragstart', (e) => {
    const card = e.target.closest?.('.card');
    if (!card) return;
    const id = Number(card.dataset.id);
    if (!S.sel.has(id)) select(id);
    if (DESK) {
      e.preventDefault();
      S.nativeDrag = [...S.sel];
      DESK.startDrag(S.nativeDrag.map(itemById).filter(Boolean).map(deskItem));
      return;
    }
    e.dataTransfer.setData('application/x-cv-assets', JSON.stringify([...S.sel]));
    e.dataTransfer.effectAllowed = 'copyMove';
    $$('#grid .card.sel').forEach((c) => c.classList.add('dragging'));
  });
  root.addEventListener('dragend', () => $$('.card.dragging').forEach((c) => c.classList.remove('dragging')));
  // 已有素材拖到：侧边栏角色 / 作品 / 分类，作品页的角色卡，或文件夹里的某个分区
  const isCards = (e) => !!S.nativeDrag || e.dataTransfer?.types?.includes('application/x-cv-assets');
  const cardTarget = (e) => e.target.closest?.('[data-drop], [data-sec]');
  let springOn = null, springT = 0;
  const stopSpring = () => (clearTimeout(springT), (springOn = null));
  root.addEventListener('dragend', stopSpring);
  root.addEventListener('drop', stopSpring);
  root.addEventListener('dragover', (e) => {
    if (!isCards(e)) return;
    const head = e.target.closest?.('.side-sec.shut > .side-sec-h, .ip-item[data-view]');
    const sec = head?.closest('.fold-sec.shut');
    if (sec !== springOn) {
      stopSpring();
      if (sec) (springOn = sec), (springT = setTimeout(() => setFold(sec.dataset.key, false), 600));
    }
    const tgt = cardTarget(e);
    $$('.drop-target').forEach((x) => x !== tgt && x.classList.remove('drop-target'));
    if (!tgt) return;
    e.preventDefault();
    tgt.classList.add('drop-target');
  });
  root.addEventListener('drop', async (e) => {
    if (!isCards(e)) return;
    const tgt = cardTarget(e);
    $$('.drop-target').forEach((x) => x.classList.remove('drop-target'));
    const raw = S.nativeDrag ? JSON.stringify(S.nativeDrag) : e.dataTransfer.getData('application/x-cv-assets');
    if (S.nativeDrag) (e.preventDefault(), e.stopPropagation(), (S.nativeDrag = null)); // 自己拖出去又拖回来，不当作新文件上传
    if (!tgt || !raw) return;
    e.preventDefault();
    const ids = JSON.parse(raw);
    if (tgt.dataset.drop?.startsWith('font:')) {
      const name = decodeURIComponent(tgt.dataset.drop.slice(5));
      const move = ids.filter((x) => itemById(x)?.kind === 'font' && groupName(itemById(x)) !== name);
      if (!move.length) return;
      // 拖到一款单独的字体上：两者合成一组
      const solo = tgt.classList.contains('frow') ? [Number(tgt.dataset.id)] : [];
      return setFontGroup([...solo, ...move], name);
    }
    if (!/^(favorite|trash)/.test(tgt.dataset.drop || '') && ids.some((x) => itemById(x)?.kind === 'font')) return toast('字体只能放在字体库里', 'err');
    if (tgt.dataset.sec !== undefined && !tgt.dataset.drop) {
      const p = viewPreset(tgt.dataset.sec || undefined);
      if (!p) return;
      await batch('place', { characterId: p.characterIds[0], ipId: p.ipId, section: tgt.dataset.sec || null, ...(p.characterIds.length ? { skinId: p.skinId } : {}) }, ids);
      return toast(`已放入「${p.label}」`);
    }
    const [kind, id, sk] = tgt.dataset.drop.split(':');
    if (kind === 'bgm') {
      const n = ids.filter((x) => itemById(x)?.kind === 'audio').length;
      if (!n) return toast('BGM 里只能放音频', 'err');
      await batch('bgm', Number(id) || null, ids);
      return toast(`已把 ${n} 首放进「${bgmById(Number(id))?.name || 'BGM · 未分类'}」`);
    }
    if (kind === 'skin') {
      await batch('place', { characterId: Number(id), skinId: sk === 'base' ? null : Number(sk) }, ids);
      return toast(`已移动 ${ids.length} 项到「${charById(Number(id))?.name} · ${skinName(sk === 'base' ? 'base' : Number(sk))}」`);
    }
    if (kind === 'character') await batch('addCharacter', Number(id), ids).then(() => toast(`已关联 ${ids.length} 项到「${charById(Number(id))?.name}」`));
    if (kind === 'ip') await batch('ip', Number(id), ids).then(() => toast(`已放入作品「${ipById(Number(id))?.name}」`));
    if (kind === 'category') await batch('category', Number(id), ids).then(() => toast(`已移动 ${ids.length} 项到「${catById(Number(id))?.name}」`));
    if (kind === 'favorite') await batch('favorite', true, ids).then(() => toast('已收藏'));
    if (kind === 'trash') await trashSelected(ids);
  });

  // 外部文件拖入上传：在角色 / 精灵 / 作品文件夹里，拖到哪个分区就直接传到哪个分区
  let depth = 0;
  let dz = null;
  const hasFiles = (e) => !S.nativeDrag && e.dataTransfer?.types?.includes('Files');
  window.addEventListener('drop', (e) => S.nativeDrag && (e.preventDefault(), e.stopImmediatePropagation(), (S.nativeDrag = null)));
  window.addEventListener('dragover', (e) => S.nativeDrag && e.preventDefault());
  const secUnder = (e) => (isFolderView() ? e.target.closest?.('.folder-sec[data-sec]') : bgmGrouped() ? e.target.closest?.('.bgrp') : null);
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    depth++;
    if (!dz && !isFolderView() && !bgmGrouped()) {
      dz = h(`<div class="dropzone"><div>${icon('upload')}<b>松开即可上传</b><span class="muted">支持图片、语音、视频等任意文件</span></div></div>`);
      document.body.append(dz);
    }
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--depth <= 0) (dz?.remove(), (dz = null), (depth = 0), $$('.drop-hot').forEach((x) => x.classList.remove('drop-hot')));
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const sec = secUnder(e);
    $$('.drop-hot').forEach((x) => x !== sec && x.classList.remove('drop-hot'));
    sec?.classList.add('drop-hot');
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dz?.remove();
    dz = null;
    depth = 0;
    $$('.drop-hot').forEach((x) => x.classList.remove('drop-hot'));
    const sec = secUnder(e);
    // 拖入文件夹：角色 / 精灵 / 场景页里直接传进来；其他页面按文件夹名对应角色
    const entries = [...(e.dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some((x) => x.isDirectory)) {
      readEntries(entries).then((list) => {
        if (!list.length) return toast('文件夹是空的', 'err');
        if (S.view.type === 'font') return uploadFonts(list.map((x) => x.file));
        const rest = new Set(splitFonts(list.map((x) => x.file)));
        list = list.filter((x) => rest.has(x.file));
        if (!list.length) return;
        if (S.view.type === 'bgm') return importBgmFolders(list, entries.map((x) => x.name), viewPreset());
        if (curChar()) return quickUpload(dropNotes(list.map((x) => x.file)), viewPreset(sec?.dataset.sec || undefined));
        bulkImport(list, S.view.type === 'ip' ? S.view.id : null);
      }).catch((err) => toast('读取文件夹失败：' + err.message, 'err'));
      return;
    }
    const files = dropNotes([...e.dataTransfer.files]);
    if (!files.length) return;
    if (S.view.type === 'font') return uploadFonts(files);
    if (S.view.type === 'bgm') return uploadBgm(files, sec ? bgmPreset(sec.dataset.drop.split(':')[1]) : viewPreset());
    // 图片直接拖到角色 / 作品的大封面上：裁剪后设为封面
    if (e.target.closest?.('.hero-cover') && files[0].type.startsWith('image/')) {
      const c = curChar();
      if (c) return setCoverFrom('char', c, files[0], c.name);
      if (S.view.type === 'ip') return setCoverFrom('ip', ipById(S.view.id), files[0], ipById(S.view.id).name);
    }
    if (sec) return quickUpload(files, viewPreset(sec.dataset.sec || undefined));
    openUpload(files, viewPreset());
  });

  // 粘贴上传
  window.addEventListener('paste', (e) => {
    if (e.target.matches?.('input, textarea')) return;
    const files = [...(e.clipboardData?.files || [])];
    if (files.length && S.view.type === 'bgm') return uploadBgm(files, viewPreset());
    if (files.length) openUpload(files.map((f, i) => (f.name === 'image.png' ? new File([f], `粘贴图片_${Date.now()}_${i}.png`, { type: f.type }) : f)), viewPreset());
  });

  // 快捷键
  window.addEventListener('keydown', (e) => {
    if (document.querySelector('.overlay:not(.leaving), .lightbox:not(.leaving)')) return;
    const typing = e.target.matches('input, textarea, select');
    if ((e.key === '/' || (e.key === 'k' && (e.ctrlKey || e.metaKey))) && !typing) {
      e.preventDefault();
      return $('[data-search]').focus();
    }
    if (e.key.toLowerCase() === 'b' && (e.ctrlKey || e.metaKey)) return (e.preventDefault(), actions.nav());
    if (typing) return e.key === 'Escape' && e.target.blur();
    if (e.key === 'Escape') (closeMenu(), clearSel());
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel.size) trashSelected();
    if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      S.sel = new Set(inOrder(true).map((a) => a.id));
      updateCards();
      renderInspector();
      renderBatch();
    }
    if (DESK && e.key.toLowerCase() === 'c' && (e.ctrlKey || e.metaKey) && S.sel.size && !getSelection().toString()) {
      e.preventDefault();
      copySelected();
    }
    if (e.key === ' ' && S.sel.size === 1) {
      e.preventDefault();
      openAsset(itemById([...S.sel][0]));
    }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && S.sel.size === 1) {
      const list = inOrder(true);
      const i = list.findIndex((a) => S.sel.has(a.id)) + (e.key === 'ArrowRight' ? 1 : -1);
      if (list[i]) {
        select(list[i].id);
        $(`.card[data-id="${list[i].id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  });
}

/* ================= 侧边栏项菜单 ================= */
/** 从图片（文件或素材地址）裁剪正方形并设为封面 */
export async function setCoverFrom(type, o, src, label) {
  const blob = await cropSquare(src, `设置「${label}」的封面`);
  if (!blob) return;
  try {
    await uploadCover(type, o.id, blob);
    toast(`已更新「${label}」的封面`);
    loadLibrary();
  } catch (e) {
    toast(e.message, 'err');
  }
}

/** 封面菜单：上传图片 / 移除 */
export function coverMenu(anchor, type, o, label) {
  const has = !!coverUrl(type, o);
  showMenu(anchor, [
    { header: `「${label}」的封面（正方形）` },
    {
      label: '上传图片…', icon: 'upload',
      onClick: async () => {
        const f = await pickImageFile();
        if (f) setCoverFrom(type, o, f, label);
      },
    },
    { label: '从素材里选：选中图片后点「设为封面」', icon: 'image', onClick: () => toast('在下方选中一张图片，然后在右侧详情里点「设为封面」', 'info', 4000) },
    ...(has
      ? ['-', {
          label: '移除封面', icon: 'x', danger: true,
          onClick: async () => {
            await removeCover(type, o.id);
            toast('已移除封面');
            loadLibrary();
          },
        }]
      : []),
  ]);
}

function skinItemMenu(anchor, id) {
  const k = skinById(id);
  showMenu(anchor, [
    { label: '设置封面', icon: 'image', onClick: () => coverMenu(anchor, 'skin', k, k.name) },
    {
      label: '重命名', icon: 'edit',
      onClick: async () => {
        const n = await promptDialog('重命名皮肤', k.name);
        if (!n) return;
        try {
          await api(`/skins/${id}`, { method: 'PATCH', body: { name: n } });
          loadLibrary();
        } catch (e) {
          toast(e.message, 'err');
        }
      },
    },
    '-',
    {
      label: '删除皮肤', icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog('删除皮肤', `删除「${k.name}」？其中的素材会回到「原皮」，不会被删除。`, { ok: '删除', danger: true }))) return;
        await api(`/skins/${id}`, { method: 'DELETE' });
        toast('皮肤已删除');
        if (S.view.skin === id) S.view = { ...S.view, skin: 'base' };
        await loadLibrary();
        loadItems();
      },
    },
  ]);
}

function ipItemMenu(anchor, id) {
  const ip = ipById(id);
  showMenu(anchor, [
    { label: '新建角色', icon: 'user', onClick: () => characterModal(null, { ipId: id, kind: 'character' }) },
    { label: '新建精灵', icon: 'paw', onClick: () => characterModal(null, { ipId: id, kind: 'sprite' }) },
    { label: '新建场景', icon: 'mountain', onClick: () => characterModal(null, { ipId: id, kind: 'scene' }) },
    '-',
    { label: '编辑作品', icon: 'edit', onClick: () => ipModal(ip) },
    {
      label: '删除作品', icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog('删除作品', `删除「${ip.name}」？其中的角色、精灵和素材都会保留，只是不再归属这个作品。`, { ok: '删除', danger: true }))) return;
        await api(`/ips/${id}`, { method: 'DELETE' });
        toast('作品已删除');
        await loadLibrary();
        loadItems();
      },
    },
  ]);
}

function charItemMenu(anchor, id) {
  const c = charById(id);
  const what = kindMeta(c).name;
  showMenu(anchor, [
    { label: `编辑${what}`, icon: 'edit', onClick: () => characterModal(c) },
    { label: '上传', icon: 'upload', onClick: () => (setView({ type: 'character', id }), actions.upload()) },
    '-',
    {
      label: `删除${what}`, icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog(`删除${what}`, `删除「${c.name}」？素材本身不会被删除，只会解除关联。`, { ok: '删除', danger: true }))) return;
        await api(`/characters/${id}`, { method: 'DELETE' });
        toast('角色已删除');
        await loadLibrary();
        loadItems();
      },
    },
  ]);
}
function catItemMenu(anchor, id) {
  const c = catById(id);
  showMenu(anchor, [
    { label: '编辑分类', icon: 'edit', onClick: () => categoryModal(c) },
    '-',
    {
      label: '删除分类', icon: 'trash', danger: true,
      onClick: async () => {
        if (!(await confirmDialog('删除分类', `删除「${c.name}」？其中的素材会变为未分类，不会被删除。`, { ok: '删除', danger: true }))) return;
        await api(`/categories/${id}`, { method: 'DELETE' });
        toast('分类已删除');
        await loadLibrary();
        loadItems();
      },
    },
  ]);
}

function pickFiles(cb, folder) {
  const inp = h(`<input type="file" multiple hidden ${folder ? 'webkitdirectory' : ''}>`);
  inp.onchange = () => inp.files.length && cb([...inp.files]);
  document.body.append(inp);
  inp.click();
  setTimeout(() => inp.remove(), 60000);
}

const actions = {
  'font-all': () => installFonts(inOrder()),
  upload: () => pickFiles((files) => (S.view.type === 'font' ? uploadFonts(files) : S.view.type === 'bgm' ? uploadBgm(files, viewPreset()) : openUpload(files, viewPreset()))),
  'new-bgm': async () => {
    const id = await newBgmCat();
    if (id && S.view.type === 'bgm' && !S.view.id) return renderGrid();
    if (id) setView({ type: 'bgm', id });
  },
  'fold-all': () => {
    const gs = openGroups();
    const shut = gs.some((g) => !g.classList.contains('shut'));
    for (const g of gs) setFold(g.dataset.key, shut);
    syncFoldAll();
  },
  'bgm-idea': (btn) => newBgmCat(btn.dataset.name),
  'new-char': () => characterModal(),
  'new-ip': () => ipModal(),
  'new-menu': (btn) =>
    showMenu(btn, [
      { label: '新建作品 IP', icon: 'layers', onClick: () => ipModal() },
      { label: '新建角色', icon: 'user', onClick: () => characterModal(null, { ipId: S.view.type === 'ip' ? S.view.id : curChar()?.ipId, kind: 'character' }) },
      { label: '新建精灵', icon: 'paw', onClick: () => characterModal(null, { ipId: S.view.type === 'ip' ? S.view.id : curChar()?.ipId, kind: 'sprite' }) },
      { label: '新建场景', icon: 'mountain', onClick: () => characterModal(null, { ipId: S.view.type === 'ip' ? S.view.id : curChar()?.ipId, kind: 'scene' }) },
    ]),
  'new-char-in': (btn) => characterModal(null, { ipId: Number(btn.dataset.ip), kind: 'character' }),
  'new-sprite-in': (btn) => characterModal(null, { ipId: Number(btn.dataset.ip), kind: 'sprite' }),
  'new-scene-in': (btn) => characterModal(null, { ipId: Number(btn.dataset.ip), kind: 'scene' }),
  'edit-ip': () => ipModal(ipById(S.view.id)),
  'cover-char': (el) => coverMenu(el, 'char', curChar(), curChar().name),
  'cover-ip': (el) => coverMenu(el, 'ip', ipById(S.view.id), ipById(S.view.id).name),
  'new-skin': async () => {
    const c = curChar();
    if (!c) return;
    const n = await promptDialog(`为「${c.name}」添加皮肤`, '', '例如：夏日泳装、礼服、觉醒形态');
    if (!n) return;
    try {
      const r = await api('/skins', { method: 'POST', body: { characterId: c.id, name: n } });
      await loadLibrary();
      setSkin(r.id);
      toast(`已添加皮肤「${n}」`);
    } catch (e) {
      toast(e.message, 'err');
    }
  },
  'edit-char': () => characterModal(charById(S.view.id)),
  'new-cat': () => categoryModal(),
  settings: () => settingsModal(),
  local: () => settingsModal('local'),
  xfer: () => toggleTransfers(),
  bind: () => settingsModal('baidu'),
  import: () => baiduImport(),
  nav: () => {
    if (innerWidth <= 820) return $('.app').classList.toggle('nav-open');
    const main = $('.main');
    const x0 = main.getBoundingClientRect().left;
    const off = $('.app').classList.toggle('side-off');
    localStorage.setItem('cv-side', off ? 'off' : 'on');
    renderGrid({ animate: false });
    const dx = x0 - main.getBoundingClientRect().left;
    if (dx && !reduced()) main.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 380, easing: spring('glide') });
  },
  bulk: () => pickFiles((files) => bulkImport(files.map((f) => ({ file: f, dir: f.webkitRelativePath.split('/').slice(-2, -1)[0] || '' })), S.view.type === 'ip' ? S.view.id : null), true),
  'get-desktop': () => window.open('https://github.com/TimeyearsShine/charavault/releases/latest'),
  sort: (btn) =>
    showMenu(btn, Object.entries(SORTS).map(([k, n]) => ({
      label: n, checked: S.sort === k,
      onClick: () => {
        S.sort = k;
        localStorage.setItem('cv-sort', k);
        renderToolbar();
        loadItems();
      },
    }))),
  theme: () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
  },
};

export function setTheme(t) {
  localStorage.setItem('cv-theme', t);
  const real = t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t;
  transition(() => {
    document.documentElement.dataset.theme = real;
    $('meta[name=theme-color]').content = real === 'dark' ? '#18191b' : '#ffffff';
    renderSide();
  }, { cls: 'vt-theme' });
  DESK?.setTheme?.(real === 'dark');
}

// 移动端点击遮罩关闭侧栏
document.addEventListener('click', (e) => {
  const app = $('.app');
  if (app?.classList.contains('nav-open') && !e.target.closest('.sidebar, .menu-btn')) app.classList.remove('nav-open');
});

boot();
