// 原地更新 DOM + 动效。核心原则：数据刷新时不重建已有元素，图片不重载、滚动不丢、动画不重播。

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
let springs;
/** 与 style.css 中同名的弹簧手感 */
export const spring = (k) => (springs ||= { snap: css('--spring-snap'), glide: css('--spring-glide') })[k] || 'ease-out';

/* ---------- 原地更新 ---------- */
function keyOf(n) {
  if (n.nodeType !== 1) return null;
  const d = n.dataset || {};
  if (n.classList.contains('card')) return 'card:' + d.id;
  if (d.key) return 'key:' + d.key;
  if (n.id) return '#' + n.id;
  if (n.classList.contains('folder-sec') && d.sec !== undefined) return 'sec:' + d.sec;
  if (d.skinTab) return 'skin:' + d.skinTab;
  if (d.view) return `view:${d.view}:${d.id || ''}:${d.skin || ''}`;
  if (d.tag) return 'tag:' + d.tag;
  return null;
}

function syncNode(old, neu, pool) {
  if (old.nodeType !== 1) {
    if (old.nodeValue !== neu.nodeValue) old.nodeValue = neu.nodeValue;
    return;
  }
  if (old.isEqualNode(neu)) return;
  for (const { name } of [...old.attributes]) if (!neu.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of neu.attributes) {
    if (old.getAttribute(name) === value) continue;
    old.setAttribute(name, value);
    if (name === 'value' && old !== document.activeElement) old.value = value;
  }
  if (old.localName === 'svg') {
    if (old.innerHTML !== neu.innerHTML) old.innerHTML = neu.innerHTML;
    return;
  }
  if (old.localName === 'textarea') {
    if (old.defaultValue !== neu.defaultValue) old.value = old.defaultValue = neu.defaultValue;
    return;
  }
  syncKids(old, neu, pool);
}

function syncKids(oldP, newP, pool) {
  const keyed = new Map();
  for (const c of oldP.children) {
    const k = keyOf(c);
    if (k) keyed.set(k, c);
  }
  let cur = oldP.firstChild;
  for (const n of [...newP.childNodes]) {
    const k = keyOf(n);
    let m = null;
    if (k) {
      m = pool.get(k) || keyed.get(k) || null;
      if (m && m.localName !== n.localName) m = null;
      pool.delete(k);
      keyed.delete(k);
    } else {
      let c = cur;
      while (c && keyOf(c)) c = c.nextSibling;
      if (c && c.nodeType === n.nodeType && c.localName === n.localName) m = c;
    }
    if (m) {
      if (m !== cur) oldP.insertBefore(m, cur);
      syncNode(m, n, pool);
      cur = m.nextSibling; // 里层可能把后面的卡片移走了，所以处理完再取下一个
    } else {
      // 新容器里可能装着已有的卡片（例如列数变化），所以逐层放入而不是整块克隆
      const e = n.cloneNode(false);
      oldP.insertBefore(e, cur);
      if (n.nodeType === 1) n.localName === 'svg' ? (e.innerHTML = n.innerHTML) : syncKids(e, n, pool);
      cur = e.nextSibling;
    }
  }
  while (cur) {
    const next = cur.nextSibling;
    cur.remove();
    cur = next;
  }
}

/** 把 el 的内容更新成 html，尽量复用已有元素（.card 可以跨容器移动） */
export function morph(el, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  const pool = new Map();
  for (const c of el.querySelectorAll('.card[data-id]')) pool.set('card:' + c.dataset.id, c);
  syncKids(el, t.content, pool);
}

/* ---------- 列表增删与重排 ---------- */
/**
 * 更新列表：保持滚动位置，移动过的卡片滑到新位置，新卡片淡入。
 * scroller 为滚动容器；anchorSel 指定分区元素（没有分区时按卡片锚定）。
 */
export function updateList(el, html, scroller, { animate = true, anchorSel } = {}) {
  const box = scroller.getBoundingClientRect();
  const inView = (r) => r.bottom > box.top - 200 && r.top < box.bottom + 200;
  const before = new Map();
  for (const c of el.querySelectorAll('.card')) before.set(c, c.getBoundingClientRect());

  // 滚动锚点：更新后仍停在用户正在看的地方。
  // 分区标题看得见就锚定分区；已经滚到分区中间，就锚定眼前的那张卡片。
  let anchor = null;
  if (scroller.scrollTop > 40) {
    const pick = (list, min) => [...list].find((x) => x.getBoundingClientRect().bottom > box.top + min);
    let a = pick(el.querySelectorAll(anchorSel || '.card'), anchorSel ? 120 : 40);
    if (a && anchorSel && a.getBoundingClientRect().top < box.top - 4) a = pick(a.querySelectorAll('.card'), 60) || a;
    if (a) anchor = { a, top: a.getBoundingClientRect().top };
  }

  const keep = scroller.scrollTop;
  morph(el, html);
  for (const c of before.keys()) for (const an of c.getAnimations()) if (an.id === 'flip') an.cancel();
  if (anchor?.a.isConnected) {
    const d = anchor.a.getBoundingClientRect().top - anchor.top;
    if (Math.abs(d) > 0.5) scroller.scrollTop = scroller.scrollTop + d;
  } else if (scroller.scrollTop !== keep) scroller.scrollTop = keep;

  if (!animate || reduced()) return;
  let fresh = 0;
  for (const c of el.querySelectorAll('.card')) {
    const r1 = c.getBoundingClientRect();
    const r0 = before.get(c);
    if (!r0) {
      if (inView(r1)) c.animate([{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: Math.min(fresh++ * 25, 150), easing: 'cubic-bezier(.23,1,.32,1)', fill: 'backwards' });
      continue;
    }
    const dx = r0.left - r1.left, dy = r0.top - r1.top;
    if ((Math.abs(dx) > 1 || Math.abs(dy) > 1) && (inView(r0) || inView(r1)))
      c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { id: 'flip', duration: 420, easing: spring('glide') });
  }
}

/* ---------- 视图切换 ---------- */
let running = null;
/**
 * 切换整个内容区：旧内容快速退场、新内容进场。
 * from / to() 是贯穿前后两屏的元素（例如角色卡封面 → 角色页大封面）。
 */
export function transition(update, { from, to, cls } = {}) {
  if (!document.startViewTransition || reduced() || document.hidden) return update();
  running?.skipTransition();
  const root = document.documentElement;
  if (from) from.style.viewTransitionName = 'cover';
  if (cls) root.classList.add(cls);
  let end = null;
  const t = (running = document.startViewTransition(() => {
    if (from) from.style.viewTransitionName = '';
    update();
    end = from ? to?.() : null;
    if (end) end.style.viewTransitionName = 'cover';
  }));
  t.ready.catch(() => {});
  t.updateCallbackDone.catch((e) => console.error(e));
  t.finished.catch(() => {}).then(() => {
    if (end) end.style.viewTransitionName = '';
    if (cls) root.classList.remove(cls);
    if (running === t) running = null;
  });
}

/** 元素在滚动容器里是否看得见（只有看得见时才适合做贯穿动画） */
export function visible(el, scroller) {
  if (!el) return false;
  const r = el.getBoundingClientRect(), b = scroller.getBoundingClientRect();
  return r.width > 0 && r.bottom > b.top + 20 && r.top < b.bottom - 20;
}

/* ---------- 离场 ---------- */
/** 播放离场动画后移除；调用后立即失去交互 */
export function leave(el, ms = 140) {
  if (!el?.isConnected || el.classList.contains('leaving')) return;
  if (reduced()) return el.remove();
  el.removeAttribute('id');
  el.classList.add('leaving');
  setTimeout(() => el.remove(), ms);
}

/* ---------- 分段控件：选中块滑动 ---------- */
document.addEventListener('click', (e) => {
  const seg = e.target.closest?.('.seg');
  const old = seg?.querySelector('.on');
  if (!old || reduced()) return;
  const r0 = old.getBoundingClientRect();
  requestAnimationFrame(() => {
    const now = seg.isConnected && seg.querySelector('.on');
    if (!now || now === old) return;
    const r1 = now.getBoundingClientRect();
    now.animate([{ transform: `translateX(${r0.left - r1.left}px) scaleX(${r0.width / r1.width})` }, { transform: 'none' }], { duration: 230, easing: spring('snap'), pseudoElement: '::before' });
  });
}, true);
