// Grade: one colour pipeline shared by preview and export.
// A grade is a list of nodes (serial, or parallel/layer groups). Together with the clip's input colour space and the
// project's output space it is baked into a 33^3 3D LUT; the viewer samples that LUT on the GPU and the Deliver page writes
// the same LUT as a .cube for ffmpeg's lut3d, so preview and render match.
'use strict';
const ZONES = ['global', 'dark', 'shadow', 'light', 'highlight'];
const ZONE_STOPS = { dark: -4.5, shadow: -2, light: 1, highlight: 3.2 }; // zone centres in stops from 18% grey
const Grade = window.Grade = {
  SIZE: 36, lutCache: {}, bakeCache: new Map(), // 36 = Hald CLUT level 6, so per-frame tables (haldclut) and lut3d tables share one grid

  newNode(n = 1) {
    return { id: uid('n_'), name: `Node ${n}`, enabled: true,
      lift: [0, 0, 0, 0], gamma: [0, 0, 0, 0], gain: [0, 0, 0, 0], offset: [0, 0, 0, 0], // [master, r, g, b], all 0 = neutral
      contrast: 1, pivot: 0.435, sat: 50, hue: 50, temp: 0, tint: 0,
      curves: { y: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] },
      hdr: Grade.newHdr(), hcurves: Grade.newHueCurves(), warp: Grade.newWarp(), log: Grade.newLog(), mixer: Grade.newMixer(),
      lut: null };
  },
  // log wheels: offsets for shadows, midtones and highlights ([master, r, g, b]) split at the low and high range
  newLog() { return { shadow: [0, 0, 0, 0], mid: [0, 0, 0, 0], high: [0, 0, 0, 0], lo: 0.333, hi: 0.55 }; },
  // RGB mixer: rows are the red, green and blue outputs; mono uses the red row for all three
  newMixer() { return { m: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], mono: false, keepLum: false }; },
  logNeutral: l => !l || [l.shadow, l.mid, l.high].every(a => a.every(v => Math.abs(v) < 1e-6)),
  mixerNeutral: x => !x || (!x.mono && x.m.every((r, i) => r.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 1e-6))),
  newHdr() { return Object.fromEntries(ZONES.map(z => [z, { exp: 0, sat: 1, x: 0, y: 0 }])); },
  /* Hue curves start with six neutral points at R, Y, G, C, B, M; Lum/Sat curves with three. y: hue shift (hh), gain (others). */
  newHueCurves() {
    const six = v => [0, 1, 2, 3, 4, 5].map(i => [i / 6, v]), three = v => [[0, v], [0.5, v], [1, v]];
    return { hh: six(0), hs: six(1), hl: six(0), ls: three(1), ss: three(1) };
  },
  newWarp() { return { dh: new Array(36).fill(0), ds: new Array(36).fill(0) }; }, // 12 hues x 3 saturation rings
  newGrade() { return { nodes: [Grade.newNode(1)] }; },
  newGroup(kind, nodes) { return { id: uid('n_'), name: kind === 'layer' ? 'Layer Mixer' : 'Parallel Mixer', kind, enabled: true, nodes }; },
  isGroup: n => n && (n.kind === 'parallel' || n.kind === 'layer'),
  isNeutral(grade) { return !grade || !grade.nodes.some(n => n.enabled && !Grade.nodeIsNeutral(n)); },
  nodeIsNeutral(n) {
    if (Grade.isGroup(n)) return !n.nodes.some(x => x.enabled && !Grade.nodeIsNeutral(x));
    const z = a => a.every(v => Math.abs(v) < 1e-6);
    const lin = c => c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 1 && c[1][1] === 1;
    return z(n.lift) && z(n.gamma) && z(n.gain) && z(n.offset) && n.contrast === 1 && n.sat === 50 && n.hue === 50 &&
      n.temp === 0 && n.tint === 0 && !n.lut && lin(n.curves.y) && lin(n.curves.r) && lin(n.curves.g) && lin(n.curves.b) &&
      Grade.hdrNeutral(n.hdr) && Grade.hueNeutral(n.hcurves) && Grade.warpNeutral(n.warp) && Grade.logNeutral(n.log) && Grade.mixerNeutral(n.mixer) && !Grade.nodeHasSpatial(n) && !Grade.nodeHasNR(n) && !Grade.nodeHasMB(n);
  },
  hdrNeutral: h => !h || ZONES.every(k => !h[k] || (h[k].exp === 0 && h[k].sat === 1 && h[k].x === 0 && h[k].y === 0)),
  hueNeutral: hc => !hc || ['hh', 'hs', 'hl', 'ls', 'ss'].every(k => !hc[k] || hc[k].every(p => Math.abs(p[1] - (k === 'hh' || k === 'hl' ? 0 : 1)) < 1e-6)),
  warpNeutral: w => !w || (w.dh.every(v => Math.abs(v) < 1e-6) && w.ds.every(v => Math.abs(v) < 1e-6)),

  /* Monotone cubic interpolation through sorted [x,y] points, tabulated to 1024 entries. */
  curveTable(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0]); const n = p.length, T = new Float32Array(1024);
    if (n < 2) { for (let i = 0; i < 1024; i++) T[i] = n ? p[0][1] : i / 1023; return T; }
    const d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
    m.push(d[0]); for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2); m.push(d[n - 2]);
    for (let i = 0; i < n - 1; i++) { if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
    let k = 0;
    for (let i = 0; i < 1024; i++) {
      const x = i / 1023;
      if (x <= p[0][0]) { T[i] = p[0][1]; continue; } if (x >= p[n - 1][0]) { T[i] = p[n - 1][1]; continue; }
      while (k < n - 2 && x > p[k + 1][0]) k++;
      const h = p[k + 1][0] - p[k][0], t = (x - p[k][0]) / h, t2 = t * t, t3 = t2 * t;
      T[i] = (2 * t3 - 3 * t2 + 1) * p[k][1] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * p[k + 1][1] + (t3 - t2) * h * m[k + 1];
    }
    return T;
  },
  /* Periodic (wrap-around) Catmull-Rom through hue points, for the Hue vs curves. */
  hueTable(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0]), n = p.length, T = new Float32Array(1024);
    if (!n) return T; if (n === 1) return T.fill(p[0][1]);
    const at = i => { const k = ((i % n) + n) % n, wrap = Math.floor(i / n); return [p[k][0] + wrap, p[k][1]]; };
    for (let i = 0; i < 1024; i++) {
      const x = i / 1024; let k = p.findIndex((q, j) => j === n - 1 || x < p[j + 1][0]); if (x < p[0][0]) k = -1;
      const P0 = at(k - 1), P1 = at(k), P2 = at(k + 1), P3 = at(k + 2), xx = x < P1[0] ? x + 1 : x, t = (xx - P1[0]) / Math.max(1e-6, P2[0] - P1[0]);
      const t2 = t * t, t3 = t2 * t;
      T[i] = 0.5 * ((2 * P1[1]) + (-P0[1] + P2[1]) * t + (2 * P0[1] - 5 * P1[1] + 4 * P2[1] - P3[1]) * t2 + (-P0[1] + 3 * P1[1] - 3 * P2[1] + P3[1]) * t3);
    }
    return T;
  },
  lookup(T, v) { const x = clamp(v, 0, 1) * 1023, i = Math.floor(x), f = x - i; return i >= 1023 ? T[1023] : T[i] + (T[i + 1] - T[i]) * f; },
  lookupWrap(T, h) { const x = (((h % 1) + 1) % 1) * 1024, i = Math.floor(x) % 1024, f = x - Math.floor(x); return T[i] + (T[(i + 1) % 1024] - T[i]) * f; },

  rgbToHsv([r, g, b]) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d > 1e-9) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6; if (h < 0) h += 1; } return [h, mx > 1e-9 ? d / mx : 0, mx]; },
  hsvToRgb([h, s, v]) { h = ((h % 1) + 1) % 1; const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s); return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6]; },

  /* Prepare per-node constants once per bake. */
  compile(node) {
    if (Grade.isGroup(node)) return { group: node.kind, parts: node.nodes.filter(n => n.enabled && !Grade.nodeIsNeutral(n)).map(Grade.compile) };
    const lin = c => c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 1 && c[1][1] === 1;
    const c = { n: node, tables: {} };
    for (const ch of ['y', 'r', 'g', 'b']) if (!lin(node.curves[ch])) c.tables[ch] = Grade.curveTable(node.curves[ch]);
    const a = (node.hue - 50) / 50 * Math.PI; c.cosA = Math.cos(a); c.sinA = Math.sin(a);
    c.lut = node.lut ? Grade.lutCache[node.lut.path] : null;
    c.hdr = Grade.hdrNeutral(node.hdr) ? null : node.hdr;
    const hc = node.hcurves; c.hue = null;
    if (hc && !Grade.hueNeutral(hc)) c.hue = { hh: Grade.hueTable(hc.hh), hs: Grade.hueTable(hc.hs), hl: Grade.hueTable(hc.hl), ls: Grade.curveTable(hc.ls), ss: Grade.curveTable(hc.ss) };
    c.warp = Grade.warpNeutral(node.warp) ? null : node.warp;
    c.log = Grade.logNeutral(node.log) ? null : node.log; c.mixer = Grade.mixerNeutral(node.mixer) ? null : node.mixer;
    return c;
  },

  /* HDR zones: exposure (stops), saturation and colour balance per luminance zone, smooth overlapping weights. */
  applyHdr(h, rgb) {
    let lin = rgb.map(v => Math.pow(Math.max(v, 0), 2.4));
    const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2], s = Math.log2(Math.max(L, 1e-6) / 0.18);
    const w = { global: 1 }; for (const z of ['dark', 'shadow', 'light', 'highlight']) w[z] = Math.exp(-((s - ZONE_STOPS[z]) ** 2) / (2 * 1.3 * 1.3));
    let exp = 0, sat = 0, tx = 0, ty = 0;
    for (const z of ZONES) { const p = h[z]; if (!p) continue; exp += w[z] * p.exp; sat += w[z] * (p.sat - 1); tx += w[z] * p.x; ty += w[z] * p.y; }
    const g = Math.pow(2, exp); lin = [lin[0] * g * (1 + 0.35 * tx), lin[1] * g * (1 - 0.35 * ty), lin[2] * g * (1 - 0.35 * tx)];
    const L2 = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2], k = Math.max(0, 1 + sat);
    lin = lin.map(v => Math.max(0, L2 + (v - L2) * k));
    return lin.map(v => Math.pow(v, 1 / 2.4));
  },
  /* Hue vs hue / sat / lum, lum vs sat, sat vs sat, then the 12x3 colour warper mesh. */
  // Hue and saturation are read in HSV, but changes are made by rotating and scaling the colour around its own
  // luminance, so desaturating keeps brightness.
  applyHue(c, rgb) {
    const [h, s] = Grade.rgbToHsv(rgb.map(x => clamp(x, 0, 4)));
    const l = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    let turn = 0, gain = 1, lum = l;
    if (c.hue) {
      const T = c.hue;
      turn += Grade.lookupWrap(T.hh, h) * 0.5;
      gain *= Math.max(0, Grade.lookupWrap(T.hs, h)) * Math.max(0, Grade.lookup(T.ls, l)) * Math.max(0, Grade.lookup(T.ss, s));
      lum = l * Math.pow(2, Grade.lookupWrap(T.hl, h) * 2 * Math.min(1, s * 2)); // greys have no hue, so they barely move
    }
    if (c.warp) {
      // mesh: 12 hues around, rings at saturation 1/3, 2/3, 1; the centre never moves
      const W = c.warp, hi = h * 12, i0 = Math.floor(hi) % 12, i1 = (i0 + 1) % 12, fh = hi - Math.floor(hi);
      const x = clamp(s * 3, 0, 3), k = Math.min(2, Math.floor(x)), t = x - k;
      const ringVal = (arr, r) => arr[r * 12 + i0] * (1 - fh) + arr[r * 12 + i1] * fh;
      const mesh = arr => lerp(k === 0 ? 0 : ringVal(arr, k - 1), ringVal(arr, k), t);
      turn += mesh(W.dh); gain *= Math.max(0, 1 + mesh(W.ds));
    }
    // hue moves on the HSV wheel (stays in gamut; positive turns red toward yellow); saturation scales the
    // colour around its own luminance, so desaturating keeps brightness
    const base = turn ? Grade.hsvToRgb([h + turn, s, Math.max(rgb[0], rgb[1], rgb[2])]) : rgb;
    const lb = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2], out = turn ? lb * (lum / Math.max(l, 1e-6)) : lum;
    return base.map(v => out + (v - lb) * gain);
  },

  /* Apply one node to an rgb triple (0..1, display referred). Order: balance, offset, lift, gain, gamma, contrast, sat/hue, HDR, hue curves, warper, curves, LUT. */
  applyNode(c, rgb) {
    if (c.group) {
      if (!c.parts.length) return rgb;
      if (c.group === 'parallel') { const outs = c.parts.map(p => Grade.applyNode(p, rgb)); return [0, 1, 2].map(i => outs.reduce((s, o) => s + o[i], 0) / outs.length); }
      return Grade.applyNode(c.parts[c.parts.length - 1], rgb); // layer mixer without keys: the top input wins
    }
    const n = c.n; let [r, g, b] = rgb;
    r *= 1 + n.temp * 0.004; b *= 1 - n.temp * 0.004; g *= 1 - n.tint * 0.004;
    if (c.mixer) { const M = c.mixer.m, i0 = [r, g, b], l0 = 0.2126 * r + 0.7152 * g + 0.0722 * b; let o2 = M.map(row => row[0] * i0[0] + row[1] * i0[1] + row[2] * i0[2]); if (c.mixer.mono) o2 = [o2[0], o2[0], o2[0]];
      if (c.mixer.keepLum) { const d = l0 - (0.2126 * o2[0] + 0.7152 * o2[1] + 0.0722 * o2[2]); o2 = o2.map(v => v + d); } [r, g, b] = o2; }
    r += n.offset[0] + n.offset[1]; g += n.offset[0] + n.offset[2]; b += n.offset[0] + n.offset[3];
    const L = [n.lift[0] + n.lift[1], n.lift[0] + n.lift[2], n.lift[0] + n.lift[3]];
    const G = [1 + n.gain[0] + n.gain[1], 1 + n.gain[0] + n.gain[2], 1 + n.gain[0] + n.gain[3]];
    const Y = [n.gamma[0] + n.gamma[1], n.gamma[0] + n.gamma[2], n.gamma[0] + n.gamma[3]];
    let o = [r, g, b];
    for (let i = 0; i < 3; i++) {
      let v = o[i];
      v = v + L[i] * (1 - v);
      v = v * G[i];
      if (Y[i] !== 0 && v > 0) v = Math.pow(v, Math.pow(2, -2 * Y[i]));
      v = (v - n.pivot) * n.contrast + n.pivot;
      if (c.log) { const Lg = c.log, sm = Grade.smooth, ws = 1 - sm(Lg.lo - 0.08, Lg.lo + 0.08, v), wh = sm(Lg.hi - 0.08, Lg.hi + 0.08, v), wm = Math.max(0, 1 - ws - wh); v += ws * (Lg.shadow[0] + Lg.shadow[i + 1]) + wm * (Lg.mid[0] + Lg.mid[i + 1]) + wh * (Lg.high[0] + Lg.high[i + 1]); }
      o[i] = v;
    }
    const l = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2], s = n.sat / 50;
    if (s !== 1 || c.sinA !== 0) {
      let cr = o[0] - l, cg = o[1] - l, cb = o[2] - l;
      if (c.sinA !== 0) {
        const u = (cr - cg) / Math.SQRT2, w = (cr + cg - 2 * cb) / Math.sqrt(6);
        const u2 = u * c.cosA - w * c.sinA, w2 = u * c.sinA + w * c.cosA;
        const cr2 = u2 / Math.SQRT2 + w2 / Math.sqrt(6), cg2 = -u2 / Math.SQRT2 + w2 / Math.sqrt(6), cb2 = -2 * w2 / Math.sqrt(6);
        const off = 0.2126 * cr2 + 0.7152 * cg2 + 0.0722 * cb2; cr = cr2 - off; cg = cg2 - off; cb = cb2 - off;
      }
      o = [l + cr * s, l + cg * s, l + cb * s];
    }
    if (c.hdr) o = Grade.applyHdr(c.hdr, o);
    if (c.hue || c.warp) o = Grade.applyHue(c, o);
    if (c.tables.y) o = o.map(v => Grade.lookup(c.tables.y, v));
    if (c.tables.r) o[0] = Grade.lookup(c.tables.r, o[0]);
    if (c.tables.g) o[1] = Grade.lookup(c.tables.g, o[1]);
    if (c.tables.b) o[2] = Grade.lookup(c.tables.b, o[2]);
    if (c.lut) o = Grade.sampleLut(c.lut, o);
    return o;
  },

  sampleLut(lut, [r, g, b]) {
    r = clamp(r, 0, 1); g = clamp(g, 0, 1); b = clamp(b, 0, 1);
    const N = lut.size, D = lut.data;
    if (lut.type === '1d') { const f = (v, ch) => { const x = v * (N - 1), i = Math.min(N - 2, Math.floor(x)), t = x - i; return D[i * 3 + ch] * (1 - t) + D[(i + 1) * 3 + ch] * t; }; return [f(r, 0), f(g, 1), f(b, 2)]; }
    const x = r * (N - 1), y = g * (N - 1), z = b * (N - 1);
    const x0 = Math.min(N - 2, Math.floor(x)), y0 = Math.min(N - 2, Math.floor(y)), z0 = Math.min(N - 2, Math.floor(z));
    const fx = x - x0, fy = y - y0, fz = z - z0, out = [0, 0, 0];
    for (let ch = 0; ch < 3; ch++) {
      const at = (i, j, k) => D[((k * N + j) * N + i) * 3 + ch];
      const c00 = at(x0, y0, z0) * (1 - fx) + at(x0 + 1, y0, z0) * fx, c10 = at(x0, y0 + 1, z0) * (1 - fx) + at(x0 + 1, y0 + 1, z0) * fx;
      const c01 = at(x0, y0, z0 + 1) * (1 - fx) + at(x0 + 1, y0, z0 + 1) * fx, c11 = at(x0, y0 + 1, z0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1, z0 + 1) * fx;
      out[ch] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
    }
    return out;
  },

  /* ---------------- colour management ---------------- */
  // Input transforms take camera log or HDR signals to scene linear, convert the gamut to Rec.709, then tone map for display.
  // Curves are the published camera formulas; gamut matrices are approximate (3 decimals).
  SPACES: {
    rec709: { label: 'Rec.709 Gamma 2.4' }, srgb: { label: 'sRGB' },
    slog3: { label: 'Sony S-Log3 / S-Gamut3.Cine', log: x => x >= 171.2102946929 / 1023 ? Math.pow(10, (x * 1023 - 420) / 261.5) * 0.19 - 0.01 : (x * 1023 - 95) * 0.01125 / (171.2102946929 - 95), m: [[1.627, -0.540, -0.087], [-0.179, 1.418, -0.239], [-0.044, -0.196, 1.240]] },
    vlog: { label: 'Panasonic V-Log / V-Gamut', log: x => x < 0.181 ? (x - 0.125) / 5.6 : Math.pow(10, (x - 0.598206) / 0.241514) - 0.00873, m: [[1.807, -0.696, -0.111], [-0.170, 1.306, -0.136], [-0.025, -0.154, 1.180]] },
    logc3: { label: 'ARRI LogC3 / Wide Gamut 3', log: x => x > 5.367655 * 0.010591 + 0.092809 ? (Math.pow(10, (x - 0.385537) / 0.247190) - 0.052272) / 5.555556 : (x - 0.092809) / 5.367655, m: [[1.618, -0.537, -0.080], [-0.071, 1.335, -0.264], [-0.021, -0.227, 1.248]] },
    clog3: { label: 'Canon Log 3 / Cinema Gamut', log: x => x < 0.04076162 ? -(Math.pow(10, (0.07623209 - x) / 0.42889912) - 1) / 14.98325 : x <= 0.105357102 ? (x - 0.073059361) / 2.3069815 : (Math.pow(10, (x - 0.069886632) / 0.42889912) - 1) / 14.98325, m: [[1.990, -0.852, -0.138], [-0.193, 1.353, -0.160], [-0.028, -0.195, 1.222]] },
    bmdfilm5: { label: 'Blackmagic Film Gen 5', log: x => x < 8.283605932402494 * 0.005 + 0.09246575342465753 ? (x - 0.09246575342465753) / 8.283605932402494 : Math.exp((x - 0.5300133392291939) / 0.08692876065491224) - 0.005494072432257808, m: [[1.873, -0.781, -0.092], [-0.156, 1.394, -0.238], [-0.028, -0.193, 1.221]] },
    hlg: { label: 'Rec.2100 HLG', log: x => (x <= 0.5 ? x * x / 3 : (Math.exp((x - 0.55991073) / 0.17883277) + 0.28466892) / 12) * 3.6, m: [[1.661, -0.588, -0.073], [-0.125, 1.133, -0.008], [-0.018, -0.101, 1.119]] },
    pq: { label: 'Rec.2100 PQ (ST 2084)', log: x => { const p = Math.pow(Math.max(x, 0), 1 / 78.84375); return 10000 * Math.pow(Math.max(p - 0.8359375, 0) / (18.8515625 - 18.6875 * p), 1 / 0.1593017578125) / 100 * 0.18 / 0.26; }, m: [[1.661, -0.588, -0.073], [-0.125, 1.133, -0.008], [-0.018, -0.101, 1.119]] }
  },
  OUTPUTS: { pq: { label: 'Rec.2100 PQ (HDR, 203 nit white)', hdr: 'pq' }, hlg: { label: 'Rec.2100 HLG (HDR)', hdr: 'hlg' }, rec709: { label: 'Rec.709 Gamma 2.4', g: 2.4 }, srgb: { label: 'sRGB', srgb: true }, rec709a: { label: 'Rec.709-A (Apple)', g: 1.961 }, g22: { label: 'Gamma 2.2', g: 2.2 } },
  toneMap: x => { x *= 0.6; return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1); }, // filmic shoulder for scene-linear input
  inputTransform(space, rgb) {
    const S = Grade.SPACES[space]; if (!S || space === 'rec709') return rgb;
    if (space === 'srgb') return rgb.map(v => { const l = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); return Math.pow(Math.max(l, 0), 1 / 2.4); });
    const lin = rgb.map(S.log), m = S.m;
    const g = [0, 1, 2].map(i => m[i][0] * lin[0] + m[i][1] * lin[1] + m[i][2] * lin[2]);
    return g.map(v => Math.pow(Grade.toneMap(Math.max(v, 0)), 1 / 2.4));
  },
  outputTransform(space, rgb) {
    const O = Grade.OUTPUTS[space]; if (!O || space === 'rec709') return rgb;
    if (O.hdr) { // the SDR picture placed in an HDR signal: Rec.709 -> Rec.2020 in linear light, then PQ (white at 203 nits, BT.2408) or HLG (white at 75%)
      const lin = rgb.map(v => Math.pow(clamp(v, 0, 1), 2.4)), M = [[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0114], [0.0164, 0.0880, 0.8956]], L = M.map(r => r[0] * lin[0] + r[1] * lin[1] + r[2] * lin[2]);
      if (O.hdr === 'pq') return L.map(x => { const y = Math.pow(Math.max(x, 0) * 203 / 10000, 0.1593017578125); return Math.pow((0.8359375 + 18.8515625 * y) / (1 + 18.6875 * y), 78.84375); });
      const a = 0.17883277, b = 1 - 4 * a, c = 0.5 - a * Math.log(4 * a); return L.map(x => { const e = Math.max(x, 0) * 0.2647; return e <= 1 / 12 ? Math.sqrt(3 * e) : a * Math.log(12 * e - b) + c; });
    }
    return rgb.map(v => { const l = Math.pow(clamp(v, 0, 1), 2.4); return O.srgb ? (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055) : Math.pow(l, 1 / O.g); });
  },

  /* A colour spec is everything that turns source pixels into output pixels for one clip. cm: the project's colour science
     (Grade.CM). 'work' as input or output means the values already are (and stay) in the working space: the inner stages of a grade. */
  spec(grade, input = 'rec709', output = 'rec709', cm = (App.project && App.project.colorScience) || 'display') { return { grade: grade || null, input: input || 'rec709', output: output || 'rec709', cm }; },
  specNeutral(s) {
    if (!s) return true; if (!Grade.isNeutral(s.grade)) return false; const I = s.input || 'rec709', O = s.output || 'rec709';
    if (!s.cm || s.cm === 'display') return (I === 'rec709' || I === 'work') && (O === 'rec709' || O === 'work');
    return (I === 'work' && O === 'work') || (I === 'rec709' && O === 'rec709'); // a Rec.709 clip comes in through the inverse of the output transform
  },
  key(s) { if (s && s.nodes) s = Grade.spec(s); return s ? `${s.size || ''}|${s.cm || ''}|${s.input}|${s.output}|${s.grade ? JSON.stringify(s.grade.nodes.filter(n => n.enabled), Grade.noMasks) : ''}` : ''; },
  noMasks: (k, v) => k === 'windows' || k === 'ai' || k === 'qual' || k === 'track' || k === 'blur' || k === 'nr' || k === 'mblur' || k === 'keys' ? undefined : v, // masks don't change a node's colour table

  /* Bake input transform + node chain + output transform into an RGBA float array (r fastest), cached by content. */
  bake(s) {
    if (s && s.nodes) s = Grade.spec(s); // accept a bare grade too
    const k = Grade.key(s);
    if (Grade.bakeCache.has(k)) return Grade.bakeCache.get(k);
    const N = (s && s.size) || Grade.SIZE, out = new Float32Array(N * N * N * 4);
    const comp = (s && s.grade ? s.grade.nodes : []).filter(n => n.enabled && !Grade.nodeIsNeutral(n)).map(Grade.compile);
    const inp = s ? s.input : 'rec709', outp = s ? s.output : 'rec709', cm = s && s.cm && s.cm !== 'display' ? s.cm : null;
    let p = 0;
    for (let bi = 0; bi < N; bi++) for (let gi = 0; gi < N; gi++) for (let ri = 0; ri < N; ri++) {
      let v = Grade.toWork(cm, inp, [ri / (N - 1), gi / (N - 1), bi / (N - 1)]);
      for (const c of comp) v = Grade.applyNode(c, v);
      v = Grade.fromWork(cm, outp, v);
      out[p++] = clamp(v[0], 0, 1); out[p++] = clamp(v[1], 0, 1); out[p++] = clamp(v[2], 0, 1); out[p++] = 1;
    }
    if (Grade.bakeCache.size > 64) Grade.bakeCache.delete(Grade.bakeCache.keys().next().value);
    Grade.bakeCache.set(k, out);
    return out;
  },
  /* Apply a spec to one colour without baking (used for still exports and probes). */
  applySpec(s, rgb) { const cm = s.cm && s.cm !== 'display' ? s.cm : null; let v = Grade.toWork(cm, s.input, rgb); for (const c of (s.grade ? s.grade.nodes : []).filter(n => n.enabled && !Grade.nodeIsNeutral(n)).map(Grade.compile)) v = Grade.applyNode(c, v); return Grade.fromWork(cm, s.output, v); },
  toWork: (cm, inp, rgb) => inp === 'work' ? rgb : cm ? Grade.CM.toWorking(cm, inp, rgb) : Grade.inputTransform(inp, rgb),
  fromWork: (cm, outp, v) => outp === 'work' ? v : cm ? Grade.CM.fromWorking(cm, outp, v) : Grade.outputTransform(outp, v),

  RB: 0.5 / 255, // renders: ffmpeg's lut3d truncates 8-bit results, so tables for it carry half a level (truncation then rounds, as the viewer does)
  toCube(s, title = 'ClipWorks grade', bias = 0) {
    const N = (s && s.size) || Grade.SIZE, d = Grade.bake(s); const lines = [`TITLE "${title}"`, `LUT_3D_SIZE ${N}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
    for (let i = 0; i < N * N * N; i++) lines.push(`${(d[i * 4] + bias).toFixed(6)} ${(d[i * 4 + 1] + bias).toFixed(6)} ${(d[i * 4 + 2] + bias).toFixed(6)}`);
    return lines.join('\n') + '\n';
  },

  parseCube(text) {
    let size = 0, type = '3d'; const vals = []; let dmin = [0, 0, 0], dmax = [1, 1, 1];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line || line.startsWith('#')) continue;
      const parts = line.split(/\s+/);
      if (parts[0] === 'LUT_3D_SIZE') { size = Number(parts[1]); type = '3d'; continue; }
      if (parts[0] === 'LUT_1D_SIZE') { size = Number(parts[1]); type = '1d'; continue; }
      if (parts[0] === 'DOMAIN_MIN') { dmin = parts.slice(1, 4).map(Number); continue; }
      if (parts[0] === 'DOMAIN_MAX') { dmax = parts.slice(1, 4).map(Number); continue; }
      if (/^[A-Z_]/.test(parts[0])) continue;
      if (parts.length >= 3) vals.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
    }
    const expect = type === '3d' ? size * size * size * 3 : size * 3;
    if (!size || vals.length < expect) throw new Error('Not a valid .cube LUT');
    const data = new Float32Array(vals.slice(0, expect));
    if (dmin.some(v => v !== 0) || dmax.some(v => v !== 1)) for (let i = 0; i < data.length; i++) { const ch = i % 3; data[i] = (data[i] - dmin[ch]) / (dmax[ch] - dmin[ch]); }
    return { type, size, data };
  },

  async loadLut(path) {
    if (Grade.lutCache[path]) return Grade.lutCache[path];
    const lut = Grade.parseCube(await host.readText(path)); lut.path = path; Grade.lutCache[path] = lut; Grade.bakeCache.clear(); return lut;
  },
  allNodes(grade) { const out = []; const walk = ns => { for (const n of ns) { out.push(n); if (Grade.isGroup(n)) walk(n.nodes); } }; if (grade) walk(grade.nodes); return out; },
  async ensureLuts(grade) { if (!grade) return; for (const n of Grade.allNodes(grade)) if (n.lut && !Grade.lutCache[n.lut.path]) { try { await Grade.loadLut(n.lut.path); } catch (e) { console.warn('LUT', e); } } },

  /* ---------------- keys: power windows and the HSL qualifier ----------------
     A node with a key changes only where its mask is: out = mix(in, node(in), mask). The mask is the qualifier (a function of the
     node's input colour, baked to a 3D table like the grade) times the union of its windows (shapes in the picture).
     Window space: x right, y down, in picture heights, (0,0) at the centre. Window rotation is counter-clockwise in degrees. */
  WIN_TYPES: ['linear', 'circle', 'polygon', 'curve', 'gradient'],
  newWindow(type) {
    const w = { id: uid('w_'), type, on: true, inv: false, c: [0, 0], size: [0.6, 0.4], rot: 0, soft: 0.03 };
    if (type === 'circle') w.size = [0.42, 0.42];
    if (type === 'polygon') { w.size = [0.45, 0.45]; w.pts = [[0, -0.5], [0.48, -0.15], [0.3, 0.4], [-0.3, 0.4], [-0.48, -0.15]]; }
    if (type === 'curve') { w.size = [0.45, 0.45]; w.pts = [[0, -0.5], [0.43, -0.25], [0.43, 0.25], [0, 0.5], [-0.43, 0.25], [-0.43, -0.25]]; }
    if (type === 'gradient') { w.size = [1, 1]; w.soft = 0.3; }
    return w;
  },
  newQualifier() { return { on: true, inv: false, mode: 'hsl', hOn: true, sOn: true, lOn: true, h: [0, 0.1, 0.05], s: [0.1, 1, 0.1], l: [0, 1, 0.1], rOn: true, gOn: true, bOn: true, r: [0, 1, 0.05], g: [0, 1, 0.05], b: [0, 1, 0.05], pts: [], neg: [], rad: 0.08, soft3: 0.05, cb: 0, cw: 1, blur: 0 }; },
  // matte finesse blur: Gaussian sigma in picture heights (blur 0..100)
  keySigma: (q, h) => (q && q.blur ? q.blur / 100 * 0.02 * h : 0),
  /* Colour keyframes: n.keys = [{ f, dyn, ease, s }] on clip frames, s = the node's settings there. A static key holds until the next key;
     a dynamic key dissolves into the next (eased). Grade.at gives the grade at clip frame F with every keyed node's settings there. */
  KEYSKIP: { id: 1, keys: 1, enabled: 1, label: 1, track: 1, shareId: 1, ai: 1 },
  nodeState: n => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(n).filter(([k]) => !Grade.KEYSKIP[k])))),
  lerpState(a, b, t) {
    if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length ? a.map((v, i) => Grade.lerpState(v, b[i], t)) : (t < 1 ? a : b);
    if (a && b && typeof a === 'object' && typeof b === 'object') { const o = {}; for (const k of Object.keys(a)) o[k] = k in b ? Grade.lerpState(a[k], b[k], t) : a[k]; for (const k of Object.keys(b)) if (!(k in a) && t >= 1) o[k] = b[k]; return o; }
    return t < 1 ? a : b; // switches (on/off, modes, curve point counts) change at the next key
  },
  stateAt(n, F) {
    const ks = n.keys; if (!ks || !ks.length) return null;
    if (F <= ks[0].f) return ks[0].s; const L = ks[ks.length - 1]; if (F >= L.f) return L.s;
    let i = 0; while (ks[i + 1].f <= F) i++;
    const a = ks[i], b = ks[i + 1]; return a.dyn ? Grade.lerpState(a.s, b.s, App.ease(a.ease || 'linear', (F - a.f) / (b.f - a.f))) : a.s;
  },
  hasKeys: g => !!g && (g.nodes || []).some(n => Grade.isGroup(n) ? Grade.hasKeys(n) : !!(n.keys && n.keys.length)),
  at(g, F) {
    if (!Grade.hasKeys(g)) return g;
    const map = ns => ns.map(n => Grade.isGroup(n) ? { ...n, nodes: map(n.nodes) } : n.keys && n.keys.length ? { ...n, ...Grade.stateAt(n, F), keys: undefined } : n);
    return { ...g, nodes: map(g.nodes) };
  },
  changesIn(g, F0, F1) { // does the keyed grade change between clip frames F0 and F1 - 1?
    let ch = false; const walk = ns => ns.forEach(n => { if (Grade.isGroup(n)) return walk(n.nodes); const ks = n.keys || [];
      for (let i = 0; i + 1 < ks.length; i++) { const a = ks[i], b = ks[i + 1]; if (a.dyn ? (a.f < F1 - 1 && b.f > F0) : (b.f > F0 && b.f <= F1 - 1)) ch = true; } });
    if (g) walk(g.nodes); return ch;
  },
  /* A 36^3 table as a level-6 Hald CLUT picture (216 x 216, red fastest), 16-bit PPM, for ffmpeg's haldclut. */
  haldPPM(d) { const W = 216, head = new TextEncoder().encode(`P6\n${W} ${W}\n65535\n`), out = new Uint8Array(head.length + W * W * 6); out.set(head); let o = head.length;
    for (let i = 0; i < W * W; i++) for (let c = 0; c < 3; c++) { const v = Math.round(clamp(d[i * 4 + c], 0, 1) * 65535); out[o++] = v >> 8; out[o++] = v & 255; } return out; },
  nodeHasSpatial: n => !!n && !Grade.isGroup(n) && !!n.blur && n.blur.radius > 0, // blur / sharpen / mist palette
  nodeNeedsStage: n => Grade.nodeHasMask(n) || Grade.nodeHasSpatial(n) || Grade.nodeHasNR(n) || Grade.nodeHasMB(n),
  /* Motion blur (Motion Effects): the node's input blurred along its motion. ffmpeg makes it (optical-flow in-between frames, averaged over
     the shutter, centred on the frame); the stopped viewer shows a rendered frame (Engine.renderedFrame). */
  newMB: () => ({ amount: 0, mode: 'faster', range: 'medium' }),
  nodeHasMB: n => !!n && !Grade.isGroup(n) && !!n.mblur && n.mblur.amount > 0,
  // the stream is padded a frame before and two after (the shutter reaches past both ends), then cut back to its own length (dur seconds)
  mbFilter(mb, fps, dur) { const K = 8, N = Math.max(1, Math.min(K, Math.round(mb.amount / 100 * K))), off = Math.round((N - 1) / 2);
    return `tpad=start_mode=clone:start=1:stop_mode=clone:stop=2,minterpolate=fps=${fps * K}:mi_mode=mci:mc_mode=${mb.mode === 'better' ? 'aobmc' : 'obmc'}:me_mode=bidir:search_param=${{ small: 16, medium: 32, large: 64 }[mb.range] || 32},tmix=frames=${N},select='gte(n,${K})*eq(mod(n,${K}),${off})',setpts=N/(${fps}*TB),trim=duration=${Number(dur).toFixed(6)}`; },
  /* Noise reduction (Motion Effects): temporal over frames either side (ffmpeg atadenoise), then spatial (ffmpeg nlmeans), on the node's
     input in 8-bit Y'CbCr so luma and chroma have their own thresholds. The viewer runs the same two algorithms in its stage shader. */
  newNR: () => ({ tf: 0, tl: 20, tc: 20, mode: 'faster', radius: 'small', sl: 0, sc: 0, blend: 0 }),
  nodeHasNR: n => !!n && !Grade.isGroup(n) && !!n.nr && ((n.nr.tf >= 2 && (n.nr.tl > 0 || n.nr.tc > 0)) || n.nr.sl > 0 || n.nr.sc > 0),
  nrParams(nr) {
    const k = nr.tf >= 2 ? Math.min(5, Math.round(nr.tf)) : 0, fa = t => t > 0 ? t / 100 * 0.3 : 0, fb = t => Math.min(5, fa(t) * k * 0.5);
    const sv = t => t > 0 ? Math.max(1, t * 0.3) : 0, sY = sv(nr.sl), sC = sv(nr.sc), scale = s => s > 0 ? 1 / (100 * s * s) : 0, maxd = s => s > 0 ? Math.floor(Math.log(255) * 100 * s * s) : 0;
    return { k, fa: [fa(nr.tl), fa(nr.tc)], fb: [fb(nr.tl), fb(nr.tc)], thra: [fa(nr.tl) * 256 - 1, fa(nr.tc) * 256 - 1, fa(nr.tc) * 256 - 1], thrb: [fb(nr.tl) * 256 - 1, fb(nr.tc) * 256 - 1, fb(nr.tc) * 256 - 1],
      spatial: sY > 0 || sC > 0, sY, sC, p: nr.mode === 'better' ? 5 : 3, r: { small: 5, medium: 7, large: 9 }[nr.radius] || 5,
      scale: [scale(sY), scale(sC), scale(sC)], max: [maxd(sY), maxd(sC), maxd(sC)], blend: (nr.blend || 0) / 100 };
  },
  nrFrames: cs => { let k = 0; const walk = ns => ns.forEach(n => { if (!n.enabled) return; if (Grade.isGroup(n)) walk(n.nodes); else if (Grade.nodeHasNR(n)) k = Math.max(k, Grade.nrParams(n.nr).k); }); if (cs && cs.grade) walk(cs.grade.nodes); return k; },
  nodeHasMask: n => !!n && !Grade.isGroup(n) && ((n.qual && n.qual.on) || (n.windows || []).some(w => w.on) || Grade.nodeHasAI(n)),
  /* an AI matte (Magic Mask, Depth Map): one 8-bit picture per source frame, multiplied into the node's window key */
  nodeHasAI: n => !!(n && n.ai && n.ai.on !== false),
  groupHasMask: g => g.nodes.some(x => x.enabled && !Grade.nodeIsNeutral(x) && (Grade.isGroup(x) ? Grade.groupHasMask(x) : Grade.nodeNeedsStage(x))),
  hasMasks(grade) { return !!grade && grade.nodes.some(n => n.enabled && !Grade.nodeIsNeutral(n) && (Grade.isGroup(n) ? Grade.groupHasMask(n) : Grade.nodeNeedsStage(n))); },
  /* The grade as stages, shared by the viewer and the render: runs of unkeyed nodes fuse into one table (with the input
     transform at the front and the output transform at the end); keyed nodes and mixers holding keys stay separate.
     { lut } | { node, lut } (keyed) | { group: 'parallel'|'layer', parts: [...] } */
  stages(s) {
    const live = ns => ns.filter(n => n.enabled && !Grade.nodeIsNeutral(n));
    const keyed = n => Grade.isGroup(n) ? Grade.groupHasMask(n) : Grade.nodeNeedsStage(n);
    const one = n => Grade.spec({ nodes: [n] }, 'work', 'work', s.cm);
    const part = n => Grade.isGroup(n) ? (keyed(n) ? { group: n.kind, parts: live(n.nodes).map(part) } : { lut: one(n) })
      : keyed(n) ? { node: n, lut: one(n) } : { lut: one(n) };
    const out = []; let run = [], first = true;
    const flush = last => { const sp = Grade.spec({ nodes: run }, first ? s.input : 'work', last ? s.output : 'work', s.cm); if (!Grade.specNeutral(sp)) out.push({ lut: sp }); run = []; first = false; };
    for (const n of live(s.grade ? s.grade.nodes : [])) { if (!keyed(n)) { run.push(n); continue; } flush(false); out.push(part(n)); }
    flush(true);
    return out;
  },
  smooth: (a, b, x) => b <= a ? (x >= b ? 1 : 0) : (t => t * t * (3 - 2 * t))(clamp((x - a) / (b - a), 0, 1)),
  qualKey(q, rgb) {
    const [r, g, b] = rgb.map(v => clamp(v, 0, 1)), S = Math.max(r, g, b) - Math.min(r, g, b), L = 0.2126 * r + 0.7152 * g + 0.0722 * b, sm = Grade.smooth;
    const band = (v, [lo, hi, sf]) => sm(lo - sf, lo, v) * (1 - sm(hi, hi + sf, v));
    let k = 1; const mode = q.mode || 'hsl';
    if (mode === 'rgb') { for (const [ch, v] of [['r', r], ['g', g], ['b', b]]) if (q[ch + 'On'] !== false && q[ch]) k *= band(v, q[ch]); }
    else if (mode === 'luma') k = band(L, q.l);
    else if (mode === '3d') { // nearness to picked colours, minus nearness to colours picked out
      const d = p => Math.hypot(r - p[0], g - p[1], b - p[2]), rad = q.rad ?? 0.08, sf = q.soft3 ?? 0.05, P = q.pts || [];
      k = P.length ? Math.max(...P.map(p => 1 - sm(rad, rad + sf, d(p)))) : 0; for (const p of q.neg || []) k *= sm(rad * 0.8, rad * 0.8 + sf, d(p)); }
    else if (q.hOn) { const H = Grade.rgbToHsv([r, g, b])[0], dh = Math.abs((((H - q.h[0]) % 1) + 1.5) % 1 - 0.5); k *= 1 - sm(q.h[1] / 2, q.h[1] / 2 + q.h[2], dh); }
    if (mode === 'hsl' && q.sOn) k *= band(S, q.s);
    if (mode === 'hsl' && q.lOn) k *= band(L, q.l);
    if (q.inv) k = 1 - k;
    const cb = q.cb || 0, cw = q.cw ?? 1; return clamp((k - cb) / Math.max(cw - cb, 1e-3), 0, 1); // clean black / clean white
  },
  bakeKey(q) { // grey table: r = g = b = key
    const k = 'key|' + JSON.stringify(q); if (Grade.bakeCache.has(k)) return Grade.bakeCache.get(k);
    const N = Grade.SIZE, out = new Float32Array(N * N * N * 4); let p = 0;
    for (let bi = 0; bi < N; bi++) for (let gi = 0; gi < N; gi++) for (let ri = 0; ri < N; ri++) { const v = Grade.qualKey(q, [ri / (N - 1), gi / (N - 1), bi / (N - 1)]); out[p++] = v; out[p++] = v; out[p++] = v; out[p++] = 1; }
    if (Grade.bakeCache.size > 64) Grade.bakeCache.delete(Grade.bakeCache.keys().next().value);
    Grade.bakeCache.set(k, out); return out;
  },
  keyCube(q, bias = 0) { const N = Grade.SIZE, d = Grade.bakeKey(q), lines = ['TITLE "ClipWorks key"', `LUT_3D_SIZE ${N}`]; for (let i = 0; i < N * N * N; i++) { const v = (d[i * 4] + bias).toFixed(6); lines.push(`${v} ${v} ${v}`); } return lines.join('\n') + '\n'; },
  /* Tracking: per source frame [dx, dy, scale, rotation°] of the node's windows about the tracked point (ref); ends hold. */
  trackAt(tr, F) { if (!tr || !tr.d || !tr.d.length) return null; return tr.d[clamp(Math.round(F) - tr.start, 0, tr.d.length - 1)]; },
  winAt(w, tr, F) {
    const t = Grade.trackAt(tr, F); if (!t) return w;
    const [dx, dy, s, r] = t, a = r * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), px = w.c[0] - tr.ref[0], py = w.c[1] - tr.ref[1];
    return { ...w, c: [tr.ref[0] + dx + s * (cos * px + sin * py), tr.ref[1] + dy + s * (-sin * px + cos * py)], size: [w.size[0] * s, w.size[1] * s], rot: w.rot + r };
  },
  curvePoly(pts, k = 6) { // closed Catmull-Rom through the curve window's points
    const n = pts.length, out = [];
    for (let i = 0; i < n; i++) { const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
      for (let j = 0; j < k; j++) { const t = j / k, t2 = t * t, t3 = t2 * t; out.push([0, 1].map(d => 0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3))); } }
    return out;
  },
  shapePts: w => w.type === 'curve' ? Grade.curvePoly(w.pts) : w.type === 'polygon' ? w.pts : null,
  /* Uniform arrays for the mask shader: up to 8 windows and 128 shape points (already scaled to window size). */
  packWindows(n, F) {
    const ws = (n.windows || []).filter(w => w.on).slice(0, 8), A = new Float32Array(32), B = new Float32Array(32), C = new Float32Array(16), P = new Float32Array(256); let p = 0;
    ws.forEach((w0, k) => {
      const w = Grade.winAt(w0, n.track, F), pts = (Grade.shapePts(w) || []).slice(0, 128 - p), p0 = p;
      for (const [x, y] of pts) { P[p * 2] = x * w.size[0]; P[p * 2 + 1] = y * w.size[1]; p++; }
      A.set([Grade.WIN_TYPES.indexOf(w.type), w.inv ? 1 : 0, p0, pts.length], k * 4); B.set([w.c[0], w.c[1], w.size[0], w.size[1]], k * 4); C.set([w.rot * Math.PI / 180, w.soft], k * 2);
    });
    return { n: ws.length, A, B, C, P };
  },
  /* The window mask in GLSL; the viewer and the render's mask images both use it, so they agree. */
  MASK_GLSL: `
uniform int nWin; uniform vec4 wA[8]; uniform vec4 wB[8]; uniform vec2 wC[8]; uniform vec2 pts[128]; uniform float aspect;
float sdPoly(vec2 p, int p0, int n) {
  float d = 1e9, s = 1.0;
  for (int i = 0; i < 128; i++) { if (i >= n) break; int j = i == 0 ? n - 1 : i - 1; vec2 vi = pts[p0 + i], vj = pts[p0 + j], e = vj - vi, w = p - vi;
    vec2 b = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0); d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x); if (all(c) || all(not(c))) s = -s; }
  return s * sqrt(d);
}
float winMask(vec2 iuv) {
  if (nWin == 0) return 1.0;
  vec2 w = vec2((iuv.x - 0.5) * aspect, iuv.y - 0.5); float m = 0.0;
  for (int k = 0; k < 8; k++) { if (k >= nWin) break;
    vec4 A = wA[k], B = wB[k]; vec2 C = wC[k]; int t = int(A.x + 0.5); float ca = cos(C.x), sa = sin(C.x); vec2 d0 = w - B.xy;
    vec2 q = vec2(ca * d0.x - sa * d0.y, sa * d0.x + ca * d0.y), h = max(B.zw * 0.5, vec2(1e-4)); float sd;
    if (t == 0) { vec2 e = abs(q) - h; sd = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0); }
    else if (t == 1) sd = (length(q / h) - 1.0) * min(h.x, h.y);
    else if (t == 4) sd = q.y;
    else sd = sdPoly(q, int(A.z + 0.5), int(A.w + 0.5));
    float sf = max(C.y, 1e-4), mk = 1.0 - smoothstep(-0.5 * sf, 0.5 * sf, sd);
    m = max(m, A.y > 0.5 ? 1.0 - mk : mk); }
  return m;
}`,

  /* Photo page sliders map onto one node so photos share the same pipeline and export path. */
  photoDefaults() { return { exposure: 0, contrast: 0, highlights: 0, shadows: 0, saturation: 0, vibrance: 0, temp: 0, tint: 0 }; },
  photoToGrade(p) {
    const n = Grade.newNode(1); n.name = 'Photo';
    n.gain[0] = Math.pow(2, p.exposure) - 1 + p.highlights * 0.004;
    n.lift[0] = p.shadows * 0.0025;
    n.contrast = 1 + p.contrast / 100; n.pivot = 0.45;
    n.sat = 50 * (1 + (p.saturation + p.vibrance * 0.6) / 100);
    n.temp = p.temp; n.tint = p.tint;
    return { nodes: [n] };
  }
};
/* The colour spec for a timeline clip: its grade, its media's input space, the project's output space. */
/* The grades that apply to a clip, in order: its group's pre-clip grade, its own, its group's post-clip grade. */
App.groupOf = c => c && c.groupId ? (App.project.groups || []).find(g => g.id === c.groupId) : null;
App.gradeChain = (c, F) => { const g = App.groupOf(c), parts = [g && g.pre, c && c.grade && F != null ? Grade.at(c.grade, F) : c && c.grade, g && g.post].filter(Boolean); return parts.length > 1 ? { nodes: parts.flatMap(p => p.nodes) } : parts[0] || null; };
App.colorSpec = (c, F) => { const m = c && c.type === 'media' ? App.media(c.mediaId) : null, o = App.project && App.project.outputSpace; return Grade.spec(App.gradeChain(c, F), m && m.inputSpace, Grade.OUTPUTS[o] && Grade.OUTPUTS[o].hdr ? 'rec709' : o); };
/* HDR output: clips stay in Rec.709 and the finished picture is turned into PQ or HLG once, with a finer table for the steep curves. */
App.hdrSpec = () => { const o = App.project && App.project.outputSpace; return Grade.OUTPUTS[o] && Grade.OUTPUTS[o].hdr ? Object.assign(Grade.spec(null, 'rec709', o, 'display'), { size: 65 }) : null; };
/* The timeline grade works on the finished picture (after every clip, before titles burned in at delivery). */
/* ---------------- colour-managed modes ----------------
   The project's colour science: 'display' (display referred: clips become Rec.709 and are graded there; the default), 'wide' (clips go to
   a wide-gamut log working space (Wide Gamut / Intermediate) and are graded there; a filmic tone map, the same one the display-referred camera
   transforms use, makes the output) or 'aces' (ACEScct working space; output through the ACES 1.3 RRT and the Rec.709 or sRGB ODT).
   Display-referred sources (Rec.709, sRGB) come in through the inverse of the output transform, so ungraded they look as before.
   Constants: the published Wide Gamut / Intermediate specification (2020); the ACES 1.3 reference CTL (aces-core v1.3.1). */
Grade.CM = (() => {
  const mul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0))), mv = (M, v) => M.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const inv = m => { const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2], A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
    return [[A, c * h - b * i, b * f - c * e], [B, a * i - c * g, c * d - a * f], [C, b * g - a * h, a * e - b * d]].map(r => r.map(x => x / det)); };
  const xyz = ([x, y]) => [x / y, 1, (1 - x - y) / y];
  const npm = P => { const M = [0, 1, 2].map(r => [0, 1, 2].map(c => xyz(P[c])[r])), S = mv(inv(M), xyz(P[3])); return M.map(r => r.map((v, j) => v * S[j])); }; // RGB -> XYZ
  const BFD = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]]; // Bradford cone response
  const cat = (ws, wd) => { const s = mv(BFD, xyz(ws)), d = mv(BFD, xyz(wd)); return mul(inv(BFD), mul([[d[0] / s[0], 0, 0], [0, d[1] / s[1], 0], [0, 0, d[2] / s[2]]], BFD)); };
  const P709 = [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06], [0.3127, 0.329]], AP0 = [[0.7347, 0.2653], [0, 1], [0.0001, -0.077], [0.32168, 0.33767]],
    AP1 = [[0.713, 0.293], [0.165, 0.83], [0.128, 0.044], [0.32168, 0.33767]], WG = [[0.8, 0.313], [0.1682, 0.9877], [0.079, -0.1155], [0.3127, 0.329]];
  const R709 = npm(P709), RAP0 = npm(AP0), RAP1 = npm(AP1), RWG = npm(WG), D60_D65 = cat(AP1[3], P709[3]);
  const M = { r709_wg: mul(inv(RWG), R709), wg_r709: mul(inv(R709), RWG), r709_ap1: mul(inv(RAP1), mul(cat(P709[3], AP1[3]), R709)), ap1_ap0: mul(inv(RAP0), RAP1), ap0_ap1: mul(inv(RAP1), RAP0) };
  // A grade can push an out-of-gamut colour to working values whose linear value overflows to Infinity, which the output transforms
  // turn into NaN. ACEScct decoding stops at 65504 (half-float max), as the reference ACEScct-to-linear CTL does; Intermediate decoding
  // stops at 1e150, far above any value that reaches the output finite, so every colour that worked before gives the same result.
  const WGI = { enc: l => l <= 0.00262409 ? l * 10.44426855 : (Math.log2(l + 0.0075) + 7) * 0.07329248, dec: v => v <= 0.02740668 ? v / 10.44426855 : Math.min(Math.pow(2, v / 0.07329248 - 7) - 0.0075, 1e150) };
  const CCT = { enc: l => l <= 0.0078125 ? 10.5402377416545 * l + 0.0729055341958355 : (Math.log2(l) + 9.72) / 17.52, dec: v => v > 0.155251141552511 ? Math.min(Math.pow(2, v * 17.52 - 9.72), 65504) : (v - 0.0729055341958355) / 10.5402377416545 };
  // ACES segmented splines (log10 domain, quadratic B-spline segments)
  const BM = [[0.5, -1, 0.5], [-1, 1, 0.5], [0.5, 0, 0]], HALF_MIN = Math.pow(2, -14), HALF_MAX = 65504;
  const quad = (co, j) => [0, 1, 2].map(k => co[j] * BM[0][k] + co[j + 1] * BM[1][k] + co[j + 2] * BM[2][k]);
  const spl = (C, n) => Object.assign(C, { n, lmin: Math.log10(C.min[0]), lmid: Math.log10(C.mid[0]), lmax: Math.log10(C.max[0]) });
  const fwd = (C, x) => { const lx = Math.log10(Math.max(x, HALF_MIN)); let ly;
    if (lx <= C.lmin) ly = lx * C.sLow + (Math.log10(C.min[1]) - C.sLow * C.lmin);
    else if (lx < C.lmid || lx < C.lmax) { const lo = lx < C.lmid, a = lo ? C.lmin : C.lmid, b = lo ? C.lmid : C.lmax, kc = (C.n - 1) * (lx - a) / (b - a), j = Math.floor(kc), t = kc - j, q = quad(lo ? C.low : C.high, j); ly = q[0] * t * t + q[1] * t + q[2]; }
    else ly = lx * C.sHigh + (Math.log10(C.max[1]) - C.sHigh * C.lmax);
    return Math.pow(10, ly); };
  const rev = (C, y) => { const ly = Math.log10(Math.max(y, 1e-10));
    const part = (co, a, b) => { let j = 0; for (let i = 0; i < C.n - 1; i++) if (ly > (co[i] + co[i + 1]) / 2 && ly <= (co[i + 1] + co[i + 2]) / 2) { j = i; break; }
      const [qa, qb, qc] = quad(co, j), c = qc - ly, d = Math.sqrt(qb * qb - 4 * qa * c), t = 2 * c / (-d - qb); return a + (t + j) * (b - a) / (C.n - 1); };
    const lx = ly <= Math.log10(C.min[1]) ? C.lmin : ly <= Math.log10(C.mid[1]) ? part(C.low, C.lmin, C.lmid) : ly < Math.log10(C.max[1]) ? part(C.high, C.lmid, C.lmax) : C.lmax;
    return Math.pow(10, lx); };
  const RRT = spl({ low: [-4, -4, -3.1573765773, -0.4852499958, 1.8477324706, 1.8477324706], high: [-0.7185482425, 2.0810307172, 3.6681241237, 4, 4, 4],
    min: [0.18 * Math.pow(2, -15), 0.0001], mid: [0.18, 4.8], max: [0.18 * Math.pow(2, 18), 10000], sLow: 0, sHigh: 0 }, 4);
  const ODT = spl({ low: [-1.6989700043, -1.6989700043, -1.4779, -1.2291, -0.8648, -0.448, 0.00518, 0.4511080334, 0.9113744414, 0.9113744414],
    high: [0.5154386965, 0.8470437783, 1.1358, 1.3802, 1.5197, 1.5985, 1.6467, 1.6746091357, 1.687873339, 1.687873339],
    min: [fwd(RRT, 0.18 * Math.pow(2, -6.5)), 0.02], mid: [fwd(RRT, 0.18), 4.8], max: [fwd(RRT, 0.18 * Math.pow(2, 6.5)), 48], sLow: 0, sHigh: 0.04 }, 8);
  // RRT sweeteners and the ODT's surround and saturation steps
  const sat = c => (Math.max(Math.max(...c), 1e-10) - Math.max(Math.min(...c), 1e-10)) / Math.max(Math.max(...c), 1e-2);
  const yc = ([r, g, b]) => (b + g + r + 1.75 * Math.sqrt(Math.max(0, b * (b - g) + g * (g - r) + r * (r - b)))) / 3;
  const hue = ([r, g, b]) => { if (r === g && g === b) return NaN; const h = 180 / Math.PI * Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b); return h < 0 ? h + 360 : h; };
  const centred = h => h < -180 ? h + 360 : h > 180 ? h - 360 : h; // centre hue 0 (red)
  const sig = x => { const t = Math.max(1 - Math.abs(x / 2), 0); return (1 + Math.sign(x) * (1 - t * t)) / 2; };
  const glowF = (y, g, m) => y <= 2 / 3 * m ? g : y >= 2 * m ? 0 : g * (m / y - 0.5), glowI = (y, g, m) => y <= (1 + g) * 2 / 3 * m ? -g / (1 + g) : y >= 2 * m ? 0 : g * (m / y - 0.5) / (g / 2 - 1);
  const CB = [[-1 / 6, 3 / 6, -3 / 6, 1 / 6], [3 / 6, -1, 3 / 6, 0], [-3 / 6, 0, 3 / 6, 0], [1 / 6, 4 / 6, 1 / 6, 0]];
  const cubic = (x, w) => { if (!(x > -w / 2 && x < w / 2)) return 0; const kc = (x + w / 2) * 4 / w, j = Math.floor(kc), t = kc - j, m = [t * t * t, t * t, t, 1], col = 3 - j; return (m[0] * CB[0][col] + m[1] * CB[1][col] + m[2] * CB[2][col] + m[3] * CB[3][col]) * 1.5; };
  const Y1 = RAP1[1], satM = s => [0, 1, 2].map(i => [0, 1, 2].map(j => (i === j ? s : 0) + (1 - s) * Y1[j])), RRT_SAT = satM(0.96), ODT_SAT = satM(0.93);
  const surround = (l, g) => { const X = mv(RAP1, l), d = (X[0] + X[1] + X[2]) || 1e-10, x = X[0] / d, y = X[1] / d, Y = Math.pow(Math.max(X[1], 0), g), yy = Math.max(y, 1e-10); return mv(inv(RAP1), [x * Y / yy, Y, (1 - x - y) * Y / yy]); };
  const rrt = aces => { const s = sat(aces), glow = 1 + glowF(yc(aces), 0.05 * sig((s - 0.4) / 0.2), 0.08); let a = aces.map(v => v * glow);
    a[0] += cubic(centred(hue(a)), 135) * s * (0.03 - a[0]) * (1 - 0.82); a = a.map(v => Math.max(v, 0));
    const p = mv(RRT_SAT, mv(M.ap0_ap1, a).map(v => clamp(v, 0, HALF_MAX))); return mv(M.ap1_ap0, p.map(v => fwd(RRT, v))); };
  const rrtInv = oces => { const p = mv(inv(RRT_SAT), mv(M.ap0_ap1, oces).map(v => rev(RRT, v))).map(v => clamp(v, 0, HALF_MAX)); const a = mv(M.ap1_ap0, p).map(v => clamp(v, 0, HALF_MAX));
    const ch = centred(hue(a)), hw = cubic(ch, 135), mn = ch < 0 ? a[1] : a[2], A = hw * (1 - 0.82) - 1, B = a[0] - hw * (0.03 + mn) * (1 - 0.82), C = hw * 0.03 * mn * (1 - 0.82);
    a[0] = (-B - Math.sqrt(B * B - 4 * A * C)) / (2 * A); const s = sat(a), g = 1 + glowI(yc(a), 0.05 * sig((s - 0.4) / 0.2), 0.08); return a.map(v => v * g); };
  const odt = oces => { const cv = mv(M.ap0_ap1, oces).map(v => (fwd(ODT, v) - 0.02) / (48 - 0.02)), l = mv(ODT_SAT, surround(cv, 0.9811)); return mv(inv(R709), mv(D60_D65, mv(RAP1, l))).map(v => clamp(v, 0, 1)); };
  const odtInv = lin => { const l = surround(mv(inv(ODT_SAT), mv(inv(RAP1), mv(inv(D60_D65), mv(R709, lin)))), 1 / 0.9811); return mv(M.ap1_ap0, l.map(v => rev(ODT, v * (48 - 0.02) + 0.02))); };
  // sRGB in the ACES ODTs (moncurve, gamma 2.4, offset 0.055)
  const monR = y => y >= Math.pow(0.055 * 2.4 / (1.4 * 1.055), 2.4) ? 1.055 * Math.pow(y, 1 / 2.4) - 0.055 : y * Math.pow(1.4 / 0.055, 1.4) * Math.pow(1.055 / 2.4, 2.4);
  const monF = x => x >= 0.055 / 1.4 ? Math.pow((x + 0.055) / 1.055, 2.4) : x * (1.4 / 0.055) * Math.pow(0.055 * 2.4 / (1.4 * 1.055), 2.4);
  const srgbDec = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  const tmInv = d => { d = clamp(d, 0, 1); const a = 2.51 - 2.43 * d, b = 0.03 - 0.59 * d, c = -0.14 * d; return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a) / 0.6; }; // Grade.toneMap's inverse
  return {
    MODES: { display: 'Display referred (Rec.709)', wide: 'Managed: Wide Gamut / Intermediate', aces: 'ACEScct (ACES 1.3)' },
    toWorking(cm, space, rgb) {
      const S = Grade.SPACES[space] || {}, d = c => clamp(c, 0, 1);
      if (cm === 'aces' && !S.log) return mv(M.ap0_ap1, rrtInv(odtInv(rgb.map(v => space === 'srgb' ? monF(d(v)) : Math.pow(d(v), 2.4))))).map(CCT.enc);
      const lin = S.log ? mv(S.m, rgb.map(S.log)) : rgb.map(v => tmInv(space === 'srgb' ? srgbDec(d(v)) : Math.pow(d(v), 2.4)));
      return cm === 'aces' ? mv(M.r709_ap1, lin).map(CCT.enc) : mv(M.r709_wg, lin).map(WGI.enc);
    },
    fromWorking(cm, out, v) {
      if (cm === 'aces') return odt(rrt(mv(M.ap1_ap0, v.map(CCT.dec)))).map(x => out === 'srgb' ? monR(x) : Math.pow(x, 1 / (out === 'rec709a' ? 1.961 : 2.4)));
      return Grade.outputTransform(out, mv(M.wg_r709, v.map(WGI.dec)).map(x => Math.pow(Grade.toneMap(Math.max(x, 0)), 1 / 2.4)));
    },
    _t: { WGI, CCT, fwd, rev, RRT, ODT, rrt, rrtInv, odt, odtInv, M } // for checks
  };
})();
App.timelineSpec = (tl = App.tl()) => tl && tl.grade && !Grade.isNeutral(tl.grade) ? Grade.spec(tl.grade) : null;
