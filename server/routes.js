import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { config } from './config.js';
import { db, now, tx, DEFAULT_CATEGORIES, isAdmin, ALL_SECTIONS } from './db.js';
import { requireAuth, hashPassword, verifyPassword, issueToken, setAuthCookie, clearAuthCookie, signPayload, verifyPayload } from './auth.js';
import * as baidu from './baidu.js';
import { listAssets, getAsset, getRaw, thumbPath, localAbs } from './assets.js';
import * as store from './store.js';

export const api = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

/* ---------------- 实时同步（SSE） ---------------- */
const streams = new Map(); // userId -> Set<res>
function broadcast(userId, type, data = {}) {
  for (const res of streams.get(userId) || []) res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
}

/* ---------------- 账号 ---------------- */
function seedUser(userId) {
  const ins = db.prepare('INSERT INTO categories (user_id, name, icon, sort, created_at) VALUES (?, ?, ?, ?, ?)');
  DEFAULT_CATEGORIES.forEach(([name, icon], i) => ins.run(userId, name, icon, i, now()));
}

api.get('/config', (req, res) => {
  const userCount = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  res.json({ allowRegister: config.allowRegister || userCount === 0, baiduEnabled: baidu.enabled(), maxUploadMB: config.maxUploadMB });
});

api.post('/auth/register', (req, res) => {
  const { username, password } = req.body || {};
  const userCount = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  if (!config.allowRegister && userCount > 0) return bad(res, '管理员已关闭注册', 403);
  if (!/^[\w一-龥-]{2,24}$/.test(username || '')) return bad(res, '用户名需 2-24 位（中英文、数字、下划线）');
  if (!password || password.length < 6) return bad(res, '密码至少 6 位');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return bad(res, '用户名已存在');
  const id = tx(() => {
    const id = Number(db.prepare('INSERT INTO users (username, pass_hash, created_at) VALUES (?, ?, ?)').run(username, hashPassword(password), now()).lastInsertRowid);
    seedUser(id);
    return id;
  });
  setAuthCookie(req, res, issueToken(id));
  res.json({ ok: true });
});

api.post('/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username || '');
  if (!u || !verifyPassword(password || '', u.pass_hash)) return bad(res, '用户名或密码错误', 401);
  setAuthCookie(req, res, issueToken(u.id));
  res.json({ ok: true });
});

api.post('/auth/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

/* ---------------- 百度授权回调（无需 Cookie，state 已签名） ---------------- */
api.get(
  '/baidu/callback',
  h(async (req, res) => {
    const st = verifyPayload(req.query.state);
    if (!st?.bind) return res.redirect('/?baidu=error&msg=' + encodeURIComponent('授权状态无效或已过期'));
    if (!req.query.code) return res.redirect('/?baidu=error&msg=' + encodeURIComponent('已取消授权'));
    try {
      await baidu.exchangeCode(st.bind, req.query.code);
      broadcast(st.bind, 'baidu');
      res.redirect('/?baidu=ok');
    } catch (e) {
      res.redirect('/?baidu=error&msg=' + encodeURIComponent(e.message));
    }
  }),
);

/* 以下接口均需登录 */
api.use(requireAuth);

api.get('/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const set = streams.get(req.user.id) || new Set();
  set.add(res);
  streams.set(req.user.id, set);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    set.delete(res);
  });
});

api.get('/me', (req, res) => res.json({ id: req.user.id, username: req.user.username, settings: req.user.settings, baiduBound: baidu.isBound(req.user.id) }));

api.patch('/me/settings', (req, res) => {
  const s = { ...req.user.settings, ...(req.body || {}) };
  db.prepare('UPDATE users SET settings = ? WHERE id = ?').run(JSON.stringify(s), req.user.id);
  res.json(s);
});

api.post('/me/password', (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const u = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(oldPassword || '', u.pass_hash)) return bad(res, '原密码错误');
  if (!newPassword || newPassword.length < 6) return bad(res, '新密码至少 6 位');
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.user.id);
  res.json({ ok: true });
});

/* ---------------- 侧边栏数据 ---------------- */
api.get('/library', (req, res) => {
  const uid = req.user.id;
  const characters = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM asset_characters ac JOIN assets a ON a.id = ac.asset_id
        WHERE ac.character_id = c.id AND a.deleted_at IS NULL) AS count
       FROM characters c WHERE c.user_id = ? ORDER BY c.sort, c.id`,
    )
    .all(uid)
    .map((c) => ({
      id: c.id, name: c.name, color: c.color, description: c.description, coverAssetId: c.cover_asset_id, coverV: c.cover_v || null,
      count: c.count, updatedAt: c.updated_at, ipId: c.ip_id || null, kind: c.kind || 'character',
    }));
  const ips = db
    .prepare(
      `SELECT i.*, (SELECT COUNT(*) FROM assets a WHERE a.ip_id = i.id AND a.deleted_at IS NULL) AS own
       FROM ips i WHERE i.user_id = ? ORDER BY i.sort, i.id`,
    )
    .all(uid)
    .map((i) => ({ id: i.id, name: i.name, color: i.color, description: i.description, coverAssetId: i.cover_asset_id, coverV: i.cover_v || null, ownCount: i.own, updatedAt: i.updated_at }));
  const categories = db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM assets a WHERE a.category_id = c.id AND a.deleted_at IS NULL) AS count
       FROM categories c WHERE c.user_id = ? ORDER BY c.sort, c.id`,
    )
    .all(uid)
    .map((c) => ({ id: c.id, name: c.name, icon: c.icon, count: c.count }));
  const tags = db
    .prepare(
      `SELECT t.name, COUNT(a.id) AS count FROM tags t JOIN asset_tags at ON at.tag_id = t.id
       JOIN assets a ON a.id = at.asset_id AND a.deleted_at IS NULL WHERE t.user_id = ? GROUP BY t.id ORDER BY count DESC, t.name`,
    )
    .all(uid);
  const stats = db
    .prepare(
      `SELECT COUNT(*) total, COALESCE(SUM(size),0) bytes,
        SUM(favorite) favorites,
        SUM(CASE WHEN storage='local' THEN 1 ELSE 0 END) local,
        SUM(CASE WHEN storage='baidu' THEN 1 ELSE 0 END) baidu,
        COALESCE(SUM(CASE WHEN storage='local' THEN size ELSE 0 END),0) localBytes,
        COALESCE(SUM(CASE WHEN storage='baidu' THEN size ELSE 0 END),0) baiduBytes,
        SUM(CASE WHEN category_id IS NULL AND section IS NOT 'bgm' AND kind <> 'font' THEN 1 ELSE 0 END) uncategorized,
        SUM(CASE WHEN section = 'bgm' THEN 1 ELSE 0 END) bgm,
        SUM(CASE WHEN section = 'bgm' AND bgm_id IS NULL THEN 1 ELSE 0 END) bgmNone,
        SUM(CASE WHEN kind='image' THEN 1 ELSE 0 END) image,
        SUM(CASE WHEN kind='audio' THEN 1 ELSE 0 END) audio,
        SUM(CASE WHEN kind='video' THEN 1 ELSE 0 END) video,
        SUM(CASE WHEN kind='font' THEN 1 ELSE 0 END) font,
        SUM(CASE WHEN kind='other' THEN 1 ELSE 0 END) other
       FROM assets WHERE user_id = ? AND deleted_at IS NULL`,
    )
    .get(uid);
  stats.trash = db.prepare('SELECT COUNT(*) n FROM assets WHERE user_id = ? AND deleted_at IS NOT NULL').get(uid).n;
  stats.noCharacter = db
    .prepare("SELECT COUNT(*) n FROM assets a WHERE user_id = ? AND deleted_at IS NULL AND section IS NOT 'bgm' AND kind <> 'font' AND NOT EXISTS (SELECT 1 FROM asset_characters ac WHERE ac.asset_id = a.id)")
    .get(uid).n;
  for (const k in stats) stats[k] = Number(stats[k] || 0);
  const skins = db
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM assets a WHERE a.skin_id = s.id AND a.deleted_at IS NULL) AS count
       FROM skins s WHERE s.user_id = ? ORDER BY s.sort, s.id`,
    )
    .all(uid)
    .map((s) => ({ id: s.id, characterId: s.character_id, name: s.name, count: s.count, coverV: s.cover_v || null }));
  const bgmCats = db
    .prepare(
      `SELECT b.id, b.name, (SELECT COUNT(*) FROM assets a WHERE a.bgm_id = b.id AND a.section = 'bgm' AND a.deleted_at IS NULL) AS count
       FROM bgm_cats b WHERE b.user_id = ? ORDER BY b.sort, b.id`,
    )
    .all(uid);
  res.json({ ips, characters, skins, bgmCats, categories, tags, stats });
});

/* ---------------- 作品 IP ---------------- */
api.post('/ips', (req, res) => {
  const { name, color, description } = req.body || {};
  if (!name?.trim()) return bad(res, '请输入作品名称');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM ips WHERE user_id = ?').get(req.user.id).s;
  const id = Number(
    db.prepare('INSERT INTO ips (user_id, name, color, description, sort, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.id, name.trim().slice(0, 40), color || '#8b6cff', description || '', sort, now(), now()).lastInsertRowid,
  );
  broadcast(req.user.id, 'library');
  res.json({ id });
});

api.patch('/ips/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM ips WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!c) return bad(res, '作品不存在', 404);
  const b = req.body || {};
  db.prepare('UPDATE ips SET name = ?, color = ?, description = ?, cover_asset_id = ?, sort = ?, updated_at = ? WHERE id = ?').run(
    String(b.name ?? c.name).trim().slice(0, 40) || c.name,
    b.color ?? c.color,
    b.description ?? c.description,
    b.coverAssetId !== undefined ? b.coverAssetId : c.cover_asset_id,
    b.sort ?? c.sort,
    now(),
    c.id,
  );
  broadcast(req.user.id, 'library');
  res.json({ ok: true });
});

api.delete('/ips/:id', (req, res) => {
  const uid = req.user.id;
  const ip = db.prepare('SELECT id FROM ips WHERE id = ? AND user_id = ?').get(req.params.id, uid);
  if (!ip) return bad(res, '作品不存在', 404);
  tx(() => {
    db.prepare('UPDATE characters SET ip_id = NULL WHERE ip_id = ? AND user_id = ?').run(ip.id, uid);
    db.prepare('UPDATE assets SET ip_id = NULL WHERE ip_id = ? AND user_id = ?').run(ip.id, uid);
    db.prepare('DELETE FROM ips WHERE id = ?').run(ip.id);
  });
  broadcast(uid, 'library');
  broadcast(uid, 'assets');
  res.json({ ok: true });
});

/* ---------------- BGM 分类 ---------------- */
api.post('/bgm-cats', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  if (!name) return bad(res, '请输入分类名');
  const uid = req.user.id;
  // 同名直接复用，方便按文件夹批量导入
  const same = db.prepare('SELECT id FROM bgm_cats WHERE user_id = ? AND name = ?').get(uid, name);
  if (same) return res.json({ id: same.id, existed: true });
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM bgm_cats WHERE user_id = ?').get(uid).s;
  const id = Number(db.prepare('INSERT INTO bgm_cats (user_id, name, sort, created_at) VALUES (?, ?, ?, ?)').run(uid, name, sort, now()).lastInsertRowid);
  broadcast(uid, 'library');
  res.json({ id });
});

api.patch('/bgm-cats/:id', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  if (!name) return bad(res, '请输入分类名');
  const r = db.prepare('UPDATE bgm_cats SET name = ? WHERE id = ? AND user_id = ?').run(name, Number(req.params.id), req.user.id);
  if (!r.changes) return bad(res, '分类不存在', 404);
  broadcast(req.user.id, 'library');
  res.json({ ok: true });
});

/** 删除分类：里面的 BGM 变为未分类，不会被删除 */
api.delete('/bgm-cats/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM bgm_cats WHERE id = ? AND user_id = ?').get(id, req.user.id)) return bad(res, '分类不存在', 404);
  tx(() => {
    db.prepare('UPDATE assets SET bgm_id = NULL WHERE bgm_id = ?').run(id);
    db.prepare('DELETE FROM bgm_cats WHERE id = ?').run(id);
  });
  broadcast(req.user.id, 'library');
  broadcast(req.user.id, 'assets');
  res.json({ ok: true });
});

/* ---------------- 封面（角色 / 精灵 / 作品 / 皮肤） ---------------- */
const COVER_TABLE = { char: 'characters', ip: 'ips', skin: 'skins' };
const coverPath = (type, id) => path.join(config.coversDir, `${type}_${Number(id)}.webp`);
const coverUpload = multer({ dest: config.tmpDir, limits: { fileSize: 8 * 1024 * 1024, files: 1 } });
function coverOwner(req, res) {
  const table = COVER_TABLE[req.params.type];
  if (!table) return bad(res, '类型无效'), null;
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND user_id = ?`).get(Number(req.params.id), req.user.id);
  if (!row) return bad(res, '不存在', 404), null;
  return table;
}

api.get('/covers/:type/:id', (req, res) => {
  const table = coverOwner(req, res);
  if (!table) return;
  const p = coverPath(req.params.type, req.params.id);
  if (!fs.existsSync(p)) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.type('image/webp').sendFile(p);
});

/** 上传封面：前端已裁成正方形 webp */
api.post('/covers/:type/:id', coverUpload.single('file'), h(async (req, res) => {
  const table = coverOwner(req, res);
  if (!table) return req.file && fs.promises.unlink(req.file.path).catch(() => {});
  if (!req.file) return bad(res, '没有收到图片');
  await fs.promises.copyFile(req.file.path, coverPath(req.params.type, req.params.id));
  await fs.promises.unlink(req.file.path).catch(() => {});
  const v = now();
  db.prepare(`UPDATE ${table} SET cover_v = ? WHERE id = ?`).run(v, Number(req.params.id));
  broadcast(req.user.id, 'library');
  res.json({ ok: true, coverV: v });
}));

/** 移除封面（同时清除旧的「素材作封面」设置） */
api.delete('/covers/:type/:id', async (req, res) => {
  const table = coverOwner(req, res);
  if (!table) return;
  await fs.promises.unlink(coverPath(req.params.type, req.params.id)).catch(() => {});
  db.prepare(`UPDATE ${table} SET cover_v = NULL${table === 'skins' ? '' : ', cover_asset_id = NULL'} WHERE id = ?`).run(Number(req.params.id));
  broadcast(req.user.id, 'library');
  res.json({ ok: true });
});

/* ---------------- 皮肤（角色下的分支） ---------------- */
api.post('/skins', (req, res) => {
  const { characterId, name } = req.body || {};
  const ch = db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?').get(Number(characterId), req.user.id);
  if (!ch) return bad(res, '角色不存在', 404);
  const n = String(name || '').trim().slice(0, 40);
  if (!n) return bad(res, '请输入皮肤名称');
  if (n === '原皮') return bad(res, '「原皮」是默认分支，换个名字吧');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM skins WHERE character_id = ?').get(ch.id).s;
  const id = Number(db.prepare('INSERT INTO skins (user_id, character_id, name, sort, created_at) VALUES (?, ?, ?, ?, ?)').run(req.user.id, ch.id, n, sort, now()).lastInsertRowid);
  broadcast(req.user.id, 'library');
  res.json({ id });
});

api.patch('/skins/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM skins WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!s) return bad(res, '皮肤不存在', 404);
  const n = String(req.body?.name ?? s.name).trim().slice(0, 40) || s.name;
  if (n === '原皮') return bad(res, '「原皮」是默认分支，换个名字吧');
  db.prepare('UPDATE skins SET name = ?, sort = ? WHERE id = ?').run(n, req.body?.sort ?? s.sort, s.id);
  broadcast(req.user.id, 'library');
  res.json({ ok: true });
});

/** 删除皮肤：其中的素材回到原皮，不会被删除 */
api.delete('/skins/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM skins WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!s) return bad(res, '皮肤不存在', 404);
  tx(() => {
    db.prepare('UPDATE assets SET skin_id = NULL WHERE skin_id = ?').run(s.id);
    db.prepare('DELETE FROM skins WHERE id = ?').run(s.id);
  });
  broadcast(req.user.id, 'library');
  broadcast(req.user.id, 'assets');
  res.json({ ok: true });
});

/* ---------------- 角色 / 精灵 / 场景 ---------------- */
const KINDS = ['character', 'sprite', 'scene'];
api.post('/characters', (req, res) => {
  const { name, color, description, ipId, kind } = req.body || {};
  if (!name?.trim()) return bad(res, '请输入名称');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM characters WHERE user_id = ?').get(req.user.id).s;
  const id = Number(
    db.prepare('INSERT INTO characters (user_id, name, color, description, sort, ip_id, kind, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.id, name.trim().slice(0, 40), color || '#7c5cff', description || '', sort, store.validIp(req.user.id, ipId),
        KINDS.includes(kind) ? kind : 'character', now(), now()).lastInsertRowid,
  );
  broadcast(req.user.id, 'library');
  res.json({ id });
});

api.patch('/characters/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!c) return bad(res, '角色不存在', 404);
  const b = req.body || {};
  db.prepare('UPDATE characters SET name = ?, color = ?, description = ?, cover_asset_id = ?, sort = ?, ip_id = ?, kind = ?, updated_at = ? WHERE id = ?').run(
    String(b.name ?? c.name).trim().slice(0, 40) || c.name,
    b.color ?? c.color,
    b.description ?? c.description,
    b.coverAssetId !== undefined ? b.coverAssetId : c.cover_asset_id,
    b.sort ?? c.sort,
    b.ipId !== undefined ? store.validIp(req.user.id, b.ipId) : c.ip_id,
    b.kind !== undefined ? (KINDS.includes(b.kind) ? b.kind : 'character') : c.kind,
    now(),
    c.id,
  );
  broadcast(req.user.id, 'library');
  res.json({ ok: true });
});

api.delete('/characters/:id', (req, res) => {
  db.prepare('DELETE FROM characters WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  broadcast(req.user.id, 'library');
  broadcast(req.user.id, 'assets');
  res.json({ ok: true });
});

/* ---------------- 分类 ---------------- */
api.post('/categories', (req, res) => {
  const { name, icon } = req.body || {};
  if (!name?.trim()) return bad(res, '请输入分类名');
  const sort = db.prepare('SELECT COALESCE(MAX(sort),0)+1 s FROM categories WHERE user_id = ?').get(req.user.id).s;
  const id = Number(
    db.prepare('INSERT INTO categories (user_id, name, icon, sort, created_at) VALUES (?, ?, ?, ?, ?)').run(req.user.id, name.trim().slice(0, 30), icon || 'folder', sort, now())
      .lastInsertRowid,
  );
  broadcast(req.user.id, 'library');
  res.json({ id });
});

api.patch('/categories/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!c) return bad(res, '分类不存在', 404);
  const b = req.body || {};
  db.prepare('UPDATE categories SET name = ?, icon = ?, sort = ? WHERE id = ?').run((b.name ?? c.name).trim().slice(0, 30) || c.name, b.icon ?? c.icon, b.sort ?? c.sort, c.id);
  broadcast(req.user.id, 'library');
  res.json({ ok: true });
});

api.delete('/categories/:id', (req, res) => {
  db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  broadcast(req.user.id, 'library');
  broadcast(req.user.id, 'assets');
  res.json({ ok: true });
});

/* ---------------- 标签 ---------------- */
api.patch('/tags/:name', (req, res) => {
  const to = String(req.body?.name || '').trim().slice(0, 40);
  if (!to) return bad(res, '标签名不能为空');
  const uid = req.user.id;
  tx(() => {
    const from = db.prepare('SELECT id FROM tags WHERE user_id = ? AND name = ?').get(uid, req.params.name);
    if (!from) return;
    const exist = db.prepare('SELECT id FROM tags WHERE user_id = ? AND name = ?').get(uid, to);
    if (exist && exist.id !== from.id) {
      db.prepare('INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) SELECT asset_id, ? FROM asset_tags WHERE tag_id = ?').run(exist.id, from.id);
      db.prepare('DELETE FROM tags WHERE id = ?').run(from.id);
    } else db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(to, from.id);
  });
  broadcast(uid, 'library');
  broadcast(uid, 'assets');
  res.json({ ok: true });
});

api.delete('/tags/:name', (req, res) => {
  db.prepare('DELETE FROM tags WHERE user_id = ? AND name = ?').run(req.user.id, req.params.name);
  broadcast(req.user.id, 'library');
  broadcast(req.user.id, 'assets');
  res.json({ ok: true });
});

/* ---------------- 素材 ---------------- */
const upload = multer({
  dest: config.tmpDir,
  limits: { fileSize: config.maxUploadMB * 1024 * 1024, files: 2 },
});

api.get('/assets', (req, res) => res.json(listAssets(req.user.id, req.query)));

api.post(
  '/assets',
  upload.fields([{ name: 'file', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]),
  h(async (req, res) => {
    const file = req.files?.file?.[0];
    const thumb = req.files?.thumb?.[0];
    if (!file) return bad(res, '没有收到文件');
    // multer 以 latin1 解码文件名，这里还原中文
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    let meta = {};
    try {
      meta = JSON.parse(req.body.meta || '{}');
    } catch {}
    if (meta.storage === 'baidu' && !baidu.isBound(req.user.id)) {
      fs.promises.unlink(file.path).catch(() => {});
      if (thumb) fs.promises.unlink(thumb.path).catch(() => {});
      return bad(res, '尚未绑定百度网盘');
    }
    const asset = await store.createFromUpload(req.user, file, thumb, meta);
    broadcast(req.user.id, 'assets');
    broadcast(req.user.id, 'library');
    res.json(asset);
  }),
);

api.get('/assets/:id', (req, res) => {
  const a = getAsset(req.user.id, Number(req.params.id));
  a ? res.json(a) : bad(res, '素材不存在', 404);
});

api.patch('/assets/:id', (req, res) => {
  const id = Number(req.params.id);
  const a = getRaw(req.user.id, id);
  if (!a) return bad(res, '素材不存在', 404);
  const b = req.body || {};
  tx(() => {
    db.prepare('UPDATE assets SET name = ?, note = ?, rating = ?, favorite = ?, category_id = ?, updated_at = ? WHERE id = ?').run(
      String(b.name ?? a.name).slice(0, 200) || a.name,
      b.note ?? a.note,
      Math.max(0, Math.min(5, Number(b.rating ?? a.rating))),
      b.favorite !== undefined ? (b.favorite ? 1 : 0) : a.favorite,
      b.categoryId !== undefined ? store.validCategory(req.user.id, b.categoryId) : a.category_id,
      now(),
      id,
    );
    if (b.section !== undefined && a.kind !== 'font') db.prepare('UPDATE assets SET section = ? WHERE id = ?').run(store.validSection(b.section), id);
    if (b.ipId !== undefined) db.prepare('UPDATE assets SET ip_id = ? WHERE id = ?').run(store.validIp(req.user.id, b.ipId), id);
    if (b.bgmId !== undefined && a.section === 'bgm') db.prepare('UPDATE assets SET bgm_id = ? WHERE id = ?').run(store.validBgm(req.user.id, b.bgmId), id);
    if (b.skinId !== undefined) db.prepare('UPDATE assets SET skin_id = ? WHERE id = ?').run(store.validSkin(req.user.id, b.skinId), id);
    if (Array.isArray(b.tags)) store.setTags(req.user.id, id, b.tags);
    if (Array.isArray(b.characterIds)) store.setCharacters(req.user.id, id, b.characterIds);
    store.cleanupTags(req.user.id);
  });
  broadcast(req.user.id, 'assets', { ids: [id] });
  broadcast(req.user.id, 'library');
  res.json(getAsset(req.user.id, id));
});

/** 批量操作 */
api.post(
  '/assets/batch',
  h(async (req, res) => {
    const { ids = [], action, value } = req.body || {};
    const uid = req.user.id;
    const own = ids.map(Number).filter((id) => getRaw(uid, id));
    const errors = [];
    if (['trash', 'restore', 'favorite', 'category', 'addCharacter', 'removeCharacter', 'addTag', 'removeTag', 'rating', 'section', 'ip', 'place', 'bgm', 'fontGroup'].includes(action)) {
      tx(() => {
        for (const id of own) {
          // 字体不能放进角色、作品或分类
          if (['category', 'addCharacter', 'section', 'ip', 'place'].includes(action) && getRaw(uid, id).kind === 'font') continue;
          if (action === 'fontGroup') db.prepare("UPDATE assets SET font_group = ?, updated_at = ? WHERE id = ? AND kind = 'font'").run(String(value ?? '').trim().slice(0, 60) || null, now(), id);
          if (action === 'trash') db.prepare('UPDATE assets SET deleted_at = ? WHERE id = ?').run(now(), id);
          if (action === 'restore') db.prepare('UPDATE assets SET deleted_at = NULL WHERE id = ?').run(id);
          if (action === 'favorite') db.prepare('UPDATE assets SET favorite = ?, updated_at = ? WHERE id = ?').run(value ? 1 : 0, now(), id);
          if (action === 'rating') db.prepare('UPDATE assets SET rating = ?, updated_at = ? WHERE id = ?').run(Number(value) || 0, now(), id);
          if (action === 'category') db.prepare('UPDATE assets SET category_id = ?, updated_at = ? WHERE id = ?').run(store.validCategory(uid, value), now(), id);
          if (action === 'addCharacter') store.addCharacters(uid, id, [value]);
          if (action === 'removeCharacter') store.removeCharacter(id, value);
          if (action === 'addTag') store.addTags(uid, id, [value]);
          if (action === 'removeTag') store.removeTag(uid, id, value);
          if (action === 'section') db.prepare('UPDATE assets SET section = ?, updated_at = ? WHERE id = ?').run(store.validSection(value), now(), id);
          // 放进 BGM：只收音频，同时解除和角色 / 作品的关联
          if (action === 'bgm' && getRaw(uid, id).kind === 'audio') {
            db.prepare('DELETE FROM asset_characters WHERE asset_id = ?').run(id);
            db.prepare("UPDATE assets SET section = 'bgm', bgm_id = ?, ip_id = NULL, skin_id = NULL, category_id = NULL, updated_at = ? WHERE id = ?").run(store.validBgm(uid, value), now(), id);
          }
          // 反过来，把 BGM 放进角色 / 作品时，就不再是 BGM
          if (['addCharacter', 'ip', 'place'].includes(action)) db.prepare("UPDATE assets SET section = ?, bgm_id = NULL WHERE id = ? AND section = 'bgm'").run(action === 'ip' ? 'other' : 'voice', id);
          if (action === 'ip') db.prepare('UPDATE assets SET ip_id = ?, updated_at = ? WHERE id = ?').run(store.validIp(uid, value), now(), id);
          // 放进某个文件夹：{ characterId?, ipId?, section? }
          if (action === 'place') {
            if (value?.characterId) store.addCharacters(uid, id, [value.characterId]);
            if (value?.ipId !== undefined) db.prepare('UPDATE assets SET ip_id = ? WHERE id = ?').run(store.validIp(uid, value.ipId), id);
            if (value?.section !== undefined) db.prepare('UPDATE assets SET section = ?, updated_at = ? WHERE id = ?').run(store.validSection(value.section), now(), id);
            if (value?.skinId !== undefined) db.prepare('UPDATE assets SET skin_id = ? WHERE id = ?').run(store.validSkin(uid, value.skinId, value.characterId), id);
          }
        }
        store.cleanupTags(uid);
      });
    } else if (action === 'purge') {
      for (const id of own) await store.purge(req.user, id);
      store.cleanupTags(uid);
    } else if (action === 'move') {
      if (!['local', 'baidu'].includes(value)) return bad(res, '目标存储无效');
      for (const id of own) {
        try {
          await store.moveStorage(req.user, id, value);
        } catch (e) {
          errors.push({ id, error: e.message });
        }
      }
    } else return bad(res, '未知操作');
    broadcast(uid, 'assets', { ids: own });
    broadcast(uid, 'library');
    res.json({ ok: true, count: own.length, errors });
  }),
);

/** 清空回收站 */
api.post(
  '/trash/empty',
  h(async (req, res) => {
    const ids = db.prepare('SELECT id FROM assets WHERE user_id = ? AND deleted_at IS NOT NULL').all(req.user.id).map((r) => r.id);
    for (const id of ids) await store.purge(req.user, id);
    store.cleanupTags(req.user.id);
    broadcast(req.user.id, 'assets');
    broadcast(req.user.id, 'library');
    res.json({ ok: true, count: ids.length });
  }),
);

api.get('/assets/:id/thumb', (req, res) => {
  const a = getRaw(req.user.id, Number(req.params.id));
  if (!a || !a.has_thumb) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=604800');
  res.sendFile(thumbPath(a.id));
});

api.get(
  '/assets/:id/file',
  h(async (req, res) => {
    const a = getRaw(req.user.id, Number(req.params.id));
    if (!a) return res.status(404).end();
    const download = req.query.download === '1';
    if (a.storage === 'local') {
      if (download) res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.name)}`);
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.type(a.mime || 'application/octet-stream').sendFile(localAbs(a.storage_path));
    }
    await baidu.pipeTo(req.user.id, a.baidu_fsid, req, res, { mime: a.mime, filename: a.name, download });
  }),
);

/* ---------------- 桌面端本地同步清单 ---------------- */
/** 列出全部素材及其在本地素材库里的相对路径：作品/角色/皮肤/分区/文件名 */
api.get('/sync/manifest', (req, res) => {
  const uid = req.user.id;
  const clean = (x) => String(x || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80) || '_';
  const ips = new Map(db.prepare('SELECT id, name FROM ips WHERE user_id = ?').all(uid).map((r) => [r.id, r.name]));
  const chars = new Map(db.prepare('SELECT id, name, kind, ip_id FROM characters WHERE user_id = ?').all(uid).map((r) => [r.id, r]));
  const skins = new Map(db.prepare('SELECT id, name FROM skins WHERE user_id = ?').all(uid).map((r) => [r.id, r.name]));
  const rows = db
    .prepare(
      `SELECT a.id, a.name, a.size, a.updated_at, a.section, a.ip_id, a.skin_id, a.bgm_id,
        (SELECT character_id FROM asset_characters WHERE asset_id = a.id ORDER BY rowid LIMIT 1) AS char_id
       FROM assets a WHERE a.user_id = ? AND a.deleted_at IS NULL AND a.status = 'ready' ORDER BY a.id`,
    )
    .all(uid);
  const bgm = new Map(db.prepare('SELECT id, name FROM bgm_cats WHERE user_id = ?').all(uid).map((r) => [r.id, r.name]));
  const used = new Set();
  const items = rows.map((a) => {
    const ch = chars.get(a.char_id);
    let dir;
    if (a.section === 'bgm') dir = ['BGM', clean(bgm.get(a.bgm_id) || '未分类')];
    else if (a.section === 'font') dir = ['字体'];
    else if (ch) {
      const ip = clean(ips.get(ch.ip_id) || '未归属作品');
      if (ch.kind === 'scene') dir = [ip, '场景', clean(ch.name)];
      else if (ch.kind === 'sprite') dir = [ip, '精灵', clean(ch.name)];
      else dir = [ip, clean(ch.name), clean(skins.get(a.skin_id) || '原皮'), clean(ALL_SECTIONS[a.section] || '其他')];
    } else if (a.ip_id) dir = [clean(ips.get(a.ip_id)), '公共素材', clean(ALL_SECTIONS[a.section] || '其他')];
    else dir = ['未整理'];
    let rel = [...dir, clean(a.name)].join('/');
    if (used.has(rel.toLowerCase())) rel = [...dir, `${a.id}_${clean(a.name)}`].join('/');
    used.add(rel.toLowerCase());
    return { id: a.id, size: a.size, updatedAt: a.updated_at, path: rel };
  });
  res.json({ items });
});

/* ---------------- 百度网盘 ---------------- */
api.get(
  '/baidu/status',
  h(async (req, res) => {
    const base = { redirectUri: baidu.redirectUri(), isAdmin: isAdmin(req.user.id), root: baidu.remoteRoot() };
    if (!baidu.enabled()) return res.json({ enabled: false, ...base });
    res.json({ enabled: true, ...base, ...(await baidu.status(req.user.id)) });
  }),
);

/** 百度开放平台参数（仅管理员） */
api.get('/admin/baidu-config', (req, res) => {
  if (!isAdmin(req.user.id)) return bad(res, '只有管理员可以修改', 403);
  const c = baidu.appCfg();
  res.json({
    appKey: c.appKey,
    secretKeySet: Boolean(c.secretKey),
    secretKeyHint: c.secretKey ? c.secretKey.slice(0, 3) + '••••••' + c.secretKey.slice(-3) : '',
    appName: c.appName,
    redirectUri: baidu.redirectUri(),
  });
});

api.put('/admin/baidu-config', (req, res) => {
  if (!isAdmin(req.user.id)) return bad(res, '只有管理员可以修改', 403);
  const { appKey, secretKey, appName } = req.body || {};
  if (!String(appKey || '').trim()) return bad(res, '请填写 AppKey');
  if (!String(secretKey || '').trim() && !baidu.appCfg().secretKey) return bad(res, '请填写 SecretKey');
  baidu.saveAppCfg({ appKey, secretKey, appName });
  broadcast(req.user.id, 'baidu');
  res.json({ ok: true, enabled: baidu.enabled() });
});

api.get('/baidu/authorize', (req, res) => {
  if (!baidu.enabled()) return bad(res, '还没有填写百度网盘 AppKey / SecretKey');
  const state = signPayload({ bind: req.user.id, exp: Date.now() + 15 * 60 * 1000 });
  res.json({ url: baidu.authorizeUrl(state) });
});

api.post('/baidu/unbind', (req, res) => {
  baidu.unbind(req.user.id);
  broadcast(req.user.id, 'baidu');
  res.json({ ok: true });
});

api.get(
  '/baidu/list',
  h(async (req, res) => {
    res.json({ dir: req.query.dir || '/', items: await baidu.list(req.user.id, req.query.dir || '/') });
  }),
);

api.post(
  '/baidu/import',
  h(async (req, res) => {
    const { items = [], categoryId, characterIds = [], tags = [], section, ipId, skinId, bgmId } = req.body || {};
    let created = 0;
    for (const it of items.filter((i) => !i.isdir)) {
      if (await store.createFromBaidu(req.user, it, { categoryId, characterIds, tags, section: section || 'auto', ipId, skinId, bgmId })) created++;
    }
    broadcast(req.user.id, 'assets');
    broadcast(req.user.id, 'library');
    res.json({ ok: true, created, skipped: items.length - created });
  }),
);

/* ---------------- 错误处理 ---------------- */
api.use((err, req, res, _next) => {
  if (err instanceof multer.MulterError) return bad(res, err.code === 'LIMIT_FILE_SIZE' ? `文件超过 ${config.maxUploadMB}MB 上限` : err.message);
  if (err instanceof baidu.BaiduError) return bad(res, err.message, 502);
  console.error(err);
  bad(res, err.message || '服务器错误', 500);
});
