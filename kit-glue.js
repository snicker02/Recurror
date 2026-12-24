/* Recurror on snicker-kit, the snicker02 controls (its own copy in kit/, with the Simple / My setup / Full setups). Every panel section
   becomes a kit section (a floating palette on desktop, a tab on phones); the kit turns its sliders, toggles, lists
   and colours into compact fields that drive the original inputs, so main.js keeps working as it is.
   MIT License, Copyright (c) 2026 Brad Stefanov (snicker02) */
const $ = (id) => document.getElementById(id);
const act = (a) => document.querySelector('#topbar [data-act="' + a + '"]');
// shared by the kit glue files: fit a rendered canvas to the size picked in the kit's Export panel and save it
function skFit(src, w, h, smooth) {
  if (src.width === w && src.height === h) return src;
  let cur = src, cw = src.width, ch = src.height;
  if (smooth !== false) {
    while (cw / 2 >= w && ch / 2 >= h) {
      const t = document.createElement('canvas'); t.width = Math.round(cw / 2); t.height = Math.round(ch / 2);
      const g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cur, 0, 0, t.width, t.height);
      cur = t; cw = t.width; ch = t.height;
    }
  }
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const g = out.getContext('2d'); g.imageSmoothingEnabled = smooth !== false; g.imageSmoothingQuality = 'high';
  g.drawImage(cur, 0, 0, w, h);
  return out;
}
function skSave(canvas, o, base) {
  return new Promise((res, rej) => canvas.toBlob((b) => {
    if (!b) { rej(new Error('encode failed')); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = base + '.' + o.ext;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); res();
  }, o.mime, o.quality));
}

function start() {
  if (!window.SnickerKit) {
    document.body.insertAdjacentHTML('afterbegin', '<p style="padding:30px;font:15px system-ui;color:#ddd;background:#111;margin:0">The controls (kit/snicker-kit.js) did not load.</p>');
    return;
  }
  const R = window.recurror;
  const stage = $('stage');
  stage.append($('tools'), $('status'));   // the tool strip and the status line ride on the drawing
  // Transparent export moves to Document; the kit's Export menu replaces Scale and Export PNG
  const docSec = [...document.querySelectorAll('#panel > details')].find((d) => /Document/.test(d.querySelector('summary').textContent));
  const tr = document.querySelector('#topbar [data-bind="ui.transparent"]').closest('label');
  const trRow = document.createElement('div'); trRow.className = 'row';
  const trLab = document.createElement('label'); trLab.textContent = 'Transparent export'; trLab.title = 'PNG / WebP exports keep the background see-through';
  const trIn = tr.querySelector('input'); trIn.dataset.label = 'Transparent export'; trRow.append(trLab, trIn); docSec.append(trRow);
  // a File section for the rest of the old header
  const file = document.createElement('details'); file.open = true; file.id = 'fileSection';
  file.innerHTML = '<summary>File</summary><div class="btns" data-item="btn.file" data-item-label="Import text, Demo, Clear layer"></div><p class="hint">Open / Save use Recurror .json documents. Export (top bar) saves the picture.</p>';
  ['importText', 'demo', 'clear'].forEach((a) => file.querySelector('.btns').append(act(a)));
  $('panel').prepend(file);
  const title = (d) => { const c = d.querySelector(':scope > summary').cloneNode(true); c.querySelectorAll('.hint').forEach((h) => h.remove()); return c.textContent.trim(); };
  const ICONS = { File: 'open', Eraser: 'heal', Shape: 'shape', Lasso: 'curve', Bucket: 'color', Layers: 'layers', Symmetry: 'swap', Recursion: 'sparkle',
    Warp: 'warp', Spline: 'curve', Stroke: 'brush', Brush: 'brush', Fill: 'color', Light: 'light', Document: 'preset', 'Reference picture': 'crop', Selection: 'tidy',
    '3D': 'camera', '3D brush': 'render', Video: 'anim' };
  const sections = [...document.querySelectorAll('#panel > details')].map((d, i) => {
    if (!d.id) d.id = 'sec' + i;
    const t = title(d);
    return { id: d.id, title: t, icon: ICONS[t] || 'dot', el: d };
  });
  // what Simple and My setup show: fields and button rows carry their own names (index.html)
  const B = R.bar.btn, on = 'On the picture', TOP = 'Top bar', chk = (b) => document.querySelector('#topbar [data-bind="' + b + '"]').closest('label');
  const levels = {
    simple: ['top.undo', 'top.export', 'bar.brushes', 'bar.colors', 'bar.size', 'bar.sym', 'bar.clear', 'bar.view'],
    labels: { export: 'Save' },
    save: async () => {   // Simple: one press, the picture at 2880 on its longer side
      const d = R.doc, s = 2880 / Math.max(d.width, d.height), w = Math.round(d.width * s), h = Math.round(d.height * s);
      try { await skSave(skFit(R.is3D ? R.exportView3D(w, h) : R.exportCanvas(s), w, h), { ext: 'png', mime: 'image/png' }, 'recurror'); kit.toast('Saved ' + w + ' × ' + h); } catch (e) { kit.toast('Saving did not work: ' + e.message); }
    },
    items: [
      { id: 'bar.brushes', label: 'Brushes', group: on, tip: '20 brushes, picked by their picture', els: [B.brushes] },
      { id: 'bar.colors', label: 'Colors', group: on, tip: 'What the next strokes are drawn in', els: [B.colors] },
      { id: 'bar.size', label: 'Size', group: on, tip: 'How wide the brush is', els: [B.size] },
      { id: 'bar.sym', label: 'Symmetry', group: on, tip: 'How the next strokes are repeated', els: [B.sym] },
      { id: 'bar.clear', label: 'Clear', group: on, tip: 'Starts over; Undo brings it back', els: [B.clear] },
      { id: 'bar.view', label: 'Reset view', group: on, tip: 'Shows once you have zoomed or moved', els: [B.view] },
      { id: 'hint', label: 'Tips and zoom level', group: on, tip: 'The line along the bottom', els: [$('status')] },
      ...[...document.querySelectorAll('#tools button')].map((b) => ({ id: 'tool.' + b.dataset.tool, label: b.querySelector('small').textContent, group: 'Drawing tools', tip: b.title.replace(/ \([A-Z][^)]*\)$/, ''), els: [b] })),
      { id: 'top.new', label: 'New', group: TOP, tip: 'Starts a new drawing', els: [act('new')] },
      { id: 'top.save', label: 'Save drawing', group: TOP, tip: 'A file you can open again and go on with', els: [act('save')] },
      { id: 'top.fit', label: 'Fit', group: TOP, tip: 'The whole page in view', els: [act('fit')] },
      { id: 'ui.snap', label: 'Snap', group: TOP, tip: 'To the guides, the center and the grid', els: [chk('ui.snap')] },
      { id: 'ui.showGuides', label: 'Guides', group: TOP, tip: 'The lines of the symmetry', els: [chk('ui.showGuides')] },
      { id: 'top.grid', label: 'Grid', group: TOP, tip: 'A drawing grid', els: [chk('doc.gridOn')] }
    ],
    note: false,   // a brush sets dozens of values: "hidden in use" would always be on
    onChange: () => { if (window.__kit) R.shown(); }
  };
  const kit = window.SnickerKit.create({
    app: 'Recurror', version: R.VERSION, levels, ownKeys: 'ef',
    viewer: stage,
    sections,
    presets: false,
    history: { undo: () => R.actions.undo(), redo: () => R.actions.redo(), state: () => ({ undo: !$('btnUndo').disabled, redo: !$('btnRedo').disabled }), keys: false },
    actions: {
      open: () => act('open').click(),
      shelf: window.SnickerShelf ? () => $('shelfBtn').click() : null
    },
    export: {
      formats: ['png', 'jpg', 'webp'], maxSize: 8192,
      // loop video: every frame rendered at the Video section's size, FPS and quality
      extra: [{ label: 'Record one loop · MP4', icon: 'anim', run: () => R.recordLoop('mp4') }, { label: 'Record one loop · WebM', icon: 'anim', run: () => R.recordLoop('webm') }],
      source: () => [R.doc.width, R.doc.height],
      run: async (o) => {
        try {
          const d = R.doc, s = Math.max(o.w / d.width, o.h / d.height);
          const c = R.is3D ? R.exportView3D(o.w, o.h) : R.exportCanvas(s);   // the 3D view renders at the picked size
          await skSave(skFit(c, o.w, o.h), o, 'recurror'); kit.toast('Saved ' + o.w + ' × ' + o.h);
        } catch (e) { kit.toast('Export failed: ' + e.message); }
      }
    },
    keys: [['B P V W C K E U L H', 'Tools: draw, pen, edit, width, centre, bucket, erase, shape, lasso, pan'], ['S / G / #', 'Snap, guides, grid'], ['F', 'Fit the view'],
      ['Ctrl+Z / Ctrl+Shift+Z', 'Undo / redo'], ['Ctrl+S / Ctrl+O', 'Save / open a .json document'], ['Ctrl+G', 'Group the selection']],
    about: 'Symmetry drawing with spline strokes, shading and recursion: draw on the left tool strip, then shape every copy with Symmetry, Recursion and Warp, and style it under Stroke, Brush, Fill and Light. 3D: give layers repeats behind, turn on the 3D view to see them as sheets in depth (hand tool, right drag or two fingers turn it) and draw facing the view; 3D brush adds height and extrusion; Video records a seamless loop as MP4 or WebM. Created with help from Claude AI.'
  });
  window.__kit = kit;
  ['new', 'save', 'fit'].forEach((a) => kit.addTop(act(a)));
  document.querySelectorAll('#topbar label.inline').forEach((l) => { if (l.querySelector('[data-bind="ui.snap"], [data-bind="ui.showGuides"], [data-bind="doc.gridOn"]')) kit.addTop(l); });
  $('topbar').hidden = true; $('main').hidden = true;
  kit.syncHistory();
  // tool sections start hidden or shown to match the current tool
  sections.forEach((S) => { if (S.el.dataset.show) kit.setSectionHidden(S.id, S.el.hidden); });
  R.shown();
}
(function wait(n) { if (window.recurror || n > 400) start(); else setTimeout(() => wait(n + 1), 25); })(0);
