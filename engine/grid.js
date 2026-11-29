// Recurror — drawing grids. A drawing aid only: drawn on the overlay, never rendered or exported,
// independent of the symmetry. With Snap on, points are pulled to the grid's intersections and
// lines; the perspective grid instead pulls a line's direction towards its vanishing points.
//
// Types
//   square, dots      square lattice (rotatable)
//   tri               equilateral triangles (lines at 0°, 60°, 120°)
//   iso               isometric paper: verticals and ±30° lines (the triangle lattice turned 90°)
//   hex               honeycomb (snaps to corners and centres)
//   polar             rings and spokes
//   logpolar          rings in geometric steps and spokes, so every cell is (nearly) square:
//                     the natural grid for spiral and zoom symmetry
//   spiral            two crossing families of logarithmic spirals (the sunflower pattern)
//   golden            composition: thirds, golden sections, diagonals and a golden spiral
//   persp             perspective: 1–5 vanishing points, with rays, horizon and optional verticals

export const GRID_TYPES = ['square', 'dots', 'tri', 'iso', 'hex', 'polar', 'logpolar', 'spiral', 'golden', 'persp'];
const PHI = (1 + Math.sqrt(5)) / 2;
const S3 = Math.sqrt(3) / 2;
const TAU = Math.PI * 2;

/** Default vanishing points for n points on an artboard W×H (horizon a little above the middle). */
export function defaultVPs(n, W, H) {
  const hy = H * 0.42;
  const sets = {
    1: [{ x: W / 2, y: hy }],
    2: [{ x: -0.15 * W, y: hy }, { x: 1.15 * W, y: hy }],
    3: [{ x: -0.15 * W, y: hy }, { x: 1.15 * W, y: hy }, { x: W / 2, y: 2.4 * H }],
    4: [{ x: -0.15 * W, y: hy }, { x: 1.15 * W, y: hy }, { x: W / 2, y: 2.4 * H }, { x: W / 2, y: hy }],
    5: [{ x: -0.15 * W, y: hy }, { x: 1.15 * W, y: hy }, { x: W / 2, y: 2.4 * H }, { x: W / 2, y: hy }, { x: W / 2, y: -1.4 * H }],
  };
  return sets[Math.max(1, Math.min(5, n))].map((p) => ({ ...p }));
}

/** Grid settings from the document (null when the grid is off). */
export function gridOf(doc) {
  if (!doc.gridOn) return null;
  const type = GRID_TYPES.includes(doc.gridType) ? doc.gridType : 'square';
  // vanishing points: the ones placed by hand, defaults for the rest
  const n = Math.max(1, Math.min(5, Math.round(+doc.gridVPn || 2)));
  const vps = defaultVPs(n, doc.width, doc.height).map((d, i) => (Array.isArray(doc.gridVPs) && doc.gridVPs[i]) || d);
  return {
    type,
    size: Math.max(2, +doc.gridSize || 64),            // major spacing (drawing units)
    sub: Math.max(1, Math.round(+doc.gridSub || 4)),   // minor divisions per major cell
    spokes: Math.max(4, Math.round(+doc.gridSpokes || 24)),
    angle: (+doc.gridAngle || 0) * Math.PI / 180,
    alpha: Math.max(0.05, Math.min(1, doc.gridOpacity ?? 1)),
    vps,
    vert: !!doc.gridVert,
    ox: doc.width / 2, oy: doc.height / 2, W: doc.width, H: doc.height,
  };
}

// ---------- lattice helpers (square / triangular / isometric / hex) ----------
// Lattice work is done in grid space: rotated by -angle (and by a further 90° for isometric) about
// the origin; results are rotated back.
function frame(g) {
  const a = g.angle + (g.type === 'iso' ? Math.PI / 2 : 0);
  const c = Math.cos(a), s = Math.sin(a);
  return {
    to: (x, y) => { const dx = x - g.ox, dy = y - g.oy; return { x: c * dx + s * dy, y: -s * dx + c * dy }; },
    from: (u, v) => ({ x: g.ox + c * u - s * v, y: g.oy + s * u + c * v }),
    a,
  };
}

const lineThrough = (p, dx, dy, L) => ({ pts: [{ x: p.x - dx * L, y: p.y - dy * L }, { x: p.x + dx * L, y: p.y + dy * L }], kind: 'cell' });

/** Snap targets near (x, y): the nearest intersections, plus the lines through them. */
export function gridSnapTargets(g, x, y) {
  const points = [], lines = [];
  const m = g.size / g.sub;
  if (g.type === 'square' || g.type === 'dots') {
    const F = frame(g), q = F.to(x, y);
    const i0 = Math.round(q.x / m), j0 = Math.round(q.y / m);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) points.push({ ...F.from(i * m, j * m), kind: 'node' });
    if (g.type === 'square') {
      const c = Math.cos(F.a), s = Math.sin(F.a);
      lines.push(lineThrough(F.from(i0 * m, q.y), -s, c, 4 * m), lineThrough(F.from(q.x, j0 * m), c, s, 4 * m));
    }
  } else if (g.type === 'tri' || g.type === 'iso') {
    const F = frame(g), q = F.to(x, y);
    // triangular lattice: a = (m, 0), b = (m/2, m·√3/2)
    const v = q.y / (m * S3), u = q.x / m - v / 2;
    const i0 = Math.round(u), j0 = Math.round(v);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) points.push({ ...F.from((i + j / 2) * m, j * m * S3), kind: 'node' });
    const P = F.from((i0 + j0 / 2) * m, j0 * m * S3);
    for (const k of [0, 1, 2]) { const t = F.a + k * Math.PI / 3; lines.push(lineThrough(P, Math.cos(t), Math.sin(t), 4 * m)); }
  } else if (g.type === 'hex') {
    // flat-topped hexagons with edge e = size: corners and centres together form the triangular
    // lattice a = (e, 0), b = (e/2, e·√3/2); centres are the points with (i − j) ≡ 0 (mod 3)
    const e = g.size, F = frame(g), q = F.to(x, y);
    const v = q.y / (e * S3), u = q.x / e - v / 2;
    const i0 = Math.round(u), j0 = Math.round(v);
    const best = [];
    for (let i = i0 - 2; i <= i0 + 2; i++) for (let j = j0 - 2; j <= j0 + 2; j++) {
      const P = F.from((i + j / 2) * e, j * e * S3);
      const centre = ((i - j) % 3 + 3) % 3 === 0;
      best.push({ ...P, kind: centre ? 'center' : 'node', centre, i, j });
    }
    for (const p of best) points.push({ x: p.x, y: p.y, kind: p.kind });
    // hex edges: segments between neighbouring corners (lattice neighbours, neither a centre)
    const nb = [[1, 0], [0, 1], [-1, 1]];
    for (const p of best) {
      if (p.centre) continue;
      for (const [di, dj] of nb) {
        const i = p.i + di, j = p.j + dj;
        if (((i - j) % 3 + 3) % 3 === 0) continue;
        const Q = F.from((i + j / 2) * e, j * e * S3);
        lines.push({ pts: [{ x: p.x, y: p.y }, Q], kind: 'cell' });
      }
    }
  } else if (g.type === 'polar' || g.type === 'logpolar') {
    const dx = x - g.ox, dy = y - g.oy;
    const r = Math.hypot(dx, dy), th = Math.atan2(dy, dx) - g.angle;
    const step = TAU / g.spokes, a0 = Math.round(th / step);
    points.push({ x: g.ox, y: g.oy, kind: 'center' });
    const ringR = g.type === 'polar' ? (k) => k * m : (k) => g.size * Math.pow(logQ(g), k);
    const k0 = g.type === 'polar' ? Math.round(r / m) : Math.round(Math.log(Math.max(r, 1e-6) / g.size) / Math.log(logQ(g)));
    for (let k = k0 - 1; k <= k0 + 1; k++) {
      const R = ringR(k);
      if (!(R > 0)) continue;
      for (let a = a0 - 1; a <= a0 + 1; a++) points.push({ x: g.ox + Math.cos(a * step + g.angle) * R, y: g.oy + Math.sin(a * step + g.angle) * R, kind: 'node' });
    }
    const R0 = ringR(k0);
    if (R0 > 0) {
      const ring = [];
      for (let t = -6; t <= 6; t++) { const a = th + g.angle + t * step / 4; ring.push({ x: g.ox + Math.cos(a) * R0, y: g.oy + Math.sin(a) * R0 }); }
      lines.push({ pts: ring, kind: 'cell' });
    }
    const sa = a0 * step + g.angle;
    lines.push({ pts: [{ x: g.ox, y: g.oy }, { x: g.ox + Math.cos(sa) * (r + 4 * g.size), y: g.oy + Math.sin(sa) * (r + 4 * g.size) }], kind: 'cell' });
  } else if (g.type === 'spiral') {
    // crossings of the two spiral families sit on the log-polar lattice's cell corners
    const dx = x - g.ox, dy = y - g.oy;
    const r = Math.max(1e-6, Math.hypot(dx, dy)), th = Math.atan2(dy, dx) - g.angle;
    const q = logQ(g), step = TAU / g.spokes;
    // spiral coordinates: u = ln(r/size)/ln q (ring index), v = θ/step (spoke index); crossings at u+v, u−v even
    const u = Math.log(r / g.size) / Math.log(q), v = th / step;
    const s = Math.round((u + v) / 2), d = Math.round((u - v) / 2);
    for (let a = s - 1; a <= s + 1; a++) for (let b = d - 1; b <= d + 1; b++) {
      const uu = a + b, vv = a - b, R = g.size * Math.pow(q, uu), t = vv * step + g.angle;
      points.push({ x: g.ox + Math.cos(t) * R, y: g.oy + Math.sin(t) * R, kind: 'node' });
    }
    for (const sg of [1, -1]) {
      const pts = [];
      const c0 = u - sg * v;                       // u − sg·v is constant along one spiral
      const cc = Math.round(c0 / 2) * 2;           // the nearest drawn spiral of this family
      for (let t = -8; t <= 8; t++) {
        const vv = v + t * 0.25, uu = cc + sg * vv, R = g.size * Math.pow(q, uu), a = vv * step + g.angle;
        pts.push({ x: g.ox + Math.cos(a) * R, y: g.oy + Math.sin(a) * R });
      }
      lines.push({ pts, kind: 'cell' });
    }
  } else if (g.type === 'golden') {
    const C = composition(g);
    for (const p of C.points) points.push({ ...p, kind: 'node' });
    for (const L of C.lines) lines.push({ pts: L, kind: 'cell' });
    lines.push({ pts: C.spiral, kind: 'cell' });
  } else if (g.type === 'persp') {
    for (const v of g.vps) points.push({ x: v.x, y: v.y, kind: 'center' });
    const hz = horizon(g);
    if (hz) lines.push({ pts: hz, kind: 'cell' });
  }
  return { points, lines };
}

/** Log-polar ring ratio: rings this far apart make square-looking cells with the spokes. */
export function logQ(g) { return Math.exp(TAU / g.spokes); }

/** The horizon: through the first two vanishing points (level through one when there is only one). */
function horizon(g) {
  const L = 4 * Math.max(g.W, g.H);
  const a = g.vps[0];
  if (!a) return null;
  let dx = 1, dy = 0;
  if (g.vps.length >= 2) { const b = g.vps[1]; dx = b.x - a.x; dy = b.y - a.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l; }
  return [{ x: a.x - dx * L, y: a.y - dy * L }, { x: a.x + dx * L, y: a.y + dy * L }];
}

/** Composition guides for the artboard: thirds, golden sections, diagonals and a golden spiral. */
function composition(g) {
  const W = g.W, H = g.H;
  const xs = [W / 3, 2 * W / 3, W / PHI / PHI, W / PHI], ys = [H / 3, 2 * H / 3, H / PHI / PHI, H / PHI];
  const lines = [];
  for (const x of xs) lines.push([{ x, y: 0 }, { x, y: H }]);
  for (const y of ys) lines.push([{ x: 0, y }, { x: W, y }]);
  lines.push([{ x: 0, y: 0 }, { x: W, y: H }], [{ x: W, y: 0 }, { x: 0, y: H }]);
  const points = [];
  for (const x of xs) for (const y of ys) points.push({ x, y });
  points.push({ x: W / 2, y: H / 2 });
  // golden spiral: quarter arcs in successively smaller squares of a golden rectangle fitted to
  // the artboard (rotated by the grid angle in 90° steps)
  const spiral = goldenSpiral(W, H, Math.round((g.angle / (Math.PI / 2)) % 4 + 4) % 4);
  return { lines, points, spiral };
}

function goldenSpiral(W, H, turn) {
  // largest golden rectangle (landscape or portrait as the artboard) centred on it
  const land = W >= H;
  let rw = land ? Math.min(W, H * PHI) : Math.min(W, H / PHI), rh = land ? rw / PHI : rw * PHI;
  let x = (W - rw) / 2, y = (H - rh) / 2;
  const pts = [];
  // square cut from the left, then top, right, bottom, …; each square holds a quarter circle
  let dir = turn;
  for (let k = 0; k < 12; k++) {
    const s = Math.min(rw, rh);
    let cx, cy, a0;
    if (dir === 0) { cx = x + s; cy = y + s; a0 = Math.PI; x += s; rw -= s; }                  // left square
    else if (dir === 1) { cx = x; cy = y + s; a0 = -Math.PI / 2; y += s; rh -= s; }            // top square
    else if (dir === 2) { cx = x + rw - s; cy = y; a0 = 0; rw -= s; }                          // right square
    else { cx = x + s; cy = y + rh - s; a0 = Math.PI / 2; rh -= s; }                          // bottom square
    for (let t = 0; t <= 8; t++) { const a = a0 + t / 8 * Math.PI / 2; pts.push({ x: cx + Math.cos(a) * s, y: cy + Math.sin(a) * s }); }
    dir = (dir + 1) % 4;
    if (s < 0.5) break;
  }
  return pts;
}

/**
 * Perspective: candidate guide lines through a point `from` — towards each vanishing point, plus
 * verticals (and horizontals with a single vanishing point). Returns [{ x, y, dx, dy }] (unit).
 */
export function perspectiveLines(g, from) {
  const out = [];
  for (const v of g.vps) {
    const dx = v.x - from.x, dy = v.y - from.y, l = Math.hypot(dx, dy);
    if (l > 1e-6) out.push({ x: from.x, y: from.y, dx: dx / l, dy: dy / l, vp: v });
  }
  if (g.vert || g.vps.length === 1) out.push({ x: from.x, y: from.y, dx: 0, dy: 1 });
  if (g.vps.length === 1) out.push({ x: from.x, y: from.y, dx: 1, dy: 0 });
  return out;
}

/**
 * Draw the grid over the artboard. Minor lines fade out (and then majors) when they'd be closer
 * than a few pixels, so the grid never turns into a grey wash.
 */
export function drawGrid(ctx, g, view, W, H, hot = -1) {
  const { zoom, panX, panY } = view;
  const X = (x) => x * zoom + panX, Y = (y) => y * zoom + panY;
  ctx.save();
  ctx.beginPath();
  ctx.rect(X(0), Y(0), W * zoom, H * zoom);
  ctx.clip();
  ctx.setLineDash([]);
  const m = g.size / g.sub;
  const minorOn = m * zoom >= 7, majorOn = g.size * zoom >= 5;
  const A = g.alpha;
  const minorCol = `rgba(148,163,184,${0.16 * A})`, majorCol = `rgba(148,163,184,${0.36 * A})`, accentCol = `rgba(253,186,116,${0.55 * A})`;
  // visible artboard part in world units
  const cw = ctx.canvas.width / (view.dpr || 1), ch = ctx.canvas.height / (view.dpr || 1);
  const x0 = Math.max(0, -panX / zoom), x1 = Math.min(W, (cw - panX) / zoom);
  const y0 = Math.max(0, -panY / zoom), y1 = Math.min(H, (ch - panY) / zoom);
  const vcx = (x0 + x1) / 2, vcy = (y0 + y1) / 2, vR = Math.hypot(x1 - x0, y1 - y0) / 2 + 2;
  const line = (ax, ay, bx, by) => { ctx.moveTo(X(ax), Y(ay)); ctx.lineTo(X(bx), Y(by)); };
  const poly = (P) => { P.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Y(q.y)) : ctx.moveTo(X(q.x), Y(q.y)))); };
  const pass = (col, width, each) => { ctx.strokeStyle = col; ctx.lineWidth = width; ctx.beginPath(); each(); ctx.stroke(); };
  // a family of parallel lines at angle t, spaced d apart through the origin, across the view
  const family = (t, d, skipEvery = 0) => {
    const ux = Math.cos(t), uy = Math.sin(t), nx = -uy, ny = ux;
    const c0 = (vcx - g.ox) * nx + (vcy - g.oy) * ny;
    const k0 = Math.floor((c0 - vR) / d), k1 = Math.ceil((c0 + vR) / d);
    if (k1 - k0 > 4000) return;
    for (let k = k0; k <= k1; k++) {
      if (skipEvery && k % skipEvery === 0) continue;
      const px = g.ox + nx * k * d, py = g.oy + ny * k * d;
      const s = (vcx - px) * ux + (vcy - py) * uy;
      line(px + ux * (s - vR), py + uy * (s - vR), px + ux * (s + vR), py + uy * (s + vR));
    }
  };
  if (g.type === 'square') {
    const grid = (step, skip) => { family(g.angle, step, skip); family(g.angle + Math.PI / 2, step, skip); };
    if (minorOn && g.sub > 1) pass(minorCol, 1, () => grid(m, g.sub));
    if (majorOn) pass(majorCol, 1, () => grid(g.size, 0));
  } else if (g.type === 'dots') {
    const step = minorOn ? m : (majorOn ? g.size : 0);
    if (step) {
      const F = frame(g), k = Math.round(g.size / step), n = Math.ceil(vR / step) + 1;
      const q = F.to(vcx, vcy), ic = Math.round(q.x / step), jc = Math.round(q.y / step);
      if ((2 * n + 1) ** 2 < 80000) for (let i = ic - n; i <= ic + n; i++) for (let j = jc - n; j <= jc + n; j++) {
        const P = F.from(i * step, j * step);
        if (P.x < x0 - step || P.x > x1 + step || P.y < y0 - step || P.y > y1 + step) continue;
        const major = (i % k === 0) && (j % k === 0);
        ctx.fillStyle = major ? `rgba(203,213,225,${0.7 * A})` : `rgba(148,163,184,${0.45 * A})`;
        const r = major ? 1.8 : 1.1;
        ctx.fillRect(X(P.x) - r, Y(P.y) - r, 2 * r, 2 * r);
      }
    }
  } else if (g.type === 'tri' || g.type === 'iso') {
    // three families 60° apart, spaced step·√3/2 (isometric: the same, turned so one family is vertical)
    const base = g.angle + (g.type === 'iso' ? Math.PI / 2 : 0);
    const fam = (step, skip) => { for (const k of [0, 1, 2]) family(base + k * Math.PI / 3, step * S3, skip); };
    if (minorOn && g.sub > 1) pass(minorCol, 1, () => fam(m, g.sub));
    if (majorOn) pass(majorCol, 1, () => fam(g.size, 0));
  } else if (g.type === 'hex') {
    const e = g.size;
    if (minorOn && g.sub > 1) {
      // finer triangles inside the cells
      const base = g.angle;
      pass(minorCol, 1, () => { for (const k of [0, 1, 2]) family(base + k * Math.PI / 3, (e / g.sub) * S3, 0); });
    }
    if (e * zoom >= 5) pass(majorCol, 1, () => {
      // flat-topped hexagons, centres on a lattice a = (1.5e, e·√3/2), b = (0, e·√3)
      const c = Math.cos(g.angle), s = Math.sin(g.angle);
      const at = (u, v) => ({ x: g.ox + c * u - s * v, y: g.oy + s * u + c * v });
      const to = (x, y) => { const dx = x - g.ox, dy = y - g.oy; return { u: c * dx + s * dy, v: -s * dx + c * dy }; };
      const q = to(vcx, vcy);
      const ni = Math.ceil(vR / (1.5 * e)) + 1, nj = Math.ceil(vR / (e * 2 * S3)) + 1;
      const ic = Math.round(q.u / (1.5 * e));
      if ((2 * ni + 1) * (2 * nj + 3) > 40000) return;
      for (let i = ic - ni; i <= ic + ni; i++) {
        const jc = Math.round((q.v - i * e * S3) / (e * 2 * S3));
        for (let j = jc - nj; j <= jc + nj; j++) {
          const cu = i * 1.5 * e, cv = (i * S3 + j * 2 * S3) * e;
          const P = at(cu, cv);
          if (Math.abs(P.x - vcx) > vR + e || Math.abs(P.y - vcy) > vR + e) continue;
          // three edges per cell (corners 5→0→1→2) draw every edge of the tiling exactly once
          [5, 0, 1, 2].forEach((k, n) => {
            const Q = at(cu + e * Math.cos(k * Math.PI / 3), cv + e * Math.sin(k * Math.PI / 3));
            if (n) ctx.lineTo(X(Q.x), Y(Q.y)); else ctx.moveTo(X(Q.x), Y(Q.y));
          });
        }
      }
    });
  } else if (g.type === 'polar' || g.type === 'logpolar') {
    const R = Math.max(Math.hypot(x0 - g.ox, y0 - g.oy), Math.hypot(x1 - g.ox, y0 - g.oy), Math.hypot(x0 - g.ox, y1 - g.oy), Math.hypot(x1 - g.ox, y1 - g.oy));
    const ring = (r) => { ctx.moveTo(X(g.ox) + r * zoom, Y(g.oy)); ctx.arc(X(g.ox), Y(g.oy), r * zoom, 0, TAU); };
    if (g.type === 'polar') {
      if (minorOn && g.sub > 1) pass(minorCol, 1, () => { for (let k = 1; k * m <= R; k++) if (k % g.sub) ring(k * m); });
      if (majorOn) pass(majorCol, 1, () => {
        for (let k = 1; k * g.size <= R; k++) ring(k * g.size);
        for (let a = 0; a < g.spokes; a++) { const t = a * TAU / g.spokes + g.angle; line(g.ox, g.oy, g.ox + Math.cos(t) * R, g.oy + Math.sin(t) * R); }
      });
    } else {
      // rings r = size·q^k, shown while they are at least ~5 px apart
      const q = logQ(g);
      pass(majorCol, 1, () => {
        for (let k = 0, r = g.size; r <= R; k++, r *= q) ring(r);
        for (let r = g.size / q; r * zoom * (q - 1) >= 5 && r > 0; r /= q) ring(r);
        const rIn = (() => { let r = g.size; while (r * zoom * (q - 1) >= 5 && r > 1e-6) r /= q; return r; })();
        for (let a = 0; a < g.spokes; a++) { const t = a * TAU / g.spokes + g.angle; line(g.ox + Math.cos(t) * rIn, g.oy + Math.sin(t) * rIn, g.ox + Math.cos(t) * R, g.oy + Math.sin(t) * R); }
      });
    }
  } else if (g.type === 'spiral') {
    const R = Math.max(Math.hypot(x0 - g.ox, y0 - g.oy), Math.hypot(x1 - g.ox, y0 - g.oy), Math.hypot(x0 - g.ox, y1 - g.oy), Math.hypot(x1 - g.ox, y1 - g.oy));
    const q = logQ(g), lq = Math.log(q), step = TAU / g.spokes;
    // every spiral of a family: u = c + sg·v, one per 2 spokes; drawn from the inner fade-out to R
    const uMax = Math.log(R / g.size) / lq + 1;
    let uMin = 0; { let r = g.size; while (r * zoom * (q - 1) >= 4 && r > 1e-6) { r /= q; uMin--; } }
    pass(majorCol, 1, () => {
      for (const sg of [1, -1]) for (let c = 0; c < g.spokes; c += 2) {
        const pts = [];
        for (let uu = uMin; uu <= uMax; uu += 0.125) {
          const vv = (uu - c) * sg, R2 = g.size * Math.pow(q, uu), t = vv * step + g.angle;
          pts.push({ x: g.ox + Math.cos(t) * R2, y: g.oy + Math.sin(t) * R2 });
        }
        poly(pts);
      }
    });
  } else if (g.type === 'golden') {
    const C = composition(g);
    pass(majorCol, 1, () => { for (const L of C.lines.slice(0, 2)) poly(L); for (const L of C.lines.slice(4, 6)) poly(L); });          // thirds
    pass(accentCol, 1, () => { for (const L of C.lines.slice(2, 4)) poly(L); for (const L of C.lines.slice(6, 8)) poly(L); });         // golden sections
    pass(minorCol, 1, () => { for (const L of C.lines.slice(8)) poly(L); });                                                         // diagonals
    pass(accentCol, 1.5, () => poly(C.spiral));
  } else if (g.type === 'persp') {
    const far = 4 * Math.max(W, H);
    pass(majorCol, 1, () => {
      for (const v of g.vps) for (let a = 0; a < g.spokes; a++) {
        const t = a * TAU / g.spokes;
        line(v.x, v.y, v.x + Math.cos(t) * far, v.y + Math.sin(t) * far);
      }
      if (g.vert) {
        const n = Math.ceil(W / g.size);
        for (let i = -n; i <= n; i++) { const x = g.ox + i * g.size; if (x >= x0 - 1 && x <= x1 + 1) line(x, y0, x, y1); }
      }
    });
    const hz = horizon(g);
    if (hz) pass(accentCol, 1.5, () => poly(hz));
  }
  ctx.restore();
  // vanishing points: drawn outside the artboard clip so they can be found and dragged anywhere
  if (g.type === 'persp') {
    ctx.save();
    g.vps.forEach((v, i) => {
      const sx = X(v.x), sy = Y(v.y), on = hot === i;
      ctx.beginPath(); ctx.arc(sx, sy, on ? 8 : 6, 0, TAU);
      ctx.fillStyle = on ? '#fdba74' : 'rgba(28,25,23,0.85)'; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fdba74'; ctx.stroke();
      ctx.fillStyle = '#fdba74'; ctx.font = '11px system-ui, sans-serif'; ctx.fillText(String(i + 1), sx + 10, sy - 8);
    });
    ctx.restore();
  }
}
