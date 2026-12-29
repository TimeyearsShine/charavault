// 图标、请求、工具函数
import { leave } from './motion.js';
import { parseFont } from './fontinfo.js';

const P = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  upload: '<path d="M12 15V4m0 0-4 4m4-4 4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  video: '<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
  mountain: '<path d="m3 20 6-10 4 6 3-4 5 8z"/><circle cx="17" cy="6" r="2"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>',
  heart: '<path d="M12 20s-7-4.4-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.6-9 9-9 9z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M9 7V4h6v3"/>',
  cloud: '<path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  download: '<path d="M12 4v11m0 0 4-4m-4 4-4-4"/><path d="M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  play: '<path d="M7 4.5v15l13-7.5z"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  restore: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  sort: '<path d="M3 6h13M3 12h9M3 18h5M17 8v12m0 0 4-4m-4 4-4-4"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  loader: '<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  logo: '<path d="M10 21.5 16 9l6 12.5M12.6 16.5h6.8" transform="translate(-4 -3.3)"/>',
  sword: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6M16 16l4 4M19 21l2-2"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  prev: '<path d="M18 6v12l-9-6zM6 6v12"/>',
  next: '<path d="M6 6v12l9-6zM18 6v12"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  turnaround: '<rect x="3" y="4" width="4" height="16" rx="1.5"/><rect x="10" y="4" width="4" height="16" rx="1.5"/><rect x="17" y="4" width="4" height="16" rx="1.5"/>',
  type: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
  paw: '<circle cx="7" cy="9" r="1.8"/><circle cx="12" cy="6.5" r="1.8"/><circle cx="17" cy="9" r="1.8"/><path d="M12 12c-3 0-5.5 3.2-5.5 5.2 0 1.6 1.3 2.3 2.8 2.3 1.1 0 1.8-.6 2.7-.6s1.6.6 2.7.6c1.5 0 2.8-.7 2.8-2.3C17.5 15.2 15 12 12 12z"/>',
};

/** 角色文件夹的固定分区 / 作品 IP 下的公共分区 */
export const CHAR_SECTIONS = [
  ['turnaround', '四视图', 'turnaround'],
  ['detail', '身体部位细节', 'eye'],
  ['expression', '表情差分', 'smile'],
  ['voice', '语音', 'mic'],
  ['standing', '角色立绘', 'user'],
  ['weapon', '武器', 'sword'],
  ['prop', '道具', 'box'],
  ['other', '其他', 'folder'],
];
export const IP_SECTIONS = [
  ['setting', '设定资料', 'book'],
  ['other', '其他', 'folder'],
];
/** 文件夹类型：角色带分区；精灵、场景直接放图 */
export const KIND_META = {
  character: { name: '角色', icon: 'user', hint: '四视图、表情差分、语音、武器…', example: '爱弥斯' },
  sprite: { name: '精灵', icon: 'paw', hint: '直接放图，无需分区', example: '奇波', unit: '只' },
  scene: { name: '场景', icon: 'mountain', hint: '按地点建文件夹，直接放图', example: '阿特拉斯咖啡店' },
};
export const kindMeta = (c) => KIND_META[c?.kind] || KIND_META.character;
/** 从语音文件名里取出时长档位和风格：xx_05s_01_日常代表.wav / xx_语音_05s_日常代表_01.wav */
export function voiceInfo(name) {
  const m = /(?:^|_)(\d{1,3})s_(?:\d{1,3}_)?([^_.\d][^_.]*)/i.exec(name || '');
  return m ? { sec: Number(m[1]), style: m[2] } : null;
}
export const SECTION_NAME = Object.fromEntries([...CHAR_SECTIONS, ...IP_SECTIONS].map(([k, n]) => [k, n]));

export const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24">${P[name] || P.file}</svg>`;
export const CATEGORY_ICONS = ['folder', 'user', 'image', 'smile', 'mic', 'music', 'mountain', 'book', 'star', 'heart', 'video', 'tag', 'sparkle', 'users'];
export const KIND_ICON = { image: 'image', audio: 'music', video: 'video', font: 'type', other: 'file' };
export const KIND_NAME = { image: '图片', audio: '音频', video: '视频', font: '字体', other: '文件' };
export const FONT_RE = /\.(ttf|otf|ttc|otc)$/i;
export const SWATCHES = ['#8b6cff', '#ff7ab6', '#ff6b6b', '#ff9f43', '#ffd166', '#3ddc97', '#2ec4b6', '#4cc9f0', '#4f7cff', '#a0a4b8'];

/* ---------- DOM ---------- */
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/* ---------- 格式化 ---------- */
export function fmtSize(b) {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), 4);
  return `${(b / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
export function fmtDur(s) {
  if (!s && s !== 0) return '';
  s = Math.round(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
export function fmtDate(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function timeAgo(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return fmtDate(t).slice(0, 10);
}
export const debounce = (fn, ms = 250) => {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};
/** 由 id 生成稳定的伪随机数组，用于波形装饰 */
export function seeded(id, n) {
  let x = (id * 9301 + 49297) % 233280;
  return Array.from({ length: n }, () => ((x = (x * 9301 + 49297) % 233280), x / 233280));
}

/* ---------- 请求 ---------- */
export async function api(path, { method = 'GET', body, raw } = {}) {
  const init = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const r = await fetch('/api' + path, init);
  if (raw) return r;
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith('/auth')) {
    window.dispatchEvent(new Event('cv:unauthorized'));
  }
  if (!r.ok) throw new Error(data.error || `请求失败 (${r.status})`);
  return data;
}

/** 带进度的上传 */
export function uploadXHR(form, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/assets');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      let d = {};
      try {
        d = JSON.parse(x.responseText);
      } catch {}
      x.status < 300 ? resolve(d) : reject(new Error(d.error || `上传失败 (${x.status})`));
    };
    x.onerror = () => reject(new Error('网络错误'));
    x.send(form);
  });
}

// 缩略图上传后不会再变，地址保持固定：改名、评分后不会重新加载
export const thumbUrl = (a) => `/api/assets/${a.id}/thumb`;
export const fileUrl = (a, download) => `/api/assets/${a.id}/file${download ? '?download=1' : ''}`;

/* ---------- 提示 ---------- */
export function toast(msg, type = 'ok', ms = 2600) {
  const el = h(`<div class="toast ${type}">${icon(type === 'err' ? 'alert' : type === 'ok' ? 'check' : 'sparkle')}<span>${esc(msg)}</span></div>`);
  document.getElementById('toasts').append(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, ms);
}

/* ---------- 浮动菜单 ---------- */
let openMenu = null;
export function closeMenu() {
  leave(openMenu, 100);
  openMenu = null;
}
/** items: [{label, icon, onClick, danger} | '-' | {header}] */
export function showMenu(anchor, items) {
  closeMenu();
  const el = h(`<div class="menu"></div>`);
  for (const it of items) {
    if (it === '-') el.append(h('<hr>'));
    else if (it.header) el.append(h(`<div class="mh">${esc(it.header)}</div>`));
    else {
      const b = h(`<button class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon, 'sm') : it.html || ''}<span>${esc(it.label)}</span>${it.checked ? icon('check', 'sm') : ''}</button>`);
      b.onclick = (e) => {
        e.stopPropagation();
        closeMenu();
        it.onClick?.();
      };
      el.append(b);
    }
  }
  document.body.append(el);
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const mw = el.offsetWidth, mh = el.offsetHeight;
  let x = r.left, y = r.bottom + 6;
  if (x + mw > innerWidth - 8) x = Math.max(8, r.right - mw);
  if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 6);
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  // 从触发它的位置展开
  el.style.transformOrigin = `${Math.max(0, Math.min(mw, (r.left + r.right) / 2 - x))}px ${y < r.top ? '100%' : '0'}`;
  openMenu = el;
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!el.contains(e.target)) {
      closeMenu();
      document.removeEventListener('pointerdown', off);
    }
  }), 0);
}

/* ---------- 弹窗 ---------- */
export function modal({ title, body, footer, wide, onClose }) {
  const ov = h(`<div class="overlay"><div class="modal ${wide ? 'wide' : ''}">
    <div class="modal-h"><h3>${esc(title)}</h3><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-b"></div><div class="modal-f"></div></div></div>`);
  const m = { el: ov, body: $('.modal-b', ov), foot: $('.modal-f', ov) };
  if (typeof body === 'string') m.body.innerHTML = body;
  else if (body) m.body.append(body);
  if (footer) m.foot.innerHTML = footer;
  else m.foot.remove();
  m.close = () => {
    if (ov.classList.contains('leaving')) return;
    leave(ov, 150);
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !ov.isConnected) return;
    // 只关闭最上层的弹窗
    const all = document.querySelectorAll('.overlay:not(.leaving)');
    if (all[all.length - 1] !== ov) return;
    e.stopPropagation();
    m.close();
  };
  document.addEventListener('keydown', onKey);
  ov.addEventListener('pointerdown', (e) => e.target === ov && (ov._down = true));
  ov.addEventListener('click', (e) => {
    if (e.target === ov && ov._down) m.close();
    ov._down = false;
  });
  $('[data-close]', ov).onclick = m.close;
  document.body.append(ov);
  setTimeout(() => $('input:not([type=checkbox]), textarea', m.body)?.focus(), 50);
  return m;
}

export function confirmDialog(title, text, { ok = '确定', danger } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `<p style="margin:0;color:var(--text-2)">${esc(text)}</p>`,
      footer: `<button class="btn" data-no>取消</button><button class="btn ${danger ? 'danger solid' : 'primary'}" data-yes>${esc(ok)}</button>`,
      onClose: () => !done && resolve(false),
    });
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-yes]', m.el).onclick = () => {
      done = true;
      m.close();
      resolve(true);
    };
  });
}

/** 按回车执行 fn。用 on 属性时回调不能返回 false，否则浏览器会取消按键；输入法选词的回车不算 */
export function onEnter(inp, fn) {
  inp.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) fn();
  };
}

export function promptDialog(title, value = '', placeholder = '') {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `<input class="input" value="${esc(value)}" placeholder="${esc(placeholder)}">`,
      footer: `<button class="btn" data-no>取消</button><button class="btn primary" data-yes>确定</button>`,
      onClose: () => !done && resolve(null),
    });
    const inp = $('input', m.el);
    const ok = () => {
      done = true;
      m.close();
      resolve(inp.value.trim());
    };
    onEnter(inp, ok);
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-yes]', m.el).onclick = ok;
  });
}

/* ---------- 客户端生成缩略图与元数据 ---------- */
export async function analyzeFile(file) {
  const meta = {};
  let thumb = null;
  const type = file.type || '';
  try {
    if (FONT_RE.test(file.name)) return { meta, thumb: await drawFont(await file.arrayBuffer()) };
    if (type.startsWith('image/') && !/heic|heif|tiff|psd/.test(type)) {
      const url = URL.createObjectURL(file);
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = url;
      });
      meta.width = img.naturalWidth;
      meta.height = img.naturalHeight;
      ({ thumb, color: meta.color } = await drawThumb(img, img.naturalWidth, img.naturalHeight));
      URL.revokeObjectURL(url);
    } else if (type.startsWith('video/')) {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'metadata';
      v.src = url;
      await new Promise((res, rej) => ((v.onloadedmetadata = res), (v.onerror = rej)));
      meta.width = v.videoWidth;
      meta.height = v.videoHeight;
      meta.duration = v.duration;
      v.currentTime = Math.min(1, v.duration / 3);
      await new Promise((res) => (v.onseeked = res));
      ({ thumb, color: meta.color } = await drawThumb(v, v.videoWidth, v.videoHeight));
      URL.revokeObjectURL(url);
    } else if (type.startsWith('audio/') || /\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i.test(file.name)) {
      const url = URL.createObjectURL(file);
      const a = new Audio();
      a.preload = 'metadata';
      a.src = url;
      await new Promise((res) => ((a.onloadedmetadata = res), (a.onerror = res), setTimeout(res, 4000)));
      if (isFinite(a.duration)) meta.duration = a.duration;
      URL.revokeObjectURL(url);
    }
  } catch {}
  return { meta, thumb };
}

/** 用字体本身写一行字，存成透明底的预览图；列表里不用下载整个字体就能看到效果 */
export const fontSample = (f) => (f?.zh === false ? 'Hello World Aa 123' : '永远相信美好的事情 Aa 123');
async function drawFont(buf) {
  const info = parseFont(buf);
  if (!info) return null;
  const face = new FontFace('cv-thumb', buf);
  await face.load();
  document.fonts.add(face);
  try {
    const text = fontSample(info);
    const c = document.createElement('canvas');
    let ctx = c.getContext('2d');
    ctx.font = '64px "cv-thumb"';
    const m = ctx.measureText(text);
    const pad = 8;
    c.width = Math.min(1600, Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + pad * 2);
    c.height = 104;
    ctx = c.getContext('2d');
    ctx.font = '64px "cv-thumb"';
    ctx.fillText(text, m.actualBoundingBoxLeft + pad, (104 + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    return await new Promise((res) => c.toBlob(res, 'image/webp', 0.9));
  } finally {
    document.fonts.delete(face);
  }
}

async function drawThumb(src, w, hgt) {
  const max = 640;
  const s = Math.min(1, max / Math.max(w, hgt));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(hgt * s));
  const ctx = c.getContext('2d');
  ctx.drawImage(src, 0, 0, c.width, c.height);
  // 主色：取 1x1 平均色
  const t = document.createElement('canvas');
  t.width = t.height = 1;
  const tc = t.getContext('2d');
  tc.drawImage(c, 0, 0, 1, 1);
  const [r, g, b] = tc.getImageData(0, 0, 1, 1).data;
  const color = '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
  const thumb = await new Promise((res) => c.toBlob(res, 'image/webp', 0.84));
  return { thumb, color };
}

/* ---------- 封面 ---------- */
/** 封面地址：单独上传的封面优先，其次是旧的「素材作封面」 */
export function coverUrl(type, o) {
  if (!o) return null;
  if (o.coverV) return `/api/covers/${type}/${o.id}?v=${o.coverV}`;
  if (o.coverAssetId) return `/api/assets/${o.coverAssetId}/thumb`;
  return null;
}

export async function uploadCover(type, id, blob) {
  const form = new FormData();
  form.append('file', blob, 'cover.webp');
  const r = await fetch(`/api/covers/${type}/${id}`, { method: 'POST', body: form, credentials: 'same-origin' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || '封面上传失败');
  return d;
}
export const removeCover = (type, id) => api(`/covers/${type}/${id}`, { method: 'DELETE' });

/** 选择本地图片文件 */
export function pickImageFile() {
  return new Promise((resolve) => {
    const inp = h('<input type="file" accept="image/*" hidden>');
    inp.onchange = () => resolve(inp.files[0] || null);
    document.body.append(inp);
    inp.click();
    setTimeout(() => inp.remove(), 60000);
  });
}

/**
 * 正方形裁剪：拖动调整位置，滚轮 / 滑块缩放。
 * src 可以是 File / Blob 或同源图片地址。返回 512×512 的 webp Blob，取消则返回 null。
 */
export function cropSquare(src, title = '裁剪封面') {
  return new Promise((resolve) => {
    const BOX = 320;
    const OUT = 512;
    const url = src instanceof Blob ? URL.createObjectURL(src) : src;
    const body = h(`<div class="crop">
      <div class="crop-stage"><img alt="" draggable="false"><div class="crop-ring"></div><div class="crop-loading">${icon('loader', 'spin')}</div></div>
      <div class="crop-zoom">${icon('image', 'sm')}<input type="range" min="1" max="4" step="0.01" value="1">${icon('image')}</div>
      <p class="muted" style="font-size: var(--t-sm);text-align:center;margin:6px 0 0">拖动图片调整位置，滚轮或滑块缩放</p></div>`);
    let done = false;
    const m = modal({
      title,
      body,
      footer: `<button class="btn" data-no>取消</button><button class="btn primary" data-yes disabled>${icon('check', 'sm')}使用这张</button>`,
      onClose: () => {
        if (src instanceof Blob) URL.revokeObjectURL(url);
        if (!done) resolve(null);
      },
    });
    const img = $('img', body);
    const range = $('input', body);
    let iw = 0, ih = 0, base = 1, zoom = 1, x = 0, y = 0;
    const clamp = () => {
      const s = base * zoom;
      x = Math.min(0, Math.max(BOX - iw * s, x));
      y = Math.min(0, Math.max(BOX - ih * s, y));
    };
    const draw = () => {
      clamp();
      img.style.transform = `translate(${x}px, ${y}px) scale(${base * zoom})`;
    };
    const setZoom = (z, cx = BOX / 2, cy = BOX / 2) => {
      const old = base * zoom;
      zoom = Math.min(4, Math.max(1, z));
      const s = base * zoom;
      // 以光标位置为中心缩放
      x = cx - ((cx - x) / old) * s;
      y = cy - ((cy - y) / old) * s;
      range.value = zoom;
      draw();
    };
    img.onload = () => {
      iw = img.naturalWidth;
      ih = img.naturalHeight;
      base = Math.max(BOX / iw, BOX / ih);
      // 竖图默认对准上部（通常是脸），横图居中
      x = (BOX - iw * base) / 2;
      y = ih > iw ? 0 : (BOX - ih * base) / 2;
      draw();
      $('.crop-loading', body).remove();
      $('[data-yes]', m.el).disabled = false;
    };
    img.onerror = () => {
      toast('图片加载失败', 'err');
      m.close();
    };
    img.src = url;
    range.oninput = () => setZoom(Number(range.value));
    const stage = $('.crop-stage', body);
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      setZoom(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId);
      const sx = e.clientX - x, sy = e.clientY - y;
      const move = (ev) => {
        x = ev.clientX - sx;
        y = ev.clientY - sy;
        draw();
      };
      const up = () => (stage.removeEventListener('pointermove', move), stage.removeEventListener('pointerup', up));
      stage.addEventListener('pointermove', move);
      stage.addEventListener('pointerup', up);
    });
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-yes]', m.el).onclick = () => {
      const s = base * zoom;
      const c = document.createElement('canvas');
      c.width = c.height = OUT;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, -x / s, -y / s, BOX / s, BOX / s, 0, 0, OUT, OUT);
      c.toBlob((b) => {
        done = true;
        m.close();
        resolve(b);
      }, 'image/webp', 0.9);
    };
  });
}
