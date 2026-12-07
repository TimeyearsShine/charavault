// 百度网盘开放平台（xpan）驱动
// 文档：https://pan.baidu.com/union/doc/
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { config } from './config.js';
import { db, now, getSetting, setSetting } from './db.js';

const OAUTH = 'https://openapi.baidu.com/oauth/2.0';
const PAN = 'https://pan.baidu.com';
const PCS = 'https://d.pcs.baidu.com';
const CHUNK = 4 * 1024 * 1024; // 普通用户分片上限 4MB
const UA = 'pan.baidu.com';

export const redirectUri = () => `${(config.publicUrl || `http://localhost:${config.port}`).replace(/\/$/, '')}/api/baidu/callback`;
/** 开放平台参数：网页中保存的优先，其次是 config.json */
export function appCfg() {
  const saved = getSetting('baidu', {}) || {};
  const pick = (k) => (saved[k] || config.baidu[k] || '').trim();
  return { appKey: pick('appKey'), secretKey: pick('secretKey'), appName: pick('appName') || 'CharaVault' };
}
export const enabled = () => {
  const c = appCfg();
  return Boolean(c.appKey && c.secretKey && !/百度/.test(c.appKey));
};
export function saveAppCfg({ appKey, secretKey, appName }) {
  const cur = getSetting('baidu', {}) || {};
  const next = {
    appKey: appKey !== undefined ? String(appKey).trim() : cur.appKey || '',
    // 密钥留空表示不修改
    secretKey: secretKey ? String(secretKey).trim() : cur.secretKey || '',
    appName: appName !== undefined ? String(appName).trim().replace(/[\\/]/g, '') : cur.appName || '',
  };
  setSetting('baidu', next);
}
export const remoteRoot = () => `/apps/${appCfg().appName}`;

const getTok = db.prepare('SELECT * FROM baidu_tokens WHERE user_id = ?');
const saveTok = db.prepare(`INSERT INTO baidu_tokens (user_id, access_token, refresh_token, expires_at, baidu_name, avatar)
  VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET access_token=excluded.access_token,
  refresh_token=excluded.refresh_token, expires_at=excluded.expires_at,
  baidu_name=COALESCE(excluded.baidu_name, baidu_name), avatar=COALESCE(excluded.avatar, avatar)`);
const delTok = db.prepare('DELETE FROM baidu_tokens WHERE user_id = ?');

export class BaiduError extends Error {}

async function getJson(url, init) {
  const r = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...(init?.headers || {}) } });
  const text = await r.text();
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new BaiduError(`百度接口返回异常：${text.slice(0, 200)}`);
  }
  if (j.error) throw new BaiduError(`百度授权错误：${j.error_description || j.error}`);
  if (typeof j.errno === 'number' && j.errno !== 0) throw new BaiduError(`百度网盘错误 errno=${j.errno}${j.errmsg ? ' ' + j.errmsg : ''}`);
  return j;
}

export function authorizeUrl(state) {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: appCfg().appKey,
    redirect_uri: redirectUri(),
    scope: 'basic,netdisk',
    display: 'popup',
    state,
  });
  return `${OAUTH}/authorize?${q}`;
}

export async function exchangeCode(userId, code) {
  const q = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: appCfg().appKey,
    client_secret: appCfg().secretKey,
    redirect_uri: redirectUri(),
  });
  const t = await getJson(`${OAUTH}/token?${q}`);
  let name = null, avatar = null;
  try {
    const u = await getJson(`${PAN}/rest/2.0/xpan/nas?method=uinfo&access_token=${t.access_token}`);
    name = u.baidu_name || u.netdisk_name;
    avatar = u.avatar_url;
  } catch {}
  saveTok.run(userId, t.access_token, t.refresh_token, now() + t.expires_in * 1000, name, avatar);
}

export function unbind(userId) {
  delTok.run(userId);
}

export function isBound(userId) {
  return Boolean(getTok.get(userId));
}

/** 取得有效 access_token，临近过期自动刷新 */
async function token(userId) {
  const t = getTok.get(userId);
  if (!t) throw new BaiduError('尚未绑定百度网盘');
  if (t.expires_at - now() > 24 * 3600 * 1000) return t.access_token;
  const q = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: t.refresh_token,
    client_id: appCfg().appKey,
    client_secret: appCfg().secretKey,
  });
  const n = await getJson(`${OAUTH}/token?${q}`);
  saveTok.run(userId, n.access_token, n.refresh_token, now() + n.expires_in * 1000, null, null);
  return n.access_token;
}

export async function status(userId) {
  const t = getTok.get(userId);
  if (!t) return { bound: false };
  const out = { bound: true, name: t.baidu_name, avatar: t.avatar, root: remoteRoot() };
  try {
    const q = await getJson(`${PAN}/api/quota?checkfree=1&checkexpire=1&access_token=${await token(userId)}`);
    Object.assign(out, { total: q.total, used: q.used });
  } catch (e) {
    out.error = e.message;
  }
  return out;
}

/** 列出网盘目录（用于从网盘导入） */
export async function list(userId, dir = '/') {
  const q = new URLSearchParams({ method: 'list', dir, web: '1', order: 'name', limit: '1000', access_token: await token(userId) });
  const j = await getJson(`${PAN}/rest/2.0/xpan/file?${q}`);
  return (j.list || []).map((f) => ({
    fsid: String(f.fs_id),
    path: f.path,
    name: f.server_filename,
    isdir: f.isdir === 1,
    size: f.size,
    category: f.category, // 1 视频 2 音频 3 图片 4 文档 ...
    thumb: f.thumbs?.url3 || f.thumbs?.url2 || f.thumbs?.url1 || null,
    mtime: f.server_mtime * 1000,
  }));
}

async function md5Chunks(file, size) {
  const list = [];
  const fd = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK);
    for (let pos = 0; pos < size || (size === 0 && list.length === 0); pos += CHUNK) {
      const { bytesRead } = await fd.read(buf, 0, CHUNK, pos);
      list.push(crypto.createHash('md5').update(buf.subarray(0, bytesRead)).digest('hex'));
      if (size === 0) break;
    }
  } finally {
    await fd.close();
  }
  return list;
}

/** 上传本地文件到网盘：预创建 → 分片上传 → 合并创建。返回 { fsid, path } */
export async function upload(userId, localFile, remotePath) {
  const access = await token(userId);
  const size = (await fs.promises.stat(localFile)).size;
  const blocks = await md5Chunks(localFile, size);
  const base = { path: remotePath, size: String(size), isdir: '0', rtype: '3', block_list: JSON.stringify(blocks) };

  const pre = await getJson(`${PAN}/rest/2.0/xpan/file?method=precreate&access_token=${access}`, {
    method: 'POST',
    body: new URLSearchParams({ ...base, autoinit: '1' }),
  });

  if (pre.return_type !== 2) {
    const need = pre.block_list?.length ? pre.block_list : blocks.map((_, i) => i);
    const fd = await fs.promises.open(localFile, 'r');
    try {
      for (const seq of need) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - seq * CHUNK));
        await fd.read(buf, 0, buf.length, seq * CHUNK);
        const form = new FormData();
        form.append('file', new Blob([buf]), 'blob');
        const q = new URLSearchParams({ method: 'upload', type: 'tmpfile', path: remotePath, uploadid: pre.uploadid, partseq: String(seq), access_token: access });
        await getJson(`${PCS}/rest/2.0/pcs/superfile2?${q}`, { method: 'POST', body: form });
      }
    } finally {
      await fd.close();
    }
  }

  const done = await getJson(`${PAN}/rest/2.0/xpan/file?method=create&access_token=${access}`, {
    method: 'POST',
    body: new URLSearchParams({ ...base, uploadid: pre.uploadid || '' }),
  });
  return { fsid: String(done.fs_id ?? pre.info?.fs_id), path: done.path || remotePath };
}

const dlinkCache = new Map(); // fsid -> { url, at }

async function dlink(userId, fsid) {
  const c = dlinkCache.get(fsid);
  if (c && now() - c.at < 3600 * 1000) return c.url;
  const access = await token(userId);
  const j = await getJson(`${PAN}/rest/2.0/xpan/multimedia?method=filemetas&dlink=1&fsids=${encodeURIComponent(`[${fsid}]`)}&access_token=${access}`);
  const link = j.list?.[0]?.dlink;
  if (!link) throw new BaiduError('网盘文件不存在或已被删除');
  const url = `${link}&access_token=${access}`;
  dlinkCache.set(fsid, { url, at: now() });
  return url;
}

/** 以流的形式从网盘取文件（支持 Range） */
export async function fetchStream(userId, fsid, range) {
  const headers = { 'User-Agent': UA };
  if (range) headers.Range = range;
  let r = await fetch(await dlink(userId, fsid), { headers, redirect: 'follow' });
  if (r.status === 403 || r.status === 404) {
    dlinkCache.delete(fsid);
    r = await fetch(await dlink(userId, fsid), { headers, redirect: 'follow' });
  }
  if (!r.ok && r.status !== 206) throw new BaiduError(`网盘下载失败 HTTP ${r.status}`);
  return r;
}

export async function pipeTo(userId, fsid, req, res, { mime, filename, download }) {
  const r = await fetchStream(userId, fsid, req.headers.range);
  res.status(r.status);
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = r.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  res.setHeader('Content-Type', mime || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  if (download) res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  Readable.fromWeb(r.body).pipe(res);
}

export async function downloadToFile(userId, fsid, dest) {
  const r = await fetchStream(userId, fsid);
  await fs.promises.writeFile(dest, Readable.fromWeb(r.body));
}

export async function fetchThumb(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) return null;
  return Buffer.from(await r.arrayBuffer());
}

export async function remove(userId, paths) {
  if (!paths.length) return;
  const access = await token(userId);
  await getJson(`${PAN}/rest/2.0/xpan/file?method=filemanager&opera=delete&access_token=${access}`, {
    method: 'POST',
    body: new URLSearchParams({ async: '0', filelist: JSON.stringify(paths) }),
  });
}
