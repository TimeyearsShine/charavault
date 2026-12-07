import crypto from 'node:crypto';
import { config } from './config.js';
import { db } from './db.js';

const TOKEN_TTL = 1000 * 60 * 60 * 24 * 30; // 30 天
export const COOKIE = 'cv_token';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(pw, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (data) => crypto.createHmac('sha256', config.secret).update(data).digest('base64url');

export function signPayload(payload) {
  const body = b64(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

export function verifyPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expect = sign(body);
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.exp && p.exp < Date.now()) return null;
    return p;
  } catch {
    return null;
  }
}

export const issueToken = (userId) => signPayload({ uid: userId, exp: Date.now() + TOKEN_TTL });

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function setAuthCookie(req, res, token) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TOKEN_TTL / 1000}${secure ? '; Secure' : ''}`,
  );
}

export const clearAuthCookie = (res) => res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);

const getUser = db.prepare('SELECT id, username, settings, created_at FROM users WHERE id = ?');

/** 认证中间件：支持 Cookie 或 Authorization: Bearer */
export function requireAuth(req, res, next) {
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const p = verifyPayload(bearer || readCookie(req, COOKIE));
  const user = p && getUser.get(p.uid);
  if (!user) return res.status(401).json({ error: '未登录或登录已过期' });
  req.user = { ...user, settings: JSON.parse(user.settings || '{}') };
  next();
}
