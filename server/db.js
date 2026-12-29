import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { config } from './config.js';

export const db = new DatabaseSync(path.join(config.dataDir, 'vault.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  pass_hash TEXT NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#7c5cff',
  description TEXT NOT NULL DEFAULT '',
  cover_asset_id INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'folder',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  ext TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  width INTEGER, height INTEGER, duration REAL,
  color TEXT,
  storage TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  baidu_fsid TEXT,
  has_thumb INTEGER NOT NULL DEFAULT 0,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_assets_user ON assets(user_id, deleted_at, created_at);
CREATE TABLE IF NOT EXISTS asset_characters (
  asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  PRIMARY KEY (asset_id, character_id)
);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  UNIQUE(user_id, name)
);
CREATE TABLE IF NOT EXISTS asset_tags (
  asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (asset_id, tag_id)
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS baidu_tokens (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  baidu_name TEXT,
  avatar TEXT
);
`);

/* ---- 结构升级：作品 IP、角色类型、素材分区 ---- */
db.exec(`CREATE TABLE IF NOT EXISTS ips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#8b6cff',
  description TEXT NOT NULL DEFAULT '',
  cover_asset_id INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`);
function addColumn(table, col, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('characters', 'ip_id', 'INTEGER REFERENCES ips(id) ON DELETE SET NULL');
addColumn('characters', 'kind', "TEXT NOT NULL DEFAULT 'character'");
addColumn('assets', 'section', 'TEXT');
addColumn('assets', 'ip_id', 'INTEGER REFERENCES ips(id) ON DELETE SET NULL');
addColumn('assets', 'original_name', 'TEXT');

/* ---- 角色皮肤：每个角色默认是「原皮」（skin_id 为空），可再添加皮肤分支 ---- */
db.exec(`CREATE TABLE IF NOT EXISTS skins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
)`);
addColumn('assets', 'skin_id', 'INTEGER REFERENCES skins(id) ON DELETE SET NULL');

/* ---- 单独上传的封面（正方形 webp，存在 data/covers/），cover_v 为版本号（更新时间） ---- */
for (const t of ['characters', 'ips', 'skins']) addColumn(t, 'cover_v', 'INTEGER');

/** 角色文件夹的固定分区 / 作品 IP 下的公共分区 */
export const CHAR_SECTIONS = { turnaround: '四视图', detail: '身体部位细节', expression: '表情差分', voice: '语音', standing: '角色立绘', weapon: '武器', prop: '道具', other: '其他' };
export const IP_SECTIONS = { setting: '设定资料', other: '其他' };
export const ALL_SECTIONS = { ...CHAR_SECTIONS, ...IP_SECTIONS, bgm: 'BGM', font: '字体' };

/* ---- BGM：独立于作品和角色，assets.section = 'bgm'，bgm_id 指向 BGM 分类（空 = 未分类） ---- */
db.exec(`CREATE TABLE IF NOT EXISTS bgm_cats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
)`);
addColumn('assets', 'bgm_id', 'INTEGER REFERENCES bgm_cats(id) ON DELETE SET NULL');

/* ---- 字体库：assets.kind = section = 'font'，font_meta 为字体名称、字重等（JSON） ---- */
addColumn('assets', 'font_meta', 'TEXT');
addColumn('assets', 'font_group', 'TEXT'); // 手动指定的分组名，空 = 按字体名自动分组

export const now = () => Date.now();

/** 全站设置（存在数据库中，可在网页里修改） */
export function getSetting(key, fallback = null) {
  const r = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  return r ? JSON.parse(r.value) : fallback;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

/* 「背景图」已由「场景」取代：原有素材移到「其他」；没有素材在用的「背景图」分类一并去掉（只执行一次） */
if (!getSetting('migr_no_background')) {
  db.exec(`UPDATE assets SET section = 'other' WHERE section = 'background';
    DELETE FROM categories WHERE name = '背景图' AND NOT EXISTS (SELECT 1 FROM assets a WHERE a.category_id = categories.id);`);
  setSetting('migr_no_background', true);
}

/** 管理员 = 第一个注册的账号 */
export const isAdmin = (userId) => db.prepare('SELECT MIN(id) id FROM users').get().id === userId;

/** 在事务中执行 */
export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const DEFAULT_CATEGORIES = [
  ['人设图', 'user'],
  ['立绘', 'image'],
  ['表情差分', 'smile'],
  ['语音', 'mic'],
  ['参考资料', 'book'],
];
