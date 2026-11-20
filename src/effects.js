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
  newFx(type) { return { id: uid('fx_'), type, on: true, p: Object.fromEntries(FX.LIST[type].params.map(([k, , , , def]) => [k, def])) }; },
  active: (c, noKeys) => ((c && c.fx) || []).filter(e => e.on !== false && FX.LIST[e.type] && !(noKeys && FX.LIST[e.type].key)), // keys need a clip with something under it
  /* The effects on label inL (gbrp, w x h) as ffmpeg filters; returns the output label (gbrap when a key made a matte).
     t0: the clip's own time at the label's first frame, for the time-based effects. */
  graph(graph, inL, list, w, h, tag, t0 = 0) {
    const D = x => Number(x).toFixed(6); let cur = inL, n = 0; const L = () => `${tag}_${n++}`;
    const N = x => `(${D(x)})`, T = `(T+${D(t0)})`, R8 = x => `clip((${x})+0.5,0,255)`; // geq and blend truncate, so +0.5 rounds as the viewer does
    const at = (c, x, y) => `${c}(clip(${x},0,W-1),clip(${y},0,H-1))`, Y8 = '(0.2126*r(X,Y)+0.7152*g(X,Y)+0.0722*b(X,Y))', mattes = [];
    const avg = (c, pts) => `(${pts.map(([x, y]) => at(c, x, y)).join('+')})/${pts.length}`, ii = Array.from({ length: 24 }, (_, i) => i / 23);
    const per = ex => `geq=r='${ex('r')}':g='${ex('g')}':b='${ex('b')}'`; // one expression per channel; ex(c) gives that channel's
    for (const e of list) {
      const p = e.p, o = L();
      if (e.type === 'gblur') { const s = FX.sigma(p.radius, h); graph.push(s > 0.3 ? `[${cur}]${FX.blurF(s)}[${o}]` : `[${cur}]null[${o}]`); }
      else if (e.type === 'sharpen' || e.type === 'glow') {
        const a = L(), b = L(), bl = L(), s = Math.max(0.3, FX.sigma(p.radius, h)); graph.push(`[${cur}]split=2[${a}][${b}]`); let src = b;
        if (e.type === 'glow') { src = L(); const t = `clip((val/255-${D(p.threshold)})/${D(Math.max(1e-3, 1 - p.threshold))},0,1)*255`; graph.push(`[${b}]lutrgb=r='${t}':g='${t}':b='${t}'[${src}]`); }
        graph.push(`[${src}]${FX.blurF(s)}[${bl}]`, `[${a}][${bl}]blend=all_expr='${e.type === 'sharpen' ? `clip(A+${D(p.amount)}*(A-B),0,255)` : `min(255,A+${D(p.amount)}*B)`}'[${o}]`);
      }
      else if (e.type === 'vignette') { const k = `(st(0,hypot((X/W-0.5)*W/H,Y/H-0.5)/hypot(W/H*0.5,0.5));st(1,clip((ld(0)-${D(p.size)})/${D(Math.max(1e-3, p.soft))},0,1));1-${D(p.amount)}*ld(1)*ld(1)*(3-2*ld(1)))`; graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)*${k}`))}[${o}]`); }
      else if (e.type === 'grain') graph.push(`[${cur}]noise=alls=${Math.round(p.amount * 255)}:allf=t+u[${o}]`);
      else if (e.type === 'mosaic') { const B = Math.max(1, Math.round(p.size * h)), hb = Math.floor(B / 2); graph.push(`[${cur}]${per(c => `${c}(min(floor(X/${B})*${B}+${hb},W-1),min(floor(Y/${B})*${B}+${hb},H-1))`)}[${o}]`); }
      else if (e.type === 'mirror') { const a = L(), b = L(), l = L(), r = L();
        graph.push(`[${cur}]split=2[${a}][${b}]`, p.axis < 0.5 ? `[${a}]crop=${w / 2}:${h}:0:0[${l}]` : `[${a}]crop=${w}:${h / 2}:0:0[${l}]`, p.axis < 0.5 ? `[${b}]crop=${w / 2}:${h}:0:0,hflip[${r}]` : `[${b}]crop=${w}:${h / 2}:0:0,vflip[${r}]`, `[${l}][${r}]${p.axis < 0.5 ? 'hstack' : 'vstack'}[${o}]`); }
      else if (e.type === 'lens') { const sx = `(W/2+(X-W/2)*(1+${D(p.k)}*((X-W/2)*(X-W/2)+(Y-H/2)*(Y-H/2))/((W/2)*(W/2)+(H/2)*(H/2))))`, sy = `(H/2+(Y-H/2)*(1+${D(p.k)}*((X-W/2)*(X-W/2)+(Y-H/2)*(Y-H/2))/((W/2)*(W/2)+(H/2)*(H/2))))`;
        graph.push(`[${cur}]${per(c => R8(`${c}(${sx},${sy})*between(${sx},0,W-1)*between(${sy},0,H-1)`))}[${o}]`); }
      else if (e.type === 'aberration') graph.push(`[${cur}]geq=r='r(W/2+(X-W/2)*(1+${D(p.amount)}),H/2+(Y-H/2)*(1+${D(p.amount)}))':g='g(X,Y)':b='b(W/2+(X-W/2)*(1-${D(p.amount)}),H/2+(Y-H/2)*(1-${D(p.amount)}))'[${o}]`);
      else if (e.type === 'edges') graph.push(`[${cur}]sobel=planes=7:scale=${D(p.amount)}[${o}]`);
      else if (e.type === 'emboss') { const m = '-2 -1 0 -1 1 1 0 1 2'; graph.push(`[${cur}]convolution=0m='${m}':1m='${m}':2m='${m}':0rdiv=1:1rdiv=1:2rdiv=1[${o}]`); }
      else if (e.type === 'invert') graph.push(`[${cur}]negate[${o}]`);
      else if (e.type === 'posterize') { const t = `min(floor(val/255*${p.levels}),${p.levels - 1})*255/${p.levels - 1}`; graph.push(`[${cur}]lutrgb=r='${t}':g='${t}':b='${t}'[${o}]`); }
      else if (e.type === 'dirblur') { const a = e.p.angle * Math.PI / 180, ln = p.length * h; graph.push(`[${cur}]${per(c => R8(avg(c, ii.map(u => [`X+${N(ln * Math.cos(a) * (u - 0.5))}`, `Y+${N(ln * Math.sin(a) * (u - 0.5))}`]))))}[${o}]`); }
      else if (e.type === 'zoomblur') { const cx = p.cx * w, cy = p.cy * h; graph.push(`[${cur}]${per(c => R8(avg(c, ii.map(u => [`${D(cx)}+(X+0.5-${D(cx)})*${N(1 - p.amount * u)}-0.5`, `${D(cy)}+(Y+0.5-${D(cy)})*${N(1 - p.amount * u)}-0.5`]))))}[${o}]`); }
      else if (e.type === 'spinblur') { const cx = p.cx * w, cy = p.cy * h, px = `(X+0.5-${D(cx)})`, py = `(Y+0.5-${D(cy)})`;
        graph.push(`[${cur}]${per(c => R8(avg(c, ii.map(u => { const t = p.angle * Math.PI / 180 * (u - 0.5), cs = N(Math.cos(t)), sn = N(Math.sin(t)); return [`${D(cx)}+${px}*${cs}-${py}*${sn}-0.5`, `${D(cy)}+${px}*${sn}+${py}*${cs}-0.5`]; }))))}[${o}]`); }
      else if (e.type === 'tiltshift' || e.type === 'mist') { // a blurred copy mixed back: by distance from the focus band, or screened (mist)
        const a = L(), b = L(), bl = L(), s = Math.max(0.3, FX.sigma(p.radius, h)), m = `(st(0,clip((abs((Y+0.5)/H-${D(p.center)})-${D(p.focus)})/${D(Math.max(1e-3, p.soft))},0,1));ld(0)*ld(0)*(3-2*ld(0)))`;
        graph.push(`[${cur}]split=2[${a}][${b}]`, `[${b}]${FX.blurF(s)}[${bl}]`, `[${a}][${bl}]blend=all_expr='${R8(e.type === 'mist' ? `A+${D(p.amount)}*((255-(255-A)*(255-B)/255)-A)` : `A+(B-A)*${m}`)}'[${o}]`); }
      else if (e.type === 'halation') { // highlights (by luma) blurred, added back in a warm tint; blend's planes are G, B, R
        const a = L(), b = L(), th = L(), bl = L(), s = Math.max(0.3, FX.sigma(p.radius, h)), k = R8(`255*clip((${Y8}/255-${D(p.threshold)})/${D(Math.max(1e-3, 1 - p.threshold))},0,1)`), H3 = FX.HALO;
        graph.push(`[${cur}]split=2[${a}][${b}]`, `[${b}]geq=r='${k}':g='${k}':b='${k}'[${th}]`, `[${th}]${FX.blurF(s)}[${bl}]`,
          `[${a}][${bl}]blend=c0_expr='${R8(`A+${D(p.amount * H3[1])}*B`)}':c1_expr='${R8(`A+${D(p.amount * H3[2])}*B`)}':c2_expr='${R8(`A+${D(p.amount * H3[0])}*B`)}'[${o}]`); }
      else if (e.type === 'scanlines') graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)*(1-${D(p.amount)}*(0.5-0.5*cos(2*PI*(Y+0.5)/${D(Math.max(p.size * h, 1))})))`))}[${o}]`);
      else if (e.type === 'glitch') { const k = p.speed > 0 ? `floor(${T}*${D(p.speed)}+0.000001)` : '0', b = `floor((Y+0.5)/H*${D(p.bands)})`;
        const on = `gte(abs(sin(${b}*1.7+${k}*2.3)*sin(${b}*0.83-${k}*1.37+0.5)),${D(1 - p.amount)})`, off = `(${on}*sin(${b}*3.1+${k}*0.7)*${D(p.amount * 0.08)}*W)`, sp = `(${on}*${D(p.amount * 0.01)}*W)`;
        graph.push(`[${cur}]geq=r='${R8(at('r', `X+${off}+${sp}`, 'Y'))}':g='${R8(at('g', `X+${off}`, 'Y'))}':b='${R8(at('b', `X+${off}-${sp}`, 'Y'))}'[${o}]`); }
      else if (e.type === 'kaleido') { const seg = 2 * Math.PI / Math.max(1, p.segments), A = p.angle * Math.PI / 180, px = '(X+0.5-W/2)', py = '(Y+0.5-H/2)';
        const th = `(st(0,mod(atan2(${py},${px})-${N(A)},${D(seg)}));if(gt(ld(0),${D(seg / 2)}),${D(seg)}-ld(0),ld(0))+${N(A)})`;
        graph.push(`[${cur}]${per(c => R8(at(c, `W/2+hypot(${px},${py})*cos(${th})-0.5`, `H/2+hypot(${px},${py})*sin(${th})-0.5`)))}[${o}]`); }
      else if (e.type === 'ripple') { const px = '(X+0.5-W/2)', py = '(Y+0.5-H/2)', rr = `hypot(${px},${py})`, k = `(1+${D(p.amp * h)}*sin(2*PI*(${rr}/${D(Math.max(p.wave * h, 1))}-${D(p.speed)}*${T}))/max(${rr},0.000001))`;
        graph.push(`[${cur}]${per(c => R8(at(c, `W/2+${px}*${k}-0.5`, `H/2+${py}*${k}-0.5`)))}[${o}]`); }
      else if (e.type === 'duotone') { const hi = FX.hsl(p.light, 0.8, 0.75), lo = FX.hsl(p.dark, 0.8, 0.22), I = c => 'rgb'.indexOf(c);
        graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)+(${D(255 * lo[I(c)])}+${N(hi[I(c)] - lo[I(c)])}*${Y8}-${c}(X,Y))*${D(p.amount)}`))}[${o}]`); }
      else if (e.type === 'bw') graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)+(${Y8}-${c}(X,Y))*${D(p.amount)}`))}[${o}]`);
      else if (e.type === 'sepia') { const M = { r: [0.393, 0.769, 0.189], g: [0.349, 0.686, 0.168], b: [0.272, 0.534, 0.131] };
        graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)+(min(255,${M[c][0]}*r(X,Y)+${M[c][1]}*g(X,Y)+${M[c][2]}*b(X,Y))-${c}(X,Y))*${D(p.amount)}`))}[${o}]`); }
      else if (e.type === 'tint') { const u = FX.uni(e, 0).p; graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)+(min(255,${Y8}*${D(u['rgb'.indexOf(c)])})-${c}(X,Y))*${D(p.amount)}`))}[${o}]`); }
      else if (e.type === 'threshold') graph.push(`[${cur}]${per(() => `255*gte(${Y8}/255,${D(p.level)})`)}[${o}]`);
      else if (e.type === 'solarize') graph.push(`[${cur}]${per(c => `if(gte(${c}(X,Y)/255,${D(p.threshold)}),255-${c}(X,Y),${c}(X,Y))`)}[${o}]`);
      else if (e.type === 'shake') { const z = D(FX.shakeZoom(p)), rot = `(${D(p.rotation * Math.PI / 180)}*(${FX.sinesX(FX.SHAKE.r, p.speed, T)}))`, dx = `(${D(p.amount)}*H*(${FX.sinesX(FX.SHAKE.x, p.speed, T)}))`, dy = `(${D(p.amount)}*H*(${FX.sinesX(FX.SHAKE.y, p.speed, T)}))`;
        const ux = `((X+0.5-W/2)/${z})`, uy = `((Y+0.5-H/2)/${z})`;
        graph.push(`[${cur}]${per(c => R8(at(c, `W/2+${ux}*cos(${rot})+${uy}*sin(${rot})-${dx}-0.5`, `H/2-${ux}*sin(${rot})+${uy}*cos(${rot})-${dy}-0.5`)))}[${o}]`); }
      else if (e.type === 'flicker') graph.push(`[${cur}]${per(c => R8(`${c}(X,Y)*(1+${D(p.amount)}*(${FX.sinesX(FX.FLICK, p.speed, T)}))`))}[${o}]`);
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
        const a = L(), b = L(), mk = L(), Yl = `${Y8}/255`; let m;
        if (e.type === 'chromakey') { const K = FX.keyChroma(p.hue), kn = Math.max(Math.hypot(K[0], K[1]), 1e-4), kh = [K[0] / kn, K[1] / kn], ch = `st(1,${Yl});st(2,(b(X,Y)/255-ld(1))/1.8556);st(3,(r(X,Y)/255-ld(1))/1.5748)`;
          m = `${ch};st(0,clip((hypot(ld(2)-${N(K[0])},ld(3)-${N(K[1])})/${D(kn)}-${D(p.tolerance)})/${D(Math.max(1e-3, p.soft))},0,1));255*ld(0)*ld(0)*(3-2*ld(0))`;
          if (p.spill > 0) { const q = `${ch};st(4,max(ld(2)*${N(kh[0])}+ld(3)*${N(kh[1])},0)*${D(p.spill)});st(2,ld(2)-ld(4)*${N(kh[0])});st(3,ld(3)-ld(4)*${N(kh[1])})`;
            graph.push(`[${cur}]split=2[${a}][${b}]`, `[${a}]geq=r='${R8(`${q};255*(ld(1)+1.5748*ld(3))`)}':g='${R8(`${q};255*(ld(1)-0.2126*(ld(1)+1.5748*ld(3))-0.0722*(ld(1)+1.8556*ld(2)))/0.7152`)}':b='${R8(`${q};255*(ld(1)+1.8556*ld(2))`)}'[${o}]`); }
          else graph.push(`[${cur}]split=2[${a}][${b}]`, `[${a}]null[${o}]`); }
        else { m = `st(0,clip((${Yl}-${D(p.level)})/${D(Math.max(1e-3, p.soft))},0,1));st(0,ld(0)*ld(0)*(3-2*ld(0)));255*${p.invert > 0.5 ? '(1-ld(0))' : 'ld(0)'}`; graph.push(`[${cur}]split=2[${a}][${b}]`, `[${a}]null[${o}]`); }
        graph.push(`[${b}]geq=r='0':g='${R8(m)}':b='0',extractplanes=g[${mk}]`); mattes.push(mk); }
      else if (e.type === 'blanking') { const vis = w / h > p.aspect ? `lte(abs(X/W-0.5)*W/H,${D(p.aspect / 2)})` : `lte(abs(Y/H-0.5),${D(w / h / p.aspect / 2)})`; graph.push(`[${cur}]${per(c => `${c}(X,Y)*${vis}`)}[${o}]`); }
      else continue;
      cur = o;
    }
    if (mattes.length) { // the keys' mattes, multiplied, become the clip's alpha
      let m = mattes[0]; for (const k of mattes.slice(1)) { const mm = L(); graph.push(`[${m}][${k}]blend=all_expr='${R8('A*B/255')}'[${mm}]`); m = mm; }
      const o = L(); graph.push(`[${cur}][${m}]alphamerge[${o}]`); cur = o; }
    return cur;
  }
};
