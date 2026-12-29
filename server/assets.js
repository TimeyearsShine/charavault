// 素材：通用工具与查询
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { db, ALL_SECTIONS } from './db.js';
import * as baidu from './baidu.js';

const EXT_KIND = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'heic', 'psd', 'tif', 'tiff'],
  audio: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'wma'],
  video: ['mp4', 'webm', 'mov', 'mkv', 'avi'],
  font: ['ttf', 'otf', 'ttc', 'otc'],
};

export function detectKind(mime = '', ext = '') {
  ext = ext.toLowerCase();
  if (EXT_KIND.font.includes(ext)) return 'font';
  for (const k of ['image', 'audio', 'video']) if (mime.startsWith(k + '/') || EXT_KIND[k].includes(ext)) return k;
  return 'other';
}

export const extOf = (name) => (path.extname(name || '').slice(1) || '').toLowerCase().slice(0, 10);
export const thumbPath = (id) => path.join(config.thumbsDir, `${id}.webp`);
export const localAbs = (rel) => path.join(config.filesDir, rel);
export const rmQuiet = (p) => fs.promises.unlink(p).catch(() => {});

const month = () => new Date().toISOString().slice(0, 7);
const safeName = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^\.+/, '').slice(0, 80) || '_';

export const newLocalRel = (userId, ext) =>
  path.posix.join(String(userId), month(), `${crypto.randomBytes(10).toString('hex')}${ext ? '.' + ext : ''}`);

/**
 * 网盘目录按 作品IP / 角色 / 分区 组织，例如：
 * /apps/应用名/用户名/鸣潮/爱弥斯/原皮/表情差分/12_开心.png
 */
export function newRemotePath(user, id, name, { characterId, ipId, section, skinId, bgmId } = {}) {
  if (section === 'bgm') {
    const cat = bgmId ? db.prepare('SELECT name FROM bgm_cats WHERE id = ?').get(bgmId) : null;
    return [baidu.remoteRoot(), safeName(user.username), 'BGM', safeName(cat?.name || '未分类'), `${id}_${safeName(name)}`].join('/');
  }
  if (section === 'font') return [baidu.remoteRoot(), safeName(user.username), '字体', `${id}_${safeName(name)}`].join('/');
  const ch = characterId ? db.prepare('SELECT name, ip_id, kind FROM characters WHERE id = ?').get(characterId) : null;
  const ipRow = db.prepare('SELECT name FROM ips WHERE id = ?').get(ch?.ip_id || ipId || 0);
  const parts = [baidu.remoteRoot(), safeName(user.username), safeName(ipRow?.name || '未归属')];
  if (ch) parts.push(...(ch.kind === 'scene' ? ['场景'] : ch.kind === 'sprite' ? ['精灵'] : []), safeName(ch.name));
  const skin = skinId ? db.prepare('SELECT name FROM skins WHERE id = ?').get(skinId) : null;
  if (ch && ch.kind === 'character') parts.push(safeName(skin?.name || '原皮'));
  if (!ch || ch.kind === 'character') parts.push(safeName(ALL_SECTIONS[section] || '其他'));
  return `${parts.join('/')}/${id}_${safeName(name)}`;
}

export async function moveFile(src, dest) {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.promises.rename(src, dest);
  } catch {
    await fs.promises.copyFile(src, dest);
    await fs.promises.unlink(src);
  }
}

const SELECT = `SELECT a.*,
  (SELECT GROUP_CONCAT(character_id) FROM asset_characters WHERE asset_id = a.id) AS char_ids,
  (SELECT GROUP_CONCAT(t.name, char(31)) FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE at.asset_id = a.id) AS tag_names
  FROM assets a`;

export function serialize(r) {
  if (!r) return null;
  return {
    id: r.id, name: r.name, kind: r.kind, mime: r.mime, ext: r.ext, size: r.size,
    width: r.width, height: r.height, duration: r.duration, color: r.color,
    storage: r.storage, hasThumb: !!r.has_thumb, categoryId: r.category_id,
    note: r.note, rating: r.rating, favorite: !!r.favorite, status: r.status,
    section: r.section || null, ipId: r.ip_id || null, originalName: r.original_name || null, skinId: r.skin_id || null, bgmId: r.bgm_id || null,
    ...(r.kind === 'font' ? { font: r.font_meta ? JSON.parse(r.font_meta) : null, fontGroup: r.font_group || null } : {}),
    createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at,
    characterIds: r.char_ids ? String(r.char_ids).split(',').map(Number) : [],
    tags: r.tag_names ? String(r.tag_names).split('\u001f') : [],
  };
}

export const getAsset = (userId, id) => serialize(db.prepare(`${SELECT} WHERE a.id = ? AND a.user_id = ?`).get(id, userId));
export const getRaw = (userId, id) => db.prepare('SELECT * FROM assets WHERE id = ? AND user_id = ?').get(id, userId);

const ORDER = {
  name: 'a.name COLLATE NOCASE ASC',
  size: 'a.size DESC',
  rating: 'a.rating DESC, a.created_at DESC',
  oldest: 'a.created_at ASC',
  updated: 'a.updated_at DESC',
};

export function listAssets(userId, q) {
  const where = ['a.user_id = ?', q.trash ? 'a.deleted_at IS NOT NULL' : 'a.deleted_at IS NULL'];
  const args = [userId];
  const add = (sql, ...v) => (where.push(sql), args.push(...v));
  if (q.kind && q.kind !== 'all') add('a.kind = ?', q.kind);
  if (q.storage) add('a.storage = ?', q.storage);
  if (q.favorite) add('a.favorite = 1');
  if (q.bgm) add("a.section = 'bgm'");
  if (q.bgm === 'none') add('a.bgm_id IS NULL');
  else if (Number(q.bgm)) add('a.bgm_id = ?', Number(q.bgm));
  // 字体只出现在字体库，以及收藏、标签、存储、回收站和搜索里
  if (q.font) add("a.kind = 'font'");
  else if (!q.trash && !q.favorite && !q.tag && !q.storage && !q.q) add("a.kind <> 'font'");
  // BGM 有自己的分类，不算「未分类」「未关联角色」
  if (q.category === 'none' || q.character === 'none') add("a.section IS NOT 'bgm' AND a.kind <> 'font'");
  if (q.category === 'none') add('a.category_id IS NULL');
  else if (q.category) add('a.category_id = ?', Number(q.category));
  if (q.character === 'none') add('NOT EXISTS (SELECT 1 FROM asset_characters ac WHERE ac.asset_id = a.id)');
  else if (q.character) add('EXISTS (SELECT 1 FROM asset_characters ac WHERE ac.asset_id = a.id AND ac.character_id = ?)', Number(q.character));
  if (q.ip) add('a.ip_id = ?', Number(q.ip));
  if (q.section) add('a.section = ?', q.section);
  if (q.skin === 'base') add('a.skin_id IS NULL');
  else if (q.skin) add('a.skin_id = ?', Number(q.skin));
  if (q.tag) add('EXISTS (SELECT 1 FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE at.asset_id = a.id AND t.name = ?)', q.tag);
  if (q.q) {
    const like = `%${q.q.replace(/[%_!]/g, (m) => '!' + m)}%`;
    add(
      `(a.name LIKE ? ESCAPE '!' OR a.note LIKE ? ESCAPE '!'
      OR (json_extract(a.font_meta, '$.family') || ' ' || json_extract(a.font_meta, '$.familyEn') || ' ' || json_extract(a.font_meta, '$.style')) LIKE ? ESCAPE '!' OR a.font_group LIKE ? ESCAPE '!'
      OR EXISTS (SELECT 1 FROM asset_tags at JOIN tags t ON t.id = at.tag_id WHERE at.asset_id = a.id AND t.name LIKE ? ESCAPE '!')
      OR EXISTS (SELECT 1 FROM asset_characters ac JOIN characters c ON c.id = ac.character_id WHERE ac.asset_id = a.id AND c.name LIKE ? ESCAPE '!'))`,
      like, like, like, like, like, like,
    );
  }
  const w = where.join(' AND ');
  const limit = Math.min(Number(q.limit) || 200, 1000);
  const offset = Number(q.offset) || 0;
  const total = db.prepare(`SELECT COUNT(*) n FROM assets a WHERE ${w}`).get(...args).n;
  const rows = db.prepare(`${SELECT} WHERE ${w} ORDER BY ${ORDER[q.sort] || 'a.created_at DESC'} LIMIT ? OFFSET ?`).all(...args, limit, offset);
  return { total, items: rows.map(serialize) };
}
