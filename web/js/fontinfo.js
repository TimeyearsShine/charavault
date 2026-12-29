// 读取字体文件里的名称、字重、是否含中文。网页和服务器共用，只接受能装进系统的 TTF / OTF / TTC。
const SIGS = new Set([0x00010000, 0x4f54544f /* OTTO */, 0x74727565 /* true */]);
const TTC = 0x74746366;
const ZH = [0x0804, 0x1004, 0x0404, 0x0c04, 0x1404];
const WEIGHTS = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };

const utf16 = (v, o, len) => {
  let s = '';
  for (let i = 0; i + 1 < len; i += 2) s += String.fromCharCode(v.getUint16(o + i));
  return s.replace(/\0/g, '').trim();
};
const ascii = (v, o, len) => {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(v.getUint8(o + i));
  return s.replace(/\0/g, '').trim();
};

function readNames(v, off) {
  const n = v.getUint16(off + 2), base = off + v.getUint16(off + 4);
  const zh = {}, en = {}, any = {};
  for (let i = 0; i < n; i++) {
    const r = off + 6 + i * 12;
    const plat = v.getUint16(r), lang = v.getUint16(r + 4), id = v.getUint16(r + 6);
    if (![1, 2, 4, 6, 16, 17].includes(id)) continue;
    const len = v.getUint16(r + 8), at = base + v.getUint16(r + 10);
    if (at + len > v.byteLength) continue;
    if (plat === 3 || plat === 0) {
      const s = utf16(v, at, len);
      if (!s) continue;
      if (plat === 3 && ZH.includes(lang)) (lang === 0x0804 || !zh[id]) && (zh[id] = s);
      else if (plat === 0 || lang === 0x0409) en[id] ||= s;
      else any[id] ||= s;
    } else if (plat === 1 && lang === 0) any[id] ||= ascii(v, at, len);
  }
  return { zh, en: { ...any, ...en } };
}

/** 字体里有没有某个字 */
function hasChar(v, off, cp) {
  const n = v.getUint16(off + 2);
  for (let i = 0; i < n; i++) {
    const p = v.getUint16(off + 4 + i * 8), e = v.getUint16(off + 6 + i * 8);
    if (p !== 0 && !(p === 3 && (e === 1 || e === 10))) continue;
    const t = off + v.getUint32(off + 8 + i * 8), f = v.getUint16(t);
    if (f === 12) {
      const g = v.getUint32(t + 12);
      for (let k = 0; k < g; k++) {
        const o = t + 16 + k * 12;
        if (cp >= v.getUint32(o) && cp <= v.getUint32(o + 4)) return v.getUint32(o + 8) + cp - v.getUint32(o) > 0;
      }
    } else if (f === 4) {
      const x2 = v.getUint16(t + 6);
      for (let k = 0; k < x2; k += 2) {
        if (v.getUint16(t + 14 + k) < cp) continue;
        const start = v.getUint16(t + 16 + x2 + k);
        if (start > cp) break;
        const ro = t + 16 + x2 * 3 + k, r = v.getUint16(ro);
        if (!r) return ((cp + v.getUint16(t + 16 + x2 * 2 + k)) & 0xffff) > 0;
        return v.getUint16(ro + r + (cp - start) * 2) > 0;
      }
    }
  }
  return false;
}

/** 返回 { family, familyEn, style, full, weight, italic, zh, vf, faces }；不是有效字体时返回 null */
export function parseFont(buf) {
  try {
    const v = ArrayBuffer.isView(buf) ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf);
    let at = 0, faces = 1;
    if (v.getUint32(0) === TTC) (faces = v.getUint32(8)), (at = v.getUint32(12));
    if (!SIGS.has(v.getUint32(at))) return null;
    const tab = {};
    for (let i = 0, n = v.getUint16(at + 4); i < n; i++) {
      const o = at + 12 + i * 16;
      tab[ascii(v, o, 4)] = v.getUint32(o + 8);
    }
    if (!tab.name || !tab.cmap) return null;
    const { zh, en } = readNames(v, tab.name);
    const familyEn = en[16] || en[1] || '';
    const family = zh[16] || zh[1] || familyEn;
    if (!family) return null;
    const os2 = tab['OS/2'];
    const weight = os2 ? v.getUint16(os2 + 4) : 400;
    const styleEn = en[17] || en[2] || '';
    const near = WEIGHTS[Math.min(900, Math.max(100, Math.round(weight / 100) * 100))];
    // 有些字体每个字重都写成 Regular，这时按字重数值显示
    const style = /^(regular|normal)?$/i.test(styleEn) && near !== 'Regular' && !en[17] ? near : styleEn || near;
    return {
      family: family.slice(0, 100), familyEn: familyEn.slice(0, 100), style: style.slice(0, 60),
      full: (en[4] || `${familyEn || family} ${style}`).slice(0, 120), weight,
      italic: os2 ? !!(v.getUint16(os2 + 62) & 1) : /italic|oblique/i.test(style),
      zh: hasChar(v, tab.cmap, 0x6c38), vf: !!tab.fvar, faces,
    };
  } catch {
    return null;
  }
}
