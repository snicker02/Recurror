// Recurror — recursive mirror drawing with splines. App wiring, tools, UI.
import { floodRegion, traceRegion, keyhole } from './engine/bucket.js';
import { Renderer, levelWidth } from './engine/renderer.js';
import { drawOverlay, viewPoint, xformHandles } from './engine/overlay.js';
import { parseDocText, looksLikeDocText } from './engine/importtext.js';
import { cutByCapsules, offsetPolyline, simplifyRDP, pointInPoly } from './engine/pathops.js';
import { shapePoints } from './engine/shapes.js';
import { similarity, transformStroke, transformPlacement, canRotate, snapshot, restore as restoreStroke } from './engine/transform.js';
import {
  newDocument, makeStroke, touch, normaliseDoc, serialise, History,
  defaultStyle, defaultFill, defaultShape, defaultLayer, nextRev, newId, syncGroup,
} from './engine/document.js';
import { defaultSym, defaultRec, allTransformsCached, transformsFor, mobInverse, mobApply, mobScaleAt, hyperbolicValid, copyLimit, cropDomain, cropKeeps, symKey, CROP_MODES,
  IFS_PRESETS, IFS_MAX_MAPS, ifsMapsOf, ifsSeed, applyIfsPreset, motifVerts } from './engine/symmetry.js';
import { defaultWarp, warpActive, warpInverse, warpPoint, WARPS, WARP_LABELS } from './engine/warp.js';
import { simplify, nearestOnPolyline, pointInPolygon } from './engine/spline.js';
import { getSamples, isClosed, boundCircle } from './engine/geometry.js';
import { guidesCached, snapTo } from './engine/guides.js';
import { gridOf, gridSnapTargets, perspectiveLines, defaultVPs } from './engine/grid.js';
import { camera as camera3D, coverView, facingPlane, sheetModel, sheetMat, pickOnSheet, toScreen as sheetToNdc, planeModel, wrap180, D3_DEFAULTS } from './engine/space.js';
import { Recorder, recordingSupport } from './engine/recorder.js';

export const VERSION = '3.2.0';
import { DrawBar, symIcon } from './ui/drawbar.js?v=3.2.0';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const glCanvas = $('#gl');
const ovCanvas = $('#overlay');
const stage = $('#stage');
const octx = ovCanvas.getContext('2d');

let renderer = null;
try { renderer = new Renderer(glCanvas); renderer.onAsset = () => { dirty = true; }; }
catch (err) {
  const box = $('#glError');
  box.hidden = false;
  box.textContent = 'Recurror needs WebGL: ' + err.message;
  console.error(err);
}

let doc = newDocument();
const history = new History();
const tpl = {
  shape: defaultShape(), style: defaultStyle(), fill: defaultFill(),
  sym: defaultSym(doc.width, doc.height), rec: defaultRec(), warp: defaultWarp(),
};
const ui = { bucketCrop: false, bucketTol: 40, bucketGap: 3, bucketSym: true, bucketUnder: true, tool: 'draw', tapPoints: true, joinEnds: true, showGuides: true, snap: false, smooth: 2.5, stabilize: 0.3, exportScale: 1, transparent: false ,
  eraseSize: 14, eraseAll: false, shape: 'ellipse', shapeSides: 6, shapeInner: 0.45, shapeTurns: 3, shapeSweep: 180,
  lassoMode: 'select', echoN: 2, echoGap: 1.6, echoSide: 'both', refSave: true,
  gridSnap: 0.35, vpEdit: false,
  // loop video (Video section / Export panel)
  loopMotion: 'sway', loopLen: 6, recSize: '1080', recFps: '30', recQ: 'auto', recMbps: 40 };
// the bucket's own fill style (Bucket panel, bound as bfill.*); ui.bucketCol stays as a shorthand for colour A
ui.bucketFill = { mode: 'flat', colA: '#000000', colB: '#7dd3fc', angle: 90, scale: 24, thick: 0.4, lit: false, opacity: 1 };
Object.defineProperty(ui, 'bucketCol', { get: () => ui.bucketFill.colA, set: (v) => { ui.bucketFill.colA = v; }, enumerable: true });
const view = { zoom: 1, panX: 0, panY: 0, dpr: 1, cssW: 1, cssH: 1 };

let selection = [];          // selected strokes
let primary = null;          // the one the panel shows
let hover = null;
let handleHot = -1;
let widthHot = -1;
let preview = null;
let penPoints = [];
let penCloseHot = false;
let cursor = null;
let snapShow = null;
let marquee = null;
let drag = null;
let xformHot = -1;
let vpHot = -1;                      // vanishing point under the cursor                  // transform-box handle under the cursor
let xboxMemo = { key: '', box: null };
const COARSE = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
let spaceDown = false;
let dirty = true;
const pointers = new Map();
let pinch = null;
// Touch double-tap (mobile browsers do not reliably fire dblclick when touch-action is none).
let tapDown = null, lastTap = null, synthDblAt = -1e9;

const TAP_SLOP = 4;          // px: a press that moves less than this…
const TAP_MS = 400;          // …and lifts within this is a tap

const TPL_ROOTS = new Set(['shape', 'style', 'fill', 'sym', 'rec', 'warp']);
const GROUP_ROOTS = new Set(['sym', 'rec', 'warp']);
const MESH_ROOTS = new Set(['shape', 'style']);

const HINTS = {
  draw: 'Draw: drag to sketch · tap to place connected points (Enter / double-tap / right-click finishes, tap the first point to close) · [ ] width · S snap',
  pen: 'Pen: click control points · Enter / double-click / right-click to finish · click the first point to close · Backspace removes last',
  edit: 'Edit: click to select (Shift adds) · drag empty space to box-select · drag points · Alt- or right-click deletes a point · double-click inserts · box corners scale (Alt: from the opposite corner), knob rotates (Shift: 15° steps)',
  width: 'Width: drag outward from a control point to set its width · Alt-click resets it to 1',
  center: 'Centre: click or drag to place the symmetry centre (snaps to artboard landmarks when Snap is on)',
  pan: 'Pan: drag to move the view · wheel to zoom',
  bucket: 'Bucket: click a closed area to fill it (fills go under the lines) · click a fill again to recolour it · Gap closes small breaks in the lines (K)',
};
Object.assign(HINTS, {
  erase: 'Eraser: drag across lines to cut them (every symmetric copy is cut with them) · E',
  shape: 'Shape: drag to draw it · Shift: circle / square / 15° steps · Alt: from the centre · U',
  lasso: 'Lasso: draw round strokes to select them (Shift adds) · Fill mode fills the loop you draw · L',
});
const TOUCH_HINTS = {
  draw: 'Draw: drag to sketch · tap to place points, double-tap to finish · pinch to zoom',
  pen: 'Pen: tap control points · double-tap to finish · tap the first point to close',
  edit: 'Edit: tap to select · drag points · long-press a point to delete it · double-tap a stroke to insert one · drag box corners to scale, the knob to rotate',
  width: 'Width: drag outward from a control point to set its width',
  center: 'Centre: tap or drag to place the symmetry centre',
  pan: 'Pan: drag to move · pinch to zoom',
  bucket: 'Bucket: tap a closed area to fill it · tap a fill to recolour it · pinch to zoom',
  erase: 'Eraser: drag across lines to cut them (their symmetric copies too)',
  shape: 'Shape: drag to draw the shape chosen in the Shape panel',
  lasso: 'Lasso: draw round strokes to select them, or round an area to fill it (Fill mode)',
};
if (window.matchMedia && matchMedia('(pointer: coarse)').matches) Object.assign(HINTS, TOUCH_HINTS);

// presets reset the brush-shape modifiers first, so switching looks never inherits a leftover nib or dash
const SHAPE_RESET = { nibRatio: 1, jitter: 0, wobble: 0, dash: 'none', shadeEnds: 0, shadeEdge: 0, ink: 0, pool: 0, tooth: 0.5, spread: 0,
  d3Mode: 'flat', d3Slices: 1, d3Up: false, d3Top: 1, d3Twist: 0, d3Jit: 0 };
const PRESETS = {
  'Gilded tube': { mode: 'tube', colA: '#f2c46d', colB: '#c2410c', grad: 'along', width: 18, opacity: 1 },
  'Neon': { mode: 'neon', colA: '#22d3ee', colB: '#e879f9', grad: 'along', width: 22, glow: 1.2, taperStart: 0, taperEnd: 0, opacity: 1 },
  'Engraving': { mode: 'engrave', colA: '#e7e5e4', colB: '#a8a29e', grad: 'none', width: 30, lines: 8, opacity: 1 },
  'Silk ribbon': { mode: 'ribbon', colA: '#fda4af', colB: '#7c3aed', grad: 'none', twist: 0.5, width: 30, taperStart: 0.05, taperEnd: 0.05, opacity: 1 },
  'Chrome': { mode: 'chrome', colA: '#93c5fd', colB: '#78350f', grad: 'none', width: 20, opacity: 1 },
  'Ink': { mode: 'flat', colA: '#f5f5f4', colB: '#f5f5f4', grad: 'none', width: 6, pressure: 1, taperStart: 0.2, taperEnd: 0.4, opacity: 1 },
  'Celtic weave': { mode: 'tube', colA: '#fef3c7', colB: '#d97706', grad: 'none', width: 22, taperStart: 0, taperEnd: 0, overlap: 'weave', opacity: 1 },
  'Glow mist': { mode: 'glow', colA: '#60a5fa', colB: '#f472b6', grad: 'along', width: 60, glow: 0.6, opacity: 1 },
  'Enamel bevel': { mode: 'bevel', colA: '#34d399', colB: '#065f46', grad: 'across', width: 24, bevel: 0.5, opacity: 1 },
  'Airbrush': { mode: 'airbrush', colA: '#fef3c7', colB: '#fb923c', grad: 'along', width: 70, opacity: 0.5 },
  'Calligraphy': { mode: 'flat', colA: '#f5f5f4', colB: '#f5f5f4', grad: 'none', width: 26, nibRatio: 0.12, nibAngle: 40, pressure: 0.3, taperStart: 0.04, taperEnd: 0.08, opacity: 1 },
  'Brush pen': { mode: 'flat', colA: '#e7e5e4', colB: '#e7e5e4', grad: 'none', width: 16, pressure: 1, taperStart: 0.25, taperEnd: 0.45, jitter: 0.35, jitterScale: 40, opacity: 1 },
  'Rope': { mode: 'rope', colA: '#e9d5a1', colB: '#a16207', grad: 'none', width: 26, strands: 3, twist: 1.6, taperStart: 0, taperEnd: 0, opacity: 1 },
  'Pencil sketch': { mode: 'sketch', colA: '#d6d3d1', colB: '#d6d3d1', grad: 'none', width: 14, strands: 3, rough: 0.6, wobble: 0.25, wobbleScale: 160, taperStart: 0.1, taperEnd: 0.2, opacity: 0.9 },
  'Dry brush': { mode: 'drybrush', colA: '#f97316', colB: '#7c2d12', grad: 'along', width: 40, rough: 0.6, pressure: 0.5, taperStart: 0.05, taperEnd: 0.3, opacity: 1 },
  'Watercolour': { mode: 'watercolor', colA: '#60a5fa', colB: '#a78bfa', grad: 'along', width: 46, rough: 0.6, jitter: 0.3, jitterScale: 90, taperStart: 0.1, taperEnd: 0.2, opacity: 0.9 , spread: 26, wetEdge: 0.6, bloom: 0.55, granulate: 0.5, tooth: 0.5},
  'Pearls': { mode: 'tube', colA: '#f8fafc', colB: '#cbd5e1', grad: 'none', width: 20, dash: 'dot', dashGap: 26, taperStart: 0, taperEnd: 0, pressure: 0, opacity: 1 },
  'Dotted line': { mode: 'flat', colA: '#f5f5f4', colB: '#f5f5f4', grad: 'none', width: 7, dash: 'dot', dashGap: 14, taperStart: 0, taperEnd: 0, pressure: 0, opacity: 1 },
  'Dashed line': { mode: 'flat', colA: '#f5f5f4', colB: '#f5f5f4', grad: 'none', width: 6, dash: 'dash', dashLen: 26, dashGap: 14, taperStart: 0, taperEnd: 0, pressure: 0, cap: 'butt', opacity: 1 },
  'Neon outline': { mode: 'outline', colA: '#5eead4', colB: '#0ea5e9', grad: 'along', width: 26, outline: 0.28, taperStart: 0, taperEnd: 0, opacity: 1 },
  'Tangle strand': { mode: 'flat', colA: '#f7f5ef', colB: '#f7f5ef', grad: 'none', width: 34, pressure: 0, taperStart: 0, taperEnd: 0, cap: 'round', overlap: 'later',
    ink: 2.4, inkCol: '#0a0a0a', shadeEnds: 0.92, shadeLen: 1.5, shadeWhich: 'both', shadeEdge: 0.3, shadeSide: 0, shadeGrain: 0.3, shadeCol: '#2a2a2a', opacity: 1 },
  'Tangle tube': { mode: 'tube', colA: '#f5f5f4', colB: '#f5f5f4', grad: 'none', width: 30, pressure: 0, taperStart: 0, taperEnd: 0, cap: 'round', overlap: 'later',
    ink: 2, inkCol: '#0a0a0a', shadeEnds: 0.85, shadeLen: 1.2, shadeWhich: 'both', shadeEdge: 0, shadeSide: 0, shadeGrain: 0.3, shadeCol: '#1f1f1f', opacity: 1 },
  'Inked colour band': { mode: 'flat', colA: '#f472b6', colB: '#60a5fa', grad: 'along', width: 34, pressure: 0, taperStart: 0, taperEnd: 0, cap: 'round', overlap: 'later',
    ink: 2.4, inkCol: '#0a0a0a', shadeEnds: 0.6, shadeLen: 1.2, shadeWhich: 'both', shadeEdge: 0.25, shadeSide: 0, shadeGrain: 0.5, shadeCol: '#1e1b4b', opacity: 1 },
  'Fineliner': { mode: 'flat', colA: '#16161a', colB: '#16161a', grad: 'none', width: 3.5, pressure: 0.15, taperStart: 0.01, taperEnd: 0.02, cap: 'round', pool: 0.55, tooth: 0.2, opacity: 1 },
  'Fountain pen': { mode: 'flat', colA: '#1e2a5a', colB: '#1e2a5a', grad: 'none', width: 7, pressure: 0.5, taperStart: 0.03, taperEnd: 0.06, cap: 'round', nibRatio: 0.35, nibAngle: 35, pool: 0.8, tooth: 0.25, opacity: 1 },
  'Ink brush pen': { mode: 'flat', colA: '#111111', colB: '#111111', grad: 'none', width: 16, pressure: 0.85, taperStart: 0.15, taperEnd: 0.4, cap: 'round', pool: 0.6, jitter: 0.12, opacity: 1 },
  'Oil bristle': { mode: 'bristle', colA: '#c2410c', colB: '#f2c46d', grad: 'none', width: 34, pressure: 0.4, taperStart: 0.04, taperEnd: 0.12, cap: 'round', hairs: 22, dryness: 0.35, hairSpread: 0.6, hairBlend: 0.7, tooth: 0.5, overlap: 'later', opacity: 1 },
  'Gouache': { mode: 'bristle', colA: '#2563eb', colB: '#60a5fa', grad: 'none', width: 40, pressure: 0.3, taperStart: 0.03, taperEnd: 0.08, cap: 'round', hairs: 32, dryness: 0.15, hairSpread: 0.3, hairBlend: 0.35, tooth: 0.3, overlap: 'later', opacity: 1 },
  'Charcoal': { mode: 'stamp', colA: '#1c1917', colB: '#1c1917', grad: 'none', width: 16, pressure: 0.6, taperStart: 0, taperEnd: 0, cap: 'round', stampTip: 'chalk', stampSpacing: 0.12, stampScatter: 0.15, stampRot: 1, stampSizeJit: 0.25, stampFlow: 0.55, tooth: 0.7, overlap: 'blend', opacity: 1 },
  'Soft pastel': { mode: 'stamp', colA: '#f472b6', colB: '#f472b6', grad: 'none', width: 30, pressure: 0.5, taperStart: 0, taperEnd: 0, cap: 'round', stampTip: 'chalk', stampSpacing: 0.1, stampScatter: 0.2, stampRot: 1, stampSizeJit: 0.3, stampFlow: 0.45, tooth: 0.6, overlap: 'blend', opacity: 1 },
  'Spray paint': { mode: 'stamp', colA: '#22c55e', colB: '#22c55e', grad: 'none', width: 40, pressure: 0.3, taperStart: 0, taperEnd: 0, cap: 'round', stampTip: 'splatter', stampSpacing: 0.18, stampScatter: 0.9, stampRot: 1, stampSizeJit: 0.6, stampFlow: 0.8, tooth: 0.2, overlap: 'blend', opacity: 1 },
  'Sponge': { mode: 'stamp', colA: '#a855f7', colB: '#a855f7', grad: 'none', width: 48, pressure: 0.2, taperStart: 0, taperEnd: 0, cap: 'round', stampTip: 'sponge', stampSpacing: 0.55, stampScatter: 0.25, stampRot: 1, stampSizeJit: 0.3, stampFlow: 0.75, tooth: 0.4, overlap: 'blend', opacity: 1 },
  'Wet wash': { mode: 'watercolor', colA: '#2b6cb0', colB: '#7fb3e0', grad: 'along', width: 46, pressure: 0.4, taperStart: 0.05, taperEnd: 0.1, cap: 'round', rough: 0.4, spread: 48, wetEdge: 0.75, bloom: 0.7, granulate: 0.6, tooth: 0.5, opacity: 0.8 },
  'Celtic band': { knot: true, mode: 'flat', colA: '#e9d7a8', colB: '#e9d7a8', grad: 'none', width: 22, pressure: 0, taperStart: 0, taperEnd: 0, cap: 'round', overlap: 'weave', ink: 2.2, inkCol: '#2a1a0a', shadeEdge: 0.25, shadeGrain: 0.3, shadeCol: '#5a3d1a', opacity: 1 },
  'Celtic cord': { knot: true, mode: 'tube', colA: '#d4a017', colB: '#8b5a00', grad: 'across', width: 18, pressure: 0, taperStart: 0, taperEnd: 0, cap: 'round', overlap: 'weave', ink: 1.4, inkCol: '#2a1a0a', opacity: 1 },
  'Cross stitch': { mode: 'stitch', colA: '#fca5a5', colB: '#b91c1c', grad: 'none', width: 18, stitchSpacing: 12, stitchSlant: 0.9, taperStart: 0, taperEnd: 0, opacity: 1 },
  // 3D brushes: height above the sheet, extrude slices, standing up (see them turn in the 3D view)
  '3D column': { mode: 'tube', colA: '#e2e8f0', colB: '#64748b', grad: 'none', width: 22, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, d3Mode: 'flat', d3H: 260, d3Slices: 40, d3Top: 1, d3Shade: 0.45 },
  '3D pyramid': { mode: 'flat', colA: '#fcd34d', colB: '#fcd34d', grad: 'none', width: 10, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, d3H: 320, d3Slices: 32, d3Top: 0.04, d3Shade: 0.55 },
  '3D twisted tower': { mode: 'flat', colA: '#a78bfa', colB: '#a78bfa', grad: 'none', width: 8, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, d3H: 420, d3Slices: 36, d3Top: 0.55, d3Twist: 120, d3Shade: 0.5 },
  '3D rising tube': { mode: 'tube', colA: '#34d399', colB: '#065f46', grad: 'along', width: 20, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, d3Mode: 'rise', d3H: 500 },
  '3D wave ribbon': { mode: 'ribbon', colA: '#f472b6', colB: '#7c3aed', grad: 'none', width: 26, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, d3Mode: 'wave', d3H: 220, d3Waves: 3 },
  '3D wall': { mode: 'flat', colA: '#94a3b8', colB: '#94a3b8', grad: 'none', width: 70, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, ink: 1.5, d3Up: true },
  '3D star field': { mode: 'glow', colA: '#fde68a', colB: '#fde68a', grad: 'none', width: 10, pressure: 0, taperStart: 0, taperEnd: 0, opacity: 1, d3Mode: 'scatter', d3H: 700, d3Jit: 0 },
};

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------
let bar = null;            // the buttons on the picture (ui/drawbar.js)
let fitted = null;         // the view as Fit left it
const viewMoved = () => !!fitted && (Math.abs(view.zoom / fitted.z - 1) > 1e-3 || Math.abs(view.panX - fitted.x) > 0.5 || Math.abs(view.panY - fitted.y) > 0.5);
// which setups show a setting (kit/snicker-kit.js); drawing habits you can't see the switch for are off
const shows = (id) => !window.__kit || window.__kit.itemShown(id);
function resize() {
  const keep = fitted && !viewMoved();
  const r = stage.getBoundingClientRect();
  view.cssW = Math.max(1, r.width);
  view.cssH = Math.max(1, r.height);
  view.dpr = Math.min(window.devicePixelRatio || 1, 2);
  for (const c of [glCanvas, ovCanvas]) {
    c.width = Math.round(view.cssW * view.dpr);
    c.height = Math.round(view.cssH * view.dpr);
  }
  if (keep) fitView();
  dirty = true;
}

function fitView() {
  const room = bar ? bar.room() : 0, pad = room ? 20 : 40;   // the page ends above the buttons of Simple
  view.zoom = Math.max(0.02, Math.min((view.cssW - pad) / doc.width, (view.cssH - room - pad) / doc.height));
  view.panX = (view.cssW - doc.width * view.zoom) / 2;
  view.panY = (view.cssH - room - doc.height * view.zoom) / 2;
  fitted = { z: view.zoom, x: view.panX, y: view.panY };
  dirty = true;
  updateStatus();
}

function screenPos(e) { const r = ovCanvas.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; }
function toWorld(sx, sy) {
  if (d3on()) {
    // the 3D view: the point on the sheet being drawn on (a sheet facing the view, or the active layer's)
    const p = pickOnSheet(drawSheetMat(), (2 * sx) / view.cssW - 1, 1 - (2 * sy) / view.cssH);
    return p || { x: -1e7, y: -1e7 };
  }
  return { x: (sx - view.panX) / view.zoom, y: (sy - view.panY) / view.zoom };
}

// ---------------------------------------------------------------------------
// 3D view (after Kosmema): layers are sheets in depth, each with its repeats behind it; strokes drawn facing the
// view go on a sheet of their own, square to the screen as it was then
// ---------------------------------------------------------------------------
const d3on = () => !!(doc.d3 && doc.d3.on && renderer);
const D3_VIEW_KEYS = ['on', 'face', 'yaw', 'pitch', 'roll', 'fov', 'zoom', 'sway', 'swaySpeed'];
/** The camera for the view on screen (t: seconds, for Sway). */
function camNow(w = glCanvas.width, h = glCanvas.height) {
  return camera3D(doc, w, h, { t: performance.now() / 1000, activeLayer: activeLayer().id });
}
/** The sheet new strokes land on: one facing the view now, or the active layer's own. */
function drawSheetModel(C) {
  return doc.d3.face ? planeModel(facingPlane(C, activeLayer().id)) : sheetModel(C, { layer: activeLayer().id });
}
function drawSheetMat(C = camNow()) { return sheetMat(C, drawSheetModel(C)); }
/** Keep the 3D fields (turned by dragging) in step with doc.d3. */
function syncD3Fields() {
  for (const el of $$('[data-bind^="d3."]')) {
    const v = doc.d3[el.dataset.bind.slice(3)];
    if (el.type === 'checkbox') el.checked = !!v;
    else if (document.activeElement !== el) el.value = String(v);
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = fmt(+v, el);
  }
  dirty = true;
}
/** Turn and tilt by a drag (fractions of the view); past straight up or down the turn runs the other way. */
function orbitBy(yaw0, pitch0, dx, dy) {
  const flip = Math.abs(wrap180(pitch0)) > 90 ? -1 : 1;
  doc.d3.yaw = wrap180(yaw0 + dx * 200 * flip);
  doc.d3.pitch = wrap180(pitch0 + dy * 200);
}
/** Strokes made since the last commit go on the sheet facing the view (Draw facing the view). */
let knownIds = new Set();
function placeNewOnSheets() {
  if (d3on() && doc.d3.face) {
    const C = camNow();
    for (const s of doc.strokes) if (!knownIds.has(s.id) && !s.plane) s.plane = facingPlane(C, s.layer);
  }
  knownIds = new Set(doc.strokes.map((s) => s.id));
}
function drawOverlay3D(C) {
  const ctx = octx, dpr = view.dpr;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // a dashed frame round the sheet you draw on
  const m3 = drawSheetMat(C), pts = [];
  for (const [x, y] of [[0, 0], [doc.width, 0], [doc.width, doc.height], [0, doc.height]]) {
    const q = sheetToNdc(m3, x, y);
    if (!q) { pts.length = 0; break; }
    pts.push([((q.x + 1) / 2) * view.cssW, ((1 - q.y) / 2) * view.cssH]);
  }
  if (pts.length) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.setLineDash([6, 5]); ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(125, 211, 252, 0.75)'; ctx.stroke();
    ctx.setLineDash([]);
  }
  if (cursorS && effectiveTool() !== 'pan') {
    const [x, y] = [cursorS.sx, cursorS.sy];
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.lineTo(x - 2, y); ctx.moveTo(x + 2, y); ctx.lineTo(x + 8, y);
    ctx.moveTo(x, y - 8); ctx.lineTo(x, y - 2); ctx.moveTo(x, y + 2); ctx.lineTo(x, y + 8); ctx.stroke();
  }
}
let cursorS = null;   // the pointer in screen units (3D view crosshair)
function toScreen(x, y) { return { sx: x * view.zoom + view.panX, sy: y * view.zoom + view.panY }; }

function zoomAt(sx, sy, k) {
  const z = Math.max(0.02, Math.min(40, view.zoom * k));
  k = z / view.zoom;
  view.panX = sx - (sx - view.panX) * k;
  view.panY = sy - (sy - view.panY) * k;
  view.zoom = z;
  dirty = true;
  updateStatus();
}

// ---------------------------------------------------------------------------
// Layers / selection helpers
// ---------------------------------------------------------------------------
const layerById = (id) => doc.layers.find((l) => l.id === id);
const activeLayer = () => layerById(doc.activeLayer) || doc.layers[doc.layers.length - 1];
const editable = (s) => { const l = layerById(s.layer); return l && l.visible && !l.locked; };

/** Strokes in visual stacking order, topmost first. */
function strokesTopFirst() {
  const out = [];
  for (let li = doc.layers.length - 1; li >= 0; li--) {
    const L = doc.layers[li];
    for (let i = doc.strokes.length - 1; i >= 0; i--) if (doc.strokes[i].layer === L.id) out.push(doc.strokes[i]);
  }
  return out;
}

function activeSym() { return primary ? primary.sym : tpl.sym; }
function activeRec() { return primary ? primary.rec : tpl.rec; }
function activeWarp() { return primary ? primary.warp : tpl.warp; }

function setSelection(list, prim) {
  selection = list.filter((s, i, a) => s && a.indexOf(s) === i);
  primary = prim && selection.includes(prim) ? prim : selection[selection.length - 1] || null;
  if (primary) { loadTemplateFrom(primary); doc.activeLayer = primary.layer; }
  hover = null;
  refreshPanel();
  dirty = true;
}

function membersOf(s) { return s.group ? doc.strokes.filter((t) => t.group === s.group && editable(t)) : [s]; }

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function draw() {
  if (renderer) {
    const W = glCanvas.width, H = glCanvas.height;
    const z = view.zoom * view.dpr;
    const px = view.panX * view.dpr, py = view.panY * view.dpr;
    const viewMat = new Float32Array([2 * z / W, 0, 0, 0, -2 * z / H, 0, 2 * px / W - 1, 1 - 2 * py / H, 1]);
    const x0 = Math.max(0, Math.floor(px)), x1 = Math.min(W, Math.ceil(px + doc.width * z));
    const y0 = Math.max(0, Math.floor(py)), y1 = Math.min(H, Math.ceil(py + doc.height * z));
    const artRect = [x0, Math.max(0, H - y1), Math.max(0, x1 - x0), Math.max(0, y1 - y0)];
    try {
      if (d3on()) {
        const C = camNow(W, H);
        if (preview) { if (doc.d3.face) preview.plane = facingPlane(C, activeLayer().id); else delete preview.plane; }
        renderer.render(doc, {
          viewMat: coverView(doc, W, H, false), pxWorld: doc.width / W, width: W, height: H, artRect: null,
          outside: [0.043, 0.047, 0.059, 1], transparent: false, cam: C,
          extra: preview ? [{ stroke: preview, layer: activeLayer().id }] : [],
        });
        updateLiveInfo();
        drawOverlay3D(C);
        return;
      }
      if (preview) delete preview.plane;
      renderer.render(doc, {
        viewMat, pxWorld: 1 / z, width: W, height: H, artRect,
        outside: [0.043, 0.047, 0.059, 1], transparent: false,
        extra: preview ? [{ stroke: preview, layer: activeLayer().id }] : [],
        reference: refQuad(),
      });
    } catch (err) { console.error(err); }
    updateLiveInfo();
  }
  const tool = effectiveTool();
  drawOverlay(octx, {
    view, doc, guides: ui.showGuides ? guidesCached(activeSym(), activeRec(), activeWarp(), doc.width, doc.height) : null,
    showGuides: ui.showGuides, selection, primary, hover, handleHot, widthHot,
    penPoints: penPoints.map((p) => viewPointTpl(p)), penCloseHot, cursor, tool, brushWidth: tpl.style.width,
    marquee, snap: snapShow, grid: gridOf(doc), vpHot, xbox: tool === 'edit' ? xformBox() : null,
    eraser: tool === 'erase' && cursor ? { x: cursor.x, y: cursor.y, r: ui.eraseSize } : null,
    lasso: lassoPath, lassoFill: ui.lassoMode === 'fill',
  });
}

function viewPointTpl(p) { return warpActive(tpl.warp) ? warpPoint(tpl.warp, +tpl.sym.cx, +tpl.sym.cy, p.x, p.y) : p; }

function frame() {
  requestAnimationFrame(frame);
  if (d3on() && doc.d3.sway > 0 && !videoRec.active) dirty = true;   // Sway rocks the 3D view on its own
  if (!dirty) return;
  dirty = false;
  draw();
}

function effectiveTool() { return spaceDown ? 'pan' : ui.tool; }

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------
function commit() {
  placeNewOnSheets();
  history.push(doc);
  updateUndo();
  updateStatus();
  renderLayers();
}

function restore(d) {
  if (!d) return;
  const ids = selection.map((s) => s.id), pid = primary && primary.id;
  // undo / redo never move the camera: the 3D view stays as it is now
  if (doc.d3 && d.d3) for (const k of D3_VIEW_KEYS) d.d3[k] = doc.d3[k];
  doc = d;
  knownIds = new Set(doc.strokes.map((s) => s.id));
  syncD3Fields();
  const sel = doc.strokes.filter((s) => ids.includes(s.id));
  setSelection(sel, doc.strokes.find((s) => s.id === pid));
  updateUndo();
  updateStatus();
  renderLayers();
}

function updateUndo() {
  $('#btnUndo').disabled = !history.canUndo();
  $('#btnRedo').disabled = !history.canRedo();
  if (window.__kit) window.__kit.syncHistory();
}

// ---------------------------------------------------------------------------
// Panel binding
// ---------------------------------------------------------------------------
function getSource(root) {
  if (TPL_ROOTS.has(root)) return tpl[root];
  if (root === 'bfill') return ui.bucketFill;
  if (root === 'layer') return activeLayer();
  if (root === 'ref') return doc.ref || null;
  if (root === 'light') return doc.light;
  if (root === 'doc') return doc;
  if (root === 'd3') return doc.d3;
  if (root === 'ui') return ui;
  return null;
}

function readEl(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.type === 'range' || el.type === 'number') return parseFloat(el.value);
  if (el.tagName === 'SELECT' && el.dataset.bind === 'ui.exportScale') return parseFloat(el.value);
  return el.value;
}

function fmt(v, el) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return String(v);
  const step = el && el.step ? String(el.step) : '';
  const dec = step.includes('.') ? Math.min(3, step.split('.')[1].length) : (step ? 0 : 2);
  return v.toFixed(Math.abs(v) >= 100 ? Math.min(dec, 1) : dec);
}

function setValue(path, v) {
  const [root, key] = path.split('.');
  const src = getSource(root);
  if (!src) return;
  src[key] = v;
  if (TPL_ROOTS.has(root)) {
    for (const s of selection) {
      s[root][key] = v;
      if (MESH_ROOTS.has(root)) touch(s);
    }
    if (GROUP_ROOTS.has(root)) {
      for (const gid of new Set(selection.map((s) => s.group).filter(Boolean))) {
        const g = doc.groups.find((x) => x.id === gid);
        if (!g) continue;
        g[root][key] = v;
        for (const s of doc.strokes) if (s.group === gid) s[root][key] = v;
      }
    }
  }
  if (root === 'ui' && key === 'snap' && !v) snapShow = null;
  // keep every control bound to the same value in step (e.g. Grid in the top bar and the Document panel)
  for (const el of $$(`[data-bind="${path}"]`)) {
    if (el.type === 'checkbox') el.checked = !!v;
    else if (document.activeElement !== el) el.value = String(v);
  }
  if (root === 'd3') updateCursorClass();
  updateVisibility();
  dirty = true;
}

function refreshPanel() {
  for (const el of $$('[data-bind]')) {
    const [root, key] = el.dataset.bind.split('.');
    const src = getSource(root);
    if (!src) continue;
    const v = src[key];
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = String(v);
    const out = el.parentElement.querySelector('output');
    if (out) out.textContent = fmt(+v, el);
  }
  const ds = $('#docSize');
  ds.value = `${doc.width}x${doc.height}`;
  if (!ds.value) {
    const opt = document.createElement('option');
    opt.value = `${doc.width}x${doc.height}`; opt.textContent = `${doc.width} × ${doc.height}`;
    ds.appendChild(opt); ds.value = opt.value;
  }
  refreshIfs();
  updateVisibility();
  updateSelectionInfo();
  updateInfo();
  renderLayers();
}

function updateVisibility() {
  for (const el of $$('[data-show]')) {
    el.hidden = !el.dataset.show.split('&').every((cond) => {
      const [path, list] = cond.split('=');
      const [root, key] = path.split('.');
      const src = getSource(root);
      return src && list.split('|').includes(String(src[key]));
    });
    // a tool's own section (Eraser, Shape, Lasso, Bucket) is a kit section: hide it in the rail too
    if (el.tagName === 'DETAILS' && el.id && window.__kit) window.__kit.setSectionHidden(el.id, el.hidden);
  }
}

function updateInfo() {
  const sym = activeSym(), rec = activeRec();
  const motif = rec && rec.mode === 'motif' ? (primary ? motifVerts(getSamples(primary)) : null) : null;
  const xs = allTransformsCached(sym, rec, doc.width, doc.height, motif);
  const recEl = $('#recInfo');
  if (!rec || rec.mode === 'off') recEl.textContent = '';
  else if (rec.mode === 'motif' && !motif) {
    recEl.textContent = primary ? 'This stroke has no length between its ends (a closed loop?) — motif needs an open stroke.'
      : 'Each stroke uses its own shape as the motif: draw one, or select one to see its copy count.';
  } else {
    const shown = xs.hideBelow ? xs.filter((t) => t.level >= xs.hideBelow).length : xs.length;
    recEl.textContent = `${shown.toLocaleString()} copies per stroke across ${xs.hideBelow ? 'the deepest of ' : ''}${xs.levels + 1} level${xs.levels ? 's' : ''}`
      + (rec.mode === 'motif' ? ` (${motif.length - 1} segment${motif.length > 2 ? 's' : ''} in this stroke).` : '.');
    if (xs.capped) {
      const tip = sym.mode === 'wallpaper' || sym.mode === 'frieze' ? 'larger cells, a smaller group or less depth'
        : sym.mode === 'hyperbolic' ? 'a lower tiling depth or less recursion depth' : 'less depth';
      recEl.textContent += ` Level ${xs.levels + 1} would need ${xs.needed.toLocaleString()} copies (limit ${copyLimit().toLocaleString()}) — try ${tip}.`;
    }
  }
  recEl.classList.toggle('warn', !!(rec && rec.mode !== 'off' && xs.capped));
  let t = `${xs.length} cop${xs.length === 1 ? 'y' : 'ies'} per stroke`;
  if (sym.mode === 'hyperbolic') {
    const p = Math.round(sym.hp), q = Math.round(sym.hq);
    t = hyperbolicValid(p, q)
      ? `{${p},${q}}: ${p}-gons, ${q} meeting at each vertex · ${t}. Draw inside the disk.`
      : `{${p},${q}} isn't hyperbolic (needs 1/p + 1/q < 1/2) — using a larger q. ${t}.`;
  } else if (sym.mode === 'wallpaper') t = `Group ${sym.wp} · ${t} (copies cover the artboard).`;
  else if (sym.mode === 'frieze') t = `Frieze ${sym.fr} · ${t} (copies run the length of the strip).`;
  else if (sym.mode === 'inversion') t = `Reflections through ${Math.round(sym.invK)} circle(s)${+sym.invHub > 0 ? ' + hub' : ''} · ${t}.`;
  else t += '.';
  $('#symInfo').textContent = t;
}

let lastLive = '';
function updateLiveInfo() {
  const el = $('#weaveInfo');
  let txt = '';
  if (primary && primary.style.overlap === 'weave' && renderer) {
    const m = renderer.meshes.get(primary.id);
    if (m && m.weaveInfo) {
      const w = m.weaveInfo;
      txt = w.crossings
        ? `Weave: ${w.crossings} crossing pairs, over/under alternates at ${w.kept} of ${w.alternations} steps along the strand.`
        : 'Weave: this stroke and its copies don\'t cross yet.';
    }
  }
  if (txt !== lastLive) { lastLive = txt; el.textContent = txt; el.hidden = !txt; }
  const st = renderer ? renderer.stats : null;
  if (st) $('#stats').textContent = `${doc.strokes.length} strokes · ${st.copiesDrawn} copies drawn${st.copiesCulled ? ` (${st.copiesCulled} culled)` : ''} · ${doc.width}×${doc.height}`;
}

function updateSelectionInfo() {
  const info = $('#selInfo');
  const on = selection.length > 0;
  for (const b of $$('#selSection button')) b.disabled = !on;
  $('#moveLayer').disabled = !on;
  if (!on) { info.textContent = 'Nothing selected — Edit (V): click a stroke, Shift-click to add, drag to box-select. The panel edits the whole selection.'; return; }
  const g = primary && primary.group ? doc.groups.find((x) => x.id === primary.group) : null;
  const copies = transformsFor(primary.sym, primary.rec, doc.width, doc.height, null, getSamples(primary)).length;
  info.textContent = `${selection.length} selected` + (g ? ` · grouped (${doc.strokes.filter((s) => s.group === g.id).length} strokes share symmetry/recursion/warp)` : '') +
    ` · primary has ${primary.points.length} points, ${copies} copies`;
  const ml = $('#moveLayer');
  ml.replaceChildren(...doc.layers.slice().reverse().map((l) => Object.assign(document.createElement('option'), { value: l.id, textContent: l.name })));
  ml.value = primary.layer;
}

// ---- fractal (IFS) maps: an editor for the list in rec.maps ----
/** Every recursion record the panel edits: the template, the selection and their groups. */
function recTargets() {
  const out = [tpl.rec];
  for (const s of selection) out.push(s.rec);
  for (const gid of new Set(selection.map((s) => s.group).filter(Boolean))) {
    const g = doc.groups.find((x) => x.id === gid);
    if (!g) continue;
    out.push(g.rec);
    for (const s of doc.strokes) if (s.group === gid) out.push(s.rec);
  }
  return [...new Set(out)];
}
function setRec(fields) {
  for (const r of recTargets()) Object.assign(r, clone(fields));
  updateInfo(); updateSelectionInfo();
  dirty = true;
}
function refreshIfs() {
  const rec = activeRec();
  if (!rec) return;
  const maps = ifsMapsOf(rec);
  const i = Math.max(0, Math.min(maps.length - 1, Math.round(+rec.mapSel || 0)));
  const ps = $('#ifsPreset');
  ps.value = IFS_PRESETS[rec.ifs] ? rec.ifs : 'custom';
  const sel = $('#ifsMapSel');
  if (sel.options.length !== maps.length) sel.replaceChildren(...maps.map((_, k) => Object.assign(document.createElement('option'), { value: k, textContent: `${k + 1} of ${maps.length}` })));
  sel.value = String(i);
  $('#ifsAdd').disabled = maps.length >= IFS_MAX_MAPS;
  $('#ifsDel').disabled = maps.length <= 1;
  for (const el of $$('[data-ifs]')) {
    const v = maps[i][el.dataset.ifs];
    if (el.type === 'checkbox') el.checked = !!v;
    else {
      if (document.activeElement !== el) el.value = String(v);
      const out = el.parentElement.querySelector('output');
      if (out) out.textContent = fmt(+v, el);
    }
  }
}
function bindIfs() {
  const ps = $('#ifsPreset');
  for (const [k, p] of Object.entries(IFS_PRESETS)) ps.appendChild(Object.assign(document.createElement('option'), { value: k, textContent: p.label }));
  ps.appendChild(Object.assign(document.createElement('option'), { value: 'custom', textContent: 'Custom' }));
  ps.addEventListener('change', () => {
    if (!IFS_PRESETS[ps.value]) { setRec({ ifs: 'custom' }); return; }
    setRec(applyIfsPreset({}, ps.value));
    refreshPanel(); commit();
  });
  $('#ifsMapSel').addEventListener('change', (e) => { setRec({ mapSel: +e.target.value }); refreshIfs(); });
  const editMaps = (fn, sel) => {
    const rec = activeRec();
    const maps = ifsMapsOf(rec);
    const i = Math.max(0, Math.min(maps.length - 1, Math.round(+rec.mapSel || 0)));
    fn(maps, i);
    setRec({ maps, ifs: 'custom', mapSel: sel ?? Math.min(i, maps.length - 1) });
  };
  $('#ifsAdd').addEventListener('click', () => {
    editMaps((maps, i) => { if (maps.length < IFS_MAX_MAPS) maps.push({ ...maps[i], x: -maps[i].x || 0.3, y: maps[i].y }); }, ifsMapsOf(activeRec()).length);
    refreshIfs(); commit();
  });
  $('#ifsDel').addEventListener('click', () => {
    editMaps((maps, i) => { if (maps.length > 1) maps.splice(i, 1); });
    refreshIfs(); commit();
  });
  for (const el of $$('[data-ifs]')) {
    el.addEventListener('input', () => {
      editMaps((maps, i) => { maps[i][el.dataset.ifs] = el.type === 'checkbox' ? el.checked : parseFloat(el.value); });
      refreshIfs();
    });
    el.addEventListener('change', () => commit());
  }
}

function bindPanel() {
  bindIfs();
  for (const el of $$('[data-bind]')) {
    el.addEventListener('input', () => {
      const v = readEl(el);
      setValue(el.dataset.bind, v);
      const out = el.parentElement.querySelector('output');
      if (out) out.textContent = fmt(v, el);
      if (/^(sym|rec|warp)\./.test(el.dataset.bind)) { updateInfo(); updateSelectionInfo(); }
    });
    el.addEventListener('change', () => {
      if (el.dataset.bind.split('.')[0] !== 'ui') commit();
      dirty = true;
    });
  }
  const preset = $('#preset');
  for (const name of Object.keys(PRESETS)) preset.appendChild(Object.assign(document.createElement('option'), { value: name, textContent: name }));
  preset.addEventListener('change', () => {
    const pr = PRESETS[preset.value];
    if (!pr) return;
    const { knot, ...p } = pr;
    Object.assign(tpl.style, SHAPE_RESET, p);
    for (const s of selection) { Object.assign(s.style, SHAPE_RESET, p); touch(s); }
    lastBrush = '';
    // knot presets weave the whole layer
    const L = activeLayer();
    if (knot && !L.knot) { L.knot = true; flashHint(`“${L.name}” is now a knot layer: every strand in it weaves over and under the others.`); }
    if (selection.length || knot) commit();
    preset.value = '';
    refreshPanel();
  });
  $('#docSize').addEventListener('change', (e) => {
    const [w, h] = e.target.value.split('x').map(Number);
    if (!w || !h) return;
    const oldCx = doc.width / 2, oldCy = doc.height / 2;
    doc.width = w; doc.height = h;
    if (Math.abs(tpl.sym.cx - oldCx) < 1 && Math.abs(tpl.sym.cy - oldCy) < 1) { tpl.sym.cx = w / 2; tpl.sym.cy = h / 2; }
    commit(); fitView(); refreshPanel();
  });
  $('#moveLayer').addEventListener('change', (e) => {
    for (const s of selection) s.layer = e.target.value;
    doc.activeLayer = e.target.value;
    commit(); refreshPanel();
  });
  const wt = $('#warpType');
  for (const w of WARPS) wt.appendChild(Object.assign(document.createElement('option'), { value: w, textContent: WARP_LABELS[w] }));
}

function loadTemplateFrom(s) {
  for (const k of TPL_ROOTS) tpl[k] = clone(s[k]);
}

// ---------------------------------------------------------------------------
// Layers panel
// ---------------------------------------------------------------------------
function renderLayers() {
  const box = $('#layersList');
  const rows = doc.layers.map((L) => {
    const row = document.createElement('div');
    row.className = 'layer' + (L.id === doc.activeLayer ? ' active' : '');
    const n = doc.strokes.filter((s) => s.layer === L.id).length;
    row.innerHTML = `<div class="top"><button class="eye${L.visible ? '' : ' off'}" title="Show / hide">👁</button><button class="lock${L.locked ? '' : ' off'}" title="Lock">🔒</button><span class="name"></span><span class="count">${n}</span></div>
      <div class="bot"><input type="range" min="0" max="1" step="0.01"><output></output><select>${['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add', 'difference'].map((b) => `<option value="${b}">${b}</option>`).join('')}</select></div>`;
    row.querySelector('.name').textContent = L.name;
    const op = row.querySelector('input'), out = row.querySelector('output'), bl = row.querySelector('select');
    op.value = L.opacity; out.textContent = Math.round(L.opacity * 100) + '%'; bl.value = L.blend || 'normal';
    row.addEventListener('click', (e) => {
      if (e.target.closest('input,select,button')) return;
      if (doc.activeLayer !== L.id) { doc.activeLayer = L.id; renderLayers(); }
    });
    row.querySelector('.eye').addEventListener('click', () => { L.visible = !L.visible; if (!L.visible) dropFromSelection(L.id); commit(); dirty = true; });
    row.querySelector('.lock').addEventListener('click', () => { L.locked = !L.locked; if (L.locked) dropFromSelection(L.id); commit(); });
    row.querySelector('.name').addEventListener('dblclick', (e) => {
      const span = e.currentTarget, inp = Object.assign(document.createElement('input'), { value: L.name });
      span.replaceChildren(inp); inp.focus(); inp.select();
      const done = () => { L.name = inp.value.trim() || L.name; commit(); };
      inp.addEventListener('keydown', (k) => { if (k.key === 'Enter') inp.blur(); if (k.key === 'Escape') { inp.value = L.name; inp.blur(); } k.stopPropagation(); });
      inp.addEventListener('blur', done);
    });
    op.addEventListener('input', () => { L.opacity = +op.value; out.textContent = Math.round(L.opacity * 100) + '%'; dirty = true; });
    op.addEventListener('change', () => commit());
    bl.addEventListener('change', () => { L.blend = bl.value; commit(); dirty = true; });
    return row;
  });
  box.replaceChildren(...rows);
}

function dropFromSelection(layerId) {
  if (selection.some((s) => s.layer === layerId)) setSelection(selection.filter((s) => s.layer !== layerId), primary && primary.layer !== layerId ? primary : null);
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------
function setTool(t) {
  if (penPoints.length && !((ui.tool === 'pen' || ui.tool === 'draw') && (t === 'pen' || t === 'draw'))) finishPen(false);
  const was = ui.tool;
  ui.tool = t;
  updateVisibility();
  // picking a tool with its own settings opens their palette (their tab on a phone)
  const toolSection = { bucket: '#bucketSection', erase: '#eraseSection', shape: '#shapeSection', lasso: '#lassoSection' }[t];
  if (toolSection && was !== t && window.__kit) window.__kit.openSection(toolSection.slice(1), true);
  for (const b of $$('#tools button')) b.classList.toggle('active', b.dataset.tool === t);
  hover = null; handleHot = -1; widthHot = -1; xformHot = -1; snapShow = null;
  updateCursorClass();
  $('#hint').textContent = HINTS[t] || '';
  dirty = true;
}

function flashHint(msg) {
  if (!shows('hint')) { window.__kit.toast(msg); return; }
  const h = $('#hint');
  h.textContent = msg;
  h.style.color = '#fbbf24';
  clearTimeout(flashHint.t);
  flashHint.t = setTimeout(() => { h.style.color = ''; h.textContent = HINTS[ui.tool] || ''; }, 2200);
}

function updateCursorClass() {
  const t = effectiveTool();
  ovCanvas.className = '';
  if (d3on()) {   // the 3D view draws its own crosshair; the hand turns the view
    ovCanvas.classList.add(drag && drag.kind === 'orbit' ? 'panning' : t === 'pan' ? 'pan' : 'erase');
    return;
  }
  if (t === 'pan') ovCanvas.classList.add(drag && drag.kind === 'pan' ? 'panning' : 'pan');
  else if (vpHot >= 0 || (drag && drag.kind === 'vp')) ovCanvas.classList.add('move');
  else if (t === 'edit') {
    const xh = drag && drag.kind === 'xform' ? drag.handle : xformHot;
    ovCanvas.classList.add(xh === 'rot' ? 'rotate' : xh === 0 || xh === 2 ? 'nwse' : xh === 1 || xh === 3 ? 'nesw' : hover && handleHot < 0 ? 'move' : 'edit');
  }
  else if (t === 'width') ovCanvas.classList.add('width');
  else if (t === 'bucket') ovCanvas.classList.add('bucket');
  else if (t === 'erase') ovCanvas.classList.add('erase');
  else if (t === 'shape' || t === 'lasso') ovCanvas.classList.add('cross');
}

function makePreview(points, overrides = {}) {
  const s = makeStroke(points, tpl, activeLayer().id);
  s.id = '__preview';
  Object.assign(s.shape, overrides);
  return s;
}

/** World → pre-warp position for a stroke whose warp is w (identity copy). */
function unwarp(warp, sym, x, y, guess) {
  return warpActive(warp) ? warpInverse(warp, +sym.cx, +sym.cy, x, y, guess) : { x, y };
}

function warpScaleAt(warp, sym, x, y) {
  if (!warpActive(warp)) return 1;
  const h = Math.max(1e-2, warp.scale * 1e-4), cx = +sym.cx, cy = +sym.cy;
  const f = warpPoint(warp, cx, cy, x, y), fx = warpPoint(warp, cx, cy, x + h, y), fy = warpPoint(warp, cx, cy, x, y + h);
  return Math.sqrt(Math.abs(((fx.x - f.x) * (fy.y - f.y) - (fy.x - f.x) * (fx.y - f.y)) / (h * h)));
}

const invCache = new WeakMap();
function inverses(xs) {
  let v = invCache.get(xs);
  if (!v) { v = xs.map((t) => mobInverse(t.mob)); invCache.set(xs, v); }
  return v;
}

/** A copy's line width relative to the stroke's (local units): width per level, and kept widths. */
function lineScale(rec, L, sc) {
  if (!rec || rec.mode === 'off') return 1;
  return levelWidth(rec, L) / (rec.keep ? Math.max(1e-6, sc) : 1);
}

const boundCache = new Map();
function bound(s) {
  const c = boundCache.get(s.id);
  if (c && c.rev === s.rev) return c.b;
  const b = boundCircle(s);
  boundCache.set(s.id, { rev: s.rev, b });
  return b;
}

/** Hit test across every copy of every editable stroke, topmost first. */
const cropMemo = new Map();
function cropOf(s) {
  const key = s.rev + '|' + symKey(s.sym, doc.width, doc.height) + '|' + s.sym.hR + '|' + (s.cropAt ? s.cropAt.x + ',' + s.cropAt.y : '');
  const hit = cropMemo.get(s.id);
  if (hit && hit.key === key) return hit.D;
  const D = cropDomain(s.sym, getSamples(s), doc.width, doc.height, s.cropAt || null);
  if (cropMemo.size > 2000) cropMemo.clear();
  cropMemo.set(s.id, { key, D });
  return D;
}

function hitTest(wx, wy, slopPx = 5) {
  const slop = slopPx / view.zoom;
  for (const s of strokesTopFirst()) {
    if (!editable(s)) continue;
    const crop = s.sym.crop ? cropOf(s) : null;     // parts cut away by Crop to cell aren't there to hit
    const xs = transformsFor(s.sym, s.rec, doc.width, doc.height, crop ? { x: crop.c[0], y: crop.c[1] } : bound(s), getSamples(s));
    const inv = inverses(xs);
    let pre = { x: wx, y: wy }, ws = 1;
    if (warpActive(s.warp)) {
      pre = unwarp(s.warp, s.sym, wx, wy);
      const back = warpPoint(s.warp, +s.sym.cx, +s.sym.cy, pre.x, pre.y);
      if (Math.hypot(back.x - wx, back.y - wy) > 2 / view.zoom) continue;
      ws = warpScaleAt(s.warp, s.sym, pre.x, pre.y) || 1;
    }
    const b = bound(s);
    const closed = isClosed(s);
    const hasFill = closed && s.fill.mode !== 'none' && s.fill.opacity > 0;
    let wmax = 1;
    for (const p of s.points) wmax = Math.max(wmax, p.w ?? 1);
    const hwLocal = s.style.mode === 'none' ? 0 : s.style.width * 0.5 * wmax;
    const sm = getSamples(s);
    for (let k = 0; k < xs.length; k++) {
      if (xs[k].level < (xs.hideBelow || 0)) continue;   // levels not drawn (deepest-only recursion)
      const l = mobApply(inv[k], pre.x, pre.y);
      if (crop && !cropKeeps(crop, l.x, l.y)) continue;
      const sc = mobScaleAt(xs[k].mob, l.x, l.y) * ws;
      if (!(sc > 1e-9)) continue;
      const tol = hwLocal * lineScale(s.rec, xs[k].level, sc) + slop / sc;
      if (Math.hypot(l.x - b.x, l.y - b.y) > b.r + tol) continue;
      const near = nearestOnPolyline(sm, l.x, l.y, closed);
      if (near.d <= tol || (hasFill && pointInPolygon(sm, l.x, l.y))) return { stroke: s, k, inv: inv[k], near, body: near.d <= tol };
    }
  }
  return null;
}

// ---- selection transform (scale / rotate the selected strokes, copies and all) ----
/** World bounding box of what the strokes draw (every copy; for lattice patterns just the motif). */
function strokesBox(list) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of list) {
    const sm = getSamples(s);
    if (!sm.length) continue;
    const step = Math.max(1, Math.floor(sm.length / 48));
    const pts = [];
    for (let i = 0; i < sm.length; i += step) pts.push(sm[i]);
    pts.push(sm[sm.length - 1]);
    let wmax = 1;
    for (const p of s.points) wmax = Math.max(wmax, p.w ?? 1);
    const hw = s.style.mode === 'none' ? 0 : s.style.width * 0.5 * wmax;
    const lattice = s.sym.mode === 'wallpaper' || s.sym.mode === 'frieze';
    const xs = lattice ? [{ mob: null }] : transformsFor(s.sym, s.rec, doc.width, doc.height, bound(s), getSamples(s));
    const cstep = Math.max(1, Math.floor(xs.length / 4000));
    const b = bound(s);
    for (let k = 0; k < xs.length; k += cstep) {
      if (xs[k].level < (xs.hideBelow || 0)) continue;   // levels not drawn (deepest-only recursion)
      const m = xs[k].mob;
      const sc = m ? mobScaleAt(m, b.x, b.y) : 1;
      if (!(sc > 1e-3)) continue;
      for (const p of pts) {
        let q = m ? mobApply(m, p.x, p.y) : p;
        if (warpActive(s.warp)) q = warpPoint(s.warp, +s.sym.cx, +s.sym.cy, q.x, q.y);
        if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) continue;
        const r = hw * sc;
        x0 = Math.min(x0, q.x - r); y0 = Math.min(y0, q.y - r); x1 = Math.max(x1, q.x + r); y1 = Math.max(y1, q.y + r);
      }
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}
function xformBox() {
  if (!selection.length || (drag && drag.kind === 'marquee')) return null;
  const key = selection.map((s) => s.id + ':' + s.rev).join('|');
  if (xboxMemo.key !== key) xboxMemo = { key, box: strokesBox(selection) };
  const b = xboxMemo.box;
  if (!b) return null;
  let label = '';
  if (drag && drag.kind === 'xform') label = drag.rotate ? `${Math.round(drag.phi * 180 / Math.PI)}°` : `×${drag.k.toFixed(2)}`;
  return { ...b, rot: canRotate(selection), hot: drag && drag.kind === 'xform' ? drag.handle : xformHot, coarse: COARSE, label };
}
/** Which transform handle is under the screen point: 0–3 corners, 'rot', or -1. */
function xformHandleAt(sx, sy) {
  const b = xformBox();
  if (!b) return -1;
  const h = xformHandles(b, (x) => x * view.zoom + view.panX, (y) => y * view.zoom + view.panY, COARSE);
  const tol = h.size / 2 + (COARSE ? 8 : 4);
  if (h.rot && Math.hypot(sx - h.rot[0], sy - h.rot[1]) <= tol) return 'rot';
  for (let i = 0; i < 4; i++) if (Math.abs(sx - h.corners[i][0]) <= tol && Math.abs(sy - h.corners[i][1]) <= tol) return i;
  return -1;
}
/** Groups shared by the strokes, so their symmetry moves with them. */
function groupsOf(list) {
  const ids = new Set(list.map((s) => s.group).filter(Boolean));
  return doc.groups.filter((g) => ids.has(g.id));
}
function beginXform(handle, sx, sy) {
  const b = xformBox();
  const h = xformHandles(b, (x) => x * view.zoom + view.panX, (y) => y * view.zoom + view.panY, COARSE);
  const [L, T, R, B] = h.box;
  const centre = toWorld((L + R) / 2, (T + B) / 2);
  const corner = handle === 'rot' ? null : toWorld(h.corners[handle][0], h.corners[handle][1]);
  const opposite = handle === 'rot' ? null : toWorld(h.corners[(handle + 2) % 4][0], h.corners[(handle + 2) % 4][1]);
  const strokes = selection.slice(), groups = groupsOf(strokes);
  drag = {
    kind: 'xform', handle, rotate: handle === 'rot', centre, corner, opposite, start: toWorld(sx, sy), k: 1, phi: 0, moved: false,
    strokes, snaps: strokes.map(snapshot), groups, gsnaps: groups.map((g) => JSON.parse(JSON.stringify({ sym: g.sym, rec: g.rec, warp: g.warp }))),
  };
}
function applySimilarity(strokes, S, groups = groupsOf(strokes)) {
  for (const s of strokes) { transformStroke(s, S); touch(s); }
  for (const g of groups) transformPlacement(g.sym, g.rec, g.warp, S);
}
function moveXform(w, e) {
  const d = drag;
  d.strokes.forEach((s, i) => restoreStroke(s, d.snaps[i]));
  d.groups.forEach((g, i) => { Object.assign(g.sym, d.gsnaps[i].sym); Object.assign(g.rec, d.gsnaps[i].rec); Object.assign(g.warp, d.gsnaps[i].warp); });
  let S;
  if (d.rotate) {
    let phi = Math.atan2(w.y - d.centre.y, w.x - d.centre.x) - Math.atan2(d.start.y - d.centre.y, d.start.x - d.centre.x);
    phi = Math.atan2(Math.sin(phi), Math.cos(phi));
    if (e.shiftKey) phi = Math.round(phi / (Math.PI / 12)) * (Math.PI / 12);
    d.phi = phi;
    S = similarity(d.centre, 1, phi);
  } else {
    const P = e.altKey ? d.opposite : d.centre;
    const k0 = Math.hypot(d.corner.x - P.x, d.corner.y - P.y);
    const k = Math.max(0.02, Math.min(50, Math.hypot(w.x - P.x, w.y - P.y) / Math.max(1e-6, k0)));
    d.k = k;
    S = similarity(P, k, 0);
  }
  applySimilarity(d.strokes, S, d.groups);
  d.moved = true;
}
/** One-shot transforms for the panel buttons (selection, or the whole drawing when nothing is selected). */
function xformTargets() { return selection.length ? selection.slice() : doc.strokes.filter(editable); }
function xformApply(make) {
  const list = xformTargets();
  if (!list.length) { flashHint('Nothing to transform.'); return; }
  const box = strokesBox(list);
  if (!box) return;
  const S = make(box, list);
  if (!S) return;
  applySimilarity(list, S);
  // with nothing selected the whole drawing moved: new strokes keep to its symmetry
  if (!selection.length) transformPlacement(tpl.sym, tpl.rec, tpl.warp, S);
  else if (primary) loadTemplateFrom(primary);
  commit(); refreshPanel(); dirty = true;
}

// ---- eraser: cuts lines where it passes over any of their copies ----
/** The eraser's sweep a→b (world) as capsules in a stroke's own coordinates, one per copy it reaches. */
function eraserCaps(s, a, b, rW) {
  const crop = s.sym.crop ? cropOf(s) : null;
  const xs = transformsFor(s.sym, s.rec, doc.width, doc.height, crop ? { x: crop.c[0], y: crop.c[1] } : bound(s), getSamples(s));
  const inv = inverses(xs);
  let pa = a, pb = b, ws = 1;
  if (warpActive(s.warp)) {
    pa = unwarp(s.warp, s.sym, a.x, a.y); pb = unwarp(s.warp, s.sym, b.x, b.y, pa);
    ws = warpScaleAt(s.warp, s.sym, pa.x, pa.y) || 1;
  }
  const bd = bound(s);
  // cut where the eraser touches the drawn line, not just its centre: reach + half the width
  const hw = s.style.mode === 'none' ? 0 : s.style.width * 0.5;
  const caps = [];
  for (let k = 0; k < xs.length; k++) {
    if (xs[k].level < (xs.hideBelow || 0)) continue;   // levels not drawn (deepest-only recursion)
    const la = mobApply(inv[k], pa.x, pa.y), lb = mobApply(inv[k], pb.x, pb.y);
    if (crop && !cropKeeps(crop, la.x, la.y) && !cropKeeps(crop, lb.x, lb.y)) continue;
    const sc = mobScaleAt(xs[k].mob, la.x, la.y) * ws;
    if (!(sc > 1e-9)) continue;
    const r = rW / sc + hw * lineScale(s.rec, xs[k].level, sc);
    const dx = lb.x - la.x, dy = lb.y - la.y, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((bd.x - la.x) * dx + (bd.y - la.y) * dy) / L2)) : 0;
    if (Math.hypot(bd.x - la.x - t * dx, bd.y - la.y - t * dy) > bd.r + r) continue;
    caps.push({ ax: la.x, ay: la.y, bx: lb.x, by: lb.y, r });
  }
  return caps;
}

/** A piece of a cut or offset line as a new stroke like s (same brush, symmetry, layer, group). */
function strokeLike(s, piece, closed = false, extra = {}) {
  const tol = Math.max(0.03, 0.25 / view.zoom);
  const pts = simplifyRDP(piece, tol);
  const t = clone(s);
  Object.assign(t, { id: newId(), rev: nextRev(), points: pts.map((q) => ({ x: q.x, y: q.y, p: q.p ?? 1, w: q.w ?? 1 })) }, extra);
  t.shape = Object.assign(clone(s.shape), { spline: s.shape.spline === 'linear' ? 'linear' : 'catmull', closed: closed && pts.length >= 3 });
  delete t.hidden;
  return t;
}

function eraseAlong(a, b) {
  const rW = ui.eraseSize / view.zoom;
  const L = activeLayer();
  let changed = false;
  for (const s of doc.strokes.slice()) {
    if (!editable(s) || s.bucket || s.points.length < 2) continue;
    if (!ui.eraseAll && s.layer !== L.id) continue;
    const caps = eraserCaps(s, a, b, rW);
    if (!caps.length) continue;
    const pieces = cutByCapsules(getSamples(s), isClosed(s), caps, Math.max(0.5, s.style.width * 0.25));
    if (!pieces) continue;
    const at = doc.strokes.indexOf(s);
    const repl = pieces.map((pc) => strokeLike(s, pc, false, { fill: Object.assign(clone(s.fill), { mode: 'none' }) }));
    doc.strokes.splice(at, 1, ...repl);
    if (selection.includes(s)) setSelection(selection.filter((x) => x !== s).concat(repl), repl[0] || null);
    changed = true;
  }
  if (changed) { pruneGroups(); dirty = true; }
  return changed;
}

// ---- shapes ----
function shapeStroke(a, b, e, forCommit) {
  const g = shapePoints(ui.shape, a, b, {
    fromCenter: !!(e && e.altKey), constrain: !!(e && e.shiftKey),
    sides: ui.shapeSides, inner: ui.shapeInner, turns: ui.shapeTurns, sweep: ui.shapeSweep,
  });
  let guess;
  const local = g.points.map((p) => { const l = unwarp(tpl.warp, tpl.sym, p.x, p.y, guess); guess = l; return { x: l.x, y: l.y, p: 1, w: 1 }; });
  if (!forCommit) return makePreview(local, { spline: g.spline, closed: g.closed });
  const s = makeStroke(local, tpl, activeLayer().id);
  Object.assign(s.shape, { spline: g.spline, closed: g.closed });
  return s;
}

// ---- lasso ----
let lassoPath = null;
function lassoSelect(poly, additive) {
  const picked = [];
  for (const s of doc.strokes) {
    if (!editable(s)) continue;
    const crop = s.sym.crop ? cropOf(s) : null;
    const xs = transformsFor(s.sym, s.rec, doc.width, doc.height, crop ? { x: crop.c[0], y: crop.c[1] } : bound(s), getSamples(s));
    const sm = getSamples(s);
    const step = Math.max(1, Math.floor(sm.length / 32));
    const cstep = Math.max(1, Math.floor(xs.length / 2000));
    let hit = false;
    for (let k = 0; k < xs.length && !hit; k += cstep) {
      if (xs[k].level < (xs.hideBelow || 0)) continue;   // levels not drawn (deepest-only recursion)
      for (let i = 0; i < sm.length; i += step) {
        if (crop && !cropKeeps(crop, sm[i].x, sm[i].y)) continue;
        let q = mobApply(xs[k].mob, sm[i].x, sm[i].y);
        if (warpActive(s.warp)) q = warpPoint(s.warp, +s.sym.cx, +s.sym.cy, q.x, q.y);
        if (pointInPoly(poly, q.x, q.y)) { hit = true; break; }
      }
    }
    if (hit) picked.push(...membersOf(s));
  }
  const uniq = [...new Set(additive ? selection.concat(picked) : picked)];
  setSelection(uniq, picked[picked.length - 1] || (additive ? primary : null));
  return picked.length;
}

/** A fill region with the bucket's style: from a lasso loop (world) or a closed stroke (local). */
function makeFillStroke(localPoly, place, layerId) {
  const t = {
    shape: { spline: 'linear', closed: true },
    style: Object.assign(clone(tpl.style), { mode: 'none' }),
    fill: Object.assign(clone(tpl.fill), clone(ui.bucketFill)),
    sym: place.sym, rec: place.rec || defaultRec(), warp: place.warp || defaultWarp(),
  };
  const s = makeStroke(simplifyRDP(localPoly, Math.max(0.05, 0.4 / view.zoom)), t, layerId);
  s.bucket = true;
  return s;
}

function lassoFill(poly) {
  const L = activeLayer();
  const sym = clone(tpl.sym);
  if (!ui.bucketSym) sym.mode = 'none';
  sym.crop = false;
  const warp = warpActive(tpl.warp) ? clone(tpl.warp) : defaultWarp();
  let guess;
  const local = poly.map((p) => { const l = unwarp(warp, sym, p.x, p.y, guess); guess = l; return { x: l.x, y: l.y }; });
  const s = makeFillStroke(local, { sym, warp }, L.id);
  const at = ui.bucketUnder ? doc.strokes.findIndex((x) => x.layer === L.id) : -1;
  if (at >= 0) doc.strokes.splice(at, 0, s); else doc.strokes.push(s);
  commit(); dirty = true;
}

// ---- reference picture (kept out of the undo history; written into saved files) ----
let refPic = null;          // { src, img, w, h }
function setRefPicture(src, then) {
  if (!src) { refPic = null; if (renderer) renderer.setReference(null); dirty = true; return; }
  const img = new Image();
  img.onload = () => {
    refPic = { src, img, w: img.naturalWidth, h: img.naturalHeight };
    if (renderer) renderer.setReference(img);
    if (then) then(refPic);
    refreshPanel(); dirty = true;
  };
  img.onerror = () => flashHint('Could not read that picture.');
  img.src = src;
}
function refQuad() {
  const R = doc.ref;
  if (!R || !R.visible || !refPic) return null;
  const aspect = refPic.h / refPic.w;
  const fitW = Math.min(doc.width, doc.height / aspect);
  const w = fitW * R.scale, h = w * aspect, t = R.rot * Math.PI / 180;
  const c = Math.cos(t), sn = Math.sin(t);
  return { c: [R.fx * doc.width, R.fy * doc.height], ax: [c * w / 2, sn * w / 2], ay: [-sn * h / 2, c * h / 2], opacity: R.opacity, above: R.above };
}
async function loadRefFile(file) {
  const src = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file); });
  // keep it to 2048 px: plenty to trace over, small enough to save with the drawing
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('not a picture')); i.src = src; });
  const k = Math.min(1, 2048 / Math.max(img.naturalWidth, img.naturalHeight));
  let out = src;
  if (k < 1 || src.length > 3e6) {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    out = /png|gif|webp|svg/i.test(file.type) ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.9);
  }
  setRefPicture(out, (pic) => {
    doc.ref = Object.assign({ visible: true, above: false, opacity: 0.5, fx: 0.5, fy: 0.5, scale: 1, rot: 0 }, doc.ref || {}, { aspect: pic.h / pic.w });
    commit(); refreshPanel();
    flashHint('Reference picture loaded: it shows while you draw and is never exported.');
  });
}

function deletePoint(h) {
  handleHot = -1;
  if (!primary) return;
  if (primary.points.length <= 2) { flashHint('A stroke needs at least two points — delete the stroke instead.'); return; }
  primary.points.splice(h, 1); touch(primary); commit(); dirty = true;
}

function handleAt(sx, sy) {
  if (!primary) return -1;
  let best = -1, bd = 9;
  primary.points.forEach((p, i) => {
    const v = viewPoint(primary, p.x, p.y), s = toScreen(v.x, v.y);
    const d = Math.hypot(s.sx - sx, s.sy - sy);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/** Width-tool target: the handle whose width ring (or centre) is nearest the cursor. */
function widthHandleAt(sx, sy) {
  if (!primary) return -1;
  let best = -1, bd = 10;
  primary.points.forEach((p, i) => {
    const v = viewPoint(primary, p.x, p.y), s = toScreen(v.x, v.y);
    const d = Math.hypot(s.sx - sx, s.sy - sy), r = primary.style.width * 0.5 * (p.w ?? 1) * view.zoom;
    const dd = Math.min(d, Math.abs(d - r));
    if (dd < bd) { bd = dd; best = i; }
  });
  return best;
}

// ---- snapping ----
/**
 * Snap a world point. `from` is the point the new segment starts at (the previous pen point, a
 * line's start): with the perspective grid it turns snapping into direction snapping, onto the
 * line from `from` towards a vanishing point (or a vertical).
 */
function snapWorld(x, y, kind = 'guides', from = null) {
  if (!ui.snap) { snapShow = null; return { x, y }; }
  let hit;
  if (kind === 'artboard') {
    const W = doc.width, H = doc.height, pts = [];
    for (const fx of [0, 1 / 3, 0.5, 2 / 3, 1]) for (const fy of [0, 1 / 3, 0.5, 2 / 3, 1]) pts.push({ x: W * fx, y: H * fy, kind: 'node' });
    hit = snapTo({ points: pts, lines: [] }, x, y, 12 / view.zoom);
  } else {
    // grid intersections and lines take part like the symmetry guides; whichever is nearest wins
    const g = gridOf(doc);
    const gh = g ? gridSnap(g, x, y, from) : null;
    const sh = ui.showGuides || !g ? snapTo(guidesCached(activeSym(), activeRec(), activeWarp(), doc.width, doc.height), x, y, 10 / view.zoom) : null;
    const d = (h) => (h ? Math.hypot(h.x - x, h.y - y) + (h.onLine ? 10 / view.zoom : 0) : Infinity);
    hit = d(gh) <= d(sh) ? gh : sh;
  }
  snapShow = hit;
  return hit ? { x: hit.x, y: hit.y } : { x, y };
}

/**
 * The grid's pull. Snap strength sets the reach (0 = off, 1 = 40 px on screen); inside 60 % of it a
 * point lands exactly on the target, beyond that it is pulled part of the way, fading to nothing
 * at the edge, so a weak setting nudges rather than grabs.
 */
/** Index of the vanishing point under a screen point, when they can be moved with this tool. */
function vpAt(sx, sy, tool) {
  if (!(tool === 'edit' || ui.vpEdit)) return -1;
  const g = gridOf(doc);
  if (!g || g.type !== 'persp') return -1;
  const tol = COARSE ? 18 : 10;
  let best = -1, bd = tol;
  g.vps.forEach((v, i) => { const d = Math.hypot(v.x * view.zoom + view.panX - sx, v.y * view.zoom + view.panY - sy); if (d < bd) { bd = d; best = i; } });
  return best;
}

function gridSnap(g, x, y, from) {
  const reach = 40 * ui.gridSnap / view.zoom;
  if (!(reach > 0)) return null;
  let hit = null;
  if (g.type === 'persp') {
    // the vanishing points themselves first, then (with a start point) the guide lines through it
    for (const v of g.vps) { const d = Math.hypot(v.x - x, v.y - y); if (d < reach && (!hit || d < hit.d)) hit = { x: v.x, y: v.y, kind: 'center', onLine: false, d }; }
    if (!hit && from) for (const L of perspectiveLines(g, from)) {
      const t = (x - L.x) * L.dx + (y - L.y) * L.dy;
      const px = L.x + L.dx * t, py = L.y + L.dy * t, d = Math.hypot(px - x, py - y);
      if (d < reach && (!hit || d < hit.d)) hit = { x: px, y: py, kind: 'cell', onLine: true, d };
    }
    if (!hit && !from) hit = snapTo(gridSnapTargets(g, x, y), x, y, reach);
  } else hit = snapTo(gridSnapTargets(g, x, y), x, y, reach);
  if (!hit) return null;
  const d = Math.hypot(hit.x - x, hit.y - y);
  const t = Math.min(1, Math.max(0, (d - 0.6 * reach) / (0.4 * reach)));
  const w = 1 - t * t * (3 - 2 * t);
  return w >= 1 ? hit : { ...hit, x: x + (hit.x - x) * w, y: y + (hit.y - y) * w };
}

/** Freehand with the perspective grid: once the stroke heads along a guide line, keep it on it. */
function perspectiveRuler(start, cur) {
  const g = gridOf(doc);
  if (!g || g.type !== 'persp' || !ui.snap || !(ui.gridSnap > 0)) return null;
  const dx = cur.x - start.x, dy = cur.y - start.y, L = Math.hypot(dx, dy);
  if (L * view.zoom < 14) return null;
  const tol = (2 + 18 * ui.gridSnap) * Math.PI / 180;
  let best = null;
  for (const G of perspectiveLines(g, start)) {
    const c = Math.abs((dx * G.dx + dy * G.dy) / L);
    const a = Math.acos(Math.min(1, c));
    if (a < tol && (!best || a < best.a)) best = { ...G, a };
  }
  return best;
}

// ---- joining strokes end-to-end ----
const JOIN_PX = 10;

/** Nearest open-stroke endpoint (identity copy, on the active layer) within JOIN_PX of a world point. */
function findJoin(x, y, exclude = null) {
  if (!ui.joinEnds || !shows('ui.joinEnds') || d3on()) return null;   // in 3D, strokes on different sheets don't join
  const lid = activeLayer().id;
  let best = null, bd = JOIN_PX / view.zoom;
  for (const s of doc.strokes) {
    if (s === exclude || s.layer !== lid || !editable(s) || isClosed(s) || !s.points.length) continue;
    const a = s.points[0], b = s.points[s.points.length - 1];
    for (const [which, q] of [['end', b], ['start', a]]) {
      const v = viewPoint(s, q.x, q.y), d = Math.hypot(v.x - x, v.y - y);
      if (d < bd) { bd = d; best = { stroke: s, which, x: v.x, y: v.y }; }
    }
  }
  return best;
}

/** Re-express world points in a stroke's own (pre-warp) frame. */
function toLocalOf(s, wpts) {
  let guess;
  return wpts.map((w) => { const l = unwarp(s.warp, s.sym, w.x, w.y, guess); guess = l; return { x: l.x, y: l.y, p: w.p ?? 1, w: w.w ?? 1 }; });
}

const worldOf = (s, pts) => pts.map((p) => ({ ...viewPoint(s, p.x, p.y), p: p.p ?? 1, w: p.w ?? 1 }));

/**
 * Commit freshly drawn points (template-local). If the first / last point lands on an open stroke's
 * endpoint, the new points extend that stroke (or bridge two strokes, or close a loop) so the spline
 * and its gradient run continuously through the join.
 */
function commitStroke(localPts, forceClosed = false) {
  if (!localPts.length) return;
  const world = localPts.map((p) => ({ ...viewPointTpl(p), p: p.p ?? 1, w: p.w ?? 1 }));
  const startJ = forceClosed ? null : findJoin(world[0].x, world[0].y);
  const endJ = forceClosed || world.length < 2 ? null : findJoin(world[world.length - 1].x, world[world.length - 1].y);
  if (!startJ && !endJ) {
    if (localPts.length < 1) return;
    const s = makeStroke(localPts, tpl, activeLayer().id);
    s.shape.closed = forceClosed ? true : tpl.shape.closed;
    if (localPts.length < 3) s.shape.closed = false;
    doc.strokes.push(s);
    commit();
    return s;
  }
  let base;
  if (startJ) {
    base = startJ.stroke;
    // S: the new path in world space, starting next to base's joined endpoint and running outward
    let S = world.slice(1);
    let close = false;
    if (endJ && endJ.stroke === base && endJ.which !== startJ.which && base.points.length + S.length >= 3) {
      S = S.slice(0, -1); close = true;                               // came back to its other end → loop
    } else if (endJ && endJ.stroke !== base) {
      const other = endJ.stroke;
      S = S.slice(0, -1).concat(worldOf(other, endJ.which === 'end' ? other.points.slice().reverse() : other.points));
      removeStrokes([other]);
    }
    if (!S.length && !close) { dirty = true; return base; }          // a tap on the endpoint itself
    // keep the base stroke's own direction (and so its gradient): append at its end, prepend at its start
    if (startJ.which === 'end') base.points.push(...toLocalOf(base, S));
    else base.points.unshift(...toLocalOf(base, S.slice().reverse()));
    if (close) base.shape.closed = true;
  } else {
    base = endJ.stroke;
    const lead = world.slice(0, -1);
    if (endJ.which === 'start') base.points.unshift(...toLocalOf(base, lead));
    else base.points.push(...toLocalOf(base, lead.slice().reverse()));
  }
  touch(base);
  commit();
  flashHint('Joined into one continuous stroke — its gradient now runs through the join.');
  return base;
}

function removeStrokes(list) {
  doc.strokes = doc.strokes.filter((s) => !list.includes(s));
  pruneGroups();
  if (selection.some((s) => list.includes(s))) setSelection(selection.filter((s) => !list.includes(s)), null);
}

/** Show the join ring when the cursor is over a joinable endpoint. Returns the join, if any. */
function joinHover(w) {
  const j = findJoin(w.x, w.y);
  if (j) snapShow = { x: j.x, y: j.y, kind: 'join', onLine: false };
  return j;
}

// ---- freehand ----
function beginDraw(w, e, sx, sy) {
  const j = findJoin(w.x, w.y);
  const sw = j ? { x: j.x, y: j.y } : snapWorld(w.x, w.y);
  const p = pressureOf(e);
  const l = unwarp(tpl.warp, tpl.sym, sw.x, sw.y);
  drag = { kind: 'draw', raw: [{ x: l.x, y: l.y, p, t: performance.now() }], smooth: { x: sw.x, y: sw.y }, snapped: !!snapShow, s0: { sx, sy }, t0: performance.now(), maxMove: 0 };
  preview = makePreview(drag.raw, { spline: 'linear', closed: false });
}

function extendDraw(w, e) {
  const sm = drag.smooth;
  const k = 1 - ui.stabilize;
  sm.x += (w.x - sm.x) * k;
  sm.y += (w.y - sm.y) * k;
  const last = drag.raw[drag.raw.length - 1];
  const lastV = viewPointTpl(last);
  if (Math.hypot(sm.x - lastV.x, sm.y - lastV.y) * view.zoom < 1.5) return;
  const l = unwarp(tpl.warp, tpl.sym, sm.x, sm.y, last);
  drag.raw.push({ x: l.x, y: l.y, p: pressureOf(e), t: performance.now() });
  // perspective grid: the stroke runs straight along the guide line it is heading down
  const start = viewPointTpl(drag.raw[0]);
  const ruler = perspectiveRuler(start, sm);
  if (ruler) {
    drag.ruler = ruler;
    drag.raw = drag.raw.map((q, i) => {
      if (i === 0) return q;
      const v = viewPointTpl(q), t = (v.x - ruler.x) * ruler.dx + (v.y - ruler.y) * ruler.dy;
      const u = unwarp(tpl.warp, tpl.sym, ruler.x + ruler.dx * t, ruler.y + ruler.dy * t, q);
      return { ...q, x: u.x, y: u.y };
    });
    snapShow = { x: ruler.vp ? ruler.vp.x : sm.x, y: ruler.vp ? ruler.vp.y : sm.y, kind: 'center', onLine: false };
  } else drag.ruler = null;
  preview.points = (drag.chain || []).concat(drag.raw);
  preview.rev = nextRev();
}

function endDraw() {
  const raw = drag.raw;
  endDraw.chain = drag.chain || null;
  drag = null;
  preview = null;
  if (!raw.length) return;
  if (ui.snap && raw.length > 1) {
    const lastV = viewPointTpl(raw[raw.length - 1]);
    const sw = snapWorld(lastV.x, lastV.y, 'guides', viewPointTpl(raw[0]));
    if (snapShow) { const l = unwarp(tpl.warp, tpl.sym, sw.x, sw.y, raw[raw.length - 1]); raw[raw.length - 1] = { ...raw[raw.length - 1], x: l.x, y: l.y }; }
    snapShow = null;
  }
  const chain = drag && drag.chain ? drag.chain : (endDraw.chain || []);
  endDraw.chain = null;
  markSlowness(raw);
  let pts = raw.length > 2 ? simplify(raw, Math.max(0.15, ui.smooth) / view.zoom) : raw.slice();
  pts = chain.concat(pts);
  commitStroke(pts);
  dirty = true;
}

/** Slowness of the pen per raw point (0 fast … 1 lingering), from screen speed; ink pools where it's high. */
function markSlowness(raw) {
  const n = raw.length;
  if (n < 3) return;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = raw[Math.max(0, i - 2)], b = raw[Math.min(n - 1, i + 2)];
    const dt = Math.max(1, (b.t || 0) - (a.t || 0));
    v[i] = Math.hypot(b.x - a.x, b.y - a.y) * view.zoom / dt;            // screen px per ms
  }
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) { sum += v[k]; cnt++; }
    const sp = sum / cnt;
    const t = Math.max(0, Math.min(1, (sp - 0.08) / (1.0 - 0.08)));
    raw[i].s = +(1 - t * t * (3 - 2 * t)).toFixed(2);
  }
}

function pressureOf(e) {
  if (e.pointerType === 'pen' || (e.pointerType === 'touch' && e.pressure > 0 && e.pressure !== 0.5)) return Math.max(0.05, e.pressure || 0.5);
  return 1;
}

// ---- pen ----
function penClick(w, sx, sy) {
  if (penPoints.length >= 3) {
    const f0 = viewPointTpl(penPoints[0]), f = toScreen(f0.x, f0.y);
    if (Math.hypot(f.sx - sx, f.sy - sy) < 10) { finishPen(true); return; }
  }
  const j = findJoin(w.x, w.y);
  const prev = penPoints.length ? viewPointTpl(penPoints[penPoints.length - 1]) : null;
  const sw = j ? { x: j.x, y: j.y } : snapWorld(w.x, w.y, 'guides', prev);
  const l = unwarp(tpl.warp, tpl.sym, sw.x, sw.y, penPoints[penPoints.length - 1]);
  penPoints.push({ x: l.x, y: l.y, p: 1, w: 1 });
  updatePenPreview();
}

function updatePenPreview() {
  if (!penPoints.length) { preview = null; dirty = true; return; }
  let pts = penPoints.slice();
  if (cursor && !penCloseHot) {
    const c = snapShow ? { x: snapShow.x, y: snapShow.y } : cursor;
    const l = unwarp(tpl.warp, tpl.sym, c.x, c.y, penPoints[penPoints.length - 1]);
    pts = pts.concat([{ x: l.x, y: l.y, p: 1 }]);
  }
  preview = makePreview(pts, penCloseHot ? { closed: true } : { closed: false });
  dirty = true;
}

function finishPen(forceClosed) {
  const pts = [];
  for (const p of penPoints) {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(p.x - l.x, p.y - l.y) * view.zoom > 3) pts.push(p);
  }
  penPoints = []; preview = null; penCloseHot = false; snapShow = null;
  if (pts.length >= 2) commitStroke(pts, forceClosed);
  dirty = true;
}

function cancelPen() { penPoints = []; preview = null; penCloseHot = false; snapShow = null; dirty = true; }

function canDrawHere() {
  const L = activeLayer();
  if (!L.visible) { flashHint(`Layer “${L.name}” is hidden — show it or pick another layer to draw.`); return false; }
  if (L.locked) { flashHint(`Layer “${L.name}” is locked — unlock it or pick another layer to draw.`); return false; }
  return true;
}

// ---------------------------------------------------------------------------
// Pointer events
// ---------------------------------------------------------------------------
function onPointerDown(e) {
  if (!renderer) return;
  ovCanvas.focus({ preventScroll: true });
  const { sx, sy } = screenPos(e);
  pointers.set(e.pointerId, { sx, sy, type: e.pointerType });
  tapDown = (e.pointerType === 'touch' && pointers.size === 1) ? { sx, sy, t: performance.now() } : null;

  if (e.pointerType === 'touch' && pointers.size === 2) {
    if (drag && drag.kind === 'draw') preview = null;
    drag = null;
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.sx - b.sx, a.sy - b.sy), mx: (a.sx + b.sx) / 2, my: (a.sy + b.sy) / 2, ang: Math.atan2(b.sy - a.sy, b.sx - a.sx) };
    dirty = true;
    return;
  }
  if (pointers.size > 1) return;

  const w = toWorld(sx, sy);
  const tool = effectiveTool();
  ovCanvas.setPointerCapture(e.pointerId);

  // 3D view: the hand tool, Space, right or middle drag turn it; with Shift they roll it
  if (d3on() && (e.button === 1 || e.button === 2 || tool === 'pan')) {
    if (e.button === 2 && (tool === 'pen' || tool === 'draw') && penPoints.length) { finishPen(false); return; }
    drag = { kind: 'orbit', sx, sy, yaw: doc.d3.yaw, pitch: doc.d3.pitch, roll: doc.d3.roll, rolling: e.shiftKey };
    updateCursorClass(); e.preventDefault(); return;
  }

  if (e.button === 1 || tool === 'pan') { drag = { kind: 'pan', sx, sy }; updateCursorClass(); e.preventDefault(); return; }
  if (e.button === 2) {
    if ((tool === 'pen' || tool === 'draw') && penPoints.length) finishPen(false);
    else if (tool === 'edit') { const h = handleAt(sx, sy); if (h >= 0) deletePoint(h); }
    return;
  }

  // vanishing points: draggable with Edit, or with any tool while "Move vanishing points" is on
  const vi = vpAt(sx, sy, tool);
  if (vi >= 0) { drag = { kind: 'vp', i: vi, moved: false }; vpHot = vi; return; }

  switch (tool) {
    case 'draw': if (canDrawHere()) beginDraw(w, e, sx, sy); break;
    case 'pen': if (canDrawHere()) penClick(w, sx, sy); break;
    case 'bucket': if (canDrawHere()) bucketFill(w); break;
    case 'erase': drag = { kind: 'erase', last: w, changed: eraseAlong(w, w) }; break;
    case 'shape': if (canDrawHere()) { const a = snapWorld(w.x, w.y); drag = { kind: 'shape', a, b: a, s0: { sx, sy }, moved: false, mods: e }; } break;
    case 'lasso': drag = { kind: 'lasso', pts: [w], additive: e.shiftKey, s0: { sx, sy } }; lassoPath = drag.pts; break;
    case 'center': setCenter(snapWorld(w.x, w.y, 'artboard')); drag = { kind: 'center' }; break;
    case 'width': {
      let h = widthHandleAt(sx, sy);
      if (h < 0) {
        const hit = hitTest(w.x, w.y);
        if (hit) { setSelection(membersOf(hit.stroke), hit.stroke); }
        break;
      }
      if (e.altKey) { primary.points[h].w = 1; touch(primary); commit(); break; }
      drag = { kind: 'width', idx: h, moved: false };
      break;
    }
    case 'edit': {
      const xh = xformHandleAt(sx, sy);
      if (xh !== -1) { beginXform(xh, sx, sy); break; }
      const h = handleAt(sx, sy);
      if (h >= 0) {
        if (e.altKey) deletePoint(h);
        else {
          drag = { kind: 'handle', idx: h, moved: false, s0: { sx, sy }, touch: e.pointerType === 'touch', live: e.pointerType !== 'touch' };
          // touch: hold still on a point to delete it
          if (drag.touch) {
            const d = drag;
            d.lp = setTimeout(() => { if (drag === d && !d.live) { drag = null; deletePoint(h); if (navigator.vibrate) navigator.vibrate(15); } }, 550);
          }
        }
        break;
      }
      const hit = hitTest(w.x, w.y);
      if (hit) {
        const members = membersOf(hit.stroke);
        if (e.shiftKey) {
          const inSel = selection.includes(hit.stroke);
          setSelection(inSel ? selection.filter((s) => !members.includes(s)) : selection.concat(members), inSel ? primary : hit.stroke);
          break;
        }
        if (!selection.includes(hit.stroke)) setSelection(members, hit.stroke);
        else if (primary !== hit.stroke) { primary = hit.stroke; loadTemplateFrom(primary); refreshPanel(); }
        const s = hit.stroke;
        const pre = unwarp(s.warp, s.sym, w.x, w.y);
        drag = {
          kind: 'move', stroke: s, inv: hit.inv, start: mobApply(hit.inv, pre.x, pre.y), lastPre: pre,
          orig: selection.map((t) => ({ s: t, pts: t.points.map((p) => ({ ...p })) })), moved: false,
        };
      } else {
        drag = { kind: 'marquee', x0: w.x, y0: w.y, additive: e.shiftKey, moved: false };
      }
      updateCursorClass();
      break;
    }
  }
  dirty = true;
}

function onPointerMove(e) {
  const { sx, sy } = screenPos(e);
  const pr = pointers.get(e.pointerId);
  if (pr) { pr.sx = sx; pr.sy = sy; }

  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
    const mx = (a.sx + b.sx) / 2, my = (a.sy + b.sy) / 2;
    const ang = Math.atan2(b.sy - a.sy, b.sx - a.sx);
    if (d3on()) {
      // two fingers turn the 3D view, pinch zooms it, a twist rolls it
      orbitBy(doc.d3.yaw, doc.d3.pitch, (mx - pinch.mx) / view.cssW, (my - pinch.my) / view.cssH);
      if (pinch.d > 0) doc.d3.zoom = Math.max(0.05, Math.min(10, doc.d3.zoom * d / pinch.d));
      let da = ang - pinch.ang;
      if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
      doc.d3.roll = wrap180(doc.d3.roll + da * 180 / Math.PI);
      syncD3Fields();
    } else {
      view.panX += mx - pinch.mx; view.panY += my - pinch.my;
      if (pinch.d > 0) zoomAt(mx, my, d / pinch.d);
    }
    pinch = { d, mx, my, ang };
    dirty = true;
    return;
  }

  const w = toWorld(sx, sy);
  cursor = w;
  cursorS = { sx, sy };
  if (d3on()) dirty = true;

  if (drag) {
    switch (drag.kind) {
      case 'orbit': {
        const dx = (sx - drag.sx) / view.cssW, dy = (sy - drag.sy) / view.cssH;
        if (drag.rolling) doc.d3.roll = wrap180(drag.roll + dx * 200);
        else orbitBy(drag.yaw, drag.pitch, dx, dy);
        syncD3Fields();
        break;
      }
      case 'pan':
        view.panX += sx - drag.sx; view.panY += sy - drag.sy;
        drag.sx = sx; drag.sy = sy;
        break;
      case 'draw': {
        drag.maxMove = Math.max(drag.maxMove, Math.hypot(sx - drag.s0.sx, sy - drag.s0.sy));
        // a real drag while tapped points are pending: commit them, carry on freehand
        if (penPoints.length && drag.maxMove >= TAP_SLOP) {
          drag.chain = penPoints.slice();
          penPoints = []; penCloseHot = false;
          preview = makePreview(drag.chain.concat(drag.raw), { spline: 'linear', closed: false });
        }
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ce of (evs.length ? evs : [e])) { const p = screenPos(ce); extendDraw(toWorld(p.sx, p.sy), ce); }
        break;
      }
      case 'xform': moveXform(w, e); break;
      case 'vp': {
        const g = gridOf(doc);
        if (!g) break;
        doc.gridVPs = g.vps.map((v) => ({ x: v.x, y: v.y }));     // the current points become hand-placed
        doc.gridVPs[drag.i] = { x: w.x, y: w.y };
        drag.moved = true;
        break;
      }
      case 'erase': {
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        for (const ce of (evs.length ? evs : [e])) {
          const p = screenPos(ce), q = toWorld(p.sx, p.sy);
          if (Math.hypot(q.x - drag.last.x, q.y - drag.last.y) * view.zoom < 1) continue;
          if (eraseAlong(drag.last, q)) drag.changed = true;
          drag.last = q;
        }
        break;
      }
      case 'shape': {
        drag.b = snapWorld(w.x, w.y, 'guides', ui.shape === 'line' ? drag.a : null); drag.mods = e;
        drag.moved = drag.moved || Math.hypot(sx - drag.s0.sx, sy - drag.s0.sy) > 4;
        preview = drag.moved ? shapeStroke(drag.a, drag.b, e, false) : null;
        break;
      }
      case 'lasso': {
        const last = drag.pts[drag.pts.length - 1];
        if (Math.hypot(w.x - last.x, w.y - last.y) * view.zoom >= 2) drag.pts.push(w);
        break;
      }
      case 'handle': {
        if (!drag.live) {
          if (Math.hypot(sx - drag.s0.sx, sy - drag.s0.sy) < 8) break;   // a resting finger: no jitter, long-press still possible
          drag.live = true; clearTimeout(drag.lp);
        }
        const p = primary.points[drag.idx];
        const nb = primary.points[drag.idx - 1] || primary.points[drag.idx + 1];
        const sw = snapWorld(w.x, w.y, 'guides', nb ? viewPoint(primary, nb.x, nb.y) : null);
        const l = unwarp(primary.warp, primary.sym, sw.x, sw.y, p);
        p.x = l.x; p.y = l.y;
        drag.moved = true;
        touch(primary);
        break;
      }
      case 'width': {
        const p = primary.points[drag.idx];
        const v = viewPoint(primary, p.x, p.y);
        const ws = warpScaleAt(primary.warp, primary.sym, p.x, p.y) || 1;
        p.w = Math.max(0, Math.min(12, Math.hypot(w.x - v.x, w.y - v.y) / ws / Math.max(0.25, primary.style.width * 0.5)));
        drag.moved = true;
        touch(primary);
        break;
      }
      case 'move': {
        const s = drag.stroke;
        const pre = unwarp(s.warp, s.sym, w.x, w.y, drag.lastPre);
        drag.lastPre = pre;
        const l = mobApply(drag.inv, pre.x, pre.y);
        const dx = l.x - drag.start.x, dy = l.y - drag.start.y;
        for (const o of drag.orig) { o.s.points.forEach((p, i) => { p.x = o.pts[i].x + dx; p.y = o.pts[i].y + dy; }); touch(o.s); }
        drag.moved = true;
        break;
      }
      case 'marquee':
        drag.x1 = w.x; drag.y1 = w.y;
        drag.moved = drag.moved || Math.hypot(w.x - drag.x0, w.y - drag.y0) * view.zoom > 3;
        marquee = drag.moved ? { x0: drag.x0, y0: drag.y0, x1: w.x, y1: w.y } : null;
        break;
      case 'center': setCenter(snapWorld(w.x, w.y, 'artboard')); break;
    }
    dirty = true;
    return;
  }

  const tool = effectiveTool();
  const vh = vpAt(sx, sy, tool);
  if (vh !== vpHot) { vpHot = vh; updateCursorClass(); dirty = true; }
  if (tool === 'edit') {
    const h = handleAt(sx, sy);
    // hover hit-testing walks every copy: throttle it (big wallpaper / hyperbolic sets run to 50k copies)
    const now = performance.now();
    if (h < 0 && now - (onPointerMove.lastHit || 0) < 40) { dirty = true; return; }
    onPointerMove.lastHit = now;
    const xh = xformHandleAt(sx, sy);
    if (xh !== xformHot) { xformHot = xh; updateCursorClass(); }
    const hv = h >= 0 ? primary : (hitTest(w.x, w.y) || {}).stroke || null;
    if (h !== handleHot || hv !== hover) { handleHot = h; hover = hv; updateCursorClass(); }
  } else if (tool === 'width') {
    widthHot = widthHandleAt(sx, sy);
  } else if (tool === 'pen') {
    let hot = false;
    if (penPoints.length >= 3) { const f0 = viewPointTpl(penPoints[0]), f = toScreen(f0.x, f0.y); hot = Math.hypot(f.sx - sx, f.sy - sy) < 10; }
    penCloseHot = hot;
    if (!hot) { snapWorld(w.x, w.y); joinHover(w); } else snapShow = null;
    updatePenPreview();
  } else if (tool === 'draw') {
    if (penPoints.length) {
      let hot = false;
      if (penPoints.length >= 3) { const f0 = viewPointTpl(penPoints[0]), f = toScreen(f0.x, f0.y); hot = Math.hypot(f.sx - sx, f.sy - sy) < 10; }
      penCloseHot = hot;
      if (!hot) { snapWorld(w.x, w.y); joinHover(w); } else snapShow = null;
      updatePenPreview();
    } else { snapWorld(w.x, w.y); joinHover(w); }
  } else if (tool === 'center') {
    snapWorld(w.x, w.y, 'artboard');
  }
  dirty = true;
}

function onPointerUp(e) {
  pointers.delete(e.pointerId);
  if (pinch) { if (pointers.size < 2) pinch = null; tapDown = null; return; }
  if (e.type === 'pointerup' && e.pointerType === 'touch' && tapDown && pointers.size === 0) {
    const { sx, sy } = screenPos(e), now = performance.now();
    if (Math.hypot(sx - tapDown.sx, sy - tapDown.sy) < 10 && now - tapDown.t < 300) {
      if (lastTap && now - lastTap.t < 350 && Math.hypot(sx - lastTap.sx, sy - lastTap.sy) < 30) {
        lastTap = null;
        queueMicrotask(() => { synthDblAt = performance.now(); onDblClick(e, true); });
      } else lastTap = { sx, sy, t: now };
    } else lastTap = null;
  }
  tapDown = null;
  if (!drag) return;
  switch (drag.kind) {
    case 'draw': {
      const isTap = ui.tapPoints && shows('ui.tapPoints') && drag.maxMove < TAP_SLOP && performance.now() - drag.t0 < TAP_MS;
      if (isTap) {
        const s0 = drag.s0;
        drag = null; preview = null; snapShow = null;
        penClick(toWorld(s0.sx, s0.sy), s0.sx, s0.sy);
      } else endDraw();
      break;
    }
    case 'handle': clearTimeout(drag.lp); if (drag.moved) commit(); drag = null; break;
    case 'move': case 'width': if (drag.moved) commit(); drag = null; break;
    case 'xform': if (drag.moved) { commit(); if (primary) loadTemplateFrom(primary); refreshPanel(); } drag = null; break;
    case 'vp': if (drag.moved) commit(); drag = null; break;
    case 'orbit': drag = null; break;
    case 'center': commit(); drag = null; break;
    case 'erase': if (drag.changed) commit(); drag = null; break;
    case 'shape': {
      const d = drag; drag = null; preview = null; snapShow = null;
      if (d.moved) { doc.strokes.push(shapeStroke(d.a, d.b, d.mods, true)); commit(); }
      break;
    }
    case 'lasso': {
      const d = drag; drag = null; lassoPath = null;
      const big = d.pts.length >= 3 && d.pts.some((q) => Math.hypot(q.x - d.pts[0].x, q.y - d.pts[0].y) * view.zoom > 6);
      if (!big) { if (ui.lassoMode === 'select' && !d.additive) setSelection([], null); break; }
      if (ui.lassoMode === 'fill') { if (canDrawHere()) lassoFill(d.pts); }
      else { const n = lassoSelect(d.pts, d.additive); if (!n && !d.additive) flashHint('Nothing inside the lasso.'); }
      break;
    }
    case 'marquee': {
      const d = drag; drag = null; marquee = null;
      if (!d.moved) { if (!d.additive) setSelection([], null); break; }
      const x0 = Math.min(d.x0, d.x1), x1 = Math.max(d.x0, d.x1), y0 = Math.min(d.y0, d.y1), y1 = Math.max(d.y0, d.y1);
      const picked = [];
      for (const s of doc.strokes) {
        if (!editable(s)) continue;
        const sm = getSamples(s);
        const step = Math.max(1, Math.floor(sm.length / 64));
        for (let i = 0; i < sm.length; i += step) {
          const v = viewPoint(s, sm[i].x, sm[i].y);
          if (v.x >= x0 && v.x <= x1 && v.y >= y0 && v.y <= y1) { picked.push(...membersOf(s)); break; }
        }
      }
      setSelection(d.additive ? selection.concat(picked) : picked, picked[picked.length - 1]);
      break;
    }
    default: drag = null;
  }
  snapShow = ui.snap && ['draw', 'pen', 'center'].includes(effectiveTool()) ? snapShow : null;
  updateCursorClass();
  dirty = true;
}

function onDblClick(e, synthetic = false) {
  if (!synthetic && performance.now() - synthDblAt < 500) return; // already handled as a touch double-tap
  const { sx, sy } = screenPos(e);
  const tool = effectiveTool();
  if (tool === 'pen' || (tool === 'draw' && penPoints.length)) { if (penPoints.length) finishPen(false); return; }
  if (tool === 'edit' && primary) {
    const w = toWorld(sx, sy);
    const pre = unwarp(primary.warp, primary.sym, w.x, w.y);
    const sm = getSamples(primary);
    const near = nearestOnPolyline(sm, pre.x, pre.y, isClosed(primary));
    if (near.index < 0 || near.d * view.zoom > 10) return;
    const seg = sm[near.index].seg ?? 0, src = sm[near.index];
    primary.points.splice(seg + 1, 0, { x: near.x, y: near.y, p: src.p ?? 1, w: src.w ?? 1 });
    touch(primary);
    commit();
    dirty = true;
  }
}

function onWheel(e) {
  e.preventDefault();
  const { sx, sy } = screenPos(e);
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  if (d3on()) { doc.d3.zoom = Math.max(0.05, Math.min(10, doc.d3.zoom * Math.exp(-dy * 0.0015))); syncD3Fields(); return; }
  if (e.ctrlKey || !e.shiftKey) zoomAt(sx, sy, Math.exp(-dy * 0.0015));
  else { view.panX -= dy; dirty = true; }
}

function setCenter(w) {
  tpl.sym.cx = w.x; tpl.sym.cy = w.y;
  for (const s of selection) { s.sym.cx = w.x; s.sym.cy = w.y; }
  for (const gid of new Set(selection.map((s) => s.group).filter(Boolean))) {
    const g = doc.groups.find((x) => x.id === gid);
    if (g) { g.sym.cx = w.x; g.sym.cy = w.y; for (const s of doc.strokes) if (s.group === gid) { s.sym.cx = w.x; s.sym.cy = w.y; } }
  }
  dirty = true;
}

// ---------------------------------------------------------------------------
// Dialogs (native confirm/alert and script downloads are blocked in sandboxed hosts)
// ---------------------------------------------------------------------------
function dialog(title, bodyNodes, buttons) {
  const m = $('#modal');
  $('#modalTitle').textContent = title;
  $('#modalBody').replaceChildren(...bodyNodes);
  const bar = $('#modalBtns'); bar.replaceChildren();
  return new Promise((resolve) => {
    const close = (v) => { m.hidden = true; resolve(v); };
    for (const b of buttons) {
      const el = b.href ? Object.assign(document.createElement('a'), { href: b.href, download: b.download || '', className: 'button', textContent: b.label })
        : Object.assign(document.createElement('button'), { textContent: b.label, className: b.cls || '' });
      el.addEventListener('click', () => { if (b.onClick) b.onClick(el); if (b.value !== undefined) close(b.value); });
      bar.appendChild(el);
    }
    m.onclick = (e) => { if (e.target === m) close(false); };
    m.hidden = false;
  });
}
const para = (t) => Object.assign(document.createElement('p'), { textContent: t });
const ask = (title, text, okLabel = 'OK') => dialog(title, [para(text)], [{ label: 'Cancel', value: false }, { label: okLabel, value: true, cls: 'primary' }]);
const notify = (title, text) => dialog(title, [para(text)], [{ label: 'OK', value: true }]);

let lastBlobUrl = null;
function download(blob, name, preview) {
  if (lastBlobUrl) URL.revokeObjectURL(lastBlobUrl);
  const url = lastBlobUrl = URL.createObjectURL(blob);
  const nodes = [];
  if (preview) nodes.push(Object.assign(document.createElement('img'), { src: url, alt: name }));
  nodes.push(para(`${name} · ${(blob.size / 1024).toFixed(0)} KB`));
  nodes.push(para(preview ? 'If the download button does nothing here, right-click the image and choose "Save image as".' : 'If the download button does nothing here, use Copy and paste into a .json file.'));
  const btns = [{ label: 'Download', href: url, download: name }];
  if (!preview) btns.push({ label: 'Copy', onClick: async (el) => { try { await navigator.clipboard.writeText(await blob.text()); el.textContent = 'Copied'; } catch { el.textContent = 'Copy blocked'; } } });
  btns.push({ label: 'Close', value: true });
  dialog(preview ? 'Export ready' : 'Save document', nodes, btns);
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

// ---------------------------------------------------------------------------
// Loop video (after Kosmema 3.8): every frame rendered off-screen at exactly the set FPS and size, then encoded
// (MP4 through the browser's H.264 encoder); WebM records in real time through MediaRecorder
// ---------------------------------------------------------------------------
const videoRec = new Recorder(document.createElement('canvas'));
let videoCancel = false;
function recSize() {
  const sz = +ui.recSize || 1080, A = doc.width / doc.height;
  let w, h;
  if (A >= 1) { h = sz; w = Math.min(3840, Math.round(sz * A)); } else { w = sz; h = Math.min(3840, Math.round(sz / A)); }
  return [Math.max(2, w & ~1), Math.max(2, h & ~1)];
}
/** Bitrate: Auto scales with pixels × frames per second, capped at 100 Mbps. */
function recMbps(w, h, fps) {
  if (ui.recQ === 'custom') return Math.max(2, Math.min(100, +ui.recMbps || 40));
  const bpp = { auto: 0.2, high: 0.32, max: 0.5 }[ui.recQ] || 0.2;
  return Math.max(4, Math.min(100, Math.round((w * h * fps * bpp) / 1e6)));
}
/** The loop's motion at t seconds of an L-second loop: overrides for the camera or the 2D depth look. */
function loopOver(t, L) {
  const d = doc.d3, u = t / L;
  switch (ui.loopMotion) {
    case 'sway': return { yaw: d.yaw + (d.sway > 0 ? d.sway : 15) * Math.sin(2 * Math.PI * u) };
    case 'turn': return { yaw: d.yaw + 360 * u };
    case 'tilt': return { pitch: d.pitch + 360 * u };
    case 'roll': return { roll: d.roll + 360 * u };
    case 'spin2d': return { d2Angle: d.d2Angle + 360 * u };
    default: return {};
  }
}
const recBadge = (() => {
  const b = document.createElement('button');
  b.id = 'recBadge'; b.hidden = true; b.type = 'button'; b.title = 'Recording: click to stop';
  b.innerHTML = '<span class="dot"></span><span class="t">0%</span>';
  b.addEventListener('click', () => { videoCancel = true; });
  return b;
})();
async function recordLoop(fmt) {
  if (videoRec.active) { videoCancel = true; return; }
  if (!doc.strokes.length) { flashHint('Draw something first.'); return; }
  const three = d3on(), motion = ui.loopMotion;
  if (!three && motion !== 'spin2d' && motion !== 'none') { flashHint('That loop motion turns the 3D view: switch on 3D view (3D section), or pick "Spin the 2D depth look".'); return; }
  if (three && motion === 'spin2d') { flashHint('"Spin the 2D depth look" is for the flat view: switch off 3D view, or pick a 3D motion.'); return; }
  const sup = recordingSupport();
  if (fmt === 'mp4' && !sup.mp4) { flashHint('This browser can\'t record MP4. Try WebM.'); return; }
  if (fmt === 'webm' && !sup.webm) { flashHint('This browser can\'t record WebM. Try MP4.'); return; }
  const [w, h] = recSize(), fps = Math.max(1, +ui.recFps || 30), L = Math.max(0.5, +ui.loopLen || 6), n = Math.round(L * fps);
  const offline = fmt === 'mp4' && sup.mp4 === 'webcodecs';
  videoRec.canvas.width = w; videoRec.canvas.height = h;
  try { await videoRec.start(fmt, fps, recMbps(w, h, fps), { offline }); } catch (e) { flashHint('Recording failed: ' + e.message); return; }
  videoCancel = false;
  if (!recBadge.isConnected) stage.append(recBadge);
  recBadge.hidden = false;
  const label = recBadge.querySelector('.t');
  const ctx2 = offline ? null : videoRec.canvas.getContext('2d');
  const frameAt = (i) => {
    const o = loopOver(i / fps, L);
    return three ? renderer.framePixels(doc, w, h, { t: 0, over: o, activeLayer: activeLayer().id }) : renderer.framePixels(doc, w, h, null, o.d2Angle);
  };
  let ok = true;
  try {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      if (videoCancel) { ok = false; break; }
      const px = frameAt(i);
      if (offline) await videoRec.pushRGBA(px, w, h);
      else {
        ctx2.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, 0, w * h * 4), w, h), 0, 0);
        const wait = t0 + ((i + 1) * 1000) / fps - performance.now();   // real time for MediaRecorder
        await new Promise((r) => setTimeout(r, Math.max(0, wait)));
      }
      if (offline && i % 3 === 0) await new Promise((r) => setTimeout(r, 0));
      label.textContent = Math.round((100 * (i + 1)) / n) + '%';
    }
    const blob = await videoRec.stop();
    if (ok && blob) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'Recurror.' + (videoRec.format === 'mp4' && videoRec.mode !== 'mr' ? 'mp4' : fmt);
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
      flashHint(`Saved a ${L} s loop, ${w} × ${h} at ${fps} fps (${fmt.toUpperCase()}).`);
    } else flashHint('Recording stopped.');
  } catch (e) {
    if (videoRec.active) { try { await videoRec.stop(); } catch { /* already reported */ } }
    flashHint('Recording failed: ' + e.message);
  } finally {
    recBadge.hidden = true;
    renderer.freeFrames();
    dirty = true;
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
/** Bring another document's layers (and strokes, groups, images) into this one, as new layers. */
function mergeDoc(d) {
  const lmap = new Map(), gmap = new Map();
  const at = doc.layers.indexOf(activeLayer()) + 1;
  const added = d.layers.map((L) => {
    const n = Object.assign(clone(L), { id: newId('L'), name: L.name + ' (imported)', locked: false });
    lmap.set(L.id, n.id);
    return n;
  });
  doc.layers.splice(at, 0, ...added);
  for (const g of d.groups) { const n = Object.assign(clone(g), { id: newId('g') }); doc.groups.push(n); gmap.set(g.id, n.id); }
  doc.assets = doc.assets || {};
  for (const [k, v] of Object.entries(d.assets || {})) if (!(k in doc.assets)) doc.assets[k] = v;
  const strokes = d.strokes.map((s) => Object.assign(s, { id: newId(), rev: nextRev(), layer: lmap.get(s.layer) || added[0].id, group: s.group ? gmap.get(s.group) || null : null }));
  doc.strokes.push(...strokes);
  doc.activeLayer = added[added.length - 1].id;
  setSelection([], null);
  commit(); refreshPanel(); renderLayers(); dirty = true;
  return { layers: added.length, strokes: strokes.length };
}

/**
 * Import a document from text: a box to paste into (prefilled when it came from a paste),
 * repaired for chat damage, then either replacing the drawing or added to it as new layers.
 */
function importTextDialog(prefill = '') {
  const ta = Object.assign(document.createElement('textarea'), {
    id: 'importText', value: prefill, spellcheck: false, rows: 10,
    placeholder: 'Paste a Recurror document here: the text of a saved .json file, or one shared in a chat or a note.',
  });
  const info = para('Text copied from chats and notes is cleaned up automatically (backticks, code fences, curly quotes).');
  const result = Object.assign(document.createElement('p'), { className: 'importResult' });
  const check = () => {
    try {
      const r = parseDocText(ta.value);
      const n = r.doc.strokes.length;
      result.textContent = `${r.kind === 'doc' ? 'Drawing' : 'Strokes'} with ${n} stroke${n === 1 ? '' : 's'}` + (r.fixes.length ? ` · fixed: ${r.fixes.join(', ')}` : '') + '.';
      result.classList.remove('bad');
      return r;
    } catch (err) {
      result.textContent = ta.value.trim() ? err.message : '';
      result.classList.add('bad');
      return null;
    }
  };
  ta.addEventListener('input', check);
  const run = (mode) => {
    const r = check();
    if (!r) { if (!ta.value.trim()) { result.textContent = 'Paste the document text first.'; result.classList.add('bad'); } return; }
    try {
      if (r.kind === 'strokes') {
        // a copied stroke set: like Paste, into the active layer
        clipboard = { strokes: r.doc.strokes, groups: r.doc.groups || [] };
        $('#modal').hidden = true;
        actions.paste();
        return;
      }
      const d = normaliseDoc(r.doc);
      $('#modal').hidden = true;
      if (mode === 'replace') {
        tpl.sym.cx = d.width / 2; tpl.sym.cy = d.height / 2;
        loadDoc(d);
        flashHint(`Imported a drawing with ${d.strokes.length} stroke${d.strokes.length === 1 ? '' : 's'}.`);
      } else {
        const m = mergeDoc(d);
        flashHint(`Added ${m.strokes} stroke${m.strokes === 1 ? '' : 's'} on ${m.layers} new layer${m.layers === 1 ? '' : 's'} (Ctrl+Z undoes).`);
      }
    } catch (err) { result.textContent = 'Could not import: ' + err.message; result.classList.add('bad'); $('#modal').hidden = false; }
  };
  dialog('Import text', [info, ta, result], [
    { label: 'Cancel', value: false },
    { label: 'Add to drawing', onClick: () => run('add') },
    { label: 'Replace drawing', cls: 'primary', onClick: () => run('replace') },
  ]);
  if (prefill) check();
  setTimeout(() => { ta.focus(); if (!prefill) ta.select(); }, 0);
}

function loadDoc(d) {
  if (d.ref && d.ref.src) { setRefPicture(d.ref.src); delete d.ref.src; }
  else setRefPicture(null);
  doc = d;
  knownIds = new Set(doc.strokes.map((s) => s.id));
  setSelection([], null);
  history.reset(doc);
  updateUndo(); fitView(); renderLayers();
}

const actions = {
  async new() {
    if (doc.strokes.length && !(await ask('New drawing', 'Start a new drawing? Unsaved strokes will be lost.', 'New'))) return;
    const w = doc.width, h = doc.height;
    tpl.sym.cx = w / 2; tpl.sym.cy = h / 2;
    loadDoc(newDocument(w, h));
  },
  open() { $('#fileInput').click(); },
  importText() { importTextDialog(); },
  recSeed() {
    const rec = tpl.rec;
    const seed = rec.mode === 'ifs' ? ifsSeed(tpl.sym, rec) : null;
    if (!seed) { flashHint('Seed shapes come with the presets — pick one first (Custom maps use whatever you draw).'); return; }
    const t = { ...tpl, shape: Object.assign(clone(tpl.shape), { spline: 'linear', closed: seed.closed }) };
    const s = makeStroke(seed.pts, t, activeLayer().id);
    s.shape.closed = seed.closed;
    doc.strokes.push(s);
    commit();
    setSelection([s], s);
    if (tpl.sym.mode !== 'none') flashHint('Seed added. With symmetry on, every copy of the fractal carries the symmetric figure — set Symmetry to None for the classic shape.');
  },
  save() { download(new Blob([serialise(doc, { refSrc: ui.refSave && refPic && doc.ref ? refPic.src : null })], { type: 'application/json' }), `recurror-${stamp()}.json`); },
  echo() {
    const list = selection.filter((s) => !s.bucket && s.points.length >= 2);
    if (!list.length) { flashHint('Select one or more lines first, then make echoes of them.'); return; }
    const sides = ui.echoSide === 'both' ? [1, -1] : ui.echoSide === 'left' ? [1] : [-1];
    const made = [];
    for (const s of list) {
      const S = getSamples(s), closed = isClosed(s);
      const gap = Math.max(0.5, ui.echoGap * Math.max(1, s.style.width));
      const out = [];
      for (let k = 1; k <= Math.max(1, Math.round(ui.echoN)); k++) for (const sd of sides) {
        for (const pc of offsetPolyline(S, closed, sd * k * gap)) {
          if (pc.length < 2) continue;
          out.push(strokeLike(s, pc, !!pc.closed, { group: null, fill: Object.assign(clone(s.fill), { mode: 'none' }) }));
        }
      }
      doc.strokes.splice(doc.strokes.indexOf(s) + 1, 0, ...out);
      made.push(...out);
    }
    if (!made.length) { flashHint('No room for echoes at that spacing.'); return; }
    setSelection(made, made[made.length - 1]);
    commit(); refreshPanel(); dirty = true;
    flashHint(`Made ${made.length} echo line${made.length === 1 ? '' : 's'}.`);
  },
  fillInside() {
    const list = selection.filter((s) => !s.bucket && isClosed(s));
    if (!list.length) { flashHint('Select closed shapes to fill (a closed spline, a lasso fill or a shape).'); return; }
    for (const s of list) {
      const f = makeFillStroke(getSamples(s), { sym: Object.assign(clone(s.sym), { crop: false }), rec: clone(s.rec), warp: clone(s.warp) }, s.layer);
      doc.strokes.splice(doc.strokes.indexOf(s), 0, f);
    }
    commit(); dirty = true;
    flashHint(`Filled ${list.length} shape${list.length === 1 ? '' : 's'} with the bucket's fill, under the line${list.length === 1 ? '' : 's'}.`);
  },
  refLoad() { $('#refInput').click(); },
  refRemove() { if (!doc.ref) return; delete doc.ref; setRefPicture(null); commit(); refreshPanel(); },
  gridResetVPs() { doc.gridVPs = null; commit(); refreshPanel(); dirty = true; },
  refFit() { if (!doc.ref) return; Object.assign(doc.ref, { fx: 0.5, fy: 0.5, scale: 1, rot: 0 }); commit(); refreshPanel(); dirty = true; },
  async demo() {
    if (doc.strokes.length && !(await ask('Load demo', 'Replace the current drawing with the demo?', 'Replace'))) return;
    const d = buildDemo();
    tpl.sym = clone(d.strokes[0].sym);
    loadDoc(d);
  },
  undo() { restore(history.undo()); },
  redo() { restore(history.redo()); },
  fit() { if (d3on()) { doc.d3.zoom = 1; syncD3Fields(); } else fitView(); },
  d3Reset() {
    for (const k of ['yaw', 'pitch', 'roll', 'fov', 'zoom']) doc.d3[k] = D3_DEFAULTS[k];
    syncD3Fields();
  },
  recLoopMp4() { recordLoop('mp4'); },
  recLoopWebm() { recordLoop('webm'); },
  clear() {
    const L = activeLayer();
    if (!doc.strokes.some((s) => s.layer === L.id)) return;
    doc.strokes = doc.strokes.filter((s) => s.layer !== L.id);
    pruneGroups();
    setSelection(selection.filter((s) => s.layer !== L.id), null);
    commit();
  },
  export() {
    if (!renderer) return;
    try {
      const c = renderer.exportCanvas(doc, ui.exportScale, ui.transparent);
      c.toBlob((b) => b && download(b, `recurror-${c.width}x${c.height}-${stamp()}.png`, true), 'image/png');
    } catch (err) { notify('Export failed', err.message); console.error(err); }
    dirty = true;
  },
  centerArt() { setCenter({ x: doc.width / 2, y: doc.height / 2 }); if (selection.length) commit(); },
  symAll() {
    if (!doc.strokes.length) return;
    for (const s of doc.strokes) { s.sym = clone(tpl.sym); s.rec = clone(tpl.rec); s.warp = clone(tpl.warp); }
    for (const g of doc.groups) { g.sym = clone(tpl.sym); g.rec = clone(tpl.rec); g.warp = clone(tpl.warp); }
    commit(); refreshPanel();
  },
  group() {
    if (!selection.length) return;
    const g = { id: newId('g'), sym: clone(primary.sym), rec: clone(primary.rec), warp: clone(primary.warp) };
    doc.groups.push(g);
    for (const s of selection) s.group = g.id;
    syncGroup(doc, g);
    pruneGroups();
    commit(); refreshPanel();
  },
  ungroup() {
    if (!selection.some((s) => s.group)) return;
    for (const s of selection) s.group = null;
    pruneGroups();
    commit(); refreshPanel();
  },
  dup() {
    if (!selection.length) return;
    const off = 24 / view.zoom;
    const gmap = new Map();
    for (const gid of new Set(selection.map((s) => s.group).filter(Boolean))) {
      const all = doc.strokes.filter((s) => s.group === gid);
      if (all.every((s) => selection.includes(s))) {
        const g = clone(doc.groups.find((x) => x.id === gid));
        g.id = newId('g'); doc.groups.push(g); gmap.set(gid, g.id);
      }
    }
    const copies = [];
    for (const s of selection) {
      const c = clone(s);
      c.id = newId(); c.rev = nextRev(); c.group = s.group ? gmap.get(s.group) || null : null;
      c.points.forEach((p) => { p.x += off; p.y += off; });
      doc.strokes.splice(doc.strokes.indexOf(s) + 1 + copies.filter((x) => x.src === s).length, 0, c);
      copies.push(c);
    }
    setSelection(copies, copies[copies.length - 1]);
    commit();
  },
  raise() { moveSel(1); },
  lower() { moveSel(-1); },
  xfFit() {
    xformApply((box) => {
      const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
      if (!(bw > 0 && bh > 0)) return null;
      const k = Math.min(doc.width * 0.9 / bw, doc.height * 0.9 / bh);
      const c = { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
      return similarity(c, k, 0, { x: doc.width / 2 - c.x, y: doc.height / 2 - c.y });
    });
  },
  xfGrow() { xformApply((box) => similarity({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, 1.25, 0)); },
  xfShrink() { xformApply((box) => similarity({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, 0.8, 0)); },
  xfRotate() {
    xformApply((box, list) => {
      if (!canRotate(list)) { flashHint('Wallpaper patterns and non-radial warps can’t be rotated exactly; scale them instead.'); return null; }
      return similarity({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 }, 1, Math.PI / 2);
    });
  },
  del() {
    if (!selection.length) return;
    doc.strokes = doc.strokes.filter((s) => !selection.includes(s));
    pruneGroups();
    setSelection([], null);
    commit();
  },
  join() {
    const open = selection.filter((s) => !isClosed(s) && s.points.length);
    if (open.length < 2) { flashHint('Select two or more open strokes to join.'); return; }
    const base = primary && open.includes(primary) ? primary : open[0];
    let cur = worldOf(base, base.points);
    let rest = open.filter((s) => s !== base);
    const eq = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.5;
    while (rest.length) {
      // nearest endpoint pairing between the chain and any remaining stroke
      let best = null;
      const head = cur[0], tail = cur[cur.length - 1];
      for (const s of rest) {
        const w = worldOf(s, s.points), a = w[0], b = w[w.length - 1];
        for (const [d, at, pts] of [
          [Math.hypot(a.x - tail.x, a.y - tail.y), 'tail', w], [Math.hypot(b.x - tail.x, b.y - tail.y), 'tail', w.slice().reverse()],
          [Math.hypot(b.x - head.x, b.y - head.y), 'head', w], [Math.hypot(a.x - head.x, a.y - head.y), 'head', w.slice().reverse()],
        ]) if (!best || d < best.d) best = { d, at, pts, s };
      }
      if (best.at === 'tail') cur = cur.concat(eq(best.pts[0], tail) ? best.pts.slice(1) : best.pts);
      else cur = (eq(best.pts[best.pts.length - 1], head) ? best.pts.slice(0, -1) : best.pts).concat(cur);
      rest = rest.filter((s) => s !== best.s);
    }
    base.points = toLocalOf(base, cur);
    touch(base);
    removeStrokes(open.filter((s) => s !== base));
    setSelection([base], base);
    commit();
  },
  resetWidths() {
    for (const s of selection) { s.points.forEach((p) => { p.w = 1; }); touch(s); }
    if (selection.length) commit();
  },
  selectAll() {
    setSelection(doc.strokes.filter((s) => editable(s) && s.layer === activeLayer().id), null);
  },
  layerAdd() {
    const L = defaultLayer('Layer ' + (doc.layers.length + 1));
    doc.layers.splice(doc.layers.indexOf(activeLayer()) + 1, 0, L);
    doc.activeLayer = L.id;
    commit(); refreshPanel();
  },
  async layerDel() {
    if (doc.layers.length < 2) { flashHint('A drawing needs at least one layer.'); return; }
    const L = activeLayer();
    const n = doc.strokes.filter((s) => s.layer === L.id).length;
    if (n && !(await ask('Delete layer', `Delete “${L.name}” and its ${n} stroke${n === 1 ? '' : 's'}?`, 'Delete'))) return;
    const i = doc.layers.indexOf(L);
    doc.layers.splice(i, 1);
    doc.strokes = doc.strokes.filter((s) => s.layer !== L.id);
    pruneGroups();
    doc.activeLayer = doc.layers[Math.max(0, i - 1)].id;
    setSelection(selection.filter((s) => s.layer !== L.id), null);
    commit();
  },
  layerUp() { moveLayer(1); },
  layerDown() { moveLayer(-1); },
  loadTip() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      const img = new Image();
      img.onload = () => {
        const N = 128, cv = document.createElement('canvas');
        cv.width = cv.height = N;
        const cx = cv.getContext('2d');
        const k = Math.min(N / img.width, N / img.height);
        cx.drawImage(img, (N - img.width * k) / 2, (N - img.height * k) / 2, img.width * k, img.height * k);
        const id = newId('tip');
        doc.assets = doc.assets || {};
        doc.assets[id] = cv.toDataURL('image/png');
        URL.revokeObjectURL(img.src);
        setValue('style.stampTip', 'image');
        setValue('style.stampImg', id);
        refreshPanel(); commit(); dirty = true;
      };
      img.src = URL.createObjectURL(f);
    };
    inp.click();
  },
  bucketFromFill() {
    const f = clone(tpl.fill);
    if (f.mode === 'none') f.mode = 'flat';
    Object.assign(ui.bucketFill, { mode: f.mode, colA: f.colA, colB: f.colB, angle: f.angle, scale: f.scale, thick: f.thick, lit: f.lit, opacity: f.opacity });
    refreshPanel();
    flashHint('Bucket now fills with the Fill panel\'s settings.');
  },
  layerDup() {
    const L = activeLayer();
    const N = Object.assign(clone(L), { id: newId('L'), name: L.name + ' copy' });
    doc.layers.splice(doc.layers.indexOf(L) + 1, 0, N);
    const copies = freshCopies(doc.strokes.filter((s) => s.layer === L.id), N.id);
    doc.strokes.push(...copies);
    doc.activeLayer = N.id;
    setSelection([], null);
    commit(); refreshPanel(); dirty = true;
  },
  layerMerge() {
    const L = activeLayer(), i = doc.layers.indexOf(L);
    if (i === 0) { flashHint('Nothing below to merge into — this is the bottom layer.'); return; }
    const B = doc.layers[i - 1];
    if (B.locked) { flashHint(`Layer “${B.name}” is locked — unlock it to merge into it.`); return; }
    const styled = (L.blend || 'normal') !== 'normal' || L.opacity < 0.999 || !L.visible;
    const up = doc.strokes.filter((s) => s.layer === L.id);
    doc.strokes = doc.strokes.filter((s) => s.layer !== L.id).concat(up);   // stays above the lower layer's strokes
    for (const s of up) s.layer = B.id;
    doc.layers.splice(i, 1);
    doc.activeLayer = B.id;
    commit(); refreshPanel(); dirty = true;
    flashHint(styled ? `Merged into “${B.name}” — the upper layer's opacity, blend mode or visibility didn't carry over.` : `Merged into “${B.name}”.`);
  },
  layerSolo() {
    const L = activeLayer(), others = doc.layers.filter((x) => x !== L);
    if (!others.length) return;
    if (L.visible && others.every((x) => !x.visible)) for (const x of others) x.visible = true;
    else { for (const x of others) { x.visible = false; dropFromSelection(x.id); } L.visible = true; }
    commit(); dirty = true;
  },
  layerRename() {
    const name = $('#layersList .layer.active .name');
    if (name) name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  },
  copy() {
    const L = activeLayer();
    const src = selection.length ? selection.slice() : doc.strokes.filter((s) => s.layer === L.id);
    if (!src.length) { flashHint('Nothing to copy — select strokes, or copy a layer that has strokes.'); return false; }
    const order = new Map(doc.strokes.map((s, i) => [s, i]));
    src.sort((a, b) => order.get(a) - order.get(b));
    const gids = new Set(src.map((s) => s.group).filter(Boolean));
    clipboard = { strokes: clone(src), groups: clone(doc.groups.filter((g) => gids.has(g.id))) };
    try { localStorage.setItem('recurror.clip', JSON.stringify(clipboard)); } catch { /* storage full or unavailable */ }
    flashHint(`Copied ${src.length} stroke${src.length === 1 ? '' : 's'}${selection.length ? '' : ` (all of “${L.name}”)`} · Ctrl+V pastes into the active layer`);
    return true;
  },
  cut() {
    const L = activeLayer();
    if (L.locked) { flashHint(`Layer “${L.name}” is locked.`); return; }
    const had = selection.length;
    if (!actions.copy()) return;
    if (had) { actions.del(); return; }
    doc.strokes = doc.strokes.filter((s) => s.layer !== L.id);
    pruneGroups(); setSelection([], null); commit(); dirty = true;
  },
  paste() {
    let clip = clipboard;
    if (!clip) { try { clip = JSON.parse(localStorage.getItem('recurror.clip') || 'null'); } catch { clip = null; } }
    if (!clip || !Array.isArray(clip.strokes) || !clip.strokes.length) { flashHint('Clipboard is empty — copy strokes or a layer first (Ctrl+C).'); return; }
    if (!canDrawHere()) return;
    const L = activeLayer();
    const tmp = normaliseDoc({ format: 'recurror-doc', version: 2, width: doc.width, height: doc.height, layers: [{ id: L.id, name: L.name }], activeLayer: L.id, groups: clip.groups || [], strokes: clip.strokes });
    const gmap = new Map();
    for (const g of tmp.groups) { const n = Object.assign(clone(g), { id: newId('g') }); doc.groups.push(n); gmap.set(g.id, n.id); }
    const copies = tmp.strokes.map((s) => Object.assign(s, { id: newId(), rev: nextRev(), layer: L.id, group: s.group ? gmap.get(s.group) || null : null }));
    doc.strokes.push(...copies);
    setSelection(copies, copies[copies.length - 1]);
    commit(); dirty = true;
    flashHint(`Pasted ${copies.length} stroke${copies.length === 1 ? '' : 's'} into “${L.name}”.`);
  },
};

let clipboard = null;
let pendingPaste = 0;   // Ctrl+V: the stroke clipboard pastes unless the system clipboard holds a document

// pasting document text anywhere outside a text field opens Import text with it
document.addEventListener('paste', (e) => {
  const t = e.target;
  if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && /^(text|search|url|email|number|)$/i.test(t.type)) || t.isContentEditable)) return;
  const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
  if (!looksLikeDocText(text)) return;
  e.preventDefault();
  if (pendingPaste) { clearTimeout(pendingPaste); pendingPaste = 0; }
  importTextDialog(text);
});

/** Copies of strokes for another layer: new ids, and their groups duplicated so the copies stay independent. */
function freshCopies(src, layerId) {
  const gmap = new Map();
  for (const gid of new Set(src.map((s) => s.group).filter(Boolean))) {
    const g = doc.groups.find((x) => x.id === gid);
    if (!g) continue;
    const n = Object.assign(clone(g), { id: newId('g') });
    doc.groups.push(n); gmap.set(gid, n.id);
  }
  return src.map((s) => Object.assign(clone(s), { id: newId(), rev: nextRev(), layer: layerId, group: s.group ? gmap.get(s.group) || null : null }));
}

// ---------------------------------------------------------------------------
// Paint bucket: flood-fill the rendered drawing, trace the region, store it as a vector fill
// ---------------------------------------------------------------------------
function bucketFill(w) {
  if (!(w.x >= 0 && w.y >= 0 && w.x <= doc.width && w.y <= doc.height)) { flashHint('The bucket fills areas inside the artboard.'); return; }
  const L = activeLayer();
  const hit = hitTest(w.x, w.y, 0);
  if (hit && hit.stroke.bucket) {
    Object.assign(hit.stroke.fill, clone(ui.bucketFill)); touch(hit.stroke); commit(); dirty = true;
    return;
  }
  if (hit && hit.body && hit.stroke.style.mode !== 'none') {
    const st = hit.stroke.style;
    // a line takes the bucket's colours: A along its length, and B too for gradient / texture fills
    const bf = ui.bucketFill;
    st.colA = bf.colA; st.colB = bf.mode === 'flat' ? bf.colA : bf.colB; touch(hit.stroke);
    if (selection.includes(hit.stroke)) refreshPanel();
    commit(); dirty = true;
    return;
  }
  const S = Math.min(2, 2400 / Math.max(doc.width, doc.height));
  const W = Math.max(8, Math.round(doc.width * S)), H = Math.max(8, Math.round(doc.height * S));
  const kx = W / doc.width, ky = H / doc.height;
  let px;
  try { px = renderer.renderPixels(doc, W, H); } catch (err) { flashHint('Bucket failed: ' + err.message); return; }
  const f = floodRegion(px, W, H, w.x * kx, w.y * ky, ui.bucketTol, ui.bucketGap * kx, 2);
  if (!f || f.count < 4) { flashHint('Nothing to fill there.'); return; }
  let poly = keyhole(traceRegion(f.mask, W, H, 0.8)).map((p) => ({ x: p.x / kx, y: p.y / ky }));
  if (poly.length < 3) { flashHint('That area is too small to fill.'); return; }
  const sym = clone(tpl.sym);
  if (!ui.bucketSym) sym.mode = 'none';
  // Crop to cell (option): the fill keeps only the part of the area inside the cell that was
  // clicked, and its copies fill the matching parts of the other cells, so the cell walls bound
  // the fill like lines do. Off: the traced area is used whole.
  sym.crop = !!(ui.bucketCrop && ui.bucketSym && CROP_MODES.has(sym.mode));
  // The region was found in the warped picture. Store it in pre-warp coordinates and give the fill
  // the same warp, so it lands back on the region and its symmetric copies are warped like the lines.
  const warp = warpActive(tpl.warp) ? clone(tpl.warp) : defaultWarp();
  if (warpActive(warp)) {
    let guess;
    const cx = +sym.cx, cy = +sym.cy;
    const err = (l, p) => { const f = warpPoint(warp, cx, cy, l.x, l.y); return Math.hypot(f.x - p.x, f.y - p.y); };
    poly = poly.map((p) => {
      let l = unwarp(warp, sym, p.x, p.y, guess);
      if (err(l, p) > 0.05) { const l2 = unwarp(warp, sym, p.x, p.y); if (err(l2, p) < err(l, p)) l = l2; }
      guess = l;
      return { x: l.x, y: l.y };
    });
  }
  const t = {
    shape: { spline: 'linear', closed: true },
    style: Object.assign(clone(tpl.style), { mode: 'none' }),
    fill: Object.assign(clone(tpl.fill), clone(ui.bucketFill)),
    sym, rec: defaultRec(), warp,
  };
  const s = makeStroke(poly, t, L.id);
  s.bucket = true;
  if (sym.crop) {
    const a = warpActive(warp) ? unwarp(warp, sym, w.x, w.y) : { x: w.x, y: w.y };
    s.cropAt = { x: +a.x.toFixed(2), y: +a.y.toFixed(2) };
  }
  // on a line's own body: colour the line itself (its shading and ink stay on top of the new colour);
  // inside a shape's fill: a new fill just above that shape; in an empty area: under all the layer's lines
  let at = -1;
  if (hit && hit.stroke.layer === L.id) at = doc.strokes.indexOf(hit.stroke) + 1;
  else if (ui.bucketUnder) at = doc.strokes.findIndex((x) => x.layer === L.id);
  if (at >= 0 && at < doc.strokes.length) doc.strokes.splice(at, 0, s); else doc.strokes.push(s);
  commit(); dirty = true;
  if (f.touchesEdge) flashHint('Filled — the area reached the artboard edge. If it spilled through a gap, undo and raise Gap.');
}

function pruneGroups() { doc.groups = doc.groups.filter((g) => doc.strokes.some((s) => s.group === g.id)); }

function moveLayer(d) {
  const i = doc.layers.indexOf(activeLayer()), j = i + d;
  if (j < 0 || j >= doc.layers.length) return;
  [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]];
  commit(); dirty = true;
}

function moveSel(d) {
  if (!selection.length) return;
  const order = doc.strokes.slice();
  const sel = new Set(selection);
  const idx = order.map((s, i) => i).filter((i) => sel.has(order[i]));
  if (d > 0) idx.reverse();
  for (const i of idx) {
    const s = order[i];
    let j = i + d;
    while (j >= 0 && j < order.length && order[j].layer !== s.layer) j += d;
    if (j < 0 || j >= order.length || sel.has(order[j])) continue;
    order.splice(i, 1);
    order.splice(j, 0, s);
  }
  doc.strokes = order;
  commit(); updateSelectionInfo(); dirty = true;
}

function updateStatus() {
  $('#zoom').textContent = Math.round(view.zoom * 100) + '%';
}

// ---------------------------------------------------------------------------
// Demo drawing
// ---------------------------------------------------------------------------
export function buildDemo() {
  const d = newDocument(2048, 2048);
  d.bg = '#0d0e14';
  d.layers[0].name = 'Base';
  const glowL = defaultLayer('Glow');
  glowL.blend = 'screen';
  d.layers.push(glowL);
  d.activeLayer = d.layers[0].id;
  const C = 1024;
  const polar = (r, a, p = 1) => ({ x: C + r * Math.cos(a), y: C + r * Math.sin(a), p });
  const mk = (pts, shape, style, fill, sym, layer = d.layers[0].id, extra = {}) => {
    const t = {
      shape: Object.assign(defaultShape(), shape), style: Object.assign(defaultStyle(), style), fill: Object.assign(defaultFill(), fill),
      sym: Object.assign(defaultSym(2048, 2048), sym), rec: Object.assign(defaultRec(), extra.rec || {}), warp: Object.assign(defaultWarp(), extra.warp || {}),
    };
    d.strokes.push(makeStroke(pts, t, layer));
  };
  // textured dome petals
  mk([polar(150, 0), polar(330, -0.22), polar(520, 0), polar(330, 0.22)], { closed: true },
    { mode: 'bevel', width: 6, colA: '#e2e8f0', colB: '#94a3b8', grad: 'none', taperStart: 0, taperEnd: 0, bevel: 0.6 },
    { mode: 'cells', colA: '#38bdf8', colB: '#0c2a4a', scale: 22, thick: 0.5, lit: true }, { mode: 'kaleido', n: 8, angle: 0 });
  // woven gilded tendrils
  const tend = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; tend.push(polar(90 + t * 760, 0.38 + Math.sin(t * 7) * 0.12, 1 - t * 0.6)); }
  mk(tend, {}, { mode: 'tube', width: 22, colA: '#fde68a', colB: '#b45309', grad: 'along', overlap: 'weave' }, {}, { mode: 'kaleido', n: 8, angle: 0 });
  // twisting ribbon spiral
  mk([polar(260, 1.1), polar(340, 1.5), polar(300, 1.9)], {},
    { mode: 'ribbon', width: 26, colA: '#fda4af', colB: '#6d28d9', grad: 'none', twist: 1.4, taperStart: 0.1, taperEnd: 0.1 },
    {}, { mode: 'spiral', n: 12, ratio: 0.955, steps: 60, angle: 0 });
  // engraved ring
  mk([polar(620, 0), polar(640, 0.4), polar(620, 0.785)], {},
    { mode: 'engrave', width: 34, colA: '#e7e5e4', colB: '#a8a29e', grad: 'none', lines: 8, taperStart: 0.15, taperEnd: 0.15 },
    {}, { mode: 'rotate', n: 8 });
  // neon halo on the screen-blended layer
  mk([polar(900, 0.02), polar(930, 0.157), polar(900, 0.29)], {},
    { mode: 'neon', width: 16, colA: '#22d3ee', colB: '#e879f9', grad: 'along', taperStart: 0, taperEnd: 0, glow: 1.1 },
    {}, { mode: 'rotate', n: 20 }, glowL.id);
  return d;
}

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------
const keyTool = (t) => { if (shows('tool.' + t)) setTool(t); };
function onKeyDown(e) {
  const tag = (e.target && e.target.tagName) || '';
  const typing = (tag === 'INPUT' && !['range', 'checkbox', 'color'].includes(e.target.type)) || tag === 'TEXTAREA';
  if (typing) return;
  if (!$('#modal').hidden) { if (e.key === 'Escape') $('#modal').click(); return; }
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod) {
    if (k === 'z') { e.preventDefault(); e.shiftKey ? actions.redo() : actions.undo(); }
    else if (k === 'y') { e.preventDefault(); actions.redo(); }
    else if (k === 's') { e.preventDefault(); actions.save(); }
    else if (k === 'o') { e.preventDefault(); actions.open(); }
    else if (k === 'e') { e.preventDefault(); actions.export(); }
    else if (k === 'd') { e.preventDefault(); actions.dup(); }
    else if (k === 'a') { e.preventDefault(); actions.selectAll(); }
    else if (k === 'g') { e.preventDefault(); e.shiftKey ? actions.ungroup() : actions.group(); }
    else if (k === 'j') { e.preventDefault(); actions.join(); }
    else if (k === 'c') { e.preventDefault(); actions.copy(); }
    else if (k === 'x') { e.preventDefault(); actions.cut(); }
    else if (k === 'v') { pendingPaste = setTimeout(() => { pendingPaste = 0; actions.paste(); }, 80); }
    return;
  }
  if (tag === 'SELECT') return;
  switch (e.key) {
    case ' ': if (!spaceDown) { spaceDown = true; updateCursorClass(); dirty = true; } e.preventDefault(); break;
    case 'Escape': if (penPoints.length) cancelPen(); else if (selection.length) setSelection([], null); break;
    case 'Enter': if ((ui.tool === 'pen' || ui.tool === 'draw') && penPoints.length) finishPen(false); break;
    case 'Delete': case 'Backspace':
      if ((ui.tool === 'pen' || ui.tool === 'draw') && penPoints.length) { penPoints.pop(); updatePenPreview(); }
      else actions.del();
      e.preventDefault(); break;
    case 'PageUp': actions.raise(); e.preventDefault(); break;
    case 'PageDown': actions.lower(); e.preventDefault(); break;
    case '[': case ']': {
      const f = e.key === ']' ? 1.18 : 1 / 1.18;
      setValue('style.width', Math.max(0.5, Math.min(200, +(tpl.style.width * f).toFixed(1))));
      refreshPanel(); if (selection.length) commit();
      break;
    }
    default:
      if (k === 'b') keyTool('draw');
      else if (k === 'p') keyTool('pen');
      else if (k === 'v') keyTool('edit');
      else if (k === 'e') keyTool('erase');
      else if (k === 'u') keyTool('shape');
      else if (k === 'l') keyTool('lasso');
      else if (k === 'w') keyTool('width');
      else if (k === 'c') keyTool('center');
      else if (k === 'h') keyTool('pan');
      else if (k === 'k') keyTool('bucket');
      else if (k === 'f') fitView();
      else if (k === 'g') { if (!shows('ui.showGuides')) return; ui.showGuides = !ui.showGuides; refreshPanel(); dirty = true; }
      else if (e.key === '#' || e.key === "'") { if (!shows('doc.gridOn')) return; doc.gridOn = !doc.gridOn; commit(); refreshPanel(); dirty = true; }
      else if (k === 's') { if (!shows('ui.snap')) return; ui.snap = !ui.snap; if (!ui.snap) snapShow = null; refreshPanel(); dirty = true; }
  }
}

function onKeyUp(e) { if (e.key === ' ') { spaceDown = false; updateCursorClass(); dirty = true; } }

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Simple and My setup: a few brushes, colors, size, symmetry, clear
// ---------------------------------------------------------------------------
const EASY_BRUSHES = [
  ['Lines', ['Ink', 'Brush pen', 'Calligraphy', 'Pencil sketch', 'Dotted line']],
  ['Solid', ['Gilded tube', 'Silk ribbon', 'Rope', 'Pearls', 'Enamel bevel', 'Chrome']],
  ['Light', ['Neon', 'Neon outline', 'Glow mist', 'Airbrush']],
  ['Paint', ['Watercolour', 'Dry brush', 'Oil bristle', 'Soft pastel', 'Spray paint']],
];
const EASY_NAMES = { Watercolour: 'Watercolor' };
const SOLIDS = [['White', '#f5f5f4'], ['Silver', '#94a3b8'], ['Red', '#ef4444'], ['Orange', '#f97316'], ['Gold', '#f2c46d'], ['Yellow', '#fde047'], ['Lime', '#a3e635'], ['Green', '#22c55e'],
  ['Teal', '#14b8a6'], ['Cyan', '#22d3ee'], ['Blue', '#3b82f6'], ['Purple', '#a855f7'], ['Pink', '#f472b6'], ['Brown', '#a16207']];
const DUOS = [['Sunset', '#fde047', '#e11d48'], ['Ember', '#f97316', '#7c2d12'], ['Ocean', '#67e8f9', '#1d4ed8'], ['Forest', '#bef264', '#15803d'], ['Candy', '#f9a8d4', '#8b5cf6'], ['Electric', '#22d3ee', '#e879f9'], ['Gold', '#fef3c7', '#b45309'],
  ['Mint', '#d1fae5', '#0d9488'], ['Berry', '#fb7185', '#6d28d9'], ['Peach', '#fed7aa', '#fb7185'], ['Ice', '#f8fafc', '#60a5fa'], ['Night', '#c4b5fd', '#312e81'], ['Lava', '#fbbf24', '#dc2626'], ['Aurora', '#34d399', '#a78bfa'], ['Rose gold', '#fecdd3', '#b45309'], ['Silver', '#f8fafc', '#475569']];
const EASY_SYMS = [
  ['none', 'None', ['none'], { mode: 'none' }], ['mirror', 'Mirror', ['mirror'], { mode: 'mirror' }], ['four', 'Four-way', ['four', 2], { mode: 'kaleido', n: 2 }],
  ['k5', 'Star', ['kaleido', 5], { mode: 'kaleido', n: 5 }], ['k6', 'Snowflake', ['kaleido', 6], { mode: 'kaleido', n: 6 }], ['k8', 'Mandala', ['kaleido', 8], { mode: 'kaleido', n: 8 }], ['k12', 'Fine mandala', ['kaleido', 12], { mode: 'kaleido', n: 12 }],
  ['r5', 'Pinwheel', ['turn', 5], { mode: 'rotate', n: 5 }], ['r9', 'Swirl', ['turn', 9], { mode: 'rotate', n: 9 }], ['spiral', 'Spiral', ['spiral'], { mode: 'spiral', n: 12, ratio: 0.93, steps: 60 }],
  ['tiles', 'Tiles', ['tiles'], { mode: 'wallpaper', wp: 'p4m', tileDX: 340, tileDY: 340 }], ['nest', 'Mirrors in mirrors', ['nest', 6], { mode: 'kaleido', n: 6 }, { mode: 'nest', depth: 4, scale: 0.5, offset: 0 }],
];
let lastBrush = '', easyColor = 'brush';     // 'brush': the brush's own colors
const shade = (c, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
function colorsFor(preset, key) {   // a brush made of two tones keeps two tones of the color picked
  const duo = DUOS.find((d) => 'duo-' + d[0] === key);
  if (duo) return { colA: duo[1], colB: duo[2], grad: preset.grad === 'none' ? 'along' : preset.grad };
  if (/^#/.test(key)) return { colA: key, colB: preset.colB === preset.colA ? key : shade(key, 0.45), grad: preset.grad };
  return { colA: preset.colA, colB: preset.colB, grad: preset.grad };
}
const easyStyle = (name) => { const { knot, ...p } = PRESETS[name]; return Object.assign(defaultStyle(), SHAPE_RESET, p, colorsFor(p, easyColor)); };
const brushNow = () => (PRESETS[lastBrush] && PRESETS[lastBrush].mode === tpl.style.mode ? lastBrush : '');
function pickEasyColor(key) {
  easyColor = key; const b = PRESETS[brushNow()];
  Object.assign(tpl.style, colorsFor(b || { colA: '#f2c46d', colB: '#c2410c', grad: tpl.style.grad }, key)); refreshPanel();
}
const symNow = () => { const o = EASY_SYMS.find(([, , , s, r]) => Object.entries(s).every(([k, v]) => tpl.sym[k] === v) && tpl.rec.mode === (r ? r.mode : 'off')); return o ? o[0] : ''; };
const SIZE = [1.5, 120];
const makeBar = () => new DrawBar({
  version: VERSION, stage,
  brushes: () => EASY_BRUSHES.map(([g, l]) => [g, l.map((k) => ({ key: k, name: EASY_NAMES[k] || k }))]), brush: brushNow,
  pickBrush(k) {
    setSelection([], null); tpl.style = easyStyle(k); tpl.fill = defaultFill(); tpl.shape = defaultShape(); lastBrush = k; refreshPanel();
    setTool('draw');
  },
  drawBrush(k, c) {
    const d = newDocument(480, 300), pts = []; d.bg = doc.bg; d.light = doc.light;
    for (let i = 0; i <= 24; i++) { const t = i / 24; pts.push({ x: 60 + 360 * t, y: 150 - 70 * Math.sin(t * Math.PI * 2.1), p: 0.55 + 0.45 * Math.sin(t * Math.PI) }); }
    d.strokes.push(makeStroke(pts, { shape: defaultShape(), style: easyStyle(k), fill: defaultFill(), sym: Object.assign(defaultSym(480, 300), { mode: 'none' }), rec: defaultRec(), warp: defaultWarp() }, d.activeLayer));
    c.getContext('2d').drawImage(renderer.exportCanvas(d, c.width / 480, false), 0, 0, c.width, c.height); dirty = true;
  },
  colors: () => [['One color', [{ key: 'brush', name: 'The brush’s own colors', css: '#212228', text: 'Own' }, ...SOLIDS.map(([name, c]) => ({ key: c, name, css: c }))]],
    ['Two colors', DUOS.map(([name, a, b]) => ({ key: 'duo-' + name, name, css: `linear-gradient(135deg, ${a}, ${b})` }))]],
  color: () => (easyColor === 'brush' ? 'brush' : /^#/.test(easyColor) && !SOLIDS.some((c) => c[1] === easyColor) ? 'own' : easyColor),
  pickColor: pickEasyColor, ownColor: () => tpl.style.colA, setOwnColor: pickEasyColor,
  size: () => Math.log(Math.max(SIZE[0], Math.min(SIZE[1], tpl.style.width)) / SIZE[0]) / Math.log(SIZE[1] / SIZE[0]),
  setSize(t) { setValue('style.width', +(SIZE[0] * Math.pow(SIZE[1] / SIZE[0], t)).toFixed(1)); refreshPanel(); }, sizePx: () => tpl.style.width * view.zoom, sizeDone() {},
  syms: () => EASY_SYMS.map(([key, name, ic]) => ({ key, name, icon: symIcon(...ic) })), sym: symNow,
  pickSym(k) {
    const [, , , s, r] = EASY_SYMS.find((o) => o[0] === k);
    setSelection([], null); tpl.sym = Object.assign(defaultSym(doc.width, doc.height), s); tpl.rec = Object.assign(defaultRec(), r || {}); tpl.warp = defaultWarp(); refreshPanel(); dirty = true;
  },
  clear() {
    if (penPoints.length) cancelPen();
    if (!doc.strokes.length) { window.__kit.toast('Nothing to clear'); return; }
    doc.strokes = []; doc.groups = []; setSelection([], null); commit(); dirty = true; window.__kit.toast('Cleared. Undo brings it back');
  },
  moved: () => d3on() || viewMoved(),
  resetView() { if (d3on()) { setValue('d3.on', false); commit(); refreshPanel(); } fitView(); },   // out of the 3D view too
  hint: () => (doc.strokes.length || preview || d3on() ? null : 'Draw anywhere'),
});
// a setup was picked: tools without a button are put away
function shown() {
  if (!shows('tool.' + ui.tool)) { if (penPoints.length) finishPen(false); setTool('draw'); }
  if (!shows('tool.edit') && !shows('tool.lasso') && selection.length) setSelection([], null);
  bar.shut(); requestAnimationFrame(() => { if (!viewMoved()) fitView(); });
}

function boot() {
  bar = makeBar();
  $('#ver').textContent = 'v' + VERSION;
  ovCanvas.tabIndex = 0;
  bindPanel();
  for (const b of $$('[data-act]')) b.addEventListener('click', () => actions[b.dataset.act] && actions[b.dataset.act]());
  // shared image shelf (snicker02.github.io/shared/bridge.js): sends the artboard at 1×, like Export PNG
  if (window.SnickerShelf) {
    window.SnickerShelf.mount({
      app: 'Recurror',
      button: $('#shelfBtn'),
      getImage: () => {
        if (!renderer) throw new Error('renderer not ready');
        const c = renderer.exportCanvas(doc, 1, ui.transparent);
        dirty = true;
        return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/png'));
      },
      getMeta: () => ({ name: `recurror-${stamp()}.png` }),
    });
  } else {
    $('#shelfBtn').hidden = true;
  }
  for (const b of $$('[data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));
  $('#refInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) { try { await loadRefFile(f); } catch (err) { notify('Could not load picture', err.message); } }
  });
  $('#fileInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const d = normaliseDoc(JSON.parse(await f.text()));
      tpl.sym.cx = d.width / 2; tpl.sym.cy = d.height / 2;
      loadDoc(d);
    } catch (err) { notify('Could not open file', err.message); }
  });

  ovCanvas.addEventListener('pointerdown', onPointerDown);
  ovCanvas.addEventListener('pointermove', onPointerMove);
  ovCanvas.addEventListener('pointerup', onPointerUp);
  ovCanvas.addEventListener('pointercancel', onPointerUp);
  ovCanvas.addEventListener('pointerleave', () => { if (!drag) { cursor = null; snapShow = null; if (ui.tool === 'pen') updatePenPreview(); dirty = true; } });
  ovCanvas.addEventListener('dblclick', onDblClick);
  ovCanvas.addEventListener('wheel', onWheel, { passive: false });
  ovCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => { spaceDown = false; updateCursorClass(); });

  new ResizeObserver(() => resize()).observe(stage);
  resize();
  fitView();
  history.reset(doc);
  refreshPanel();
  updateUndo();
  setTool('draw');
  if (renderer) {
    glCanvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    glCanvas.addEventListener('webglcontextrestored', () => { try { renderer = new Renderer(glCanvas); renderer.onAsset = () => { dirty = true; }; if (refPic) renderer.setReference(refPic.img); dirty = true; } catch (err) { console.error(err); } });
  }
  requestAnimationFrame(frame);

  // test / automation hook
  window.recurror = {
    get doc() { return doc; }, set doc(d) { loadDoc(d); }, tpl, ui, view, actions, setTool, VERSION, normaliseDoc, serialise, bucketAt: (x, y) => bucketFill({ x, y }), snapPoint: (x, y) => snapWorld(x, y),
    get selection() { return selection; }, select: (ids) => setSelection(doc.strokes.filter((s) => ids.includes(s.id)), null),
    get stats() { return renderer && renderer.stats; },
    get renderer() { return renderer; },
    get selection() { return selection.slice(); },
    gridInfo: () => gridOf(doc),
    hasRefPicture: () => !!refPic,
    loadText: (t) => { const d = normaliseDoc(parseDocText(t).doc); loadDoc(d); },
    get xbox() { return xformBox(); }, get xboxHandles() { const b = xformBox(); return b ? xformHandles(b, (x) => x * view.zoom + view.panX, (y) => y * view.zoom + view.panY, COARSE) : null; },
    redraw: () => { dirty = true; draw(); },
    exportCanvas: (scale) => renderer.exportCanvas(doc, scale, ui.transparent),   // for kit-glue.js
    // the 3D view at any size (kit Export when 3D view is on)
    exportView3D: (w, h) => renderer.exportCanvas(doc, 1, false, { t: performance.now() / 1000, activeLayer: activeLayer().id }, [w, h]),
    get is3D() { return d3on(); },
    recordLoop: (fmt) => recordLoop(fmt),
    get recording() { return videoRec.active; }, bar, shown,
    loopFrame: (i, w, h) => { const fps = +ui.recFps || 30, L = +ui.loopLen || 6, o = loopOver(i / fps, L); return d3on() ? renderer.framePixels(doc, w, h, { t: 0, over: o, activeLayer: activeLayer().id }) : renderer.framePixels(doc, w, h, null, o.d2Angle); },
    camera: () => camNow(),
    toScreen3D: (x, y) => { const q = sheetToNdc(drawSheetMat(), x, y); return q ? { sx: ((q.x + 1) / 2) * view.cssW, sy: ((1 - q.y) / 2) * view.cssH } : null; },
    pick3D: (sx, sy) => toWorld(sx, sy),
  };
}

boot();
