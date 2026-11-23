// Video effects for clips (Edit page Effects library, Inspector): one list of definitions, drawn by the viewer's stage shader
// (FX.GLTYPE numbers its point effects) and rendered by the ffmpeg graph below with the same formulas. Sizes are in picture
// heights, so the viewer (source size, capped) and the render (output size) agree.
'use strict';
const FX = window.FX = {
  LIST: {
    gblur: { label: 'Gaussian Blur', params: [['radius', 'Radius', 0, 100, 20, 0.5]] },
    sharpen: { label: 'Sharpen', params: [['radius', 'Radius', 0, 100, 10, 0.5], ['amount', 'Amount', 0, 3, 1, 0.01]] },
    glow: { label: 'Glow', params: [['threshold', 'Threshold', 0, 0.99, 0.7, 0.01], ['radius', 'Radius', 0, 100, 40, 0.5], ['amount', 'Amount', 0, 3, 1, 0.01]] },
    vignette: { label: 'Vignette', params: [['amount', 'Amount', 0, 1, 0.6, 0.01], ['size', 'Size', 0, 1.2, 0.5, 0.01], ['soft', 'Softness', 0.01, 1, 0.5, 0.01]] },
    grain: { label: 'Film Grain', params: [['amount', 'Amount', 0, 0.3, 0.06, 0.005]] },
    mosaic: { label: 'Mosaic', params: [['size', 'Block size', 0.005, 0.2, 0.04, 0.001]] },
    mirror: { label: 'Mirror', params: [['axis', 'Axis (0 vertical, 1 horizontal)', 0, 1, 0, 1]] },
    lens: { label: 'Lens Distortion', params: [['k', 'Distortion', -0.5, 0.5, 0.2, 0.005]] },
    aberration: { label: 'Chromatic Aberration', params: [['amount', 'Amount', 0, 0.03, 0.006, 0.0005]] },
    edges: { label: 'Edge Detect', params: [['amount', 'Amount', 0, 4, 1, 0.05]] },
    emboss: { label: 'Emboss', params: [] },
    invert: { label: 'Invert', params: [] },
    posterize: { label: 'Posterize', params: [['levels', 'Levels', 2, 32, 5, 1]] },
    blanking: { label: 'Blanking Fill', params: [['aspect', 'Aspect ratio', 1, 3, 2.39, 0.01]] },
    dirblur: { label: 'Directional Blur', params: [['length', 'Length', 0, 0.2, 0.03, 0.001], ['angle', 'Angle', -180, 180, 0, 1]] },
    zoomblur: { label: 'Zoom Blur', params: [['amount', 'Amount', 0, 0.5, 0.15, 0.005], ['cx', 'Center X', 0, 1, 0.5, 0.01], ['cy', 'Center Y', 0, 1, 0.5, 0.01]] },
    spinblur: { label: 'Spin Blur', params: [['angle', 'Angle', 0, 30, 5, 0.1], ['cx', 'Center X', 0, 1, 0.5, 0.01], ['cy', 'Center Y', 0, 1, 0.5, 0.01]] },
    tiltshift: { label: 'Tilt-Shift Blur', params: [['radius', 'Radius', 0, 100, 30, 0.5], ['center', 'Focus center', 0, 1, 0.5, 0.01], ['focus', 'Focus width', 0, 0.5, 0.12, 0.005], ['soft', 'Softness', 0.01, 0.5, 0.2, 0.005]] },
    mist: { label: 'Mist', params: [['radius', 'Radius', 0, 100, 40, 0.5], ['amount', 'Amount', 0, 1, 0.35, 0.01]] },
    halation: { label: 'Halation', params: [['threshold', 'Threshold', 0, 0.99, 0.6, 0.01], ['radius', 'Radius', 0, 100, 30, 0.5], ['amount', 'Amount', 0, 2, 0.6, 0.01]] },
    scanlines: { label: 'Scanlines', params: [['amount', 'Amount', 0, 1, 0.4, 0.01], ['size', 'Line spacing', 0.002, 0.05, 0.006, 0.0005]] },
    glitch: { label: 'Digital Glitch', params: [['amount', 'Amount', 0, 1, 0.5, 0.01], ['speed', 'Changes per second', 0, 30, 8, 0.5], ['bands', 'Bands', 4, 60, 20, 1]] },
    kaleido: { label: 'Kaleidoscope', params: [['segments', 'Segments', 2, 16, 6, 1], ['angle', 'Angle', 0, 360, 0, 1]] },
    ripple: { label: 'Ripple', params: [['amp', 'Amplitude', 0, 0.05, 0.01, 0.0005], ['wave', 'Wavelength', 0.01, 0.5, 0.08, 0.005], ['speed', 'Speed', 0, 5, 1, 0.05]] },
    duotone: { label: 'Duotone', params: [['dark', 'Shadow hue', 0, 360, 220, 1], ['light', 'Highlight hue', 0, 360, 40, 1], ['amount', 'Amount', 0, 1, 1, 0.01]] },
    bw: { label: 'Black & White', params: [['amount', 'Amount', 0, 1, 1, 0.01]] },
    sepia: { label: 'Sepia', params: [['amount', 'Amount', 0, 1, 0.8, 0.01]] },
    tint: { label: 'Tint', params: [['hue', 'Hue', 0, 360, 30, 1], ['amount', 'Amount', 0, 1, 0.5, 0.01]] },
    threshold: { label: 'Threshold', params: [['level', 'Level', 0, 1, 0.5, 0.01]] },
    solarize: { label: 'Solarize', params: [['threshold', 'Threshold', 0, 1, 0.5, 0.01]] },
    shake: { label: 'Camera Shake', params: [['amount', 'Amount', 0, 0.1, 0.02, 0.001], ['speed', 'Speed', 0.1, 10, 2, 0.1], ['rotation', 'Rotation', 0, 10, 1, 0.1]] },
    flicker: { label: 'Flicker', params: [['amount', 'Amount', 0, 1, 0.2, 0.01], ['speed', 'Speed', 0.5, 30, 10, 0.5]] },
    chromakey: { label: 'Chroma Key', key: true, params: [['hue', 'Key hue', 0, 360, 120, 1], ['tolerance', 'Tolerance', 0, 1.5, 0.45, 0.01], ['soft', 'Softness', 0, 1, 0.15, 0.01], ['spill', 'Spill removal', 0, 1, 0.6, 0.01]] },
    lumakey: { label: 'Luma Key', key: true, params: [['level', 'Level', 0, 1, 0.2, 0.01], ['soft', 'Softness', 0, 0.5, 0.1, 0.005], ['invert', 'Key out (0 dark, 1 bright)', 0, 1, 0, 1]] },
    stripsplit: { label: 'Strip Split', params: [['split', 'Split (0 vertical, 1 horizontal)', 0, 1, 0, 1], ['width', 'Width', 0.1, 1.5, 0.68, 0.01], ['angle', 'Tilt', 0, 20, 8, 0.1],
      ['zoom', 'Punch-in', 1, 2, 1.45, 0.01], ['delay', 'Opens after s', 0, 3, 0.1, 0.01], ['speed', 'Speed', 0.25, 4, 1, 0.05]] },
    // (ranges: (lens + fringe) z^2 stays within lenscorrection's k1 <= 1; exposure x saturation within colorchannelmixer's 2)
    bodycam: { label: 'Bodycam', params: [['lens', 'Lens', 0, 0.45, 0.3, 0.005], ['fringe', 'Fringe', 0, 0.08, 0.02, 0.001], ['circle', 'Lens circle', 0.6, 1.2, 0.91, 0.005],
      ['soft', 'Circle softness', 0.01, 0.4, 0.1, 0.005], ['corner', 'Corner level', 0, 1, 0.18, 0.01], ['exposure', 'Exposure', 0.5, 1.6, 1.15, 0.01], ['sat', 'Saturation', 0, 1.15, 0.85, 0.01], ['cool', 'Cool', -1, 1, 0.5, 0.01]] },
    // Not in the library: the Exposure Flash transition puts it on the clips either side of its cut (App.renderPlan), as a
    // brightness multiplier (shader type 27, like Flicker). in/out: flash in at the clip's start, flicker out at its end; dur: clip seconds.
    flash: { label: 'Exposure Flash', hidden: true, params: [] }
  },
  CATS: [['Blur', ['gblur', 'dirblur', 'zoomblur', 'spinblur', 'tiltshift']], ['Light', ['glow', 'mist', 'halation']], ['Refine', ['sharpen', 'grain']],
    ['Stylize', ['vignette', 'mosaic', 'edges', 'emboss', 'posterize', 'scanlines', 'glitch', 'aberration', 'blanking']], ['Warp', ['lens', 'mirror', 'kaleido', 'ripple']],
    ['Color', ['invert', 'bw', 'sepia', 'tint', 'duotone', 'threshold', 'solarize']], ['Motion', ['shake', 'flicker']], ['Key', ['chromakey', 'lumakey']], ['Promo', ['stripsplit', 'bodycam']]],
  GLTYPE: { vignette: 1, grain: 2, mosaic: 3, mirror: 4, lens: 5, aberration: 6, edges: 7, emboss: 8, invert: 9, posterize: 10, blanking: 11,
    dirblur: 13, zoomblur: 14, spinblur: 15, scanlines: 16, glitch: 17, kaleido: 18, ripple: 19, duotone: 20, bw: 21, sepia: 22, tint: 23, threshold: 24, solarize: 25, shake: 26, flicker: 27,
    flash: 27, stripsplit: 32, bodycam: 33 },
  // (shader types 28-30 are the key mattes and spill removal, 31 the halation threshold, 12 the glow threshold)
  /* Strip Split, measured frame by frame from a promo's opening: after `delay` a dark hairline opens the picture; the halves are
     pushed apart at right angles to it by half its width while a black-and-white, punched-in copy fills the gap. Width and tilt
     follow 1 - exp(-(u / 0.275 s)^1.5) (28% at 8 frames, 63% at 16, 91% at 32); after 1 s they creep 1.3 deg on and 9% narrower
     over 0.45 s; opacity goes 30% -> 100% over 0.3 s. Width is a share of the centre 9:16 column, so a 16:9 master keeps the
     strip inside the part a vertical crop shows. stripAt: the time-dependent numbers; FX.stripGeom: the per-frame-size ones. */
  STRIP: { tau: 0.275, drift: 1.0, driftLen: 0.45, driftDeg: 1.3, narrow: 0.09, opa: 0.3, opaLen: 0.3, contrast: 1.35, bright: -0.05, edge: 0.55, edgePx: 3 },
  stripAt(p, t) {
    const S = FX.STRIP, sp = Math.max(0.01, p.speed), u = (t - p.delay) * sp, on = u > 0 ? 1 : 0;
    const E = on ? 1 - Math.exp(-Math.pow(u / S.tau, 1.5)) : 0, DR = Math.min(1, Math.max(0, (u - S.drift) / S.driftLen));
    return { A: (p.split >= 0.5 ? Math.PI / 2 : 0) + (p.angle * E + S.driftDeg * DR) * Math.PI / 180, tilt: (p.angle * E + S.driftDeg * DR) * Math.PI / 180,
      k: E * (1 - S.narrow * DR), op: on ? Math.min(1, S.opa + (1 - S.opa) * u / S.opaLen) : 0, z: 1 + (p.zoom - 1) * E, on };
  },
  /* In picture heights for a frame of aspect asp: half the strip width at full open, the pivot, and the dark edge's half width. */
  stripGeom: (p, asp) => { const col = Math.min(asp, 9 / 16); return { hw: p.width * col / 2, px: p.split >= 0.5 ? 0 : -0.02 * col, edge: FX.STRIP.edgePx / 1080 * Math.min(asp, 1) }; },
  /* Exposure Flash, measured from the same promo (frame luma at 60 fps): 8 frames of uneven flicker before the cut, then one dim
     frame, a five-frame overexposed flash and a short decay. Indexed in 1/60 s steps, so other frame rates sample the same curve. */
  FLASH: { pre: [1.5, 1.55, 1.2, 1.7, 2.05, 1.7, 2.0, 1.9], post: [0.9, 2.05, 3.3, 3.7, 3.75, 3.6, 2.95, 1.4] },
  /* The viewer's Exposure Flash for a plan item at timeline frame f: [] or one effect with its gain for that frame. */
  flashAt(it, f, fps) {
    if (!it || f == null || !(it.flashIn || it.flashOut)) return [];
    const c = it.clip, g = FX.flashGain({ in: it.flashIn, out: it.flashOut, dur: c.dur / fps }, (f - c.start) / fps);
    return g === 1 ? [] : [{ type: 'flash', on: true, p: { g } }];
  },
  flashGain(p, t) {
    const F = FX.FLASH; let g = 1;
    if (p.in) { const k = Math.floor(t * 60 + 1e-6); if (k >= 0 && k < F.post.length) g = F.post[k]; }
    if (p.out) { const m = Math.ceil((p.dur - t) * 60 - 1e-6); if (m >= 1 && m <= F.pre.length) g = g < 1 ? g : Math.max(g, F.pre[F.pre.length - m]); }
    return g;
  },
  /* Bodycam, measured on the game Bodycam (300 frames averaged): a round lens image whose level halves at 0.91 of the
     half-diagonal over a 0.1 rim, corners ~18% of the centre, a 14% inner falloff, strong barrel distortion with a colour fringe
     at the rim, pushed exposure, a little desaturated and cool. The lens maths is Lens Distortion's (= ffmpeg's lenscorrection)
     per channel; the colour is one 3x3 matrix, shared by the viewer and the render. */
  bodycamMatrix(p) {
    const w = [0.2126, 0.7152, 0.0722], tint = [1 - 0.05 * p.cool, 1, 1 + 0.06 * p.cool];
    return [0, 1, 2].map(r => [0, 1, 2].map(c => p.exposure * tint[r] * ((r === c ? p.sat : 0) + (1 - p.sat) * w[c])));
  },
  HALO: [1, 0.32, 0.12], // halation's warm tint
  hsl: (h, s, l) => { const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return [0, 8, 4].map(n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))); },
  luma: c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2],
  keyChroma: hue => { const c = FX.hsl(hue, 1, 0.5), y = FX.luma(c); return [(c[2] - y) / 1.8556, (c[0] - y) / 1.5748]; }, // a key colour's (Cb, Cr), Rec.709
  /* Time-based effects: sums of sines (amplitude, cycles per second per unit of speed, phase) of the clip's own time. The viewer
     evaluates them here in double precision and passes the results; renders use the same terms as ffmpeg expressions of time. */
  SHAKE: { x: [[0.6, 0.83, 1.1], [0.4, 2.07, 4.2]], y: [[0.6, 0.71, 2.9], [0.4, 1.91, 0.6]], r: [[0.7, 0.61, 2.5], [0.3, 1.73, 0.4]] },
  FLICK: [[0.5, 1, 0], [0.3, 1.73, 1.3], [0.2, 3.11, 2.1]],
  w: (f, s) => +(2 * Math.PI * f * s).toFixed(9),
  sines: (terms, s, t) => terms.reduce((a, [amp, f, ph]) => a + amp * Math.sin(FX.w(f, s) * t + ph), 0),
  sinesX: (terms, s, tv) => terms.map(([amp, f, ph]) => `${amp}*sin(${FX.w(f, s)}*${tv}+${ph})`).join('+'),
  shakeZoom: p => 1 + 2.2 * p.amount + 1.2 * Math.sin(p.rotation * Math.PI / 180), // enough to keep the moving picture over the frame's edges
  glitchStep: (p, t) => p.speed > 0 ? Math.floor(t * p.speed + 1e-6) : 0,
  /* The stage shader's numbers for an effect at clip time t (seconds): p and q (two vec4s), and for keys the matte (and spill) types. */
  uni(e, t) {
    const p = e.p, R = Math.PI / 180, T = 2 * Math.PI, one = { grain: 'amount', mosaic: 'size', mirror: 'axis', lens: 'k', aberration: 'amount', edges: 'amount', posterize: 'levels', blanking: 'aspect', bw: 'amount', sepia: 'amount', threshold: 'level', solarize: 'threshold' };
    if (one[e.type]) return { p: [p[one[e.type]], 0, 0, 0] };
    switch (e.type) {
      case 'vignette': return { p: [p.amount, p.size, p.soft, 0] };
      case 'dirblur': return { p: [p.length, p.angle * R, 0, 0] };
      case 'zoomblur': return { p: [p.amount, p.cx, p.cy, 0] };
      case 'spinblur': return { p: [p.angle * R, p.cx, p.cy, 0] };
      case 'scanlines': return { p: [p.amount, p.size, 0, 0] };
      case 'glitch': { const k = FX.glitchStep(p, t); return { p: [p.amount, p.bands, 0, 0], q: [k * 2.3 % T, k * 1.37 % T, k * 0.7 % T, 0] }; }
      case 'kaleido': return { p: [p.segments, p.angle * R, 0, 0] };
      case 'ripple': return { p: [p.amp, p.wave, p.speed * t % 1, 0] };
      case 'duotone': return { p: [...FX.hsl(p.light, 0.8, 0.75), p.amount], q: [...FX.hsl(p.dark, 0.8, 0.22), 0] };
      case 'tint': { const c = FX.hsl(p.hue, 1, 0.5), l = Math.max(FX.luma(c), 1e-3); return { p: [c[0] / l, c[1] / l, c[2] / l, p.amount] }; }
      case 'shake': return { p: [p.amount * FX.sines(FX.SHAKE.x, p.speed, t), p.amount * FX.sines(FX.SHAKE.y, p.speed, t), p.rotation * R * FX.sines(FX.SHAKE.r, p.speed, t), FX.shakeZoom(p)] };
      case 'flicker': return { p: [1 + p.amount * FX.sines(FX.FLICK, p.speed, t), 0, 0, 0] };
      case 'flash': return { p: [p.g != null ? p.g : FX.flashGain(p, t), 0, 0, 0] }; // the viewer passes g (from timeline frames), renders in/out/dur
      case 'stripsplit': { const s = FX.stripAt(p, t); return { p: [s.A, s.k, s.op, s.z], q: [p.width, p.split >= 0.5 ? 1 : 0, s.tilt, s.on] }; }
      case 'bodycam': return { p: [p.lens, p.fringe, p.circle, p.soft], q: [p.corner, p.exposure, p.sat, p.cool] };
      case 'chromakey': { const k = FX.keyChroma(p.hue); return { matte: 28, fx: p.spill > 0 ? 29 : 0, p: [k[0], k[1], p.tolerance, p.soft], q: [p.spill, 0, 0, 0] }; }
      case 'lumakey': return { matte: 30, p: [p.level, p.soft, p.invert, 0] };
    }
    return { p: [0, 0, 0, 0] };
  },
  sigma: (radius, h) => radius / 100 * 0.02 * h, // blur radius 0..100 -> Gaussian sigma in pixels (100 = 2% of the picture height)
  /* A Gaussian blur as ffmpeg filters, matching the viewer's kernel: exact separable taps while they fit convolution's 49,
     beyond that gblur's recursive filter (close to exact at large sigma with 3 steps; poor at small sigma, hence the taps). */
  blurF(s) {
    s = Math.max(0.5, s); const r = Math.ceil(3 * s); if (r > 24) return `gblur=sigma=${s.toFixed(6)}:steps=3`;
    const k = []; for (let i = -r; i <= r; i++) k.push(Math.round(1000 * Math.exp(-i * i / (2 * s * s))));
    const m = k.join(' '), d = (1 / k.reduce((a, b) => a + b, 0)).toFixed(10);
    const pass = mode => `convolution=0m='${m}':1m='${m}':2m='${m}':0rdiv=${d}:1rdiv=${d}:2rdiv=${d}:0mode=${mode}:1mode=${mode}:2mode=${mode}`;
    return `${pass('row')},${pass('column')}`;
  },
  /* A blurred copy B combined back over the picture A, as native filters (a per-pixel blend formula renders at about 15 fps at 1080p):
     sharpen A + k (A - B), glow A + k B, mist A + k (screen(A, B) - A), each clipped to 0..255. Graph lines; out is the output label. */
  combine(kind, A, B, k, out) {
    const D = x => Number(x).toFixed(6);
    if (kind === 'mist') return [`[${A}]split=2[${out}_a][${out}_b]`, `[${out}_b][${B}]blend=all_mode=screen[${out}_s]`, `[${out}_a][${out}_s]mix=inputs=2:weights=${D(1 - k)}|${D(k)}:scale=1[${out}]`];
    return [`[${A}][${B}]mix=inputs=2:weights=${kind === 'sharpen' ? `${D(1 + k)}|${D(-k)}` : `1|${D(k)}`}:scale=1[${out}]`];
  },
  newFx(type) { return { id: uid('fx_'), type, on: true, p: Object.fromEntries(FX.LIST[type].params.map(([k, , , , def]) => [k, def])) }; },
  active: (c, noKeys) => ((c && c.fx) || []).filter(e => e.on !== false && FX.LIST[e.type] && !(noKeys && FX.LIST[e.type].key)), // keys need a clip with something under it
  /* The effects on label inL (gbrp, w x h) as ffmpeg filters; returns the output label (gbrap when a key made a matte).
     t0: the clip's own time at the label's first frame, for the time-based effects; rate: { fps, frames } of the label's stream
     (frames from its first, at constant rate), for the effects that set a value per frame.
     Every effect is native filters on the full frame: a per-pixel expression (geq) on every frame renders at well under 1 fps at
     1080p. geq only makes stills once (masks, sampling maps) or tiny frames. Sampling keeps the old geq maths: bilinear with the
     coordinates clamped to the frame (perspective does both), or the nearest pixel where the old mapping was (remap). */
  graph(graph, inL, list, w, h, tag, t0 = 0, rate = {}) {
    const D = x => Number(x).toFixed(6); let cur = inL, n = 0; const L = () => `${tag}_${n++}`;
    const N = x => `(${D(x)})`, R8 = x => `clip((${x})+0.5,0,255)`; // geq, lut and blend truncate, so +0.5 rounds as the viewer does
    const mattes = [], ii = Array.from({ length: 24 }, (_, i) => i / 23);
    const fps = rate.fps || 60, nf = Math.max(1, rate.frames || 0), ct = `(t+${D(t0)})`; // ct: the clip's time in filters whose time variable is t
    const lbl = k => Array.from({ length: k }, L), pins = a => a.map(x => `[${x}]`).join('');
    // a still made once (mask or sampling map), held for the whole clip by the filter that takes it (repeatlast / remap)
    const still = (fmt, ex) => `color=black:s=${w}x${h}:r=1:d=1,format=${fmt},geq=lum='${ex}'`;
    // an affine map f(x, y) -> source position (pixel index coordinates) as perspective: bilinear, clamped at the edges like geq
    const warp = f => { const c = [f(0, 0), f(w, 0), f(0, h), f(w, h)].map(([x, y]) => [D(x), D(y)]);
      return `perspective=x0=${c[0][0]}:y0=${c[0][1]}:x1=${c[1][0]}:y1=${c[1][1]}:x2=${c[2][0]}:y2=${c[2][1]}:x3=${c[3][0]}:y3=${c[3][1]}:interpolation=linear:sense=source`; };
    const avgOf = (src, maps, out) => { const a = lbl(maps.length), b = lbl(maps.length); // the mean of affine copies (the old 24-sample blurs)
      graph.push(`[${src}]split=${maps.length}${pins(a)}`, ...maps.map((f, i) => `[${a[i]}]${warp(f)}[${b[i]}]`), `${pins(b)}mix=inputs=${maps.length}[${out}]`); };
    // sampling through two still maps (gray16) of source positions: remap takes the nearest pixel, so for a smooth warp it reads a 2x
    // bilinear upscale (source position s is upscale pixel 2s + 0.5: within a quarter pixel of the old bilinear sample). fx, fy: the
    // source position (clamped to the frame here, as the old sampling did); outside: a condition that makes the pixel black instead
    const remapS = (src, fx, fy, out, outside) => { const [xm, ym, up] = lbl(3), m2 = (v, n) => `${outside ? `if(${outside},65535,` : ''}floor(2*clip(${v},0,${n}-1)+1)${outside ? ')' : ''}`;
      graph.push(`${still('gray16le', m2(fx, 'W'))}[${xm}]`, `${still('gray16le', m2(fy, 'H'))}[${ym}]`, `[${src}]scale=${2 * w}:${2 * h}:flags=bilinear[${up}]`, `[${up}][${xm}][${ym}]remap[${out}]`); };
    // luma (Rec.709) in all three channels at 16 bits, so thresholds and big gains see it unrounded; lutrgb's val is then 257 x the 8-bit luma.
    // Bit depths change through zscale: it is exact (x 257, rounded back), where the default conversion maps 255 to 65267 and 1 to 240
    const luma16 = `zscale=dither=none,format=gbrp16le,colorchannelmixer=${['r', 'g', 'b'].map(c => `${c}r=0.2126:${c}g=0.7152:${c}b=0.0722`).join(':')}`;
    const mixBack = (src, chain, a, out) => { if (a >= 1) return graph.push(`[${src}]${chain}[${out}]`); const [x, y, z] = lbl(3); // the effect at amount a over the picture
      graph.push(`[${src}]split=2[${x}][${y}]`, `[${y}]${chain}[${z}]`, `[${z}][${x}]blend=all_mode=normal:all_opacity=${D(Math.max(0, a))}[${out}]`); };
    const lut16 = f => `lutrgb=r='${f(0)}':g='${f(1)}':b='${f(2)}',zscale=dither=none,format=gbrp`; // f(channel: 0 r, 1 g, 2 b), back to 8 bits
    // per-frame commands for sendcmd: one interval per frame of the stream (times are the stream's own), cmd(clip time) -> commands
    const perFrame = cmd => Array.from({ length: nf }, (_, k) => `${k ? D((k - 0.5) / fps) : '0'} ${cmd(t0 + k / fps)}`).join(';');
    for (const e of list) {
      const p = e.p, o = L();
      if (e.type === 'gblur') { const s = FX.sigma(p.radius, h); graph.push(s > 0.3 ? `[${cur}]${FX.blurF(s)}[${o}]` : `[${cur}]null[${o}]`); }
      else if (e.type === 'sharpen' || e.type === 'glow') {
        const a = L(), b = L(), bl = L(), s = Math.max(0.3, FX.sigma(p.radius, h)); graph.push(`[${cur}]split=2[${a}][${b}]`); let src = b;
        if (e.type === 'glow') { src = L(); const t = `clip((val/255-${D(p.threshold)})/${D(Math.max(1e-3, 1 - p.threshold))},0,1)*255`; graph.push(`[${b}]lutrgb=r='${t}':g='${t}':b='${t}'[${src}]`); }
        graph.push(`[${src}]${FX.blurF(s)}[${bl}]`, ...FX.combine(e.type, a, bl, p.amount, o));
      }
      else if (e.type === 'vignette') { const k = `(st(0,hypot((X/W-0.5)*W/H,Y/H-0.5)/hypot(W/H*0.5,0.5));st(1,clip((ld(0)-${D(p.size)})/${D(Math.max(1e-3, p.soft))},0,1));1-${D(p.amount)}*ld(1)*ld(1)*(3-2*ld(1)))`, mk = L();
        graph.push(`${still('gray', R8(`255*${k}`))},format=gbrp[${mk}]`, `[${cur}][${mk}]blend=all_mode=multiply:repeatlast=1[${o}]`); } // the falloff, made once
      else if (e.type === 'grain') graph.push(`[${cur}]noise=alls=${Math.round(p.amount * 255)}:allf=t+u[${o}]`);
      else if (e.type === 'mosaic') { const B = Math.max(1, Math.round(p.size * h)), hb = Math.floor(B / 2); const [xm, ym] = lbl(2); // each block's centre pixel: whole pixels, so remap reads the picture itself
        graph.push(`${still('gray16le', `min(floor(X/${B})*${B}+${hb},W-1)`)}[${xm}]`, `${still('gray16le', `min(floor(Y/${B})*${B}+${hb},H-1)`)}[${ym}]`, `[${cur}][${xm}][${ym}]remap[${o}]`); }
      else if (e.type === 'mirror') { const a = L(), b = L(), l = L(), r = L();
        graph.push(`[${cur}]split=2[${a}][${b}]`, p.axis < 0.5 ? `[${a}]crop=${w / 2}:${h}:0:0[${l}]` : `[${a}]crop=${w}:${h / 2}:0:0[${l}]`, p.axis < 0.5 ? `[${b}]crop=${w / 2}:${h}:0:0,hflip[${r}]` : `[${b}]crop=${w}:${h / 2}:0:0,vflip[${r}]`, `[${l}][${r}]${p.axis < 0.5 ? 'hstack' : 'vstack'}[${o}]`); }
      else if (e.type === 'lens') { // centre + d (1 + k r^2 / half-diagonal^2), black outside (lenscorrection has the maths, but its bilinear
        // sampling sits 31.6 dB from the old render's, further than its nearest at 33.5; the 2x remap is 40+)
        const f = `(1+${D(p.k)}*((X-W/2)*(X-W/2)+(Y-H/2)*(Y-H/2))/((W/2)*(W/2)+(H/2)*(H/2)))`, sx = `(W/2+(X-W/2)*${f})`, sy = `(H/2+(Y-H/2)*${f})`;
        remapS(cur, sx, sy, o, `1-between(${sx},0,W-1)*between(${sy},0,H-1)`); }
      else if (e.type === 'aberration') { // red sampled at centre + d (1 + amount), blue at centre + d (1 - amount): each plane scaled about the centre
        const [r, g, b, r2, b2] = lbl(5), sc = s => (x, y) => [w / 2 + (x - w / 2) * s, h / 2 + (y - h / 2) * s];
        graph.push(`[${cur}]extractplanes=r+g+b[${r}][${g}][${b}]`, `[${r}]${warp(sc(1 + p.amount))}[${r2}]`, `[${b}]${warp(sc(1 - p.amount))}[${b2}]`,
          `[${g}][${b2}][${r2}]mergeplanes=map0s=0:map0p=0:map1s=1:map1p=0:map2s=2:map2p=0:format=gbrp[${o}]`); } // gbrp planes are G, B, R
      else if (e.type === 'edges') graph.push(`[${cur}]sobel=planes=7:scale=${D(p.amount)}[${o}]`);
      else if (e.type === 'emboss') { const m = '-2 -1 0 -1 1 1 0 1 2'; graph.push(`[${cur}]convolution=0m='${m}':1m='${m}':2m='${m}':0rdiv=1:1rdiv=1:2rdiv=1[${o}]`); }
      else if (e.type === 'invert') graph.push(`[${cur}]negate[${o}]`);
      else if (e.type === 'posterize') { const t = `min(floor(val/255*${p.levels}),${p.levels - 1})*255/${p.levels - 1}`; graph.push(`[${cur}]lutrgb=r='${t}':g='${t}':b='${t}'[${o}]`); }
      // the three motion blurs: the mean of 24 samples along a line, a zoom or an arc, as 24 affine copies
      else if (e.type === 'dirblur') { const a = e.p.angle * Math.PI / 180, ln = p.length * h; avgOf(cur, ii.map(u => (x, y) => [x + ln * Math.cos(a) * (u - 0.5), y + ln * Math.sin(a) * (u - 0.5)]), o); }
      else if (e.type === 'zoomblur') { const cx = p.cx * w, cy = p.cy * h; avgOf(cur, ii.map(u => { const s = 1 - p.amount * u; return (x, y) => [cx + (x + 0.5 - cx) * s - 0.5, cy + (y + 0.5 - cy) * s - 0.5]; }), o); }
      else if (e.type === 'spinblur') { const cx = p.cx * w, cy = p.cy * h;
        avgOf(cur, ii.map(u => { const t = p.angle * Math.PI / 180 * (u - 0.5), cs = Math.cos(t), sn = Math.sin(t); return (x, y) => { const px = x + 0.5 - cx, py = y + 0.5 - cy; return [cx + px * cs - py * sn - 0.5, cy + px * sn + py * cs - 0.5]; }; }), o); }
      else if (e.type === 'mist') { const a = L(), b = L(), bl = L(), s = Math.max(0.3, FX.sigma(p.radius, h)); // a blurred copy screened back by amount
        graph.push(`[${cur}]split=2[${a}][${b}]`, `[${b}]${FX.blurF(s)}[${bl}]`, ...FX.combine('mist', a, bl, p.amount, o)); }
      else if (e.type === 'tiltshift') { // a blurred copy mixed back by distance from the focus band: maskedmerge with the band's mask, made once
        const [a, b, bl, mk] = lbl(4), s = Math.max(0.3, FX.sigma(p.radius, h)), m = `(st(0,clip((abs((Y+0.5)/H-${D(p.center)})-${D(p.focus)})/${D(Math.max(1e-3, p.soft))},0,1));ld(0)*ld(0)*(3-2*ld(0)))`;
        graph.push(`[${cur}]split=2[${a}][${b}]`, `[${b}]${FX.blurF(s)}[${bl}]`, `${still('gray', R8(`255*${m}`))},format=gbrp[${mk}]`, `[${a}][${bl}][${mk}]maskedmerge[${o}]`); }
      else if (e.type === 'halation') { // highlights (by luma) blurred, added back in a warm tint: the mask is grey, so one plane is blurred, then
        // tinted per channel and added (all native; the add clips at white as the old expression did)
        const [a, b, bl] = lbl(3), s = Math.max(0.3, FX.sigma(p.radius, h)), H3 = FX.HALO, k = H3.map(v => D(p.amount * v));
        graph.push(`[${cur}]split=2[${a}][${b}]`, `[${b}]${luma16},${lut16(() => `65535*clip((val/65535-${D(p.threshold)})/${D(Math.max(1e-3, 1 - p.threshold))},0,1)`)},extractplanes=g,${FX.blurF(s)},split=3[${bl}_0][${bl}_1][${bl}_2]`,
          `[${bl}_0][${bl}_1][${bl}_2]mergeplanes=map0s=0:map0p=0:map1s=1:map1p=0:map2s=2:map2p=0:format=gbrp,colorchannelmixer=rr=${k[0]}:gg=${k[1]}:bb=${k[2]}[${bl}]`,
          `[${a}][${bl}]blend=all_mode=addition[${o}]`); }
      else if (e.type === 'scanlines') { const mk = L(); // the line pattern, made once
        graph.push(`${still('gray', R8(`255*(1-${D(p.amount)}*(0.5-0.5*cos(2*PI*(Y+0.5)/${D(Math.max(p.size * h, 1))})))`))},format=gbrp[${mk}]`, `[${cur}][${mk}]blend=all_mode=multiply:repeatlast=1[${o}]`); }
      else if (e.type === 'glitch') { // each row band (rows with the same floor((y+0.5)/h*bands)) cut out with its own shift for this step: a crop
        // whose x is an expression of time, on a frame padded with its edge pixels (the old sampling clamped there), per plane (red and blue split)
        const k = p.speed > 0 ? `floor(${ct}*${D(p.speed)}+0.000001)` : '0', P = Math.ceil(p.amount * 0.09 * w) + 2, rows = [];
        for (let y = 0; y < h; y++) { const b = Math.floor((y + 0.5) / h * p.bands); if (rows.length && rows[rows.length - 1].b === b) rows[rows.length - 1].n++; else rows.push({ b, y, n: 1 }); }
        const [pr, pg, pb] = lbl(3);
        graph.push(`[${cur}]pad=${w + 2 * P}:${h}:${P}:0,fillborders=left=${P}:right=${P}:mode=smear,extractplanes=r+g+b[${pr}][${pg}][${pb}]`);
        const plane = (src, side) => { const a = lbl(rows.length), b = lbl(rows.length), out = L(); graph.push(`[${src}]split=${rows.length}${pins(a)}`);
          rows.forEach((r, i) => { const on = `gte(abs(sin(${r.b}*1.7+${k}*2.3)*sin(${r.b}*0.83-${k}*1.37+0.5)),${D(1 - p.amount)})`;
            graph.push(`[${a[i]}]crop=${w}:${r.n}:'${P}+floor(${on}*(sin(${r.b}*3.1+${k}*0.7)*${D(p.amount * 0.08 * w)}+${side}*${D(p.amount * 0.01 * w)})+0.5)':${r.y}[${b[i]}]`); });
          graph.push(`${pins(b)}vstack=inputs=${rows.length}[${out}]`); return out; };
        const R = plane(pr, 1), G = plane(pg, 0), B = plane(pb, -1);
        graph.push(`[${G}][${B}][${R}]mergeplanes=map0s=0:map0p=0:map1s=1:map1p=0:map2s=2:map2p=0:format=gbrp[${o}]`); }
      else if (e.type === 'kaleido') { const seg = 2 * Math.PI / Math.max(1, p.segments), A = p.angle * Math.PI / 180, px = '(X+0.5-W/2)', py = '(Y+0.5-H/2)';
        const th = `(st(0,mod(atan2(${py},${px})-${N(A)},${D(seg)}));if(gt(ld(0),${D(seg / 2)}),${D(seg)}-ld(0),ld(0))+${N(A)})`; // a fixed mapping: two maps made once
        remapS(cur, `W/2+hypot(${px},${py})*cos(${th})-0.5`, `H/2+hypot(${px},${py})*sin(${th})-0.5`, o); }
      else if (e.type === 'ripple') { // samples at p + A p/r sin(2 pi (r/wave - speed t)) = p + cos(b) S - sin(b) C, b = 2 pi speed t, with S and C fixed maps (sin and
        // cos of 2 pi r/wave): per axis the maps are made once and mixed per frame (weights set per frame), then remap reads the picture padded
        // with its edges and upscaled 2x (as remapS); the maps hold F x the upscale position, F as large as 16 bits allow
        const A = p.amp * h, lam = Math.max(p.wave * h, 1), m = Math.ceil(A) + 2, px = '(X+0.5-W/2)', py = '(Y+0.5-H/2)', r = `hypot(${px},${py})`, rq = `max(${r},0.000001)`;
        const [pd, mx, my] = lbl(3), id = L(), F = Math.min(16, Math.floor(60000 / (2 * (Math.max(w, h) + 2 * m) + 2)));
        graph.push(`[${cur}]pad=${w + 2 * m}:${h + 2 * m}:${m}:${m},fillborders=left=${m}:right=${m}:top=${m}:bottom=${m}:mode=smear,scale=${2 * (w + 2 * m)}:${2 * (h + 2 * m)}:flags=bilinear[${pd}]`);
        const axis = (pv, base, out, nm) => { const [b0, b1, s, c, k] = lbl(5);
          const wts = tt => { const bb = 2 * Math.PI * p.speed * tt; return `mix@${id}${nm} weights ${D(1)}|${D(Math.cos(bb))}|${D(-Math.sin(bb))}|${D(Math.sin(bb) - Math.cos(bb))}`; };
          graph.push(`${still('gray16le', `${F}*(2*(${base}+${m})+1)`)}[${b0}]`, `[${b0}]loop=loop=${nf - 1}:size=1:start=0,settb=AVTB,setpts=N/${fps}/TB,sendcmd=c='${perFrame(wts)}'[${b1}]`,
            `${still('gray16le', `32768+${2 * F}*${D(A)}*${pv}/${rq}*sin(2*PI*${r}/${D(lam)})+0.5`)}[${s}]`, `${still('gray16le', `32768+${2 * F}*${D(A)}*${pv}/${rq}*cos(2*PI*${r}/${D(lam)})+0.5`)}[${c}]`,
            `${still('gray16le', '32768')}[${k}]`, `[${b1}][${s}][${c}][${k}]mix@${id}${nm}=inputs=4:weights=1|1|0|-1:scale=${D(1 / F)}:duration=first[${out}]`); };
        axis(px, 'X', mx, 'x'); axis(py, 'Y', my, 'y'); graph.push(`[${pd}][${mx}][${my}]remap[${o}]`); }
      // colour: matrices and tables; anything of luma goes through 16 bits, then mixed back over the picture by amount
      else if (e.type === 'duotone') { const hi = FX.hsl(p.light, 0.8, 0.75), lo = FX.hsl(p.dark, 0.8, 0.22);
        mixBack(cur, `${luma16},${lut16(i => `${D(65535 * lo[i])}+${N(hi[i] - lo[i])}*val`)}`, p.amount, o); }
      else if (e.type === 'bw') { const M = [0, 1, 2].map(r => [0.2126, 0.7152, 0.0722].map((k, c) => (r === c ? 1 - p.amount : 0) + p.amount * k));
        graph.push(`[${cur}]colorchannelmixer=${['r', 'g', 'b'].map((r, i) => ['r', 'g', 'b'].map((c, j) => `${r}${c}=${D(M[i][j])}`).join(':')).join(':')}[${o}]`); }
      else if (e.type === 'sepia') { const M = [[0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131]]; // the matrix clips at white, as min(255, ...) did
        mixBack(cur, `colorchannelmixer=${['r', 'g', 'b'].map((r, i) => ['r', 'g', 'b'].map((c, j) => `${r}${c}=${M[i][j]}`).join(':')).join(':')}`, p.amount, o); }
      else if (e.type === 'tint') { const u = FX.uni(e, 0).p; mixBack(cur, `${luma16},${lut16(i => `min(65535,val*${D(u[i])})`)}`, p.amount, o); }
      else if (e.type === 'threshold') graph.push(`[${cur}]${luma16},${lut16(() => `65535*gte(val/65535,${D(p.level)})`)}[${o}]`);
      else if (e.type === 'solarize') { const t = `if(gte(val/255,${D(p.threshold)}),255-val,val)`; graph.push(`[${cur}]lutrgb=r='${t}':g='${t}':b='${t}'[${o}]`); }
      else if (e.type === 'shake') { // zoom, rotation and drift as one affine map per frame (perspective evaluated per frame; its in counts frames from 1)
        const z = FX.shakeZoom(p), tv = `((in-1)/${D(fps)}+${D(t0)})`, rot = `(${D(p.rotation * Math.PI / 180)}*(${FX.sinesX(FX.SHAKE.r, p.speed, tv)}))`;
        const dx = `(${D(p.amount * h)}*(${FX.sinesX(FX.SHAKE.x, p.speed, tv)}))`, dy = `(${D(p.amount * h)}*(${FX.sinesX(FX.SHAKE.y, p.speed, tv)}))`;
        const at = (x, y) => { const ux = D((x + 0.5 - w / 2) / z), uy = D((y + 0.5 - h / 2) / z); return [`${D(w / 2 - 0.5)}+${ux}*cos(${rot})+${uy}*sin(${rot})-${dx}`, `${D(h / 2 - 0.5)}-${ux}*sin(${rot})+${uy}*cos(${rot})-${dy}`]; };
        const c = [at(0, 0), at(w, 0), at(0, h), at(w, h)];
        graph.push(`[${cur}]perspective=${c.map(([x, y], i) => `x${i}='${x}':y${i}='${y}'`).join(':')}:interpolation=linear:sense=source:eval=frame[${o}]`); }
      else if (e.type === 'flicker') { const id = `colorchannelmixer@${o}`; // the gain set per frame
        graph.push(`[${cur}]sendcmd=c='${perFrame(tt => { const g = D(1 + p.amount * FX.sines(FX.FLICK, p.speed, tt)); return `${id} rr ${g},${id} gg ${g},${id} bb ${g}`; })}',${id}[${o}]`); }
      else if (e.type === 'flash') { // per frame, the viewer's own gain (FX.flashGain) as a native gain switched on for that frame only;
        // colorchannelmixer stops at 2, so two in a row each take the square root (clipping at white makes that one gain up to 4)
        const fps = p.fps || 60, n = Math.round(p.dur * fps), ks = [...new Set([...Array(n).keys()].filter(k => k < 12 || k >= n - 12))], ch = [];
        for (const k of ks) { const g = FX.flashGain(p, k / fps); if (Math.abs(g - 1) < 1e-6) continue; const s = D(Math.sqrt(Math.min(4, g))), on = `enable='eq(round((t+${D(t0)})*${D(fps)}),${k})'`;
          ch.push(`colorchannelmixer=rr=${s}:gg=${s}:bb=${s}:${on}`, `colorchannelmixer=rr=${s}:gg=${s}:bb=${s}:${on}`); }
        graph.push(`[${cur}]${ch.length ? ch.join(',') : 'null'}[${o}]`); }
      else if (e.type === 'stripsplit') { // native filters only (per-pixel expressions render at well under 1 fps): see FX.STRIP for the motion
        const S = FX.STRIP, G = FX.stripGeom(p, w / h), sp = Math.max(0.01, p.speed), deg = Math.PI / 180, horiz = p.split >= 0.5, base = horiz ? Math.PI / 2 : 0;
        const ct = `(t+${D(t0)})`, u = `((${ct}-${D(p.delay)})*${D(sp)})`, on = `gt(${u},0)`;
        const E = `if(${on},1-exp(-pow(${u}/${D(S.tau)},1.5)),0)`, DR = `clip((${u}-${D(S.drift)})/${D(S.driftLen)},0,1)`;
        const tilt = `(${D(p.angle * deg)}*${E}+${D(S.driftDeg * deg)}*${DR})`, A = `(${D(base)}+${tilt})`;
        const hw = `(${D(G.hw * h)}*${E}*(1-${D(S.narrow)}*${DR}))`, op = `if(${on},min(1,${D(S.opa)}+${D(1 - S.opa)}*${u}/${D(S.opaLen)}),0)`;
        const z = `(1+${D(p.zoom - 1)}*${E})`, over = `(1+2*(${hw}*abs(sin(${tilt}))+${D(0.002 * h)}*${on})/${D(horiz ? w : h)})`;
        const pv = G.px * h, Wp = w + 2 * Math.ceil(Math.abs(pv)), Sq = 2 * Math.ceil(Math.hypot(Wp, h) / 2) + 4, cx = Math.ceil(Math.abs(pv)) - Math.round(pv), ew = Math.max(1, G.edge * h);
        const ev = x => x.replace(/T\+/g, 't+'); // the same expressions in filters whose time variable is t
        const lab = Array.from({ length: 22 }, L), [m1, m2, m3, m4, m5, m6, m7, m8, m9, l0, r0, lsh, rsh, side, la, halves, sz, band, sm, sa, edge, ek] = lab;
        const canvas = (src, out) => `[${src}]format=gray,scale=${Sq}:${Sq}:flags=neighbor,lutyuv=y=0[${out}]`; // (lut passes gray frames through unchanged; lutyuv clears them)
        const turn = `rotate=a='${A}':ow=${Wp}:oh=${h}:c=black:bilinear=1,crop=${w}:${h}:${cx}:0`; // about the pivot, cut back to the frame
        graph.push(`[${cur}]split=9[${m1}][${m2}][${m3}][${m4}][${m5}][${m6}][${m7}][${m8}][${m9}]`);
        // the halves: the whole picture, scaled up just enough to cover their drift, moved apart at right angles to the strip
        graph.push(`[${m1}]scale=w='trunc(${w}*${over}/2)*2':h='trunc(${h}*${over}/2)*2':eval=frame:flags=bilinear,split=2[${l0}][${r0}]`);
        graph.push(`[${m2}]lut=c0=0:c1=0:c2=0[${lab[0]}_cl]`, `[${m3}]lut=c0=0:c1=0:c2=0[${lab[0]}_cr]`);
        graph.push(`[${lab[0]}_cl][${l0}]overlay=x='(W-w)/2-${hw}*cos(${A})':y='(H-h)/2-${hw}*sin(${A})':eval=frame[${lsh}]`);
        graph.push(`[${lab[0]}_cr][${r0}]overlay=x='(W-w)/2+${hw}*cos(${A})':y='(H-h)/2+${hw}*sin(${A})':eval=frame[${rsh}]`);
        graph.push(canvas(m4, `${side}_c`), `[${side}_c]drawbox=x=0:y=0:w=${Sq / 2}:h=${Sq}:color=white:t=fill,${turn}[${side}]`);
        graph.push(`[${lsh}][${side}]alphamerge[${la}]`, `[${rsh}][${la}]overlay=format=gbrp[${halves}]`);
        // the strip: the picture punched in, as luma with contrast, through a band of the strip's width at its opacity
        graph.push(`[${m5}]scale=w='trunc(${w}*${z}/2)*2':h='trunc(${h}*${z}/2)*2':eval=frame:flags=bilinear,crop=${w}:${h}:'(iw-ow)/2':'(ih-oh)/2',` +
          `colorchannelmixer=rr=0.2126:rg=0.7152:rb=0.0722:gr=0.2126:gg=0.7152:gb=0.0722:br=0.2126:bg=0.7152:bb=0.0722,` +
          `lut=c0='clip(val*${D(S.contrast)}+${D((0.5 - 0.5 * S.contrast + S.bright) * 255)},0,255)':c1='clip(val*${D(S.contrast)}+${D((0.5 - 0.5 * S.contrast + S.bright) * 255)},0,255)':c2='clip(val*${D(S.contrast)}+${D((0.5 - 0.5 * S.contrast + S.bright) * 255)},0,255)'[${sz}]`);
        graph.push(`[${m6}]format=gray,scale=2:2:flags=neighbor,geq=lum='255*${op.replace(/\bt\b/g, 'T')}',scale=w='max(2,trunc(${ev(hw)}))*2':h=${Sq}:eval=frame:flags=neighbor[${band}]`);
        graph.push(canvas(m7, `${sm}_c`), `[${sm}_c][${band}]overlay=x='(W-w)/2':y=0:eval=frame,${turn}[${sm}]`);
        graph.push(`[${sz}][${sm}]alphamerge[${sa}]`, `[${halves}][${sa}]overlay=format=gbrp[${halves}_s]`);
        // the dark hairline at each edge of the strip
        graph.push(`[${m8}]format=gray,scale=${2 * Math.round(ew)}:${Sq}:flags=neighbor,geq=lum='${D(S.edge * 255)}*${on.replace(/\bt\b/g, 'T')}',split=2[${edge}_a][${edge}_b]`);
        graph.push(canvas(m9, `${edge}_c`), `[${edge}_c][${edge}_a]overlay=x='W/2-${hw}-w/2':y=0:eval=frame[${edge}_1]`, `[${edge}_1][${edge}_b]overlay=x='W/2+${hw}-w/2':y=0:eval=frame,${turn}[${edge}]`);
        graph.push(`[${halves}_s]split=2[${ek}_p][${ek}_q]`, `[${ek}_q]lut=c0=0:c1=0:c2=0[${ek}_k]`, `[${ek}_k][${edge}]alphamerge[${ek}_a]`, `[${ek}_p][${ek}_a]overlay=format=gbrp,format=gbrp[${o}]`); }
      else if (e.type === 'bodycam') { // native filters (lenscorrection = Lens Distortion's maths), a 3x3 colour matrix, a lens mask made once
        const M = FX.bodycamMatrix(p), lc = k => `lenscorrection=k1=${D(k)}:k2=0:i=bilinear:fc=black`, [a1, a2, a3, r, g, b, lm, cm, mk] = Array.from({ length: 9 }, L);
        const hd = Math.hypot(w, h) / 2, R0 = (p.circle - p.soft / 2) * hd, R1 = (p.circle + p.soft / 2) * hd, ss = (x0, x1) => `(st(1,clip((ld(0)-${D(x0)})/${D(Math.max(1e-6, x1 - x0))},0,1));ld(1)*ld(1)*(3-2*ld(1)))`;
        // The shader samples at p (1 + k r2) / z, z keeping the long side's mid-edges on the picture. lenscorrection only samples inside
        // its frame, so the picture is scaled up by z without cropping and the lens runs there with k z^2 (r2 is relative to the
        // bigger frame), then the centre is cut out: the same mapping exactly.
        const asp = w / h, z = 1 + p.lens * Math.max(asp * asp, 1) / (asp * asp + 1), zw = 2 * Math.round(w * z / 2), zh = 2 * Math.round(h * z / 2), cz = `crop=${w}:${h}:${(zw - w) / 2}:${(zh - h) / 2}`;
        graph.push(`[${cur}]scale=${zw}:${zh}:flags=bilinear,split=3[${a1}][${a2}][${a3}]`, `[${a1}]${lc((p.lens + p.fringe) * z * z)},${cz}[${r}]`, `[${a2}]${lc(p.lens * z * z)},${cz}[${g}]`, `[${a3}]${lc((p.lens - p.fringe) * z * z)},${cz}[${b}]`);
        graph.push(`[${g}][${b}][${r}]mergeplanes=map0s=0:map0p=0:map1s=1:map1p=1:map2s=2:map2p=2:format=gbrp[${lm}]`); // gbrp planes are G, B, R
        graph.push(`[${lm}]colorchannelmixer=rr=${D(M[0][0])}:rg=${D(M[0][1])}:rb=${D(M[0][2])}:gr=${D(M[1][0])}:gg=${D(M[1][1])}:gb=${D(M[1][2])}:br=${D(M[2][0])}:bg=${D(M[2][1])}:bb=${D(M[2][2])}[${cm}]`);
        graph.push(`color=black:s=${w}x${h}:r=1:d=1,format=gray,geq=lum='st(0,hypot(X+0.5-W/2,Y+0.5-H/2));255*(1-0.14*${ss(0.4 * hd, 0.8 * hd)})*(1-${D(1 - p.corner)}*${ss(R0, R1)})',format=gbrp[${mk}]`);
        graph.push(`[${cm}][${mk}]blend=all_mode=multiply:repeatlast=1[${o}]`); }
      else if (FX.LIST[e.type].key) { // the matte (kept for the end, as alpha); the picture goes on, for a chroma key without the key colour's spill
        const [a, b, mk] = lbl(3); graph.push(`[${cur}]split=2[${a}][${b}]`);
        if (e.type === 'chromakey') { // (Cb, Cr) + 0.5 at 10 bits (the alpha term is the offset), the matte as a table of both; the spill as a table of each channel and the spill amount
          const K = FX.keyChroma(p.hue), kn = Math.max(Math.hypot(K[0], K[1]), 1e-4), kh = [K[0] / kn, K[1] / kn], w3 = [0.2126, 0.7152, 0.0722];
          const cb = [-w3[0] / 1.8556, -w3[1] / 1.8556, (1 - w3[2]) / 1.8556], cr = [(1 - w3[0]) / 1.5748, -w3[1] / 1.5748, -w3[2] / 1.5748], [x, y, yy] = lbl(3);
          graph.push(`[${b}]zscale=dither=none,format=gbrap16le,colorchannelmixer=gr=${D(cb[0])}:gg=${D(cb[1])}:gb=${D(cb[2])}:ga=0.5:br=${D(cr[0])}:bg=${D(cr[1])}:bb=${D(cr[2])}:ba=0.5,zscale=dither=none,format=gbrap10le,split=2[${x}][${y}]`,
            `[${y}]shuffleplanes=map0=1[${yy}]`, `[${x}][${yy}]lut2=c0='st(0,clip((hypot(x/1023-0.5-${N(K[0])},y/1023-0.5-${N(K[1])})/${D(kn)}-${D(p.tolerance)})/${D(Math.max(1e-3, p.soft))},0,1));${R8('255*ld(0)*ld(0)*(3-2*ld(0))')}':c1=0:c2=0:c3=0:d=8,extractplanes=g[${mk}]`);
          if (p.spill > 0) { const dv = [0, 1, 2].map(j => cb[j] * kh[0] + cr[j] * kh[1]), sp = p.spill * 255, [pa, ds] = lbl(2); // max(Cb kh0 + Cr kh1, 0): negatives clip at 0
            const v = { 2: -1.5748 * kh[1], 1: -1.8556 * kh[0], 0: (0.2126 * 1.5748 * kh[1] + 0.0722 * 1.8556 * kh[0]) / 0.7152 }; // the change per unit, by plane (G, B, R)
            graph.push(`[${a}]split=2[${pa}][${ds}_s]`, `[${ds}_s]zscale=dither=none,format=gbrp16le,colorchannelmixer=${['r', 'g', 'b'].map(r => ['r', 'g', 'b'].map((c, j) => `${r}${c}=${D(dv[j])}`).join(':')).join(':')},zscale=dither=none,format=gbrp10le[${ds}]`,
              `[${pa}][${ds}]lut2=${[0, 1, 2].map(i => `c${i}='${R8(`x+${N(v[i] * sp)}*y/1023`)}'`).join(':')}:d=8,format=gbrp[${o}]`); }
          else graph.push(`[${a}]null[${o}]`); }
        else { const m = `st(0,clip((val/65535-${D(p.level)})/${D(Math.max(1e-3, p.soft))},0,1));st(0,ld(0)*ld(0)*(3-2*ld(0)));65535*${p.invert > 0.5 ? '(1-ld(0))' : 'ld(0)'}`;
          graph.push(`[${b}]${luma16},${lut16(() => m)},extractplanes=g[${mk}]`, `[${a}]null[${o}]`); }
        mattes.push(mk); }
      else if (e.type === 'blanking') { // black bars outside the aspect: the visible part cut out and padded back
        let x0 = 0, x1 = w, y0 = 0, y1 = h;
        if (w / h > p.aspect) { while (x0 < w && !(Math.abs(x0 / w - 0.5) * w / h <= p.aspect / 2)) x0++; x1 = x0; while (x1 < w && Math.abs(x1 / w - 0.5) * w / h <= p.aspect / 2) x1++; }
        else { while (y0 < h && !(Math.abs(y0 / h - 0.5) <= w / h / p.aspect / 2)) y0++; y1 = y0; while (y1 < h && Math.abs(y1 / h - 0.5) <= w / h / p.aspect / 2) y1++; }
        graph.push(x1 > x0 && y1 > y0 ? `[${cur}]crop=${x1 - x0}:${y1 - y0}:${x0}:${y0},pad=${w}:${h}:${x0}:${y0}:black[${o}]` : `[${cur}]lutrgb=r=0:g=0:b=0[${o}]`); }
      else continue;
      cur = o;
    }
    if (mattes.length) { // the keys' mattes, multiplied, become the clip's alpha
      let m = mattes[0]; for (const k of mattes.slice(1)) { const mm = L(); graph.push(`[${m}][${k}]blend=all_mode=multiply[${mm}]`); m = mm; }
      const o = L(); graph.push(`[${cur}][${m}]alphamerge[${o}]`); cur = o; }
    return cur;
  }
};
