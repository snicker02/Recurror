// Recurror — 3D space (after Kosmema 3.8): layers as sheets in depth with repeats behind them, sheets that face
// the view, a camera with full turn / tilt / roll, and picking a point on a sheet so you can draw in 3D.
//
// World units: the artboard is a sheet 2·hx × 2·hy (the longer side is 2), centred on the origin, y up.
// Artboard point (x, y) with height z (artboard pixels) → world ((x − W/2)/S, −(y − H/2)/S, z/S), S = max(W, H)/2.
// Matrices are column-major 4×4 Float32Arrays, as WebGL takes them.

export const D3_DEFAULTS = {
  on: false, face: true, gap: 0.2, yaw: 28, pitch: -14, roll: 0, fov: 40, zoom: 1, fog: 0.35, sway: 0, swaySpeed: 0.15,
  d2Depth: 0.6, d2Angle: 60,
};
export const LAYER_3D_DEFAULTS = { repN: 0, repDepth: 0.06, repScale: 1, repTwist: 0, repFade: 0.15 };
export const BRUSH_3D_DEFAULTS = { d3Mode: 'flat', d3H: 160, d3Slices: 1, d3Top: 1, d3Twist: 0, d3Shade: 0.35, d3Waves: 3, d3Jit: 0, d3Up: false };
export const D3_MODES = { flat: 0, rise: 1, wave: 2, scatter: 3 };

/** A stroke style with height, extrude slices or standing up (drawn as a 3D brush). */
export function is3DStyle(st) {
  return !!st && ((st.d3Mode && st.d3Mode !== 'flat') || (+st.d3Slices || 1) > 1 || !!st.d3Up);
}

export const wrap180 = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const D = Math.PI / 180;

export function mat4mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = v;
  }
  return o;
}
export function rotZ(deg) { const a = deg * D, c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); }
const rotY = (rad) => { const c = Math.cos(rad), s = Math.sin(rad); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
const rotX = (rad) => { const c = Math.cos(rad), s = Math.sin(rad); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
const transl = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);

/** Artboard (x, y, height) → world. */
export function artMat(W, H) {
  const S = Math.max(W, H) / 2;
  return new Float32Array([1 / S, 0, 0, 0, 0, -1 / S, 0, 0, 0, 0, 1 / S, 0, -W / 2 / S, H / 2 / S, 0, 1]);
}

/**
 * The 2D view as a 4×4: (x, y, height) → clip, with height drawn as an offset along the 2D depth look
 * (obl = artboard pixels moved per pixel of height), and an optional artboard-space model (repeats).
 */
export function view2D(viewMat, obl, model) {
  const v = viewMat, ox = obl ? obl[0] : 0, oy = obl ? obl[1] : 0;
  let m = new Float32Array([v[0], v[1], 0, 0, v[3], v[4], 0, 0, v[0] * ox + v[3] * oy, v[1] * ox + v[4] * oy, 0, 0, v[6], v[7], 0, 1]);
  if (model) m = mat4mul(m, model);
  return m;
}
/** The 2D depth look's offset per pixel of height. */
export function oblique(d3, angleOver) {
  const k = d3 ? +d3.d2Depth || 0 : 0, a = ((angleOver ?? (d3 ? +d3.d2Angle || 0 : 60))) * D;
  return [Math.cos(a) * k, -Math.sin(a) * k];
}
/** 2D repeat k of a layer: pushed back along the depth look, scaled and turned about the artboard centre. */
export function repeat2D(doc, L, k, obl) {
  const W = doc.width, H = doc.height, unit = Math.min(W, H);
  const dx = -obl[0] * k * L.repDepth * unit, dy = -obl[1] * k * L.repDepth * unit;
  const sc = Math.pow(L.repScale, k), a = -k * L.repTwist * D, c = Math.cos(a) * sc, s = Math.sin(a) * sc;
  const cx = W / 2, cy = H / 2;
  // p → c + d + R·S·(p − c)
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, cx + dx - (c * cx - s * cy), cy + dy - (s * cx + c * cy), 0, 1]);
}

/** A layer's 3D settings with defaults. */
export function layer3D(layer) {
  const o = {};
  for (const k in LAYER_3D_DEFAULTS) o[k] = layer && layer[k] != null && Number.isFinite(+layer[k]) ? +layer[k] : LAYER_3D_DEFAULTS[k];
  o.repN = Math.max(0, Math.min(30, Math.round(o.repN)));
  return o;
}

/** Layers that take part in the 3D view: visible ones with strokes, and the one being drawn on. */
export function layersIn3D(doc, activeId, extraLayers) {
  const used = new Set(doc.strokes.filter((s) => !s.hidden).map((s) => s.layer));
  if (extraLayers) for (const id of extraLayers) used.add(id);
  if (activeId) used.add(activeId);
  return doc.layers.filter((l) => l.visible && used.has(l.id));
}

/**
 * The camera for a w × h view.
 * @param flip render target rows run top-down (exports, video frames)
 * @param t seconds (sway)
 * @param over overrides: { yaw, pitch, roll, d2Angle } (loop video)
 */
export function camera(doc, w, h, o = {}) {
  const d3 = Object.assign({}, D3_DEFAULTS, doc.d3 || {}, o.over || {});
  const W = doc.width, H = doc.height, S = Math.max(W, H) / 2;
  const hx = W / 2 / S, hy = H / 2 / S, asp = w / h;
  const t = o.t || 0;
  const yaw = (d3.yaw + (o.over && o.over.yaw != null ? 0 : d3.sway * Math.sin(t * 2 * Math.PI * d3.swaySpeed))) * D;
  const pitch = d3.pitch * D;
  const f = 1 / Math.tan((Math.max(5, Math.min(120, d3.fov)) * D) / 2);
  const dist = (f * Math.max(hy, hx / asp) * 1.08) / Math.max(0.05, d3.zoom);
  const near = 0.02, far = dist + 60;
  const P = new Float32Array([f / asp, 0, 0, 0, 0, o.flip ? -f : f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
  const V = mat4mul(transl(0, 0, -dist), mat4mul(rotZ(d3.roll), mat4mul(rotX(pitch), rotY(yaw))));
  const mvp = mat4mul(P, V);
  // layer sheets: the front layer nearest, Layer gap apart; each with its repeats behind it
  const used = layersIn3D(doc, o.activeLayer, o.extraLayers);
  const planes = [], layerZ = new Map();
  used.forEach((L, i) => {
    const z0 = -(used.length - 1 - i) * d3.gap, R = layer3D(L);
    layerZ.set(L.id, z0);
    for (let k = R.repN; k >= 0; k--) planes.push({ layer: L, k, z: z0 - k * R.repDepth, scale: Math.pow(R.repScale, k), twist: k * R.repTwist, a: Math.pow(1 - R.repFade, k) });
  });
  let z0 = Infinity, z1 = -Infinity;
  for (const q of planes) { z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
  const mid = planes.length ? (z0 + z1) / 2 : 0, fogK = Math.max(0, Math.min(1, d3.fog));
  for (const q of planes) { q.fog = z1 > z0 ? (fogK * (z1 - q.z)) / (z1 - z0) : 0; q.z -= mid; }
  for (const [n, z] of layerZ) layerZ.set(n, z - mid);
  return { d3, W, H, S, hx, hy, f, P, V, mvp, A: artMat(W, H), planes, layerZ, fogRange: [z0 - mid, z1 - mid], fogK, w, h, yaw: yaw / D };
}

/** The artboard covering a W × H frame, centred (the paper behind the 3D view). flip: rows top-down. */
export function coverView(doc, W, H, flip) {
  const z = Math.max(W / doc.width, H / doc.height), sy = flip ? 1 : -1;
  return new Float32Array([2 * z / W, 0, 0, 0, sy * 2 * z / H, 0, -z * doc.width / W, -sy * z * doc.height / H, 1]);
}

/** One repeat of a sheet: pushed back by dz, scaled and turned in its own plane. */
export function repeatModel(dz, sc, twistDeg) {
  const a = twistDeg * D, c = Math.cos(a) * sc, s = Math.sin(a) * sc;
  return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, sc, 0, 0, 0, dz, 1]);
}
/** A sheet turned to face a camera at (yaw, pitch, roll), at depth z: square to the screen as it was then. */
export function planeModel(pl) {
  return mat4mul(rotY(-pl.yaw * D), mat4mul(rotX(-pl.pitch * D), mat4mul(rotZ(-(pl.roll || 0)), transl(0, 0, pl.z || 0))));
}
/** A sheet facing the view as it is now, at the depth of the layer being drawn on. */
export function facingPlane(C, layerId) {
  return { yaw: C.d3.yaw, pitch: C.d3.pitch, roll: C.d3.roll, z: C.layerZ.get(layerId) || 0 };
}
/** The model matrix of the sheet a stroke lies on (its own facing sheet, or its layer's). */
export function sheetModel(C, s) {
  return s.plane ? planeModel(s.plane) : transl(0, 0, C.layerZ.get(s.layer) || 0);
}
/** (x, y, height) on a sheet → clip. */
export const sheetMat = (C, M) => mat4mul(C.mvp, mat4mul(M, C.A));
/** Distance from the camera (clip w) of an artboard point on a sheet. */
export function depthOf(m3, x, y, z = 0) { return m3[3] * x + m3[7] * y + m3[11] * z + m3[15]; }
/** Art pixels per screen pixel near (x, y) on a sheet (for anti-aliasing widths and culling). */
export function pxWorldAt(C, m3, x, y, hPx) {
  const w = Math.max(1e-3, depthOf(m3, x, y));
  return (2 * w * C.S) / (C.f * hPx);
}

/** Screen point (normalised device coordinates) → artboard point on the sheet m3 (height 0), or null. */
export function pickOnSheet(m3, X, Y) {
  // rows x, y, w of m3 restricted to the columns x, y, 1: solve u·c0 + v·c1 + c3 ∝ (X, Y, 1)
  const c0 = [m3[0], m3[1], m3[3]], c1 = [m3[4], m3[5], m3[7]], c3 = [m3[12], m3[13], m3[15]];
  const a = [c0[0] - X * c0[2], c1[0] - X * c1[2], X * c3[2] - c3[0]];
  const b = [c0[1] - Y * c0[2], c1[1] - Y * c1[2], Y * c3[2] - c3[1]];
  const det = a[0] * b[1] - a[1] * b[0];
  if (Math.abs(det) < 1e-12) return null;
  const x = (a[2] * b[1] - a[1] * b[2]) / det, y = (a[0] * b[2] - a[2] * b[0]) / det;
  if (!(c0[2] * x + c1[2] * y + c3[2] > 0)) return null;   // behind the camera
  return { x, y };
}
/** Artboard point on the sheet m3 → normalised device coordinates (or null behind the camera). */
export function toScreen(m3, x, y, z = 0) {
  const X = m3[0] * x + m3[4] * y + m3[8] * z + m3[12], Y = m3[1] * x + m3[5] * y + m3[9] * z + m3[13], w = m3[3] * x + m3[7] * y + m3[11] * z + m3[15];
  return w > 1e-6 ? { x: X / w, y: Y / w } : null;
}

/**
 * Everything the 3D view draws, far to near: each visible layer's sheet and its repeats (its flat strokes and
 * 3D brushes), and each stroke drawn facing the view with its repeats.
 * @param lists Map layer id → { layer, strokes } (strokes in drawing order)
 */
export function sceneItems(C, lists) {
  const items = [];
  const byLayer = new Map(C.planes.map((q) => [q.layer.id + ':' + q.k, q]));
  for (const q of C.planes) {
    const g = lists.get(q.layer.id);
    const flat = g ? g.strokes.filter((s) => !s.plane) : [];
    const M = repeatModel(q.z, q.scale, q.twist);
    items.push({ layer: q.layer, list: flat, M, k: q.k, a: q.a, fog: q.fog, sheet: false });
  }
  for (const [lid, g] of lists) {
    const L = g.layer, R = layer3D(L);
    for (const s of g.strokes) {
      if (!s.plane) continue;
      const M0 = planeModel(s.plane);
      for (let k = R.repN; k >= 0; k--) {
        const q = byLayer.get(lid + ':' + k);
        const M = k ? mat4mul(M0, repeatModel(-k * R.repDepth, Math.pow(R.repScale, k), k * R.repTwist)) : M0;
        items.push({ layer: L, list: [s], M, k, a: Math.pow(1 - R.repFade, k), fog: q ? q.fog : 0, sheet: true });
      }
    }
  }
  for (const it of items) {
    const c = mat4mul(C.mvp, it.M);
    it.w = c[15] - (it.sheet ? 1e-4 : 0);   // the sheet's centre; a facing stroke wins a tie with its layer
  }
  items.sort((a, b) => b.w - a.w);
  return items;
}
