# Recurror

Recursive mirror drawing in the browser. The name combines *recur* and *mirror*. Every stroke is stored as an editable spline. Each stroke has its own symmetry group, recursion and warp, and is drawn with lit, shaded geometry across layers.

WebGL1, no dependencies, plain ES modules.

## Run

ES modules need to be served over HTTP. Opening the page as `file://` won't work.

```
cd recurror
python3 -m http.server 8000
# open http://localhost:8000
```

## Simple, My setup and Full

Three buttons in the top bar decide how much of the app you see. Your drawing stays the same whichever you pick.

- **Simple** (the default, never changes): Brushes, Colors, Size, Symmetry, Clear and Reset view on the picture; Save, undo/redo, theme, Shelf, fullscreen and help in the top bar.
- **My setup**: starts as a copy of Simple. **Add or remove** lets you tick any other setting or drawing tool in the app.
- **Full**: everything.

**Brushes** has 20 brushes to pick by their picture. **Colors** offers the brush's own colors, single colors, pairs, or any color you like. **Symmetry** has 12 ready-made kinds. They all apply to the next strokes. **Clear** starts over, and Undo brings the drawing back. In Simple every stroke stands on its own: a tap makes a dot, and strokes don't join up when their ends meet (Full has **Tap points** and **Join ends** for that).

## Layout

```
index.html          UI markup
style.css           UI styles
main.js             app wiring: tools, selection/groups, layers panel, snapping, history, export, demo
engine/
  symmetry.js       anti-Möbius algebra; point groups, 17 wallpaper groups, hyperbolic {p,q}, circle inversion, recursion
  warp.js           non-affine warps (JS + identical GLSL), Newton inverse
  spline.js         centripetal Catmull-Rom, clamped B-spline, polyline (pressure + per-point width); RDP; hit helpers
  geometry.js       stroke tessellation; fill fan / cover / cover-grid / AA fringe
  weave.js          crossing detection + parity union-find over/under solver
  shaders.js        GLSL ES 1.00: Möbius + warp vertex path, stroke/fill shading, texture fills, layer blend modes
  renderer.js       layer targets, compositing, copy culling, depth-ordered overlaps, export
  guides.js         symmetry guides as world geometry; snapping
  bucket.js         paint bucket: flood fill, contour trace, keyhole polygon
  noise.js          seeded value noise for brush jitter and wobble
  (kit-glue.js)     desktop palettes + phone tabs on snicker-kit, and what each setup shows
  (kit/)            this app's own copy of snicker-kit, with the three setups
  (ui/)             the buttons, brush gallery and small pickers on the picture
  grid.js           drawing grid: overlay drawing and snap targets
  importtext.js     document from pasted text (repairs chat / notes damage)
  pathops.js        eraser cuts, echo offsets (fold-free), simplification
  shapes.js         shape tool geometry
  overlay.js        2D overlay: guides, selection, handles, width rings, marquee, snap marker
  document.js       document model (layers, groups), v1 migration, history
  space.js          3D: camera (turn / tilt / roll), layer sheets and repeats, facing sheets, picking on a sheet
  recorder.js       loop video: WebCodecs H.264 + a small MP4 muxer (frame-exact), MediaRecorder WebM
```

## One transform type

Every copy is an anti-Möbius map, z ↦ (a·w + b)/(c·w + d) with w = z or z̄.
- **Similarities** have c = 0. These are rotations, mirrors, glides, scalings and translations, which covers every Euclidean group, including all 17 wallpaper groups.
- **Hyperbolic disk automorphisms and circle inversions** need c ≠ 0.

The vertex shader evaluates the map for each vertex, then applies the optional warp. It multiplies the two Jacobians and uses the result for three things:
- extruding the stroke width in the right direction
- keeping anti-aliasing at one device pixel wherever the copy is scaled
- rotating the normals that drive the lighting

Copies smaller than about a pixel, or far off the artboard, are culled before drawing.

**Instancing.** With `ANGLE_instanced_arrays` (a WebGL1 extension available almost everywhere), each copy's Möbius coefficients are per-instance attributes, and a stroke draws in one call per recursion level and pass. Fills need even-odd stencilling for each copy on its own, so their copies are grouped into batches whose image circles don't overlap, with one instanced call per batch and pass. Without the extension (or with `?noinst` in the URL) it falls back to one call per copy. Both paths render pixel-identical output.

## Symmetry (per stroke)

| Mode | |
|---|---|
| Mirror, Rotational, Kaleidoscope, Spiral | As before: C*n*, D*n*, and the spiral similarity orbit |
| **Wallpaper** | All 17 plane groups: p1 p2 · pm pg cm pmm pmg pgg cmm · p4 p4m p4g · p3 p3m1 p31m p6 p6m. Operations are stored in fractional lattice coordinates and conjugated into world space, with copies covering the artboard. Oblique groups have adjustable cell height and angle; rectangular groups have adjustable height |
| **Hyperbolic {p,q}** | Reflection group of the (π/p, π/q, π/2) triangle in a Poincaré disk of chosen radius, built by breadth-first search outward from the centre. Turning **Reflections** off keeps only the rotation subgroup, which gives chiral, Circle Limit III-style tilings |
| **Circle inversion** | Group generated by inversions in a ring of *k* circles, plus an optional hub circle, up to a chosen word length. **Rotate with ring** adds the ring's own rotations, Rʲ ∘ w, so the figure keeps *k*-fold symmetry |

**Crop to cell** (mirror, rotational, kaleidoscope, wallpaper and hyperbolic): each copy is cut at the symmetry boundaries, so copies never overlap. For wallpaper groups the cell is a guide-aligned asymmetric unit: of each orbit it keeps the one point, inside a lattice cell, whose images have the lowest position across the cell (then the leftmost). So p1 crops to the whole guide cell, p2 to half of it (cut through the half-cell rotation centres), pm and pmm along the mirrors, p4 to a quarter triangle between the diagonals, and so on. The stroke uses the copy of that unit it starts in (judged a little way along the stroke, so a stroke begun on a wall or centre joins the cell it heads into). For the other modes the cell is the Dirichlet domain of the point where the stroke starts, the points nearer to it than to any of its images, using hyperbolic distance in {p,q} mode. For a group of isometries those cells tile the plane or disk exactly, and their walls fall on the mirror lines; for plain rotations the cell is turned so the cuts fall on the guide rays. The cut happens per pixel in the shaders, against the 16 nearest images, so it works with recursion, warps, fills, the preview while drawing and the paint bucket. Spiral and circle inversion copies aren't isometries, so they don't offer it.

**Frieze** (strip patterns): the 7 frieze groups, for borders and braids. p1 hop (translation), p11g step (glide), p1m1 sidle (mirrors across the strip), p11m jump (mirror along it), p2 spinning hop (half turns), p2mg spinning sidle and p2mm spinning jump. Set the **Repeat** length and the **Strip angle**; the guides show the centre line, the repeat lines, the mirrors and the half-turn centres. Crop to cell, recursion, the bucket and snapping all work with it.

**Knot layer** (Layers panel): every strand in the layer, and all their symmetric copies, weave over and under each other Celtic-knot style, alternating at each crossing. Each stroke keeps one height profile for all its copies; crossings between strokes and copies are solved together (opposite heights at every crossing, alternation along every strand), and the layer's strands share one depth buffer drawn in three passes. Fills go underneath; washes, glows and draw-order strokes are drawn after, unwoven. The **Celtic band** and **Celtic cord** presets turn the active layer into a knot layer. With mirror or kaleidoscope symmetry, reflected copies show the weave from below (over and under swapped). That's what lets a strand cross its own mirror image on a mirror line and keeps every crossing alternating. With recursion on, every recursion copy (up to 600 drawn) is woven as a strand of its own, since copies of different sizes don't cross the way symmetry copies do; symmetry copies still share their stroke's profile. With End shading on (the Tangle presets), each strand also gets the same graphite where it passes under another, starting at the edge of the strand on top and fading over the Shade length, so the knot reads in 3D; **Under shading** scales it (0 = off).

## Scaling, rotating and fitting a drawing

In **Edit**, the selection gets an orange box around everything it draws, copies included. Drag a **corner** to scale it about the box centre (hold **Alt** to scale from the opposite corner). Drag the **round knob** above it to rotate (hold **Shift** for 15° steps). The **Selection** panel has **Fit to artboard** (scale and centre to fill 90% of the page), **Enlarge** (×1.25), **Shrink** (×0.8) and **Rotate 90°**; with nothing selected they act on the whole drawing. Everything that shapes the copies goes with the strokes: symmetry centre and angle, wallpaper tile, frieze repeat, hyperbolic disc, inversion circles, recursion offset and angle, warp scale, and the stroke's lengths (width, dashes, jitter, ink, wet spread, pattern scale), so the drawing looks the same, only bigger, smaller or turned. Wallpaper lattices have no orientation and some warps (waves, sinusoidal, cylinder, horseshoe, power) aren't rotation-symmetric, so those can be scaled but not rotated.

**Deleting a point:** in Edit, right-click it or Alt-click it; on a touch screen, long-press it. A stroke keeps at least two points.

## Drawing tools

- **Eraser (E).** Drag across lines to cut them. It cuts where it touches the drawn line, through any symmetric copy, so the matching parts of every copy go with it. The pieces are ordinary strokes that keep their brush and symmetry. **Size** is in screen pixels. With **All layers** off it only cuts the active layer. Fills are left alone. One undo restores everything a drag cut.
- **Shapes (U).** Line, rectangle, ellipse, polygon, star, spiral and arc. Drag to draw: **Shift** gives circles, squares and 15° steps, and **Alt** draws from the centre (polygons, stars, spirals and arcs always start at the centre). Sides, star inner radius, spiral turns and arc sweep are set in the Shape panel. Shapes take the current brush and symmetry and edit like any stroke; polygons, stars and rectangles keep sharp miter corners.
- **Lasso (L).** In **Select** mode, draw round strokes to select every one with a copy inside the loop (Shift adds). In **Fill** mode the loop you draw becomes a fill with the Bucket's style and symmetry, under the layer's lines.
- **Echo lines** (Selection panel). Parallel copies of the selected strokes, the zentangle aura: **Echoes** per side, **Spacing** in stroke widths, and **Side** (both, left/outside, right/inside). Folds at inside corners and tight bends are cut out, so echoes stay clean, and an inward echo too wide for its shape is skipped.
- **Fill inside** (Selection panel). Fills each selected closed shape with the Bucket's fill, under its line, with the shape's own symmetry.
- **Reference picture** (its own panel section). Load a photo or sketch to trace. **Opacity**, **Size**, **Rotate**, **Across** and **Down** place it, and **Above drawing** puts it on top. It's never exported or used by the bucket. Its placement is undoable, and the picture is saved into the file when **Save with drawing** is on (pictures are kept to 2048 px).

## Importing a document as text

**Open** loads a saved `.json` file. To load a document you have as *text* (copied from a chat, a note or an editor), click **Import text** in the top bar and paste it, or just press **Ctrl/Cmd+V** with the text on the clipboard. The dialog shows what it found and repairs what chats and notes do to pasted text: backticks around values, code fences, curly quotes, non-breaking spaces, markdown escapes, trailing commas, and words before or after the JSON. **Replace drawing** loads it like Open. **Add to drawing** brings its layers in as new layers above the active one (one undo removes them). A copied set of strokes pastes into the active layer.

## Drawing grid

For drawing with or without symmetry. Tick **Grid** in the top bar (or press **#** or **'**) and pick the type in the Document panel. The grid is centred on the artboard, fades its fine lines when zoomed out, and is never rendered or exported.

| Type | What it is | Snaps to |
|---|---|---|
| Square, Dots | square lattice | crossings, lines |
| Triangular | equilateral triangles (lines at 0°, 60°, 120°) | crossings, lines |
| Isometric | isometric paper: verticals and ±30° lines | crossings, lines |
| Hexagonal | honeycomb, edge = Grid size (Subdivisions add triangles inside) | corners, centres, edges |
| Polar | rings and spokes | crossings, ring, spoke |
| Log-polar | rings in geometric steps, so every cell is nearly square (made for spiral and zoom work) | crossings, ring, spoke |
| Spirals | two crossing families of logarithmic spirals (sunflower) | crossings, spirals |
| Composition | thirds, golden sections, diagonals and a golden spiral | intersections, lines |
| Perspective | 1–5 vanishing points with rays, the horizon and optional verticals | see below |

**Grid angle** turns the lattice grids; for Composition it turns the golden spiral in quarter turns. **Grid opacity** fades the grid.

**Snap strength** sets how hard the grid pulls when **Snap** is on. Its reach runs from 0 (off) to 40 px on screen. Inside 60 % of the reach a point lands exactly on its target; further out it's only nudged, fading to nothing at the edge of the reach.

**Perspective.** Pick 1–5 points with **Vanishing pts** (1: one-point, 2: two-point, 3: three-point, more for extra directions). Drag the numbered points to place them: with the Edit tool always, or with any tool while **Move points** is ticked. **Reset points** puts them back on a default horizon. With Snap on, lines head for the points:
- A pen point or a Line shape's end snaps onto the line from the previous point towards a vanishing point, or onto a vertical (and a horizontal, with one point).
- A freehand stroke straightens onto that line once it's clearly running along it. How close counts as "along" grows with Snap strength.
- Placed points and the horizon are snap targets too.

## Recursion (per stroke)

- **Nest**: Mᴸ ∘ G, so the whole figure repeats inside itself.
- **Branch**: each child is (g·M)ᴸ ∘ G, so every copy spawns a smaller figure. This works on top of any mode, hyperbolic and inversion included.
- **Fractal (multi-map)**: 1–8 maps, each with its own position, scale, turn and mirror (in frame units: the frame is **Size** wide either side of the symmetry centre, turned by **Turn**). Every map is applied at every level, so level L has (maps)ᴸ copies and the stroke becomes the atom of a real fractal. Presets: Sierpinski triangle, Sierpinski carpet, Vicsek cross, fern, Heighway dragon, Koch curve, H-tree and Pythagoras tree. **Add seed shape** puts each preset's starting shape (triangle, square, line) in the frame. Editing a map turns the preset into Custom. With a point symmetry each fractal copy carries the whole symmetric figure; with wallpaper, hyperbolic and inversion every tile carries the fractal.
- **Orbit (fractal flower)**: each level puts **Count** smaller copies in a ring (radius **Ring radius**, starting at **Direction**) around every copy of the level above.
- **Double spiral (Möbius)**: a loxodromic map with two fixed points, **Separation** apart along **Direction**. Each step scales by **Scale** and turns by **Twist** in the map's own terms, so copies shrink out of one point and into the other (Escher's *Smaller and Smaller*, Doyle spirals). **Both ways** adds the inverse steps. Copies are true Möbius images: they bend.
- **Motif (Koch-style)**: every segment of the stroke, corner to corner (the stroke simplified to at most 24 segments), is replaced by a copy of the whole stroke scaled onto it, level after level. The first and last points are where each copy joins its neighbours. A zig-zag gives the Koch curve; any open shape gives its own self-similar curve. Closed strokes have no ends to join, so they get no copies.
- **Per-level controls** (every mode): fade, hue shift, layering (interleaved, children on top, or children beneath), **Width / level** (each level's lines this many times the level above's), **Keep width** (lines stay the stroke's own width in every copy instead of shrinking with it — the presets that show only their deepest level turn it on), **Alternate flip** (every other level mirrored, for woven and meander looks; for a motif it flips which side the copies bulge) and **Show** all levels or only the deepest. Hidden levels can't be clicked, erased or lassoed.
- **Wallpaper, hyperbolic and inversion** build the recursive motif first, then let the group place it. That way every tile carries the recursion:
  - nest: g ∘ Mᴸ
  - branch: g ∘ (M ∘ k)ᴸ, where k ranges over the symmetries fixing the centre. For p6m that's the 12 operations at the lattice origin; for {p,q}, the 2p rotations and reflections about the disk centre.
  - For the finite point groups this is the same as before.
- **Copy limit**: 50,000 copies per stroke, or 4,000 without instancing. When a level would exceed it, the panel shows how many copies that level needs and what to change.

## Warp (per stroke, applied to every copy)

The warps are swirl, twirl, spherical, bubble, eyefish, sinusoidal, horseshoe, waves, cylinder, power zⁿ, ripple and pinch/bulge. Each is defined as `centre + scale·V((p − centre)/scale)` and blended with the unwarped position by **Amount**. Warps that are symmetric about the centre (swirl, bubble, spherical, eyefish and others) keep rotational symmetry. Guides and snapping are warped along with the drawing.

## Stroke, width, overlaps

- **Per-point width**: the Width tool (W) sets a multiplier on each control point. The multiplier is interpolated along the spline and combined with pen pressure and taper.
- **Overlap** controls stacking where a stroke's copies cross each other, or where it crosses itself:
  - **Later part on top** or **Earlier part on top**: depth comes from the stroke's own arc length, so every copy resolves its crossings the same way.
  - **Weave**: every crossing between the stroke and its copies is detected. A parity union-find makes each crossing one-over-one-under, then makes the over/under alternate along the strand wherever that doesn't contradict a crossing. The result is one height profile shared by all copies, and **Flip weave** inverts it.
- **Draw order** keeps the old behaviour. Glow, neon and airbrush always blend.

## Brushes

**Shading** (how the strip is lit and coloured):
- Flat, Tube, Ribbon, Glow, Neon, Airbrush, and the other existing modes.
- **Rope**: 1–8 twisted strands (Strands), using the ribbon's Twist.
- **Pencil sketch**: several jittery hatched passes (Strands, Roughness).
- **Dry brush**: bristle streaks that break up with pressure and Roughness.
- **Watercolour**: translucent wash with a darker pooled rim and paper grain. Each copy paints a pixel once (one depth per copy), so a stroke that crosses itself or folds at a tight bend doesn't build up darker patches, while copies still glaze over one another.
- **Outline (hollow)**: just the rim, its thickness set by Rim.
- **Stitch**: slanted thread stitches at a fixed spacing (Spacing, Slant).

**Brush (shape, any shading)**:
- **Nib ratio / Nib angle**: a flat calligraphy nib held at a fixed angle. The width follows ratio + (1 − ratio)·|sin(direction − nib)|, and the edges are swept along the nib, so stroke ends and turns get the slanted edge a real broad pen leaves.
- **Width jitter / Jitter scale** and **Wobble / Wobble scale**: seeded, smooth noise on the width and on the centreline. It is the same in every copy and repeatable from the stroke's id. It's periodic around closed loops and fades out at blended ends, so joins stay exact.
- **Pattern**: Solid, Dashed (Dash, Gap) or Dotted (Gap). On loops the period is fitted to a whole number of repeats; dotted lines only draw whole dots, and dots replace end caps.

Inner sides of tight bends are clamped to the radius of curvature, so wide strokes no longer fold over themselves into dark fans.

New presets: Calligraphy, Brush pen, Rope, Pencil sketch, Dry brush, Watercolour, Pearls, Dotted line, Dashed line, Neon outline, Cross stitch.

**Shading and ink (any shading mode)**, for Zentangle-style strands:
- **Ink outline**: a pen line of the chosen width along both edges and round the ends. It isn't drawn across a blended join.
- **End shading** with **Shade length** (in stroke widths) and **Shade ends** (both, start or end): graphite that darkens toward the ends of the line, as if it tucks under its neighbour. The shading reaches further along the edges than down the middle, so it curves like hand shading.
- **Edge shading** with **Edge side** (left, both or right), **Grain** (pencil texture) and **Shade colour**.
- Presets: Tangle strand, Tangle tube, Inked colour band. Draw a pattern such as Y-Braid piece by piece; each piece's ends get the tuck shading.

## Realistic media

**Paper** (Document panel): one sheet under every stroke and fill. Cold-press watercolour, hot-press, toothy sketch paper or canvas, with **Grain size** and **Paper strength**. Its relief shows on the background, dry media (pencil, dry brush, bristles, stamps) skip its valleys, harder pressure fills more of them, and washes (watercolour, airbrush) settle into them and granulate. Each brush's **Paper tooth** sets how much it catches; dry media and washes react most by default.

**Ink pooling** (Brush section): more ink where the pen slowed down (the drawing speed is recorded with each freehand stroke), on sharp turns and along the edges, plus a round blot where the pen lands and lifts. Presets: Fineliner, Fountain pen, Ink brush pen.

**Wet watercolour**: give a Watercolour stroke a **Wet spread** (drawing units) and its wash is painted wet. The layer's wet washes are rendered on their own and spread: the water carries the pigment outward to an irregular wet front shaped by noise and the paper (**Blooms**), pigment gathers at that front as it dries (**Edge darkening**) and settles into the paper's valleys (**Granulation**). Washes in the same layer bleed into each other where they meet, and they sit under the layer's other strokes, so ink lines stay crisp. The spread is measured in drawing units, so it looks the same at any zoom and in exports. Preset: Wet wash; the Watercolour preset is now wet too. Set Wet spread to 0 for the fixed watercolour look.

**Bristle brush** (shading mode): the stroke is drawn as separate hairs (**Hairs** 4–48). Each hair carries its own load of paint and runs dry at its own point (**Dryness**), the hairs part on turns (**Hair spread**), and colours blend from A to B across the brush (**Colour blend**). Presets: Oil bristle, Gouache.

**Stamp brush** (shading mode): a tip stamped along the path with **Spacing**, **Scatter**, **Rotation jitter**, **Size jitter** and **Flow**. Tips: round (soft), flat, chalk, sponge, splatter, or a picture you load (its dark or opaque parts paint; it's saved inside the document). Presets: Charcoal, Soft pastel, Spray paint, Sponge.

## Pattern fills

Five fill patterns of Recurror's own design, in both the Fill panel and the bucket: **Plaitwork** (ribbons woven over and under, shaded where they dive), **Pebbles** (packed stones lit from the top left), **Scallops** (rows of shell scales tucked under the row above), **Orb rings** (a hex grid of ringed orbs) and **Chevron folds** (a ribbon folded back and forth). Colour A is the paper, Colour B the ink and shading; Angle, Scale and Weight (line weight) apply.

## Paint bucket (K)

The bucket has its own fill style: **Flat**, **Linear** or **Radial gradient**, **Dome**, or a texture (**Noise**, **Hatch**, **Cross-hatch**, **Dots**, **Cells**, **Marble**), with Colour A/B, Angle, Scale, Weight, Lit and Opacity, the same as the Fill panel. **Use Fill panel settings** copies the Fill panel's style into the bucket. Gradients span each filled area.

Click a closed area to fill it. The drawing is rendered, flood-filled by colour (**Tolerance**), traced and stored as an ordinary vector fill: a closed polyline whose holes are joined by zero-width bridges, so even-odd filling keeps islands as holes.
- **Gap close** stops the fill leaking through breaks up to about twice that wide.
- Fills of empty areas go to the bottom of the active layer, under its lines, and spread a pixel or two under them so no hairline shows. Turn off **Under the lines** to put them on top.
- **Symmetric copies** gives the fill the current symmetry, so one click fills every matching area.
- **Crop to cell** (off by default) makes the symmetry's cell walls act as borders too: the fill keeps only the part of the area inside the cell you clicked, and its copies fill the matching parts of the other cells. Works with mirror, rotational, kaleidoscope, wallpaper and hyperbolic symmetry. With it off, the traced area is used whole. With a warp on, the fill also takes the warp, so the copies follow the warped lines.
- Click on a line itself to recolour the line with Colour A (and Colour B for gradient or texture styles); its shading and ink stay. Click an existing fill to restyle it with the current bucket style.

## Layers

Besides show/hide, lock, opacity and blend mode: **Duplicate**, **Merge down**, **Solo** (show only this layer; again to show all), **Rename**, and **Copy / Cut / Paste** (Ctrl+C / X / V). Copy takes the selected strokes, or the whole active layer when nothing is selected; Paste puts copies in place on the active layer, also across documents in the same browser.

## Fills

Fills are drawn with even-odd stencilling.
- **Colour fills**: flat, linear, radial, and dome (lit).
- **Texture fills**: noise, hatch, cross-hatch, dots, cells (Worley) and marble. Patterns live in each copy's local frame, so they follow the symmetry, and **Scale**, **Weight** and **Angle** control them.
- **Lit (dome)**: any fill can take dome lighting.

Fill edges get their own anti-aliasing band, drawn just outside the stencil.

## Layers

Layers have visibility, lock, opacity and blend mode: normal, multiply, screen, overlay, darken, lighten, add or difference. Normal layers at 100% opacity draw straight into the accumulation buffer. Every other layer renders offscreen and is composited with W3C separable blending. New strokes go on the active layer, and locked or hidden layers can't be drawn on or selected.

## 3D (after Kosmema 3.8)

- **Layers with repeats behind** (Layers palette, per layer): **Repeats behind** stacks copies of the layer behind itself, each set back by **Repeat spacing**, scaled by **Repeat scale**, turned by **Repeat twist** and fainter by **Repeat fade** (and Depth fade toward the background). In the 3D view they stack in depth; in the flat view each copy is pushed back along the 2D depth look.
- **3D view** (3D palette): every visible layer is a sheet, **Layer gap** apart, with its repeats behind it. **Turn**, **Tilt** and **Roll** each go all the way round (−180° … 180°, wrapping): look from behind, from above, upside down. **Perspective** (field of view), **3D zoom**, **Depth fade**, and **Sway** to rock the view on its own. Turn with the hand tool, right drag, middle drag or Space-drag; Shift rolls; the wheel zooms. On touch, two fingers turn, pinch zooms and a twist rolls. Undo never moves the camera.
- **Draw facing the view** (on by default): a stroke drawn in the 3D view goes on its own sheet facing the camera as it is at that moment, square to the screen (roll included), at the depth of the active layer, so it looks exactly as drawn; turn the view and it stays put in space. Turn, draw, turn, draw to build a drawing in depth. Those strokes are depth-sorted with the layer sheets, get their layer's repeats behind them, and save with the document. Off: strokes land on the active layer's own sheet (a dashed frame shows the sheet you draw on). In the flat view every stroke shows on its layer as usual. Strokes on different sheets don't join ends.
- **3D brushes** (3D brush palette, part of the brush): **Height**: flat on the sheet, rising along the stroke, waving up and down (**Waves**), or scattered in depth (a random height per copy); **Height amount**; **Extrude slices** stacks copies of the stroke up to the height, each scaled toward **Top size** and turned toward **Extrude twist** about the copy's centre, darker toward the bottom by **Side shading** (columns, pyramids, cones, twisted towers; fills extrude too); **Height variety** (each copy a random amount lower); **Stand up off the sheet** turns the line into a wall: its width becomes its height. Brush presets starting with *3D* are ready-made.
- **2D depth look**: in the flat view, height shows as an offset of **2D depth look** pixels per pixel of height toward **2D depth angle**, and repeats behind go the other way, so extruded shapes read as solid blocks and repeats as stacked copies.
- Everything 3D is drawn through the same stroke and fill shaders as the flat view (one 4×4 placement per draw), so knots, fills, wet media, brushes and layer blend modes all work on every sheet and repeat, sharp at any zoom. Export saves what the 3D view shows at any width × height.

## Loop video

The **Video** palette, and **Record one loop · MP4 / WebM** in the Export panel. **Loop motion**: Sway (by the Sway setting, or 15°), Turn, Tilt or Roll all the way round (3D view), Spin the 2D depth look (flat view, swings the repeats and extrusions round), or Still; **Loop length**, **Size** (720p … 2160p), **FPS** (24 / 30 / 60), **Quality** (Auto scales the bitrate with size × FPS; High; Maximum; Custom bitrate up to 100 Mbps). MP4 renders off-screen frame by frame through the browser's H.264 encoder (WebCodecs): every frame at exactly the set FPS and size however long it takes to draw, with a progress badge on the drawing (click it to stop), and the loop joins seamlessly. WebM records in real time through MediaRecorder.

## Selection and groups

- **Selecting (Edit, V)**: click to select a stroke, Shift-click to add one, or drag on empty space to box-select.
- **Editing**: panel changes apply to the whole selection.
- **Groups (Ctrl+G)**: grouped strokes share one symmetry, recursion and warp setting. Clicking any member selects the whole group. Ctrl+Shift+G ungroups.

## Blending touching ends

With **Spline → Blend touching ends** on (the default, saved with the document), separate open strokes on the same layer whose ends touch render as one continuous line, without being merged. "Touching" means the ends are within 40% of the stroke width.
- **Exact meeting point:** both ends meet exactly at the midpoint of the two endpoints.
- **Smooth curve:** on Catmull-Rom strokes, each end's spline uses the neighbour's next control point as its tangent, so the curve passes through the join smoothly.
- **Shared vertex:** both strokes build the joining vertex from the same three samples, the neighbour's sample across the join included. The tangent, miter and position therefore match exactly, and there's no cap at the join. Polyline and B-spline joins keep a round cap, shaded as the tube continuing, so they don't open a gap at a corner.
- **Continuous effects:** the gradient (Along stroke, Bands) and the ribbon twist run along the whole chain. Head-to-head and tail-to-tail joins are handled.
- **No taper** at a linked end.

**Loops.** A line that closes on itself has no free end, so a start-to-end gradient would put the end colour right next to the start colour. This applies to a **Closed** stroke, and to a ring of touching strokes. Loops therefore repeat seamlessly:
- **Along stroke** is mirrored: A, then B halfway round, then back to A.
- **Bands** fit a whole number of bands around the loop.
- **Ribbon twist** rounds to a whole number of turns.

Tested result: two touching Catmull-Rom strokes render pixel-identical to one merged stroke at the join. That holds for tail-to-head joins, head-to-head joins, and ends placed 6 px apart by hand.

## Joining strokes

Separate strokes that meet show a hard seam: each one runs its own gradient from start to end, and their round caps overlap. With **Spline → Join ends** on (the default), starting or ending a new line on an open stroke's end (shown by an amber ring) continues that stroke instead:
- **Starting on an end** extends that stroke. Extending from a stroke's start prepends the new points, so its direction and gradient don't flip.
- **Ending on another stroke's end** bridges the two into one stroke.
- **Ending on the same stroke's other end** closes the loop.
- **Taps followed by a drag** become one stroke.

**Join** (Ctrl+J) merges selected open strokes that you've already drawn, chaining them by nearest endpoints into the primary stroke and keeping its style. Joining works on each stroke's original (un-copied) instance, on the active layer.

## Snapping (S)

The pen, freehand start and end points, and handle drags all snap. Points take priority over lines. The snap targets are:
- the symmetry centre and the recursion anchors
- lattice nodes, cell centres and edge midpoints
- inversion circle centres, p-gon centres and vertices in the hyperbolic disk
- guide lines: mirrors, rays, lattice lines, circles and hyperbolic edges

The Centre tool snaps to artboard landmarks: centre, thirds, edges and corners.

## Tools and keys

| Key | Tool | What it does |
|---|---|---|
| B | Draw | Drag for freehand: input is stabilised, simplified, and refit as a spline. **Tap** to place connected points instead: Enter, double-tap or right-click finishes, tapping the first point closes the shape, and Backspace removes the last point. Dragging also commits any pending taps. Turn this off with **Spline → Tap points** |
| P | Pen | Click points. Enter, double-click or right-click finishes; clicking the first point closes the shape |
| V | Edit | Select, move, drag handles. Alt-click deletes a point; double-click the curve inserts one |
| W | Width | Drag outward from a control point's ring. Alt-click resets it |
| C | Centre | Place the symmetry centre |
| H / Space | Pan | Mouse wheel zooms; on touch, pinch zooms |

Other keys: S snap · G guides · Ctrl+J join · `[` `]` width · Ctrl+A select all on layer · Ctrl+G / Ctrl+Shift+G group / ungroup · Ctrl+D duplicate · PgUp/PgDn order · Ctrl+Z / Ctrl+Shift+Z · Ctrl+S / Ctrl+O · Ctrl+E export · F fit.

## Files

Files are saved as JSON with format `recurror-doc`, version 2. Recurror v1 and Strophe files still open: layers and groups get sensible defaults, and the old **Tile** mode becomes a wallpaper group (p1, or pmm when cells were mirrored).

## Changelog

- **3.2.0** — Three setups: **Simple** has the few buttons most people need, **My setup** shows only the settings you tick, and **Full** is the whole app.
  - **Brushes**, **Colors**, **Size**, **Symmetry** and **Clear** right on the picture.
  - Fix: pressing **E** for the eraser also saved a picture, and pressing **F** to fit the page also went fullscreen.
- **3.1.0** — 3D, ported from Kosmema 3.8: layers with **Repeats behind**; a **3D view** with full turn, tilt and roll (each all the way round), perspective, zoom, depth fade and sway; **Draw facing the view** (each stroke drawn in 3D on its own sheet square to the screen); **3D brushes** with height (rise, wave, scatter), **Extrude slices** (top size, twist, side shading), height variety and stand up; the **2D depth look** showing height and repeats in the flat view; 3D export at any size; and frame-by-frame **MP4 loop export** with the **Quality** setting (Auto / High / Maximum / Custom bitrate), plus real-time WebM. New 3D, 3D brush and Video palettes; seven 3D brush presets. The flat view renders exactly as before.
- **3.0.0** — Desktop runs on snicker-kit, the shared snicker02 control system loaded from snicker02.github.io: a section rail on the left, each panel section is a floating palette beside the artwork (compact scrub fields, starred settings, search), and a standard top bar (Theme, Open, Export, Undo/Redo, Random, Reset, app buttons, Shelf, Fullscreen, Help). Export saves any width × height or a size preset as PNG, JPG or WebP. Phones use the kit's docked view with tabs, which replaces the app's own phone tabs. The tool strip and status line sit on the drawing; a tool with its own settings (Eraser, Shape, Lasso, Bucket) shows its palette only while it is the active tool. New, Save, Fit, Snap, Guides and Grid are in the top bar; Import text, Demo and Clear layer are in a File section; Transparent export moved to Document.
- **2.21.1**: Knot layers and Weave overlap with recursion: each recursion copy is now its own strand (up to 600 drawn copies), instead of every copy sharing one height profile. A shared profile only works for symmetry copies; recursion copies of different sizes crossing at unrelated places made it flip every few pixels, which showed as striped shading. Also: the Add seed shape button no longer shows outside Fractal mode.
- **2.21.0**: New recursion modes: **Fractal** (multi-map IFS) with an editor for up to 8 maps and presets (Sierpinski triangle and carpet, Vicsek cross, fern, Heighway dragon, Koch curve, H-tree, Pythagoras tree) plus **Add seed shape**; **Orbit** (fractal flowers); **Double spiral** (two-point Möbius spiral); **Motif** (Koch-style: each segment replaced by the whole stroke). For every mode: **Width / level**, **Keep width**, **Alternate flip** and **Show deepest level only**. Depth now goes to 12. Enlarge / Shrink / Rotate also scale and turn the fractal frame.
- **2.20.0**: More grids: Triangular, true Isometric, Hexagonal, Log-polar, Spirals, Composition (thirds, golden sections, golden spiral) and Perspective with 1–5 draggable vanishing points (pen, line and freehand strokes snap their direction to them). Grid angle and opacity, and a **Snap strength** control (reach and a soft pull). Older documents' 'iso' grid, which drew triangles, loads as Triangular.
- **2.19.0**: New drawing tools. **Eraser** (E) cuts lines through any symmetric copy. **Shapes** (U): line, rectangle, ellipse, polygon, star, spiral, arc, as editable strokes. **Lasso** (L) selects through copies or fills the loop. **Echo lines** make parallel offsets (the zentangle aura) and **Fill inside** fills a closed shape. A **reference picture** to trace over, never exported. On landscape phones the tool column has two columns.
- **2.18.0**: **Import text** in the top bar. Paste a document as text and choose Replace drawing or Add to drawing (as new layers, undoable). Chat and notes damage is cleaned up automatically (backticks, code fences, curly quotes, text around the JSON). Pressing Ctrl/Cmd+V with document text on the clipboard opens it too.
- **2.17.2**: Knots with mirror symmetry. A strand crossing its own mirror image on a mirror line now weaves cleanly: one strand fully over, the other under, with no seam or stepped edges. Reflected copies show the weave from below (heights swapped), as in classic mirror-symmetric Celtic knots, so every crossing alternates.
- **2.17.1**: Clean sharp corners. A polyline corner sharper than 20° is now two straight legs meeting exactly on the bisector, with a true miter tip, so no ink notch, edge-shading seam or folded inner edge shows. Where a stroke overlaps itself (tight loops), the part nearer its centre line wins per pixel, so the overlap reads as one shape (EXT_frag_depth; without it, as before).
- **2.17.0**: **⇄ Shelf** in the top bar sends the artboard to other snicker02 apps (shared image shelf).
- **2.16.0**: Selection transform: in Edit, an orange box around the selection (all copies). Drag its corners to scale (Alt: from the opposite corner) and its knob to rotate (Shift: 15° steps). Selection panel: Fit to artboard, Enlarge, Shrink, Rotate 90° (on the whole drawing when nothing is selected). Symmetry, recursion, warp and stroke widths transform with it. Points: right-click (or Alt-click) deletes; on touch, long-press.
- **2.15.1**: Knot fix: no more outline breaks at shallow or crowded crossings. Each strand's height now follows each crossing's slanted footprint (arc length and lateral position), not arc length alone.
- **2.15.0**: Knot layers with tangle shading now shade each strand where it passes under another, from the edge of the strand on top (following slanted crossings), for a faux 3D look. Under shading slider (× End shading).
- **2.14.0**: Drawing grid (square, dots, isometric, polar), independent of the symmetry, for regular drawing; Snap snaps to its intersections and lines; never exported; toggle with the Grid checkbox or # / '.
- **2.13.0**: Knot layers: Celtic-knot weaving across all the strands of a layer and their copies, with Celtic band and Celtic cord presets.

- **2.12.0**: Wet watercolour: washes spread, gather pigment at the wet edge, granulate and bleed into each other (per layer, under its other strokes).

- **2.11.0**: Realistic media: shared paper texture (cold press, hot press, sketch, canvas), ink pooling from recorded drawing speed, bristle brush, stamp brush with picture tips, and nine new presets.

- **2.10.0**: Frieze symmetry (all 7 strip groups, with crop to cell) and five original pattern fills: Plaitwork, Pebbles, Scallops, Orb rings, Chevron folds.

- **2.9.0**: Bucket fill styles: gradients (linear, radial, dome) and textures (noise, hatch, cross-hatch, dots, cells, marble) with all their settings, plus **Use Fill panel settings**. Clicking an existing bucket fill restyles it.

- **2.8.5**: Bucket option **Crop to cell**: the fill stops at the walls of the clicked symmetry cell, and its copies fill the matching parts of the other cells.

- **2.8.4**: Paint bucket with **Crop to cell** fixed.
  - Clicking a gap left by a cropped fill used to recolour that fill (its cut-away part still counted as "under" the click), so the gap couldn't be filled. Clicks now only hit what's actually drawn.
  - Bucket fills are never cropped themselves: the traced area is exact already, and cropping it kept only a piece of each matching area.
  - Bucket fills now keep their bucket marker through save, load and undo.
  - Wallpaper copies are placed around each stroke (or its crop cell) instead of around the lattice origin, so strokes and fills far from the centre no longer leave gaps at the opposite edges of the artboard.

- **2.8.3**: Wallpaper **Crop to cell** now cuts every group to a guide-aligned asymmetric unit (lattice lines, mirrors and lines through rotation centres), instead of slanted bisectors that depended on where the stroke started. Checked that all 17 groups tile exactly.

- **2.8.2**: Paint bucket with a warp active: fills are stored before the warp and carry it, so the filled area and its symmetric copies land on the right areas of the warped drawing (they used to spill outside the lines).

- **2.8.1**: Crop to cell for wallpaper groups now cuts along the guide's cell lines, rather than along hexagonal cells that didn't match them.

- **2.8.0**: **Crop to cell** for mirror, rotational, kaleidoscope, wallpaper and hyperbolic symmetry: copies are cut at the symmetry boundaries so they never overlap.

- **2.7.1**: Weave fix: at shallow crossings the lower strand's edge (and ink line) no longer pokes through the upper strand. Each crossing now holds its over/under height across the whole overlap, which gets longer the shallower the crossing, and a strand that goes over one neighbour and straight under the next ramps between them instead of switching abruptly.

- **2.7.0**: Zentangle tools.
  - Ink outline and graphite shading (end shading, edge shading, grain) for any brush, with Tangle strand / Tangle tube / Inked colour band presets.
  - Paint bucket tool (K): fills closed areas as vector fills under the lines, with gap closing and symmetric copies; clicking a line recolours it.
  - Layers: Duplicate, Merge down, Solo, Rename button, and Copy / Cut / Paste.
  - On phones, the Bucket tab appears while the bucket tool is active.

- **2.6.0**: More brushes.
  - Six new shading modes: Rope, Pencil sketch, Dry brush, Watercolour, Outline (hollow) and Stitch.
  - A Brush section that works with any shading: calligraphy nib, width jitter, centreline wobble, and dashed or dotted patterns.
  - Eleven new presets.
  - Wide strokes no longer fold into dark fans on tight bends; watercolour and airbrush no longer darken where a stroke overlaps itself.
  - Old documents look exactly as before (all new settings default to off).

- **2.5.0**: Mobile pass.
  - Phones: the top bar is one scrollable row instead of three wrapped rows, so the canvas gets more of the screen. In landscape the bars are slimmer and the panel is narrower.
  - Phones: each panel section (Layers, Symmetry, Stroke…) is a tab directly under the drawing, instead of one long scrolling panel.
  - Double-tap now finishes pen strokes and inserts points on touch screens, where browsers don't send double-clicks.
  - Bigger touch targets for buttons, checkboxes and sliders, and touch-specific hints in the status bar.
  - Fixed the layout running off the right edge when the top bar was wider than the screen.

- **2.4.0**:
  - Recursion now works with wallpaper, hyperbolic and inversion symmetry: it builds the motif first, so every tile gets the nested or branching motif. Before, branch silently did nothing and nest shrank the whole tiling.
  - Instanced rendering raises the copy limit from 4,000 to 50,000.
  - The panel explains exactly why a level is capped.

- **2.3.1**: Closed strokes and rings of touching strokes no longer show a seam where they close. The along-gradient is mirrored, and bands and ribbon twist fit a whole number of repeats around the loop.

- **2.3.0**: **Blend touching ends**: separate strokes whose ends touch render as one continuous line, with a shared gradient, matching tangents, no taper and no caps at the join. They're pixel-identical to a merged stroke.

- **2.2.0**: **Join ends**: lines started or ended on an open stroke's end continue it as one spline, so there's no seam and the gradient runs through. Also bridging two strokes, closing loops, taps-then-drag as one stroke, and a **Join** command (Ctrl+J).

- **2.1.0**: Tapping in the Draw tool places connected points (on by default; toggle with Spline → Tap points). Switching tools now keeps pending points as a stroke.

- **2.0.0**:
  - Transforms are now anti-Möbius maps.
  - New symmetry: all 17 wallpaper groups, hyperbolic {p,q} tilings and circle-inversion groups.
  - New per-stroke options: non-affine warps and per-point width with a Width tool.
  - New fills: texture fills with lighting, plus anti-aliased fill edges.
  - Weave overlap mode.
  - Layers with opacity and blend modes.
  - Multi-select, box select and groups.
  - Snapping.
- **1.3.0**: Renamed from Strophe to Recurror.
- **1.2.1**: Added the Claude AI credit.
- **1.2.0**: Recursion (Nest and Branch modes).
- **1.1.0**: Consistent overlap ordering for symmetric copies.
- **1.0.0**: First release, as Strophe.

## License

MIT — see [LICENSE](LICENSE).

---

Created with help from Claude AI

## Shared image shelf

The **⇄ Shelf** button opens the image shelf shared by all apps on [snicker02.github.io](https://snicker02.github.io/#shelf). It stores images in this browser only (IndexedDB), and every app on the site can read the same shelf.

- **Save current** puts the current view on the shelf.
- **Send to ↗** opens another app in a new tab with the image already loaded.

The shelf code lives in [`snicker02.github.io/shared/bridge.js`](https://github.com/snicker02/snicker02.github.io/blob/main/shared/bridge.js). If it can't load (for example when you're offline), the app works as before and the button is hidden.

## UI themes & export file names

- **Theme picker** (the ◐ button, bottom-left; a tab on the view edge on phones): Default, Dark, Grey, Midnight, Light, Sepia, Contrast. The choice is shared by every snicker02 app, so you only pick it once.
- **Image and video exports** are named `Recurror YYMMDDHHmm.<ext>` (png, jpg, webm, mp4…); a second export in the same minute gets ` 2` added.
- Both come from the shared `snicker-ui.js`.
