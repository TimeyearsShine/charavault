import {
  icon, $, $$, esc, h, api, toast, modal, confirmDialog, fmtSize, uploadXHR, analyzeFile, fileUrl, thumbUrl, CATEGORY_ICONS, SWATCHES, CHAR_SECTIONS, IP_SECTIONS,
  coverUrl, removeCover, pickImageFile, KIND_META, onEnter, FONT_RE,
} from './lib.js';
import { leave, reduced, spring } from './motion.js';
import { S, charById, ipById, skinById, loadLibrary, loadItems, loadBaidu, refresh, setTheme, setView, setCoverFrom, fontUploaded } from './app.js';

/* ================= 上传 ================= */
const AUTO_CAT = { audio: ['语音', '音频', '配音'], image: [], video: ['视频'] };
const defaultStorage = () => (S.me.settings?.defaultStorage === 'baidu' && S.baidu.bound ? 'baidu' : 'local');
const autoNameOn = () => S.me.settings?.autoName !== false;

/** 命名预览：爱弥斯_四视图_01 */
function namePreview(preset, section) {
  const c = charById(preset?.characterIds?.[0]);
  const secName = (k) => [...CHAR_SECTIONS, ...IP_SECTIONS].find(([x]) => x === k)?.[1] || '其他';
  const skin = preset?.skinId ? skinById(preset.skinId)?.name : '';
  if (c) return c.kind !== 'character' ? `${c.name}_01` : `${c.name}${skin ? '_' + skin : ''}_${section === 'auto' ? '分区' : secName(section)}_01`;
  if (preset?.ipId) return `${ipById(preset.ipId)?.name}_${secName(section)}_01`;
  return null;
}

/** 和语音放在一起的 txt / csv（台词、清单）以及系统隐藏文件不上传 */
export function dropNotes(files) {
  const hasAudio = files.some((f) => AUDIO_RE.test(f.name));
  const keep = files.filter((f) => !/^(thumbs\.db|desktop\.ini|\.ds_store)$/i.test(f.name) && !(hasAudio && /\.(txt|csv)$/i.test(f.name)));
  const n = files.length - keep.length;
  if (n) toast(`已跳过 ${n} 个文本 / 清单文件`, 'info');
  return keep;
}
const AUDIO_RE = /\.(mp3|wav|ogg|flac|m4a|aac|opus|wma)$/i;
/** 「199004_星辰神秘少女」→「星辰神秘少女」 */
const folderToName = (d) => d.replace(/^\d+[A-Za-z]?[_\-\s]+/, '').trim();
const normName = (s) => s.normalize('NFKC').replace(/[\s·・]/g, '').toLowerCase();

/** 已经在 BGM 里的（同名同大小）跳过；非音频跳过。返回要传的文件 */
async function newBgmOnly(files) {
  const audio = files.filter((f) => AUDIO_RE.test(f.name) || f.type.startsWith('audio/'));
  const have = new Set((await api('/assets?bgm=any&limit=1000')).items.map((a) => `${a.originalName || a.name}|${a.size}`));
  const fresh = audio.filter((f) => !have.has(`${f.name}|${f.size}`));
  const notes = [files.length - audio.length ? `${files.length - audio.length} 个不是音频` : '', audio.length - fresh.length ? `${audio.length - fresh.length} 首已经有了` : ''].filter(Boolean);
  if (notes.length) toast('已跳过：' + notes.join('，'), fresh.length ? 'info' : 'err', 4000);
  return fresh;
}
const queueBgm = (f, bgmId) => enqueue(f, { storage: defaultStorage(), characterIds: [], catVal: '', tags: [], section: 'bgm', bgmId, autoName: false });

/** 上传 BGM：保留原曲名，直接放进当前分类 */
export async function uploadBgm(files, preset) {
  files = splitFonts(files);
  if (!files.length) return;
  try {
    const list = await newBgmOnly(files);
    if (!list.length) return;
    list.forEach((f) => queueBgm(f, preset.bgmId));
    toast(`正在上传 ${list.length} 首到「${preset.label}」`, 'info');
  } catch (e) {
    toast(e.message, 'err');
  }
}

/** 拖入文件夹：在某个分类里 → 全部放进该分类；在「全部」里 → 每个子文件夹对应一个分类 */
export async function importBgmFolders(list, roots, preset) {
  if (preset.bgmId) return uploadBgm(list.map((x) => x.file), preset);
  try {
    const dirOf = new Map(list.map((x) => [x.file, x.dir]));
    const files = await newBgmOnly(list.map((x) => x.file));
    if (!files.length) return;
    // 拖的是「总文件夹」时，直接放在它下面的散曲归到未分类
    const nested = files.some((f) => dirOf.get(f) && !roots.includes(dirOf.get(f)));
    const groups = new Map();
    for (const f of files) {
      const d = dirOf.get(f);
      const name = !d || (nested && roots.includes(d)) ? '' : d.slice(0, 40);
      groups.set(name, [...(groups.get(name) || []), f]);
    }
    const names = [...groups].map(([n, l]) => `${n || '未分类'}（${l.length}）`).join('、');
    if (!(await confirmDialog('导入 BGM', `共 ${files.length} 首，按文件夹分到：${names}。没有的分类会自动新建。`, { ok: '开始导入' }))) return;
    for (const [n, l] of groups) {
      const id = n ? (await api('/bgm-cats', { method: 'POST', body: { name: n } })).id : null;
      l.forEach((f) => queueBgm(f, id));
    }
    toast(`正在上传 ${files.length} 首 BGM`, 'info');
  } catch (e) {
    toast(e.message, 'err');
  }
}

/** 上传字体：不论从哪个页面拖进来，都放进字体库 */
export async function uploadFonts(files) {
  try {
    const fonts = files.filter((f) => FONT_RE.test(f.name));
    const have = new Set((await api('/assets?font=1&limit=1000')).items.map((a) => `${a.originalName || a.name}|${a.size}`));
    const fresh = fonts.filter((f) => !have.has(`${f.name}|${f.size}`));
    const notes = [files.length - fonts.length ? `${files.length - fonts.length} 个不是字体（支持 TTF、OTF、TTC）` : '', fonts.length - fresh.length ? `${fonts.length - fresh.length} 个已经有了` : ''].filter(Boolean);
    if (notes.length) toast('已跳过：' + notes.join('，'), fresh.length ? 'info' : 'err', 4000);
    if (!fresh.length) return;
    for (const f of fresh) enqueue(f, { storage: defaultStorage(), characterIds: [], catVal: '', tags: [], section: 'font', autoName: false });
    toast(`正在上传 ${fresh.length} 个字体到「字体库」`, 'info');
  } catch (e) {
    toast(e.message, 'err');
  }
}
/** 混在其他文件里的字体送去字体库，返回剩下的文件 */
export function splitFonts(files) {
  const fonts = files.filter((f) => FONT_RE.test(f.name));
  if (fonts.length) uploadFonts(fonts);
  return fonts.length ? files.filter((f) => !FONT_RE.test(f.name)) : files;
}

/** 批量导入：每个文件夹对应一个角色，list = [{ file, dir }] */
export function bulkImport(list, ipId) {
  const kept = new Set(dropNotes(list.map((x) => x.file)));
  const groups = new Map();
  for (const { file, dir } of list) if (kept.has(file)) groups.set(dir, [...(groups.get(dir) || []), file]);
  if (!groups.size) return toast('没有可上传的文件', 'err');
  const pool = S.lib.characters.filter((c) => !ipId || c.ipId === ipId);
  const rows = [...groups].map(([dir, files]) => {
    const name = folderToName(dir) || dir || '（未命名）';
    const m = pool.find((c) => normName(c.name) === normName(name));
    return { dir, name, files, to: m ? String(m.id) : 'skip' };
  }).sort((a, b) => (a.to === 'skip') - (b.to === 'skip'));
  let storage = defaultStorage();
  const body = h(`<div>
    <div class="field"><label>存储位置</label><div class="seg" data-st><button data-store="local">${icon('server', 'sm')}服务器</button><button data-store="baidu" ${S.baidu.bound ? '' : 'disabled'}>${icon('cloud', 'sm')}百度网盘</button></div></div>
    <div class="bulk-h"><span data-sum></span><button class="btn ghost sm" data-allnew>没对上的全部新建</button></div>
    <div class="bulk-list">${rows.map((r, i) => `<div class="bulk-row"><div class="bn"><b>${esc(r.name)}</b><small>${esc(r.dir)} · ${r.files.length} 个文件</small></div>
      <select class="select" data-r="${i}"><option value="skip">跳过</option><option value="new">新建角色「${esc(r.name)}」</option>${pool.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>`).join('')}</div>
    <p class="muted" style="font-size: var(--t-sm);margin:10px 0 0">语音会放进各角色「原皮」的语音分区。同名同大小、已经传过的文件会自动跳过，可以放心重复导入。</p></div>`);
  const m = modal({ title: '批量导入到角色', wide: true, body, footer: `<button class="btn" data-x>取消</button><button class="btn primary" data-go>${icon('upload')}开始上传</button>` });
  const sync = () => {
    rows.forEach((r, i) => {
      const s = $(`[data-r="${i}"]`, body);
      s.value = r.to;
      s.closest('.bulk-row').classList.toggle('off', r.to === 'skip');
    });
    const use = rows.filter((r) => r.to !== 'skip');
    $('[data-sum]', body).textContent = `共 ${rows.length} 个文件夹，将导入 ${use.length} 个（${use.reduce((n, r) => n + r.files.length, 0)} 个文件），跳过 ${rows.length - use.length} 个`;
    $('[data-go]', m.el).disabled = !use.length;
    $$('[data-store]', body).forEach((b) => b.classList.toggle('on', b.dataset.store === storage));
  };
  $$('[data-r]', body).forEach((s) => (s.onchange = () => ((rows[s.dataset.r].to = s.value), sync())));
  $$('[data-store]', body).forEach((b) => (b.onclick = () => ((storage = b.dataset.store), sync())));
  $('[data-allnew]', body).onclick = () => (rows.forEach((r) => r.to === 'skip' && (r.to = 'new')), sync());
  $('[data-x]', m.el).onclick = m.close;
  sync();
  $('[data-go]', m.el).onclick = async (e) => {
    e.currentTarget.disabled = true;
    e.currentTarget.innerHTML = `${icon('loader', 'sm spin')}准备中…`;
    let sent = 0, dup = 0;
    try {
      for (const r of rows) {
        if (r.to === 'skip') continue;
        let id = Number(r.to);
        const have = new Set();
        if (r.to === 'new') {
          id = (await api('/characters', { method: 'POST', body: { name: r.name, ipId, kind: 'character', color: SWATCHES[(S.lib.characters.length + sent) % SWATCHES.length] } })).id;
          r.to = String(id); // 中途失败再点一次时不会重复新建
        } else for (const a of (await api(`/assets?character=${id}&limit=1000`)).items) have.add(`${a.originalName || a.name}|${a.size}`);
        for (const f of r.files) {
          if (have.has(`${f.name}|${f.size}`)) { dup++; continue; }
          enqueue(f, { storage, characterIds: [id], catVal: 'auto', tags: [], section: 'auto', autoName: autoNameOn() });
          sent++;
        }
      }
      toast(`开始上传 ${sent} 个文件${dup ? `，跳过 ${dup} 个已有的` : ''}`);
    } catch (err) {
      toast('批量导入中断：' + err.message, 'err', 6000);
    }
    m.close();
    loadLibrary();
  };
}

/** 直接上传到某个文件夹 / 分区，不弹窗 */
export function quickUpload(files, preset) {
  files = splitFonts(files);
  if (!files.length) return;
  if (!preset) return openUpload(files);
  const storage = defaultStorage();
  for (const f of files) enqueue(f, { storage, characterIds: preset.characterIds, catVal: 'auto', tags: [], section: preset.section, ipId: preset.ipId, skinId: preset.skinId, autoName: autoNameOn() });
  toast(`正在上传 ${files.length} 个文件到「${preset.label}」${storage === 'baidu' ? '（百度网盘）' : ''}`, 'info');
}

export function openUpload(files, preset) {
  files = splitFonts(files);
  if (!files.length) return;
  const settings = S.me.settings || {};
  let storage = defaultStorage();
  const chars = new Set(preset?.characterIds || []);
  const presetChar = charById(preset?.characterIds?.[0]);
  const secList = presetChar && presetChar.kind === 'character' ? CHAR_SECTIONS : !presetChar && preset?.ipId ? IP_SECTIONS : null;
  const defaultCat = S.view.type === 'category' ? S.view.id : 'auto';
  const total = files.reduce((s, f) => s + f.size, 0);

  const body = h(`<div>
    <div class="field"><label>${files.length} 个文件 · ${fmtSize(total)}</label><div class="file-list">
      ${files.slice(0, 40).map((f, i) => `<div class="thumb" data-ft="${i}" title="${esc(f.name)}">${esc((f.name.split('.').pop() || '').slice(0, 4))}</div>`).join('')}
      ${files.length > 40 ? `<div class="thumb">+${files.length - 40}</div>` : ''}</div></div>
    <div class="field"><label>存储位置</label><div class="store-pick">
      <button class="store-opt" data-store="local"><span class="ic">${icon('server')}</span><span><b>服务器</b><small>速度快，占用服务器空间</small></span></button>
      <button class="store-opt baidu" data-store="baidu" ${S.baidu.bound ? '' : 'disabled'}><span class="ic">${icon('cloud')}</span><span><b>百度网盘</b><small>${S.baidu.bound ? '直传网盘，节省服务器空间' : S.baidu.enabled ? '尚未绑定，可在设置中绑定' : '服务器未配置网盘'}</small></span></button>
    </div></div>
    ${secList ? `<div class="field"><label>放入「${esc(preset.label)}」的分区</label><div class="chips" data-secs>
      ${presetChar ? `<button class="chip pick" data-s="auto">${icon('sparkle', 'sm')}自动（语音 → 语音，其余 → 其他）</button>` : ''}
      ${secList.map(([k, n, ic]) => `<button class="chip pick" data-s="${k}">${icon(ic, 'sm')}${n}</button>`).join('')}</div></div>` : ''}
    ${preset ? `<label class="check-row"><input type="checkbox" data-an ${autoNameOn() ? 'checked' : ''}><span>自动命名为 <code data-np></code>、<code>…02</code> 依次编号<small class="muted">（原文件名会保留在详情里）</small></span></label>` : ''}
    <div class="field"><label>关联角色</label><div class="chips" data-chars>
      ${S.lib.characters.map((c) => `<button class="chip pick" data-c="${c.id}"><span class="dot" style="background:${c.color}"></span>${esc(c.name)}</button>`).join('') || '<span class="muted" style="font-size: var(--t-sm)">还没有角色，可稍后在详情中关联</span>'}
    </div></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field"><label>分类</label><select class="select" data-cat>
        <option value="auto">自动（语音 → 语音分类）</option><option value="">不分类</option>
        ${S.lib.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label>标签</label><input class="input" data-tags placeholder="用逗号分隔，可留空"></div>
    </div></div>`);

  // 预览图
  files.slice(0, 40).forEach((f, i) => {
    if (f.type.startsWith('image/') && f.size < 30 * 1024 * 1024) {
      const u = URL.createObjectURL(f);
      const el = $(`[data-ft="${i}"]`, body);
      el.style.backgroundImage = `url(${u})`;
      el.textContent = '';
    }
  });
  $('[data-cat]', body).value = String(defaultCat);
  const syncStore = () => $$('[data-store]', body).forEach((b) => b.classList.toggle('on', b.dataset.store === storage));
  syncStore();
  $$('[data-store]', body).forEach((b) => (b.onclick = () => ((storage = b.dataset.store), syncStore())));
  $$('[data-c]', body).forEach((b) => {
    b.classList.toggle('on', chars.has(Number(b.dataset.c)));
    b.onclick = () => {
      const id = Number(b.dataset.c);
      chars.has(id) ? chars.delete(id) : chars.add(id);
      b.classList.toggle('on', chars.has(id));
    };
  });
  let section = preset?.section || (presetChar ? 'auto' : 'other');
  const syncSec = () => {
    $$('[data-secs] [data-s]', body).forEach((b) => b.classList.toggle('on', b.dataset.s === section));
    const np = $('[data-np]', body);
    if (np) np.textContent = namePreview(preset, section) + '.' + (files[0].name.split('.').pop() || '');
  };
  syncSec();
  $$('[data-secs] [data-s]', body).forEach((b) => (b.onclick = () => ((section = b.dataset.s), syncSec())));

  const m = modal({ title: preset ? `上传到「${preset.label}」` : '上传素材', body, footer: `<button class="btn" data-x>取消</button><button class="btn primary" data-go>${icon('upload')}开始上传</button>` });
  $('[data-x]', m.el).onclick = m.close;
  $('[data-go]', m.el).onclick = () => {
    const catVal = $('[data-cat]', body).value;
    const tags = $('[data-tags]', body).value.split(/[,，]+/).map((s) => s.replace(/^#/, '').trim()).filter(Boolean);
    m.close();
    if (settings.defaultStorage !== storage) {
      S.me.settings = { ...settings, defaultStorage: storage };
      api('/me/settings', { method: 'PATCH', body: { defaultStorage: storage } }).catch(() => {});
    }
    const an = $('[data-an]', body);
    const autoName = an ? an.checked : false;
    if (an && autoName !== autoNameOn()) {
      S.me.settings = { ...S.me.settings, autoName };
      api('/me/settings', { method: 'PATCH', body: { autoName } }).catch(() => {});
    }
    for (const f of files) enqueue(f, { storage, characterIds: [...chars], catVal, tags, section: secList ? section : preset?.section, ipId: preset?.ipId, skinId: preset?.skinId, autoName });
  };
}

function pickCategory(file, catVal) {
  if (catVal !== 'auto') return catVal || null;
  const kind = file.type.split('/')[0] || (/\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i.test(file.name) ? 'audio' : '');
  for (const name of AUTO_CAT[kind] || []) {
    const c = S.lib.categories.find((x) => x.name === name);
    if (c) return c.id;
  }
  return null;
}

/* ---- 上传队列 ---- */
const queue = [];
export const isUploading = () => queue.some((j) => ['wait', 'prep', 'up', 'sync'].includes(j.status));
let running = 0;
let hideTimer = null;

function enqueue(file, opts) {
  const job = { file, opts, status: 'wait', progress: 0, error: '' };
  queue.push(job);
  renderQueue();
  pump();
}

function pump() {
  while (running < 3) {
    const job = queue.find((j) => j.status === 'wait');
    if (!job) break;
    running++;
    runJob(job).finally(() => {
      running--;
      renderQueue();
      refresh();
      pump();
    });
  }
}

async function runJob(job) {
  job.status = 'prep';
  renderQueue();
  try {
    const { meta, thumb } = await analyzeFile(job.file);
    if (thumb && !FONT_RE.test(job.file.name)) job.thumbUrl = URL.createObjectURL(thumb);
    const form = new FormData();
    form.append('meta', JSON.stringify({
      ...meta, storage: job.opts.storage, characterIds: job.opts.characterIds, categoryId: pickCategory(job.file, job.opts.catVal), tags: job.opts.tags,
      section: job.opts.section, ipId: job.opts.ipId, skinId: job.opts.skinId, bgmId: job.opts.bgmId, autoName: job.opts.autoName,
    }));
    if (thumb) form.append('thumb', thumb, 'thumb.webp');
    form.append('file', job.file, job.file.name);
    job.status = 'up';
    renderQueue();
    const asset = await uploadXHR(form, (p) => {
      job.progress = p;
      if (p >= 1 && job.opts.storage === 'baidu') job.status = 'sync';
      updateJob(job);
    });
    job.status = 'done';
    if (asset.kind === 'font') fontUploaded(asset);
  } catch (e) {
    job.status = 'err';
    job.error = e.message;
  }
}

const STATUS = { wait: '等待中', prep: '正在读取…', up: '上传中', sync: '正在写入百度网盘…', done: '完成', err: '失败' };

/* ---- 传输中心：顶栏按钮 + 下拉列表（上传队列、本地下载进度），不遮挡内容 ---- */
let popOpen = false;
const ringSvg = (p) => {
  const c = 2 * Math.PI * 9;
  return `<svg class="ring" viewBox="0 0 22 22"><circle cx="11" cy="11" r="9"/><circle class="fg" cx="11" cy="11" r="9" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.min(1, Math.max(0, p)))}"/></svg>`;
};

export function renderTransfers() {
  const btn = document.getElementById('xfer');
  if (!btn) return;
  const done = queue.filter((j) => j.status === 'done').length;
  const err = queue.filter((j) => j.status === 'err').length;
  const active = queue.length - done - err;
  const sy = S.sync && S.sync.running ? S.sync : null;
  const upP = queue.length ? queue.reduce((n, j) => n + (j.status === 'done' || j.status === 'err' ? 1 : j.progress || 0), 0) / queue.length : 0;
  const syP = sy && sy.total ? sy.done / sy.total : 0;
  const busy = active > 0 || !!sy;
  const show = busy || queue.length || popOpen;
  btn.classList.toggle('hidden', !show);
  btn.classList.toggle('busy', busy);
  btn.classList.toggle('err', !busy && err > 0);
  let label;
  if (active) label = `上传 ${done}/${queue.length}`;
  else if (sy) label = sy.total ? `下载 ${sy.done}/${sy.total}` : '准备下载…';
  else if (err) label = `${err} 项失败`;
  else label = '已完成';
  btn.innerHTML = (busy ? ringSvg(active ? upP : syP) : icon(err ? 'alert' : 'check', 'sm')) + `<span>${label}</span>`;
  if (popOpen) renderPop();
}

function renderPop() {
  let pop = document.getElementById('xfer-pop');
  const btn = document.getElementById('xfer');
  if (!pop) {
    pop = h('<div class="xfer-pop" id="xfer-pop"></div>');
    document.body.append(pop);
    setTimeout(() => document.addEventListener('pointerdown', function off(e) {
      if (!pop.contains(e.target) && !e.target.closest('#xfer')) {
        closePop();
        document.removeEventListener('pointerdown', off);
      }
    }), 0);
  }
  const r = btn.getBoundingClientRect();
  pop.style.top = r.bottom + 8 + 'px';
  pop.style.right = Math.max(8, innerWidth - r.right) + 'px';
  const sy = S.sync;
  const done = queue.filter((j) => j.status === 'done').length;
  const err = queue.filter((j) => j.status === 'err').length;
  pop.innerHTML = `
    ${sy && (sy.running || sy.lastAt || sy.error) ? `<div class="xp-sec"><div class="xp-h">${icon('download', 'sm')}<b>本地素材库</b><span class="muted">${
      sy.running ? (sy.total ? `${sy.done}/${sy.total}` : '获取列表…') : sy.error ? '' : '已完成'}</span></div>
      ${sy.running ? `<div class="bar"><i style="width:${sy.total ? (sy.done / sy.total) * 100 : 3}%"></i></div><div class="xp-sub">${esc((sy.current || '').split('/').pop() || '正在准备…')}</div>`
        : sy.error ? `<div class="xp-sub" style="color:var(--danger)">${esc(sy.error)}</div>`
        : `<div class="xp-sub">下载 ${sy.downloaded} 个，移动 ${sy.moved} 个${sy.failed ? `，${sy.failed} 个失败` : ''}</div>`}</div>` : ''}
    ${queue.length ? `<div class="xp-sec"><div class="xp-h">${icon('upload', 'sm')}<b>上传</b><span class="muted">${done}/${queue.length}${err ? ` · <span style="color:var(--danger)">${err} 失败</span>` : ''}</span>
      ${queue.length === done + err ? '<button class="btn ghost sm" data-clear>清除</button>' : ''}</div>
      <div class="uploads-list">${queue.map((j, i) => `<div class="up-item" data-j="${i}"><div class="th" style="${j.thumbUrl ? `background-image:url(${j.thumbUrl})` : ''}">${j.thumbUrl ? '' : esc((j.file.name.split('.').pop() || '').slice(0, 4))}</div>
        <div class="info"><div class="nm">${esc(j.file.name)}</div><div class="st ${j.status === 'err' ? 'err' : j.status === 'done' ? 'ok' : ''}">${esc(j.status === 'err' ? j.error : STATUS[j.status])}${j.status === 'up' ? ` ${Math.round(j.progress * 100)}%` : ''}</div>
        ${['up', 'sync'].includes(j.status) ? `<div class="bar"><i style="width:${j.progress * 100}%"></i></div>` : ''}</div></div>`).join('')}</div></div>` : ''}
    ${!queue.length && !(sy && (sy.running || sy.lastAt || sy.error)) ? '<div class="xp-sub" style="padding:14px">没有进行中的传输</div>' : ''}`;
  pop.querySelector('[data-clear]')?.addEventListener('click', () => {
    queue.length = 0;
    renderTransfers();
  });
}
function closePop() {
  popOpen = false;
  leave(document.getElementById('xfer-pop'), 110);
  renderTransfers();
}
export function toggleTransfers() {
  if (popOpen) return closePop();
  popOpen = true;
  renderTransfers();
}
window.addEventListener('cv:sync', () => renderTransfers());

function renderQueue() {
  const done = queue.filter((j) => j.status === 'done').length;
  const err = queue.filter((j) => j.status === 'err').length;
  const active = queue.length - done - err;
  clearTimeout(hideTimer);
  // 全部成功后几秒自动清空；有失败则保留，点开可查看
  if (queue.length && !active && !err && !popOpen)
    hideTimer = setTimeout(() => {
      if (!popOpen && queue.every((j) => j.status === 'done')) queue.length = 0;
      renderTransfers();
    }, 4000);
  if (queue.length && !active) {
    const fails = queue.filter((j) => j.status === 'err' && !j.told);
    fails.forEach((j) => (j.told = true));
    if (fails.length) toast(`${fails.length} 个文件上传失败：${fails[0].error}`, 'err', 5000);
  }
  renderTransfers();
}

let lastPaint = 0;
function updateJob() {
  if (Date.now() - lastPaint < 200) return;
  lastPaint = Date.now();
  renderTransfers();
}

window.addEventListener('beforeunload', (e) => {
  if (isUploading()) e.preventDefault();
});

/* ================= 角色编辑 ================= */
/** 颜色选择（色板 + 自定义） */
function colorPicker(body, initial, onChange) {
  let color = initial;
  const sync = () => $$('[data-sw]', body).forEach((b) => b.classList.toggle('on', b.dataset.sw === color));
  sync();
  $$('[data-sw]', body).forEach((b) => (b.onclick = () => ((color = b.dataset.sw), sync(), onChange(color))));
  $('[data-cc]', body).oninput = (e) => ((color = e.target.value), sync(), onChange(color));
}
const swatchHtml = (color) =>
  `<div class="swatches">${SWATCHES.map((s) => `<button style="background:${s}" data-sw="${s}"></button>`).join('')}
   <input type="color" data-cc value="${color}" style="width:28px;height:28px;border:0;padding:0;background:none;cursor:pointer" title="自定义颜色"></div>`;

/** 新建 / 编辑 角色或精灵。opts: { ipId, kind } */
export function characterModal(c, opts = {}) {
  const edit = !!c;
  let kind = c?.kind || opts.kind || 'character';
  let color = c?.color || SWATCHES[S.lib.characters.length % SWATCHES.length];
  const ipId = c ? c.ipId : opts.ipId ?? null;
  const word = () => KIND_META[kind].name;
  const body = h(`<div>
    <div class="field"><label>类型</label><div class="seg" data-kind-seg>
      <button data-k="character">${icon('user', 'sm')}角色</button>
      <button data-k="sprite">${icon('paw', 'sm')}精灵</button>
      <button data-k="scene">${icon('mountain', 'sm')}场景</button></div><small class="muted" data-kh style="font-size: var(--t-xs)"></small></div>
    <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:12px">
      <div class="field"><label data-nl>名称</label><input class="input" data-n value="${esc(c?.name || '')}" maxlength="40"></div>
      <div class="field"><label>所属作品 IP</label><select class="select" data-ip><option value="">不归属任何作品</option>
        ${S.lib.ips.map((i) => `<option value="${i.id}" ${i.id === ipId ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>代表色</label>${swatchHtml(color)}</div>
    <div class="field"><label data-dl>设定</label><textarea class="textarea" data-d rows="7">${esc(c?.description || '')}</textarea></div>
    ${edit ? coverRowHtml('char', c) : ''}
  </div>`);
  colorPicker(body, color, (v) => (color = v));
  const m = modal({
    title: '',
    body,
    footer: `${edit ? `<button class="btn danger left" data-del>${icon('trash', 'sm')}删除</button>` : ''}<button class="btn" data-x>取消</button><button class="btn primary" data-ok>${edit ? '保存' : '创建'}</button>`,
  });
  const syncKind = () => {
    $$('[data-k]', body).forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
    $('.modal-h h3', m.el).textContent = `${edit ? '编辑' : '新建'}${word()}`;
    $('[data-nl]', body).textContent = `${word()}名称`;
    $('[data-n]', body).placeholder = `例如：${KIND_META[kind].example}`;
    $('[data-kh]', body).textContent = KIND_META[kind].hint;
    $('[data-dl]', body).textContent = kind === 'character' ? '人设设定' : kind === 'scene' ? '场景描述' : '精灵设定';
    $('[data-d]', body).placeholder = kind === 'scene' ? '地点、氛围、时间段、出现的角色……' : kind === 'sprite' ? '习性、能力、外形特点……' : '性格、外貌、年龄、身高、口癖、背景故事、人际关系……';
  };
  syncKind();
  $$('[data-k]', body).forEach((b) => (b.onclick = () => ((kind = b.dataset.k), syncKind())));
  $('[data-x]', m.el).onclick = m.close;
  $('[data-ok]', m.el).onclick = async () => {
    const ipVal = $('[data-ip]', body).value;
    const payload = { name: $('[data-n]', body).value.trim(), color, description: $('[data-d]', body).value, kind, ipId: ipVal ? Number(ipVal) : null };
    if (!payload.name) return toast(`请输入${word()}名称`, 'err');
    try {
      if (edit) await api(`/characters/${c.id}`, { method: 'PATCH', body: payload });
      else {
        const r = await api('/characters', { method: 'POST', body: payload });
        m.close();
        await loadLibrary();
        setView({ type: 'character', id: r.id });
        return toast(`已创建${word()}「${payload.name}」`);
      }
      m.close();
      toast('已保存');
      loadLibrary();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  if (edit) bindCoverRow(body, 'char', c, m);
  $('[data-del]', m.el)?.addEventListener('click', async () => {
    if (!(await confirmDialog('删除角色', `删除「${c.name}」？素材本身不会被删除，只会解除关联。`, { ok: '删除', danger: true }))) return;
    await api(`/characters/${c.id}`, { method: 'DELETE' });
    m.close();
    toast('角色已删除');
    await loadLibrary();
    loadItems();
  });
}

/* ---- 编辑框里的封面行 ---- */
function coverRowHtml(type, o) {
  const cv = coverUrl(type, o);
  return `<div class="field"><label>封面（正方形）</label><div class="cover-row">
    <span class="cover-prev" style="${cv ? `background-image:url(${cv})` : `background:linear-gradient(150deg, ${o.color}, #1a1a22)`}">${cv ? '' : icon('image')}</span>
    <button type="button" class="btn sm" data-cv-up>${icon('upload', 'sm')}${cv ? '更换' : '上传'}封面</button>
    ${cv ? '<button type="button" class="btn sm danger" data-cv-rm>移除</button>' : ''}</div></div>`;
}
function bindCoverRow(body, type, o, m) {
  $('[data-cv-up]', body)?.addEventListener('click', async () => {
    const f = await pickImageFile();
    if (!f) return;
    m.close();
    setCoverFrom(type, o, f, o.name);
  });
  $('[data-cv-rm]', body)?.addEventListener('click', async () => {
    await removeCover(type, o.id);
    m.close();
    toast('已移除封面');
    loadLibrary();
  });
}

/* ================= 作品 IP ================= */
export function ipModal(ip) {
  const edit = !!ip;
  let color = ip?.color || SWATCHES[(S.lib.ips.length * 3) % SWATCHES.length];
  const body = h(`<div>
    <div class="field"><label>作品名称</label><input class="input" data-n value="${esc(ip?.name || '')}" placeholder="例如：鸣潮、原创企划《xxx》" maxlength="40"></div>
    <div class="field"><label>代表色</label>${swatchHtml(color)}</div>
    <div class="field"><label>简介 / 世界观</label><textarea class="textarea" data-d rows="6" placeholder="世界观、阵营、时间线……">${esc(ip?.description || '')}</textarea></div>
    ${edit ? coverRowHtml('ip', ip) : '<p class="muted" style="font-size: var(--t-sm);margin:0">作品下可以创建角色（带四视图、表情差分、语音等分区）和精灵（直接放图），还可以放设定资料等公共素材。</p>'}
  </div>`);
  colorPicker(body, color, (v) => (color = v));
  const m = modal({
    title: edit ? '编辑作品' : '新建作品 IP',
    body,
    footer: `${edit ? `<button class="btn danger left" data-del>${icon('trash', 'sm')}删除</button>` : ''}<button class="btn" data-x>取消</button><button class="btn primary" data-ok>${edit ? '保存' : '创建'}</button>`,
  });
  $('[data-x]', m.el).onclick = m.close;
  $('[data-ok]', m.el).onclick = async () => {
    const payload = { name: $('[data-n]', body).value.trim(), color, description: $('[data-d]', body).value };
    if (!payload.name) return toast('请输入作品名称', 'err');
    try {
      if (edit) {
        await api(`/ips/${ip.id}`, { method: 'PATCH', body: payload });
        m.close();
        toast('已保存');
        return loadLibrary();
      }
      const r = await api('/ips', { method: 'POST', body: payload });
      m.close();
      await loadLibrary();
      setView({ type: 'ip', id: r.id });
      toast(`已创建作品「${payload.name}」`);
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  if (edit) bindCoverRow(body, 'ip', ip, m);
  $('[data-del]', m.el)?.addEventListener('click', async () => {
    if (!(await confirmDialog('删除作品', `删除「${ip.name}」？其中的角色、精灵和素材都会保留，只是不再归属这个作品。`, { ok: '删除', danger: true }))) return;
    await api(`/ips/${ip.id}`, { method: 'DELETE' });
    m.close();
    toast('作品已删除');
    await loadLibrary();
    loadItems();
  });
}

/* ================= 分类编辑 ================= */
export function categoryModal(c) {
  let ic = c?.icon || 'folder';
  const body = h(`<div>
    <div class="field"><label>分类名称</label><input class="input" data-n value="${esc(c?.name || '')}" placeholder="例如：Q版、三视图、BGM" maxlength="30"></div>
    <div class="field"><label>图标</label><div class="chips">${CATEGORY_ICONS.map((i) => `<button class="chip pick" data-ic="${i}" style="width:38px;height:34px;justify-content:center;padding:0">${icon(i, 'sm')}</button>`).join('')}</div></div></div>`);
  const sync = () => $$('[data-ic]', body).forEach((b) => b.classList.toggle('on', b.dataset.ic === ic));
  sync();
  $$('[data-ic]', body).forEach((b) => (b.onclick = () => ((ic = b.dataset.ic), sync())));
  const m = modal({ title: c ? '编辑分类' : '新建分类', body, footer: `<button class="btn" data-x>取消</button><button class="btn primary" data-ok>${c ? '保存' : '创建'}</button>` });
  $('[data-x]', m.el).onclick = m.close;
  const ok = async () => {
    const name = $('[data-n]', body).value.trim();
    if (!name) return toast('请输入名称', 'err');
    try {
      await api(c ? `/categories/${c.id}` : '/categories', { method: c ? 'PATCH' : 'POST', body: { name, icon: ic } });
      m.close();
      loadLibrary();
    } catch (e) {
      toast(e.message, 'err');
    }
  };
  $('[data-ok]', m.el).onclick = ok;
  onEnter($('[data-n]', body), ok);
}

/* ================= 设置 ================= */
export async function settingsModal(tab = 'general') {
  const body = h(`<div></div>`);
  const m = modal({ title: '设置', body, wide: true });
  const tabs = h(`<div class="tabs"><button data-t="general">通用</button><button data-t="baidu">百度网盘</button>${window.cvDesktop?.syncState ? '<button data-t="local">本地素材库</button>' : ''}<button data-t="account">账号</button></div>`);
  m.body.before(tabs);
  const show = async (t) => {
    tab = t;
    $$('[data-t]', tabs).forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    body.innerHTML = '';
    if (t === 'general') renderGeneral(body);
    if (t === 'baidu') await renderBaiduTab(body, m);
    if (t === 'account') renderAccount(body);
    if (t === 'local') renderLocalTab(body, m);
  };
  $$('[data-t]', tabs).forEach((b) => (b.onclick = () => show(b.dataset.t)));
  show(tab);
}

function renderGeneral(el) {
  const theme = localStorage.getItem('cv-theme') || 'system';
  const st = S.lib.stats;
  el.innerHTML = `
    <div class="setting-row"><div class="t"><b>外观</b><small>深色 / 浅色 / 跟随系统</small></div>
      <div class="seg">${[['dark', '深色', 'moon'], ['light', '浅色', 'sun'], ['system', '跟随系统', 'settings']].map(([k, n, i]) => `<button data-th="${k}" class="${theme === k ? 'on' : ''}">${icon(i, 'sm')}${n}</button>`).join('')}</div></div>
    ${window.cvDesktop?.canMica ? `<div class="setting-row"><div class="t"><b>云母背景</b><small>窗口透出桌面颜色，切换后软件会自动重启</small></div>
      <div class="seg">${[[true, '开启'], [false, '关闭']].map(([k, n]) => `<button data-mica="${k}" class="${window.cvDesktop.mica === k ? 'on' : ''}">${n}</button>`).join('')}</div></div>` : ''}
    <div class="setting-row"><div class="t"><b>默认存储位置</b><small>上传时默认选中的位置</small></div>
      <div class="seg">${[['local', '服务器'], ['baidu', '百度网盘']].map(([k, n]) => `<button data-ds="${k}" class="${(S.me.settings.defaultStorage || 'local') === k ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="setting-row"><div class="t"><b>上传时自动命名</b><small>上传到角色 / 精灵 / 作品文件夹时，自动命名为「角色名_分区_01」</small></div>
      <div class="seg">${[['on', '开启'], ['off', '关闭']].map(([k, n]) => `<button data-anm="${k}" class="${(S.me.settings.autoName !== false) === (k === 'on') ? 'on' : ''}">${n}</button>`).join('')}</div></div>
    <div class="setting-row"><div class="t"><b>素材统计</b><small>图片 ${st.image} · 音频 ${st.audio} · 视频 ${st.video} · 字体 ${st.font} · 其他 ${st.other}</small></div>
      <span class="muted">${st.total} 项 · ${fmtSize(st.bytes)}</span></div>
    <div class="setting-row"><div class="t"><b>回收站</b><small>${st.trash} 个素材，清空后无法恢复</small></div>
      <button class="btn danger sm" data-empty ${st.trash ? '' : 'disabled'}>清空回收站</button></div>
    <div class="setting-row"><div class="t"><b>快捷键</b><small><span class="kbd">/</span> 搜索 · <span class="kbd">空格</span> 预览 · <span class="kbd">Del</span> 删除 · <span class="kbd">Ctrl+A</span> 全选 · <span class="kbd">Ctrl+V</span> 粘贴上传 · <span class="kbd">← →</span> 切换</small></div></div>`;
  $$('[data-th]', el).forEach((b) => (b.onclick = () => (setTheme(b.dataset.th), renderGeneral(el))));
  $$('[data-mica]', el).forEach((b) => (b.onclick = () => window.cvDesktop.mica !== (b.dataset.mica === 'true') && window.cvDesktop.setMica(b.dataset.mica === 'true')));
  $$('[data-ds]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.dataset.ds === 'baidu' && !S.baidu.bound) return toast('请先绑定百度网盘', 'err');
        S.me.settings = await api('/me/settings', { method: 'PATCH', body: { defaultStorage: b.dataset.ds } });
        renderGeneral(el);
      }),
  );
  $$('[data-anm]', el).forEach(
    (b) =>
      (b.onclick = async () => {
        S.me.settings = await api('/me/settings', { method: 'PATCH', body: { autoName: b.dataset.anm === 'on' } });
        renderGeneral(el);
      }),
  );
  $('[data-empty]', el).onclick = async () => {
    if (!(await confirmDialog('清空回收站', `将永久删除 ${st.trash} 个素材及其文件，无法恢复。`, { ok: '清空', danger: true }))) return;
    const r = await api('/trash/empty', { method: 'POST' });
    toast(`已清空 ${r.count} 项`);
    await loadLibrary();
    loadItems();
    renderGeneral(el);
  };
}

async function renderBaiduTab(el, m) {
  el.innerHTML = `<div class="muted" style="padding:30px;text-align:center">${icon('loader', 'spin')}</div>`;
  await loadBaidu();
  const b = S.baidu;
  if (!b.enabled) {
    if (!b.isAdmin) {
      el.innerHTML = `<div class="notice"><b>管理员尚未配置百度网盘</b><br>请让管理员（第一个注册的账号）在「设置 → 百度网盘」中填写开放平台的 AppKey / SecretKey。</div>`;
      return;
    }
    return renderBaiduAppForm(el, () => renderBaiduTab(el, m), true);
  }
  if (!b.bound) {
    el.innerHTML = `<div class="baidu-card"><div class="ic">${icon('cloud', 'lg')}</div><div class="info"><b>连接你的百度网盘</b><div class="muted" style="font-size: var(--t-sm)">授权后可以把素材直接存进网盘，并从网盘导入已有文件</div></div>
      <button class="btn primary" data-bind>${icon('link', 'sm')}授权绑定</button></div>
      <div class="notice" style="margin-top:14px">将跳转到百度官方授权页面，授权完成后自动返回。文件会保存在网盘的 <code>${esc(b.root || '/apps/应用名')}/</code> 目录下。<br>
      若授权失败，请确认开放平台中填写的回调地址为 <code>${esc(b.redirectUri || '')}</code></div>`;
    $('[data-bind]', el).onclick = async () => {
      const r = await api('/baidu/authorize').catch((e) => toast(e.message, 'err'));
      if (r?.url) location.href = r.url;
    };
    appendAppCfgRow(el, m, b);
    return;
  }
  const pct = b.total ? Math.min(100, (b.used / b.total) * 100) : 0;
  el.innerHTML = `<div class="baidu-card"><div class="ic" style="${b.avatar ? `background-image:url(${esc(b.avatar)})` : ''}">${b.avatar ? '' : icon('cloud', 'lg')}</div>
      <div class="info"><b>${esc(b.name || '已绑定')}</b>
        <div class="muted" style="font-size: var(--t-sm)">${b.total ? `已用 ${fmtSize(b.used)} / ${fmtSize(b.total)}` : b.error || ''}</div>
        ${b.total ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div></div>
    <div class="setting-row"><div class="t"><b>从网盘导入</b><small>把网盘里已有的人设图、语音直接加入素材库（不重复占用空间）</small></div>
      <button class="btn sm" data-import>${icon('download', 'sm')}浏览网盘</button></div>
    <div class="setting-row"><div class="t"><b>存储目录</b><small>上传的文件位于 <code>${esc(b.root)}/${esc(S.me.username)}/年-月/</code></small></div></div>
    <div class="setting-row"><div class="t"><b>解除绑定</b><small>解绑后网盘中的素材将无法预览，重新绑定同一账号即可恢复</small></div>
      <button class="btn danger sm" data-unbind>解除绑定</button></div>`;
  appendAppCfgRow(el, m, b);
  $('[data-import]', el).onclick = () => (m.close(), baiduImport());
  $('[data-unbind]', el).onclick = async () => {
    if (!(await confirmDialog('解除绑定', '确定解除百度网盘绑定吗？', { ok: '解除', danger: true }))) return;
    await api('/baidu/unbind', { method: 'POST' });
    toast('已解除绑定');
    renderBaiduTab(el, m);
  };
}

/** 管理员：在已启用状态下也能修改开放平台参数 */
function appendAppCfgRow(el, m, b) {
  if (!b.isAdmin) return;
  const row = h(`<div class="setting-row"><div class="t"><b>开放平台参数</b><small>修改 AppKey / SecretKey / 应用名称（仅管理员可见）</small></div>
    <button class="btn sm">${icon('edit', 'sm')}修改</button></div>`);
  $('button', row).onclick = () => renderBaiduAppForm(el, () => renderBaiduTab(el, m), false);
  el.append(row);
}

/** 填写百度网盘开放平台 AppKey / SecretKey 的表单 */
async function renderBaiduAppForm(el, onDone, first) {
  el.innerHTML = `<div class="muted" style="padding:30px;text-align:center">${icon('loader', 'spin')}</div>`;
  let c;
  try {
    c = await api('/admin/baidu-config');
  } catch (e) {
    el.innerHTML = `<div class="notice">${esc(e.message)}</div>`;
    return;
  }
  el.innerHTML = `
    ${first ? `<div class="baidu-card" style="margin-bottom:16px"><div class="ic">${icon('cloud', 'lg')}</div><div class="info"><b>接入百度网盘</b>
      <div class="muted" style="font-size: var(--t-sm)">填写百度网盘开放平台的应用信息，保存后即可授权绑定网盘</div></div></div>` : ''}
    <div class="field"><label>授权回调地址（复制到开放平台应用的「授权回调页」）</label>
      <div style="display:flex;gap:8px"><input class="input" readonly value="${esc(c.redirectUri)}" data-cb><button class="btn" data-copy>${icon('link', 'sm')}复制</button></div></div>
    <div class="field"><label>AppKey</label><input class="input" data-ak value="${esc(c.appKey)}" placeholder="开放平台应用详情中的 AppKey" autocomplete="off" spellcheck="false"></div>
    <div class="field"><label>SecretKey</label><input class="input" data-sk type="password" placeholder="${c.secretKeySet ? `已保存（${esc(c.secretKeyHint)}），留空表示不修改` : '开放平台应用详情中的 SecretKey'}" autocomplete="new-password" spellcheck="false"></div>
    <div class="field"><label>应用名称</label><input class="input" data-an value="${esc(c.appName)}" placeholder="和开放平台里填写的应用名称一致">
      <small class="muted" style="font-size: var(--t-xs)">上传的文件会保存在网盘的 <code>/apps/应用名称/</code> 目录下</small></div>
    <div class="notice" style="margin-bottom:14px">获取方式：打开 <b>pan.baidu.com/union</b> → 控制台 → 创建应用（类型选「软件」）→ 在应用详情里查看 AppKey、SecretKey，并把上面的回调地址填到「授权回调页」。</div>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      ${first ? '' : '<button class="btn" data-cancel>取消</button>'}
      <button class="btn primary" data-save>${icon('check', 'sm')}保存</button></div>`;
  $('[data-copy]', el).onclick = () => {
    const inp = $('[data-cb]', el);
    (navigator.clipboard?.writeText(inp.value) || Promise.reject()).then(
      () => toast('已复制回调地址'),
      () => (inp.select(), document.execCommand('copy'), toast('已复制回调地址')),
    );
  };
  $('[data-cancel]', el)?.addEventListener('click', onDone);
  $('[data-save]', el).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api('/admin/baidu-config', {
        method: 'PUT',
        body: { appKey: $('[data-ak]', el).value, secretKey: $('[data-sk]', el).value, appName: $('[data-an]', el).value },
      });
      toast('已保存，现在可以授权绑定网盘了');
      onDone();
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
    }
  };
}

/* ---- 桌面版：本地素材库（一键下载 / 自动同步） ---- */
async function renderLocalTab(el, m) {
  const D = window.cvDesktop;
  const draw = (st) => {
    if (!el.isConnected) return window.removeEventListener('cv:sync', onSync);
    const pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
    el.innerHTML = `
      <div class="notice" style="margin-bottom:6px">把素材一次性下载到电脑上的文件夹，之后查看原图、播放语音、拖出、复制都直接读本地文件，不再从服务器或百度网盘读取。
        文件按 <code>作品/角色/皮肤/分区/文件名</code> 整理，也可以直接在资源管理器里使用。</div>
      <div class="setting-row"><div class="t"><b>本地文件夹</b><small>${st.libraryDir ? esc(st.libraryDir) : `默认：${esc(st.defaultDir || '')}`}</small></div>
        <div style="display:flex;gap:6px"><button class="btn sm" data-open>${icon('folder', 'sm')}打开</button><button class="btn sm" data-choose>${icon('edit', 'sm')}更换</button></div></div>
      <div class="setting-row"><div class="t"><b>自动下载</b><small>打开软件时、以及其他设备上传新素材后，自动下载到本地</small></div>
        <div class="seg">${[['on', '开启'], ['off', '关闭']].map(([k, n]) => `<button data-auto="${k}" class="${st.autoSync === (k === 'on') ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <div class="setting-row"><div class="t"><b>一键下载全部素材</b><small>${
        st.running ? `正在下载 ${st.done} / ${st.total}${st.current ? ` · ${esc(st.current.split('/').pop())}` : ''}`
        : st.error ? `<span style="color:var(--danger)">${esc(st.error)}</span>`
        : st.lastAt ? `上次完成：下载 ${st.downloaded} 个，移动 ${st.moved} 个${st.failed ? `，${st.failed} 个失败` : ''}；本地共 ${st.synced} 个`
        : `本地已有 ${st.synced} 个`}</small>
        ${st.running ? `<div class="bar" style="margin-top:8px"><i style="width:${pct}%"></i></div>` : ''}</div>
        <button class="btn primary sm" data-now ${st.running ? 'disabled' : ''}>${icon(st.running ? 'loader' : 'download', st.running ? 'sm spin' : 'sm')}${st.running ? `${pct}%` : '立即下载'}</button></div>
      <p class="muted" style="font-size: var(--t-xs);margin:10px 0 0">已经下载过的文件不会重复下载；在网页里改了名字、分区或皮肤，本地文件会自动移动到新位置。删除素材时本地文件会保留。</p>`;
    $('[data-choose]', el).onclick = async () => draw(await D.syncChoose());
    $('[data-open]', el)?.addEventListener('click', () => D.syncOpen());
    $$('[data-auto]', el).forEach((b) => (b.onclick = async () => {
      const st2 = await D.syncConfig({ autoSync: b.dataset.auto === 'on' });
      S.sync = st2;
      draw(st2);
      if (st2.autoSync) D.syncNow();
      toast(st2.autoSync ? '已开启自动下载，正在下载…' : '已关闭自动下载');
    }));
    $('[data-now]', el).onclick = (e) => {
      e.currentTarget.disabled = true;
      e.currentTarget.innerHTML = `${icon('loader', 'sm spin')}准备中…`;
      D.syncNow();
    };
  };
  const onSync = (e) => draw(e.detail);
  window.addEventListener('cv:sync', onSync);
  draw(await D.syncState());
}

function renderAccount(el) {
  el.innerHTML = `<div class="setting-row"><div class="t"><b>${esc(S.me.username)}</b><small>在任意设备打开本站并登录即可同步素材库</small></div>
      <button class="btn sm" data-logout>${icon('logout', 'sm')}退出登录</button></div>
    ${window.cvDesktop ? `<div class="setting-row"><div class="t"><b>服务器地址</b><small>${esc(location.origin)}</small></div><button class="btn sm" data-server>${icon('server', 'sm')}更换</button></div>` : ''}
    <div style="margin-top:14px;max-width:360px">
      <div class="field"><label>原密码</label><input class="input" type="password" data-o autocomplete="current-password"></div>
      <div class="field"><label>新密码</label><input class="input" type="password" data-p autocomplete="new-password"></div>
      <button class="btn" data-pw>修改密码</button></div>`;
  $('[data-server]', el)?.addEventListener('click', () => window.cvDesktop.changeServer());
  $('[data-logout]', el).onclick = async () => {
    await api('/auth/logout', { method: 'POST' });
    location.reload();
  };
  $('[data-pw]', el).onclick = async () => {
    try {
      await api('/me/password', { method: 'POST', body: { oldPassword: $('[data-o]', el).value, newPassword: $('[data-p]', el).value } });
      toast('密码已修改');
      $('[data-o]', el).value = $('[data-p]', el).value = '';
    } catch (e) {
      toast(e.message, 'err');
    }
  };
}

/* ================= 百度网盘导入 ================= */
export function baiduImport(startDir = '/') {
  const picked = new Map();
  let items = [];
  const body = h(`<div><div class="bd-crumbs"></div><div class="bd-list"></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px">
      <div class="field"><label>关联角色</label><select class="select" data-ch><option value="">不关联</option>${S.lib.characters.map((c) => `<option value="${c.id}" ${S.view.type === 'character' && S.view.id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label>分类</label><select class="select" data-ca><option value="">不分类</option>${S.lib.categories.map((c) => `<option value="${c.id}" ${S.view.type === 'category' && S.view.id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div></div>`);
  const m = modal({ title: '从百度网盘导入', body, wide: true, footer: `<span class="muted left" data-cnt style="align-self:center;font-size: var(--t-sm)"></span><button class="btn" data-all>全选本页文件</button><button class="btn primary" data-go>导入</button>` });
  const cnt = () => ($('[data-cnt]', m.el).textContent = picked.size ? `已选 ${picked.size} 个文件` : '');
  const go = async (dir) => {
    $('.bd-list', body).innerHTML = `<div class="muted" style="padding:40px;text-align:center">${icon('loader', 'spin')} 正在读取…</div>`;
    const parts = dir.split('/').filter(Boolean);
    $('.bd-crumbs', body).innerHTML = `<button data-d="/">${icon('cloud', 'sm')} 网盘</button>` + parts.map((p, i) => `${icon('right', 'sm')}<button data-d="/${parts.slice(0, i + 1).map(esc).join('/')}">${esc(p)}</button>`).join('');
    $$('[data-d]', body).forEach((b) => (b.onclick = () => go(b.dataset.d)));
    try {
      items = (await api('/baidu/list?dir=' + encodeURIComponent(dir))).items;
    } catch (e) {
      $('.bd-list', body).innerHTML = `<div class="muted" style="padding:40px;text-align:center">${esc(e.message)}</div>`;
      return;
    }
    items.sort((a, b) => b.isdir - a.isdir);
    $('.bd-list', body).innerHTML = items.length
      ? items.map((f, i) => `<label class="bd-item" data-i="${i}">
          ${f.isdir ? '' : `<input type="checkbox" ${picked.has(f.fsid) ? 'checked' : ''}>`}
          <span class="th" style="${f.thumb ? `background-image:url(${esc(f.thumb)})` : ''}">${f.thumb ? '' : icon(f.isdir ? 'folder' : f.category === 2 ? 'music' : f.category === 3 ? 'image' : 'file', 'sm')}</span>
          <span class="nm">${esc(f.name)}</span><span class="sz">${f.isdir ? '' : fmtSize(f.size)}</span>${f.isdir ? icon('right', 'sm') : ''}</label>`).join('')
      : '<div class="muted" style="padding:40px;text-align:center">空文件夹</div>';
    $$('.bd-item', body).forEach((row) => {
      const f = items[row.dataset.i];
      if (f.isdir) row.onclick = (e) => (e.preventDefault(), go(f.path));
      else
        $('input', row).onchange = (e) => {
          e.target.checked ? picked.set(f.fsid, f) : picked.delete(f.fsid);
          cnt();
        };
    });
  };
  $('[data-all]', m.el).onclick = () => {
    items.filter((f) => !f.isdir).forEach((f) => picked.set(f.fsid, f));
    $$('.bd-item input', body).forEach((i) => (i.checked = true));
    cnt();
  };
  $('[data-go]', m.el).onclick = async (e) => {
    if (!picked.size) return toast('请先勾选要导入的文件', 'err');
    e.target.disabled = true;
    e.target.innerHTML = `${icon('loader', 'sm spin')}导入中…`;
    try {
      const ch = $('[data-ch]', body).value;
      const r = await api('/baidu/import', { method: 'POST', body: { items: [...picked.values()], characterIds: ch ? [Number(ch)] : [], categoryId: $('[data-ca]', body).value || null, ...(S.view.type === 'font' && !ch ? { section: 'font' } : S.view.type === 'bgm' && !ch ? { section: 'bgm', bgmId: Number(S.view.id) || null } : {}) } });
      m.close();
      toast(`导入 ${r.created} 项${r.skipped ? `，跳过 ${r.skipped} 项已存在` : ''}`);
      await loadLibrary();
      loadItems();
    } catch (err) {
      toast(err.message, 'err');
      e.target.disabled = false;
      e.target.textContent = '导入';
    }
  };
  go(startDir);
}

/* ================= 大图浏览 ================= */
export function lightbox(list, index) {
  if (!list.length) return;
  let i = Math.max(0, index);
  const el = h(`<div class="lightbox"><div class="lb-top"><b></b>
      <a class="icon-btn" data-dl title="下载">${icon('download')}</a>
      <button class="icon-btn" data-close title="关闭 (Esc)">${icon('x')}</button></div>
    <div class="lb-stage"></div><div class="lb-count"></div></div>`);
  const stage = $('.lb-stage', el);
  const show = () => {
    const a = list[i];
    $('b', el).textContent = a.name;
    $('[data-dl]', el).href = fileUrl(a, true);
    $('.lb-count', el).textContent = list.length > 1 ? `${i + 1} / ${list.length}${a.width ? ` · ${a.width}×${a.height}` : ''}` : a.width ? `${a.width}×${a.height}` : '';
    if (a.kind === 'video') stage.innerHTML = `<video src="${fileUrl(a)}" controls autoplay style="max-width:94vw;max-height:100%"></video>`;
    else {
      // 先显示缩略图，原图加载后替换
      stage.innerHTML = `<img src="${a.hasThumb ? thumbUrl(a) : fileUrl(a)}" alt="">`;
      const img = $('img', stage);
      // 直接按原图尺寸占位，缩略图换成原图时大小不会跳
      if (a.width && a.height && stage.clientHeight) img.style.width = Math.min(innerWidth * 0.94, a.width, (stage.clientHeight * a.width) / a.height) + 'px';
      const full = new Image();
      full.onload = () => img.isConnected && list[i] === a && (img.src = full.src);
      full.src = fileUrl(a);
      img.onclick = () => img.classList.toggle('zoom');
    }
    if (list.length > 1) {
      stage.insertAdjacentHTML('beforeend', `<button class="lb-nav prev">${icon('left')}</button><button class="lb-nav next">${icon('right')}</button>`);
      $('.prev', stage).onclick = () => nav(-1);
      $('.next', stage).onclick = () => nav(1);
    }
  };
  const nav = (d) => {
    i = (i + d + list.length) % list.length;
    show();
  };
  /** 图片从它在网格里的位置放大出来，关闭时缩回去 */
  const fly = (open) => {
    const img = $('img', stage);
    const src = document.querySelector(`#grid .card[data-id="${list[i].id}"] .media img`);
    if (!img || !src || reduced() || img.classList.contains('zoom')) return false;
    const a = src.getBoundingClientRect(), b = img.getBoundingClientRect();
    if (!a.width || !b.width || a.bottom < 0 || a.top > innerHeight) return false;
    const at = { transform: `translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${a.width / b.width})` };
    img.animate(open ? [at, { transform: 'none' }] : [{ transform: 'none' }, at], { duration: open ? 380 : 220, easing: open ? spring('glide') : 'cubic-bezier(.4,0,.2,1)', fill: open ? 'none' : 'forwards' });
    return true;
  };
  const close = () => {
    if (el.classList.contains('leaving')) return;
    $$('video', stage).forEach((v) => v.pause());
    leave(el, fly(false) ? 220 : 140);
    document.removeEventListener('keydown', key);
  };
  const key = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === ' ') (e.preventDefault(), close());
    if (e.key === 'ArrowLeft') nav(-1);
    if (e.key === 'ArrowRight') nav(1);
  };
  document.addEventListener('keydown', key);
  $('[data-close]', el).onclick = close;
  stage.addEventListener('click', (e) => e.target === stage && close());
  document.body.append(el);
  show();
  fly(true);
}
