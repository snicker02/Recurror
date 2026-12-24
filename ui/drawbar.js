// The buttons on the picture for a drawing app in Simple and My setup: Brushes, Colors, Size, Symmetry, Clear and
// Reset view. The app says what there is to pick; this builds the buttons, the brush gallery and the small pickers.
// MIT License, Copyright (c) 2026 Brad Stefanov (snicker02)
import { h, ICON, buildBar, Gallery } from './simple.js?v=3.2.0';

const svg = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true">${d}</svg>`;
Object.assign(ICON, {
  brush: svg('<path d="M16.500 3.500c-4 1.500-7.500 5-9 8l2 2c3-1.500 6.500-5 7-10z"/><path d="M7 12c-2 0-3 1.200-3 3 0 .8-.5 1.500-1.500 1.800 2.500.8 6 .2 6.500-2.800"/>'),
  size: svg('<circle cx="4.500" cy="10" r="1.200"/><circle cx="9" cy="10" r="2"/><circle cx="15" cy="10" r="3.300"/>'),
  sym: svg('<path d="M10 2.500v15" stroke-dasharray="2 2"/><path d="M7.500 5L2.500 15h5zM12.500 5l5 10h-5z"/>'),
  clear: svg('<path d="M4 5.500h12M8 5.500V3.500h4v2M5.500 5.500l.8 11h7.400l.8-11M8.500 8.500v5M11.500 8.500v5"/>')
});

// a little picture of a symmetry: one curved stroke and its copies. kind: none, mirror, mirrorY, four, turn, kaleido, spiral, tiles, nest
export function symIcon(kind, n = 6) {
  const leaf = (t) => `<path transform="${t}" d="M0-3c5-3 9-8 7-15"/>`, all = [];
  const at = (a, s = 1, m = 1) => `translate(24 24) rotate(${a}) scale(${s * m} ${s})`;
  if (kind === 'none') all.push(leaf('translate(20 34) scale(1.200)'));
  else if (kind === 'mirror') all.push(leaf('translate(27 34) scale(1.200)'), leaf('translate(21 34) scale(-1.200 1.200)'));
  else if (kind === 'mirrorY') all.push(leaf('translate(19 23)'), leaf('translate(19 25) scale(1 -1)'));
  else if (kind === 'spiral') for (let i = 0; i < 11; i++) all.push(leaf(at(i * 36, Math.pow(0.86, i) * 1.100)));
  else if (kind === 'tiles') for (const x of [0, 1]) for (const y of [0, 1]) for (let i = 0; i < 4; i++) all.push(leaf(`translate(${13 + x * 22} ${13 + y * 22}) rotate(${i * 90}) scale(.55)`));
  else for (const s of kind === 'nest' ? [1.100, 0.480] : [1.100]) for (let i = 0; i < n; i++) { all.push(leaf(at(i * 360 / n, s))); if (kind !== 'turn') all.push(leaf(at(i * 360 / n, s, -1))); }
  return `<svg viewBox="0 0 48 48" aria-hidden="true">${all.join('')}</svg>`;
}

/* app: { version, stage, canvas,
     brushes(): [[label, [{ key, name }]]], brush(), pickBrush(key), drawBrush(key, canvas),
     colors(): [[label, [{ key, name, css }]]], color(), pickColor(key), ownColor(), setOwnColor(hex),
     size(): 0..1, setSize(0..1), sizePx(): how wide the brush is on the screen, sizeDone(),
     syms(): [{ key, name, icon }], sym(), pickSym(key),
     clear(), moved(), resetView(), hint(): text to show on the empty page, or null } */
export class DrawBar {
  constructor(app) {
    this.app = app; this.pops = {}; this.now = null;
    const { bar, btn } = buildBar(app.stage, [
      ['brushes', 'brush', 'Brushes', 'Pick a brush by its picture', () => { this.shut(); this.openBrushes(); }],
      ['colors', 'colors', 'Colors', 'Pick what the next strokes are drawn in', () => this.toggle('colors')],
      ['size', 'size', 'Size', 'How wide the brush is', () => this.toggle('size')],
      ['sym', 'sym', 'Symmetry', 'How the next strokes are repeated', () => this.toggle('sym')],
      ['clear', 'clear', 'Clear', 'Start over. Undo brings the drawing back', () => { this.shut(); app.clear(); this.sync(); }],
      ['view', 'view', 'Reset view', 'Show the whole page again', () => { this.shut(); app.resetView(); this.sync(); }]
    ]);
    this.bar = bar; this.btn = btn; btn.view.hidden = true;
    this.gallery = new Gallery({ host: document.body, title: 'Brushes', version: app.version, groups: () => app.brushes(), current: () => app.brush(), onPick: (k) => { app.pickBrush(k); this.sync(); } });
    this.dot = h('div', { class: 'db-dot', hidden: true }); this.hint = h('div', { class: 'db-hint', hidden: true }); app.stage.append(this.hint, this.dot);
    this.build(); for (const t of ['pointerdown', 'pointerup', 'wheel', 'dblclick']) for (const el of [bar, ...Object.values(this.pops)]) el.addEventListener(t, (e) => e.stopPropagation());
    app.stage.addEventListener('pointerdown', (e) => { if (!e.target.closest('.sb-bar, .db-pop')) this.shut(); }, true);   // drawing puts an open picker away
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.now) { e.preventDefault(); e.stopPropagation(); const b = btn[this.now]; this.shut(); b.focus(); } }, true);
    setInterval(() => this.sync(), 250);
  }
  pop(name, cls, ...kids) { const p = this.pops[name] = h('div', { class: 'sb-strip db-pop ' + cls, role: 'dialog', 'aria-label': this.btn[name].textContent, hidden: true }, ...kids); this.app.stage.append(p); return p; }
  build() {
    const app = this.app;
    const own = h('input', { type: 'color', 'aria-label': 'Any color' }); own.addEventListener('input', () => { app.setOwnColor(own.value); this.mark(); }); this.own = own;
    this.pop('colors', 'db-colors', ...app.colors().map(([label, list]) => h('div', { class: 'db-g' }, h('h4', { text: label }), h('div', { class: 'db-chips' },
      list.map((c) => { const b = h('button', { type: 'button', class: 'db-chip', 'data-key': c.key, title: c.name, 'aria-label': c.name, onclick: () => { app.pickColor(c.key); this.shut(); } }); b.style.background = c.css; if (c.text) b.textContent = c.text; return b; }),
      label === 'One color' ? h('label', { class: 'db-own', title: 'Any color' }, own, h('span', { text: 'Any…' })) : null))));
    const s = this.slide = h('input', { type: 'range', min: 0, max: 1, step: 0.005, 'aria-label': 'Brush size' });
    s.addEventListener('input', () => { app.setSize(+s.value); this.showDot(); }); s.addEventListener('change', () => { app.sizeDone(); this.hideDot(); }); s.addEventListener('pointerup', () => this.hideDot());
    this.pop('size', 'db-size', h('span', { class: 'db-small' }), s, h('span', { class: 'db-big' }));
    this.pop('sym', 'db-syms', ...app.syms().map((o) => { const b = h('button', { type: 'button', class: 'db-sym', 'data-key': o.key, onclick: () => { app.pickSym(o.key); this.mark(); this.shut(); } }); b.innerHTML = o.icon + '<span></span>'; b.lastChild.textContent = o.name; return b; }));
  }
  mark() {
    const c = this.app.color(), s = this.app.sym();
    this.pops.colors.querySelectorAll('.db-chip').forEach((b) => b.classList.toggle('cur', b.dataset.key === c));
    this.own.parentNode.classList.toggle('cur', c === 'own'); const hex = this.app.ownColor(); if (/^#[0-9a-f]{6}$/i.test(hex)) this.own.value = hex;
    this.pops.sym.querySelectorAll('.db-sym').forEach((b) => b.classList.toggle('cur', b.dataset.key === s));
  }
  toggle(name) {
    if (this.now === name) { this.shut(); return; }
    this.shut(); this.now = name; this.pops[name].hidden = false; this.btn[name].classList.add('on'); this.mark();
    if (name === 'size') { this.slide.value = this.app.size(); this.slide.focus({ preventScroll: true }); }
  }
  shut() { if (!this.now) return; this.pops[this.now].hidden = true; this.btn[this.now].classList.remove('on'); this.now = null; this.hideDot(); }
  showDot() { const d = Math.max(2, this.app.sizePx()); this.dot.hidden = false; this.dot.style.width = this.dot.style.height = d + 'px'; }
  hideDot() { this.dot.hidden = true; }
  openBrushes() {
    this.gallery.open(); const tiles = [...this.gallery.list.querySelectorAll('.sb-t')], jobs = [];
    for (const b of tiles) { const c = h('canvas', { width: 288, height: 180, class: 'sb-live' }); b.prepend(c); jobs.push([b.dataset.key, c]); }
    const next = () => { const t = performance.now(); while (this.gallery.isOpen && jobs.length && performance.now() - t < 14) { const [k, c] = jobs.shift(); try { this.app.drawBrush(k, c); } catch (e) { c.remove(); } } if (this.gallery.isOpen && jobs.length) requestAnimationFrame(next); };
    requestAnimationFrame(next);
  }
  sync() { const v = !this.app.moved(); if (this.btn.view.hidden !== v) this.btn.view.hidden = v; const t = this.app.hint ? this.app.hint() : null; if (this.hint.hidden !== !t) { this.hint.hidden = !t; if (t) this.hint.textContent = t; } }
  // room the buttons take at the bottom of the view
  room() { const r = this.bar.offsetHeight; return r ? this.app.stage.getBoundingClientRect().bottom - this.bar.getBoundingClientRect().top + 4 : 0; }
}
