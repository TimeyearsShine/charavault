// 素材：新建、关联、存储迁移、删除
import fs from 'node:fs';
import path from 'node:path';
import { db, now, tx, ALL_SECTIONS } from './db.js';
import * as baidu from './baidu.js';
import { parseFont } from '../web/js/fontinfo.js';
import {
  detectKind, extOf, thumbPath, localAbs, rmQuiet, newLocalRel, newRemotePath, moveFile, getAsset, getRaw,
} from './assets.js';

const insTag = db.prepare('INSERT OR IGNORE INTO tags (user_id, name) VALUES (?, ?)');
const getTag = db.prepare('SELECT id FROM tags WHERE user_id = ? AND name = ?');
const linkTag = db.prepare('INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?, ?)');
const linkChar = db.prepare('INSERT OR IGNORE INTO asset_characters (asset_id, character_id) VALUES (?, ?)');
const ownChar = db.prepare('SELECT id FROM characters WHERE id = ? AND user_id = ?');

export function addTags(userId, assetId, names = []) {
  for (let n of names) {
    n = String(n).trim().slice(0, 40);
    if (!n) continue;
    insTag.run(userId, n);
    linkTag.run(assetId, getTag.get(userId, n).id);
  }
}

export function removeTag(userId, assetId, name) {
  const t = getTag.get(userId, name);
  if (t) db.prepare('DELETE FROM asset_tags WHERE asset_id = ? AND tag_id = ?').run(assetId, t.id);
}

export function setTags(userId, assetId, names) {
  db.prepare('DELETE FROM asset_tags WHERE asset_id = ?').run(assetId);
  addTags(userId, assetId, names);
}

export function addCharacters(userId, assetId, ids = []) {
  for (const c of ids) if (ownChar.get(Number(c), userId)) linkChar.run(assetId, Number(c));
}

export function removeCharacter(assetId, charId) {
  db.prepare('DELETE FROM asset_characters WHERE asset_id = ? AND character_id = ?').run(assetId, Number(charId));
}

export function setCharacters(userId, assetId, ids) {
  db.prepare('DELETE FROM asset_characters WHERE asset_id = ?').run(assetId);
  addCharacters(userId, assetId, ids);
}

export function validCategory(userId, id) {
  if (id === null || id === undefined || id === '') return null;
  return db.prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?').get(Number(id), userId)?.id ?? null;
}

export function cleanupTags(userId) {
  db.prepare('DELETE FROM tags WHERE user_id = ? AND id NOT IN (SELECT DISTINCT tag_id FROM asset_tags)').run(userId);
}

const insAsset = db.prepare(`INSERT INTO assets (user_id, name, kind, mime, ext, size, width, height, duration, color,
  storage, storage_path, baidu_fsid, has_thumb, category_id, status, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

const num = (v) => (v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);

export const validSection = (s) => (s && ALL_SECTIONS[s] ? s : null);
export function validIp(userId, id) {
  if (!id) return null;
  return db.prepare('SELECT id FROM ips WHERE id = ? AND user_id = ?').get(Number(id), userId)?.id ?? null;
}

/** 上传到角色文件夹时自动判断分区：音频 → 语音 */
function resolveSection(meta, kind) {
  if (!meta.characterIds?.length && !meta.ipId) return null;
  if (kind === 'audio' && meta.characterIds?.length) return 'voice';
  return 'other';
}

/** 皮肤必须属于该用户；传了角色时还必须属于这个角色 */
export function validSkin(userId, skinId, characterId) {
  if (!skinId || skinId === 'base') return null;
  const s = db.prepare('SELECT id, character_id FROM skins WHERE id = ? AND user_id = ?').get(Number(skinId), userId);
  if (!s || (characterId && s.character_id !== Number(characterId))) return null;
  return s.id;
}
export function validBgm(userId, id) {
  if (!id || id === 'none') return null;
  return db.prepare('SELECT id FROM bgm_cats WHERE id = ? AND user_id = ?').get(Number(id), userId)?.id ?? null;
}
/** 字体不属于任何角色 / 作品，统一放进字体库 */
const asFont = (meta) => ({ ...meta, section: 'font', characterIds: [], ipId: null, skinId: null, bgmId: null, categoryId: null, autoName: false });
const metaSkin = (userId, meta) => validSkin(userId, meta.skinId, Number(meta.characterIds?.[0]) || null);

const placementSection = (meta, kind) => (meta.section === 'auto' || meta.section === undefined ? resolveSection(meta, kind) : validSection(meta.section));

const cleanPart = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 40) || '未命名';

/**
 * 自动命名：角色名_分区_序号，例如 星临者_四视图_01.png
 * 精灵：奇波_01.png；作品公共素材：鸣潮_设定资料_01.png
 * 语音带有时长和风格时保留：星临者_语音_05s_日常代表_01.wav
 * 序号取同前缀已有文件的最大值 + 1（同步执行，并发上传也不会重号）
 */
/** 从「xx_05s_01_日常代表.wav」这类文件名里取出时长和风格 */
export function voiceInfo(name) {
  const m = /(?:^|_)(\d{1,3})s_(?:\d{1,3}_)?([^_.\d][^_.]*)/i.exec(name || '');
  return m ? { sec: m[1].padStart(2, '0'), style: m[2] } : null;
}

export function autoName(userId, meta, section, ext, original) {
  const charId = Number(meta.characterIds?.[0]) || null;
  const ch = charId ? db.prepare('SELECT name, kind FROM characters WHERE id = ? AND user_id = ?').get(charId, userId) : null;
  let prefix;
  if (ch) {
    // 皮肤：角色名_皮肤名_分区_01；原皮保持 角色名_分区_01
    const skin = metaSkin(userId, meta) && db.prepare('SELECT name FROM skins WHERE id = ?').get(metaSkin(userId, meta));
    prefix = ch.kind !== 'character' ? cleanPart(ch.name) : `${cleanPart(ch.name)}${skin ? '_' + cleanPart(skin.name) : ''}_${ALL_SECTIONS[section] || '其他'}`;
  }
  else if (meta.ipId) {
    const ip = db.prepare('SELECT name FROM ips WHERE id = ? AND user_id = ?').get(Number(meta.ipId), userId);
    if (!ip) return null;
    prefix = `${cleanPart(ip.name)}_${ALL_SECTIONS[section] || '其他'}`;
  } else return null;
  const v = ch?.kind === 'character' && section === 'voice' && voiceInfo(original);
  if (v) prefix += `_${v.sec}s_${cleanPart(v.style)}`;
  const like = prefix.replace(/[%_!]/g, (m) => '!' + m) + '!_%';
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}_(\\d+)(\\.|$)`);
  let max = 0;
  for (const r of db.prepare("SELECT name FROM assets WHERE user_id = ? AND name LIKE ? ESCAPE '!'").all(userId, like)) {
    const m = re.exec(r.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}_${String(max + 1).padStart(2, '0')}${ext ? '.' + ext : ''}`;
}

/** 把素材的分区 / 作品 IP 写入（新建后调用） */
function setPlacement(userId, id, meta, kind) {
  db.prepare('UPDATE assets SET section = ?, ip_id = ?, skin_id = ?, bgm_id = ? WHERE id = ?').run(
    placementSection(meta, kind),
    // 角色 / 精灵文件夹里的素材通过角色归属作品，不再算作品的公共素材
    meta.characterIds?.length ? null : validIp(userId, meta.ipId),
    metaSkin(userId, meta),
    meta.section === 'bgm' ? validBgm(userId, meta.bgmId) : null,
    id,
  );
}

const firstChar = (assetId) => db.prepare('SELECT character_id FROM asset_characters WHERE asset_id = ? LIMIT 1').get(assetId)?.character_id;

/** 由上传的临时文件创建素材 */
export async function createFromUpload(user, file, thumbFile, meta) {
  const original = String(meta.name || file.originalname).slice(0, 200);
  const ext = extOf(original);
  const mime = file.mimetype || 'application/octet-stream';
  const kind = detectKind(mime, ext);
  let font = null;
  if (kind === 'font') {
    font = parseFont(await fs.promises.readFile(file.path));
    if (!font) {
      await rmQuiet(file.path);
      if (thumbFile) await rmQuiet(thumbFile.path);
      throw new Error('这不是有效的字体文件');
    }
    meta = asFont(meta);
  }
  const storage = meta.storage === 'baidu' ? 'baidu' : 'local';
  const t = now();
  // 命名与插入在同一个同步段内完成，保证序号不重复
  const name = (meta.autoName !== false && autoName(user.id, meta, placementSection(meta, kind), ext, original)) || original;

  const id = Number(
    insAsset.run(user.id, name, kind, mime, ext, file.size, num(meta.width), num(meta.height), num(meta.duration),
      meta.color || null, storage, '', null, thumbFile ? 1 : 0, validCategory(user.id, meta.categoryId),
      storage === 'baidu' ? 'uploading' : 'ready', t, t).lastInsertRowid,
  );
  if (name !== original) db.prepare('UPDATE assets SET original_name = ? WHERE id = ?').run(original, id);

  if (font) db.prepare('UPDATE assets SET font_meta = ? WHERE id = ?').run(JSON.stringify(font), id);
  setPlacement(user.id, id, meta, kind);
  try {
    if (thumbFile) await moveFile(thumbFile.path, thumbPath(id));
    if (storage === 'local') {
      const rel = newLocalRel(user.id, ext);
      await moveFile(file.path, localAbs(rel));
      db.prepare('UPDATE assets SET storage_path = ? WHERE id = ?').run(rel, id);
    } else {
      const placed = getRaw(user.id, id);
      const r = await baidu.upload(
        user.id, file.path,
        newRemotePath(user, id, name, { characterId: Number(meta.characterIds?.[0]) || null, ipId: placed.ip_id, section: placed.section, skinId: placed.skin_id, bgmId: placed.bgm_id }),
      );
      db.prepare("UPDATE assets SET storage_path = ?, baidu_fsid = ?, status = 'ready' WHERE id = ?").run(r.path, r.fsid, id);
      await rmQuiet(file.path);
    }
  } catch (e) {
    db.prepare('DELETE FROM assets WHERE id = ?').run(id);
    await rmQuiet(file.path);
    await rmQuiet(thumbPath(id));
    throw e;
  }

  tx(() => {
    addCharacters(user.id, id, meta.characterIds || []);
    addTags(user.id, id, meta.tags || []);
  });
  return getAsset(user.id, id);
}

/** 从网盘已有文件创建素材（只建立索引，不搬运文件） */
export async function createFromBaidu(user, item, meta) {
  const ext = extOf(item.name);
  const kind = detectKind('', ext);
  if (meta.section === 'bgm' && kind !== 'audio') return null;
  if (meta.section === 'font' && kind !== 'font') return null;
  if (kind === 'font') meta = asFont(meta);
  const dup = db.prepare('SELECT id FROM assets WHERE user_id = ? AND baidu_fsid = ? AND deleted_at IS NULL').get(user.id, String(item.fsid));
  if (dup) return null;
  const mime =
    kind === 'image' ? `image/${ext === 'jpg' ? 'jpeg' : ext}` : kind === 'audio' ? `audio/${ext === 'mp3' ? 'mpeg' : ext}` : kind === 'video' ? `video/${ext}` : '';
  const t = now();
  const id = Number(
    insAsset.run(user.id, item.name, kind, mime, ext, Number(item.size) || 0, null, null, null, null, 'baidu', item.path,
      String(item.fsid), 0, validCategory(user.id, meta.categoryId), 'ready', t, t).lastInsertRowid,
  );
  setPlacement(user.id, id, meta, kind);
  if (item.thumb && kind === 'image') {
    const buf = await baidu.fetchThumb(item.thumb).catch(() => null);
    if (buf) {
      await fs.promises.writeFile(thumbPath(id), buf);
      db.prepare('UPDATE assets SET has_thumb = 1 WHERE id = ?').run(id);
    }
  }
  tx(() => {
    addCharacters(user.id, id, meta.characterIds || []);
    addTags(user.id, id, meta.tags || []);
  });
  return getAsset(user.id, id);
}

/** 在服务器 / 百度网盘之间迁移 */
export async function moveStorage(user, id, to) {
  const a = getRaw(user.id, id);
  if (!a || a.storage === to) return getAsset(user.id, id);
  if (to === 'baidu') {
    const r = await baidu.upload(user.id, localAbs(a.storage_path), newRemotePath(user, id, a.name, { characterId: firstChar(id), ipId: a.ip_id, section: a.section, skinId: a.skin_id, bgmId: a.bgm_id }));
    db.prepare("UPDATE assets SET storage = 'baidu', storage_path = ?, baidu_fsid = ?, updated_at = ? WHERE id = ?").run(r.path, r.fsid, now(), id);
    await rmQuiet(localAbs(a.storage_path));
  } else {
    const rel = newLocalRel(user.id, a.ext);
    await fs.promises.mkdir(path.dirname(localAbs(rel)), { recursive: true });
    await baidu.downloadToFile(user.id, a.baidu_fsid, localAbs(rel));
    db.prepare("UPDATE assets SET storage = 'local', storage_path = ?, baidu_fsid = NULL, updated_at = ? WHERE id = ?").run(rel, now(), id);
    // 网盘上的原文件保留，避免误删
  }
  return getAsset(user.id, id);
}

/** 永久删除（同时删除实际文件） */
export async function purge(user, id) {
  const a = getRaw(user.id, id);
  if (!a) return;
  if (a.storage === 'local' && a.storage_path) await rmQuiet(localAbs(a.storage_path));
  if (a.storage === 'baidu' && a.storage_path) {
    try {
      await baidu.remove(user.id, [a.storage_path]);
    } catch (e) {
      console.warn('[baidu] 删除远端文件失败', a.storage_path, e.message);
    }
  }
  await rmQuiet(thumbPath(id));
  db.prepare('DELETE FROM assets WHERE id = ?').run(id);
  db.prepare('UPDATE characters SET cover_asset_id = NULL WHERE cover_asset_id = ?').run(id);
}

/* 以前当作普通文件传上来的字体，移进字体库 */
for (const a of db.prepare(`SELECT id, storage, storage_path FROM assets a WHERE kind = 'other' AND ext IN ('ttf', 'otf', 'ttc', 'otc') AND ip_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM asset_characters c WHERE c.asset_id = a.id)`).all()) {
  let font = null;
  try {
    if (a.storage === 'local') font = parseFont(fs.readFileSync(localAbs(a.storage_path)));
  } catch {}
  if (font || a.storage === 'baidu') db.prepare("UPDATE assets SET kind = 'font', section = 'font', category_id = NULL, font_meta = ? WHERE id = ?").run(font && JSON.stringify(font), a.id);
}
