// LiftScroller wordmark, written by hand: "Lift" stacked on "Scroller". The f of Lift runs
// down into the first l of Scroller, and the t into the second l (two continuous strokes),
// with a thin separator line at the top of each l. The whole mark is slanted forward.
//
//      Li f t
//         │ │
//         ─ ─      <- separator lines
//    Scro l l er
//
// The letters use the app's handwriting font (--font). Its real stroke width and the t's
// crossbar are measured from the font (off-screen canvas), so the joined strokes match
// the rest of the letters. Everything is drawn in the page's ink color (currentColor):
// graphite on paper in light mode, chalk on the board in dark mode. An SVG filter
// roughens the edges and adds grain, so it reads as pencil / chalk.

const SVGNS = "http://www.w3.org/2000/svg";
const WEIGHT = 400;        // the handwriting font has one weight; extra "pressure" comes from STROKE
const SIZE = 100;          // layout units = font size
const SLANT = 12;          // forward slant in degrees
const SEP = 0.16;          // thin gap at the top of each l (separates it from the f / t), as a fraction of the stroke width
const STROKE = 6;          // pencil pressure (bold): outline added around every letter and stroke
let cached = null, uid = 0;

function fontFamily() {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font").trim();
  return v || '"Patrick Hand", "Segoe Print", cursive';
}
const fontSpec = family => `${WEIGHT} ${SIZE}px ${family}`;
function fontReady(family) {
  try { return !document.fonts || document.fonts.check(fontSpec(family)); } catch { return true; }
}

// Draw one glyph and return its pixel rows (alpha > 50%)
function glyphPixels(ch, font) {
  const W = 200, H = 200, X = 40, BASE = 150;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.font = font; g.textBaseline = "alphabetic"; g.fillStyle = "#000";
  g.fillText(ch, X, BASE);
  const data = g.getImageData(0, 0, W, H).data;
  const filled = (x, y) => data[(y * W + x) * 4 + 3] > 128;
  // horizontal runs of filled pixels on a row: [[from, to], ...] relative to the glyph origin
  const runs = y => {
    const out = []; let s = -1;
    for (let x = 0; x < W; x++) {
      if (filled(x, y)) { if (s < 0) s = x; }
      else if (s >= 0) { out.push([s - X, x - X]); s = -1; }
    }
    if (s >= 0) out.push([s - X, W - X]);
    return out;
  };
  let top = H;
  for (let y = 0; y < H && top === H; y++) for (let x = 0; x < W; x++) if (filled(x, y)) { top = y; break; }
  return { runs, top: BASE - top, base: BASE };
}

function measure() {
  const family = fontFamily(), ready = fontReady(family);
  if (cached && cached.family === family && cached.ready === ready) return cached;
  const font = fontSpec(family);
  const ctx = document.createElement("canvas").getContext("2d");
  ctx.font = font;
  const w = s => ctx.measureText(s).width;

  // Stem of "l": stroke position/width from a row in the middle of the letter
  const l = glyphPixels("l", font);
  const [lRun] = l.runs(l.base - Math.round(l.top / 2));
  const stemOff = lRun ? lRun[0] : 6, stemW = lRun ? lRun[1] - lRun[0] : 10;

  // "t": its stem (low row, above the hook) and crossbar (rows wider than the stem)
  const t = glyphPixels("t", font);
  const low = t.runs(t.base - Math.round(t.top * 0.35))[0] || [6, 6 + stemW];
  let barTop = null, barBottom = null, barL = 0, barR = 0;
  for (let y = t.base - t.top; y < t.base; y++) {
    const r = t.runs(y)[0];
    if (r && r[1] - r[0] > (low[1] - low[0]) * 1.6) {
      if (barTop == null) barTop = t.base - y;
      barBottom = t.base - y;
      barL = Math.max(barL, low[0] - r[0]);
      barR = Math.max(barR, r[1] - low[1]);
    } else if (barTop != null) break;
  }
  if (barTop == null) { barTop = t.top * 0.72; barBottom = barTop - stemW * 0.8; barL = stemW * 0.6; barR = stemW * 1.1; }

  // "f": where its stem sits (row just above the baseline)
  const f = glyphPixels("f", font);
  const fLow = f.runs(f.base - Math.round(f.top * 0.2))[0] || [4, 4 + stemW];

  const capH = glyphPixels("S", font).top;
  cached = {
    family, ready, w, stemOff, stemW, tTop: t.top,
    fStemOff: fLow[0], fStemW: fLow[1] - fLow[0],
    // crossbar measured relative to the t's own stem width; scale to the l stem
    barTop, barBottom, barL: barL * stemW / Math.max(1, low[1] - low[0]), barR: barR * stemW / Math.max(1, low[1] - low[0]),
    lTop: l.top, capH
  };
  return cached;
}

// height = rendered height in px (both lines). Returns an inline SVG element.
export function wordmark(opts = {}) {
  const { height = 40, title = "LiftScroller" } = opts;
  const m = measure();
  const S = STROKE, hs = S / 2;
  const gap = SIZE * 0.08;                         // space between the two lines
  const B2 = 0;                                    // baseline of "Scroller"
  const B1 = B2 - Math.max(m.capH, m.lTop) - gap;  // baseline of "Lift"

  // Line 2: Scro [l stem 1] [l stem 2] er — the two l's at their natural spacing
  const wScro = m.w("Scro"), wl = m.w("l");
  let stem1 = wScro + m.stemOff;
  let stem2 = stem1 + wl;
  const erX = wScro + 2 * wl;
  // Line 1: the f's stem sits over l #1 (centered), the t's stem over l #2; "Li" sits just before the f
  let fX = stem1 + m.stemW / 2 - (m.fStemOff + m.fStemW / 2);
  let liX = fX - m.w("Li");
  const shift = (liX < 0 ? -liX : 0) + hs;
  liX += shift; fX += shift; stem1 += shift; stem2 += shift;
  const scroX = shift, erX2 = erX + shift;
  const width = Math.max(erX2 + m.w("er"), stem2 + m.stemW + m.barR) + hs;

  const top = B1 - Math.max(m.capH, m.tTop) - 2 - hs;
  const bottom = B2 + SIZE * 0.06 + hs;             // room for the slight descent of handwritten letters
  const vbH = bottom - top;
  const id = "wm-" + (++uid);
  // skewX pivots on y = 0 (Scroller's baseline): the top leans right, the bottom few units left
  const t = Math.tan(SLANT * Math.PI / 180);
  const pad = 3;                                    // the pencil wobble can push edges out a little
  const xMin = -bottom * t - pad;
  const vbW = width + (-top) * t + bottom * t + 2 * pad;

  const svg = document.createElementNS(SVGNS, "svg");
  const set = (el, attrs) => { for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };
  const el = (tag, attrs) => set(document.createElementNS(SVGNS, tag), attrs);
  set(svg, { class: "wordmark", viewBox: `${xMin.toFixed(1)} ${(top - pad).toFixed(1)} ${vbW.toFixed(1)} ${(vbH + 2 * pad).toFixed(1)}`,
    height, width: Math.round(height * vbW / (vbH + 2 * pad)), role: "img", "aria-label": title });
  const defs = el("defs", {}); svg.append(defs);

  // Pencil / chalk: wobble the edges a little, then break up the fill with fine grain
  const filter = el("filter", { id: id + "-pencil", x: "-5%", y: "-5%", width: "110%", height: "110%" });
  filter.append(
    el("feTurbulence", { type: "fractalNoise", baseFrequency: 0.045, numOctaves: 2, seed: 4, result: "wob" }),
    el("feDisplacementMap", { in: "SourceGraphic", in2: "wob", scale: 2.6, xChannelSelector: "R", yChannelSelector: "G", result: "shape" }),
    el("feTurbulence", { type: "fractalNoise", baseFrequency: 0.85, numOctaves: 2, seed: 9, result: "noise" }),
    el("feColorMatrix", { in: "noise", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  4.2 0 0 0 -0.95", result: "grain" }),
    el("feComposite", { in: "shape", in2: "grain", operator: "in" })
  );
  defs.append(filter);

  // Separator: a thin cut across both strokes at the height where an l's top would be,
  // so the background shows through as a fine line (works in every theme). The mask
  // sits in the group's (slanted) space, so the cut follows the slant.
  const sepH = Math.max(2, (m.stemW + S) * SEP), lTop = B2 - m.lTop - hs;
  const big = { x: xMin - SIZE, y: top - SIZE, width: vbW + 2 * SIZE, height: vbH + 2 * SIZE };
  const mask = el("mask", { id: id + "-cut", maskUnits: "userSpaceOnUse", ...big });
  mask.append(
    el("rect", { ...big, fill: "#fff" }),
    ...[stem1, stem2].map(x => el("rect", { x: (x - hs - 1).toFixed(2), y: (lTop - sepH).toFixed(2),
      width: (m.stemW + S + 2).toFixed(2), height: sepH.toFixed(2), fill: "#000" })));
  defs.append(mask);

  const outer = el("g", { filter: `url(#${id}-pencil)`, "aria-hidden": "true" });
  const g = el("g", { fill: "currentColor", stroke: "currentColor", "stroke-width": S, "stroke-linejoin": "round", "stroke-linecap": "round",
    "font-family": m.family, "font-weight": WEIGHT, "font-size": SIZE, transform: `skewX(${-SLANT})`, mask: `url(#${id}-cut)` });
  const text = (s, x, y) => { const tx = el("text", { x: x.toFixed(2), y: y.toFixed(2) }); tx.textContent = s; return tx; };
  // a pencil stroke: rounded ends; drawn without the outline, so it is widened by the outline instead
  const bar = (x, y, w, hgt) => el("rect", { x: (x - hs).toFixed(2), y: (y - hs).toFixed(2), width: (w + S).toFixed(2),
    height: (hgt + S).toFixed(2), rx: (Math.min(w, hgt) + S) / 2 * 0.9, stroke: "none" });
  g.append(
    text("Li", liX, B1),
    text("f", fX, B1),                 // real f glyph (hook + crossbar) ...
    text("Scro", scroX, B2),
    text("er", erX2, B2),
    // ... whose stem continues down into l #1
    bar(stem1, B1 - 4, m.stemW, B2 - B1 + 4),
    // the shared t / l #2 stroke: from the top of the t down to Scroller's baseline
    bar(stem2, B1 - m.tTop, m.stemW, B2 - (B1 - m.tTop)),
    // the t's crossbar
    bar(stem2 - m.barL, B1 - m.barTop, m.barL + m.stemW + m.barR, Math.max(1, m.barTop - m.barBottom + 1))
  );
  outer.append(g);
  svg.append(outer);

  // First paint may happen before the handwriting font has loaded: redraw once it has,
  // so the joins are measured on the real letters.
  if (!m.ready && document.fonts) {
    document.fonts.load(fontSpec(m.family)).then(() => {
      if (svg.parentNode && fontReady(m.family)) svg.replaceWith(wordmark(opts));
    }).catch(() => {});
  }
  return svg;
}
