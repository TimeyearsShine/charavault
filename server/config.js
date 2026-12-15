import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const defaults = {
  port: 8080,
  publicUrl: '',
  dataDir: './data',
  allowRegister: true,
  maxUploadMB: 512,
  baidu: { appKey: '', secretKey: '', appName: 'CharaVault' },
};

let fileCfg = {};
const cfgPath = process.env.CV_CONFIG || path.join(ROOT, 'config.json');
if (fs.existsSync(cfgPath)) fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

export const config = {
  ...defaults,
  ...fileCfg,
  baidu: { ...defaults.baidu, ...(fileCfg.baidu || {}) },
};
if (process.env.PORT) config.port = Number(process.env.PORT);

config.dataDir = path.resolve(ROOT, config.dataDir);
config.filesDir = path.join(config.dataDir, 'files');
config.thumbsDir = path.join(config.dataDir, 'thumbs');
config.tmpDir = path.join(config.dataDir, 'tmp');
config.coversDir = path.join(config.dataDir, 'covers');
for (const d of [config.dataDir, config.filesDir, config.thumbsDir, config.tmpDir, config.coversDir]) fs.mkdirSync(d, { recursive: true });

// 签名密钥：首次启动自动生成并持久化
const secretPath = path.join(config.dataDir, '.secret');
if (!fs.existsSync(secretPath)) fs.writeFileSync(secretPath, crypto.randomBytes(48).toString('hex'));
config.secret = fs.readFileSync(secretPath, 'utf8').trim();
