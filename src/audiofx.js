// Audio FX on each audio track and on the main bus, in the mixer's order: EQ, gate, compressor, echo, reverb.
// The preview builds them from Web Audio nodes; renders use ffmpeg filters with the same maths:
//  - EQ: biquads (Web Audio and ffmpeg's equalizer/lowshelf/highshelf/highpass/lowpass both use the RBJ cookbook)
//  - gate, compressor: an AudioWorklet port of ffmpeg's agate / acompressor (afx-worklet.js)
//  - echo: three delayed taps (asplit / adelay / amix in renders)
//  - reverb: convolution with one generated impulse response (ConvolverNode / afir, both unnormalised)
'use strict';
const AFX = window.AFX = {
  EQ_BANDS: [['highpass', 'High pass', 80], ['lowshelf', 'Low shelf', 120], ['peaking', 'Low mid', 400], ['peaking', 'Mid', 1500], ['peaking', 'High mid', 5000], ['highshelf', 'High shelf', 9000], ['lowpass', 'Low pass', 16000]],
  defaults() {
    return { eq: { on: false, bands: AFX.EQ_BANDS.map(([type, , f]) => ({ type, f, g: 0, q: 1, on: type !== 'highpass' && type !== 'lowpass' })) },
      gate: { on: false, threshold: -45, range: -40, ratio: 4, attack: 5, release: 120 },
      comp: { on: false, threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 0, knee: 2.83 },
      echo: { on: false, delay: 250, feedback: 0.4, mix: 0.3 },
      reverb: { on: false, size: 1.6, predelay: 20, damp: 0.5, mix: 0.25 } };
  },
  of: t => { const d = AFX.defaults(), f = t.fx || {}; return { eq: Object.assign(d.eq, f.eq), gate: Object.assign(d.gate, f.gate), comp: Object.assign(d.comp, f.comp), echo: Object.assign(d.echo, f.echo), reverb: Object.assign(d.reverb, f.reverb) }; },
  bandLive: b => b.on && (b.type === 'highpass' || b.type === 'lowpass' || Math.abs(b.g) > 1e-6),
  active: fx => !!fx && ((fx.eq && fx.eq.on && fx.eq.bands.some(AFX.bandLive)) || ['gate', 'comp', 'echo', 'reverb'].some(k => fx[k] && fx[k].on)),
  key: fx => AFX.active(fx) ? JSON.stringify(fx) : '',
  ECHO_TAPS: 3,
  /* The reverb's impulse response: decaying noise (seeded, so every build is identical), darkened by a one-pole low-pass, energy-normalised. */
  ir(rv, sr) {
    const pd = Math.round(rv.predelay / 1000 * sr), n = pd + Math.max(1, Math.round(rv.size * sr)), out = [new Float32Array(n), new Float32Array(n)], k = Math.exp(-2 * Math.PI * (500 + (1 - rv.damp) * 11000) / sr);
    for (let c = 0; c < 2; c++) { let s = (0x9e3779b9 ^ (c * 7919 + 17)) | 0, lp = 0;
      for (let i = pd; i < n; i++) { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1;
        lp = r * (1 - k) + lp * k; out[c][i] = lp * Math.exp(-6.9078 * (i - pd) / sr / rv.size); } }
    let e = 0; for (const ch of out) for (const v of ch) e += v * v; const g = Math.fround(1 / Math.sqrt(Math.max(e / 2, 1e-12)));
    for (const ch of out) for (let i = 0; i < n; i++) ch[i] *= g;
    return out;
  },
  wav(chs, sr) { // 32-bit float WAV
    const n = chs[0].length, nc = chs.length, buf = new ArrayBuffer(44 + n * nc * 4), v = new DataView(buf), str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n * nc * 4, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, nc, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 4, true); v.setUint16(32, nc * 4, true); v.setUint16(34, 32, true); str(36, 'data'); v.setUint32(40, n * nc * 4, true);
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < nc; c++, o += 4) v.setFloat32(o, chs[c][i], true);
    return new Uint8Array(buf);
  },
  /* ---------- preview: Web Audio ---------- */
  ready(ctx) { if (!ctx._afx) ctx._afx = ctx.audioWorklet.addModule(new URL('afx-worklet.js', location.href).href); return ctx._afx; },
  build(ctx, fx) { // returns { input, output, nodes } (call after AFX.ready(ctx))
    fx = AFX.of({ fx }); const input = ctx.createGain(), nodes = [input]; let cur = input; const link = n => { cur.connect(n); cur = n; nodes.push(n); };
    input.channelCount = 2; input.channelCountMode = 'explicit'; input.channelInterpretation = 'speakers'; // mono comes in on both sides, as renders upmix it
    if (fx.eq.on) for (const b of fx.eq.bands.filter(AFX.bandLive)) { const n = ctx.createBiquadFilter(); n.type = b.type; n.frequency.value = b.f;
      if (b.type === 'peaking') { n.Q.value = b.q; n.gain.value = b.g; } else if (b.type.endsWith('shelf')) n.gain.value = b.g; else n.Q.value = 20 * Math.log10(Math.SQRT1_2); // low/high pass Q is in dB: Butterworth
      link(n); }
    if (fx.gate.on || fx.comp.on) link(new AudioWorkletNode(ctx, 'bf-dynamics', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { gate: fx.gate.on ? fx.gate : null, comp: fx.comp.on ? fx.comp : null } }));
    const tapMix = (taps) => { const sum = ctx.createGain(); nodes.push(sum); cur.connect(sum); for (const [node, g] of taps) { const gn = ctx.createGain(); gn.gain.value = g; cur.connect(node); node.connect(gn); gn.connect(sum); nodes.push(node, gn); } cur = sum; };
    if (fx.echo.on) { const S = Math.round(fx.echo.delay / 1000 * ctx.sampleRate);
      tapMix(Array.from({ length: AFX.ECHO_TAPS }, (_, k) => { const d = ctx.createDelay(4); d.delayTime.value = S * (k + 1) / ctx.sampleRate; return [d, fx.echo.mix * Math.pow(fx.echo.feedback, k)]; })); }
    if (fx.reverb.on) { const ir = AFX.ir(fx.reverb, ctx.sampleRate), b = ctx.createBuffer(2, ir[0].length, ctx.sampleRate); b.copyToChannel(ir[0], 0); b.copyToChannel(ir[1], 1);
      const cv = ctx.createConvolver(); cv.normalize = false; cv.buffer = b; tapMix([[cv, fx.reverb.mix]]); }
    return { input, output: cur, nodes };
  },
  /* ---------- render: ffmpeg ---------- */
  async graph(graph, inL, fx, addInput, tmp, tag) {
    if (!AFX.active(fx)) return inL; fx = AFX.of({ fx }); const D = x => Number(x).toFixed(6), lin = db => D(Math.pow(10, db / 20)); let n = 0; const L = () => `${tag}_${n++}`;
    const ch = [];
    if (fx.eq.on) for (const b of fx.eq.bands.filter(AFX.bandLive)) ch.push(b.type === 'peaking' ? `equalizer=f=${D(b.f)}:t=q:w=${D(b.q)}:g=${D(b.g)}` : b.type.endsWith('shelf') ? `${b.type}=f=${D(b.f)}:t=s:w=1:g=${D(b.g)}` : `${b.type}=f=${D(b.f)}:t=q:w=${D(Math.SQRT1_2)}`);
    if (fx.gate.on) { const g = fx.gate; ch.push(`agate=level_in=1:mode=downward:range=${lin(g.range)}:threshold=${lin(g.threshold)}:ratio=${D(g.ratio)}:attack=${D(g.attack)}:release=${D(g.release)}:makeup=1:knee=2.828427125:detection=rms:link=average`); }
    if (fx.comp.on) { const c = fx.comp; ch.push(`acompressor=level_in=1:mode=downward:threshold=${lin(c.threshold)}:ratio=${D(c.ratio)}:attack=${D(c.attack)}:release=${D(c.release)}:makeup=${lin(c.makeup)}:knee=${D(c.knee || 2.828427125)}:link=average:detection=rms:mix=1`); }
    let cur = inL; if (ch.length) { const o = L(); graph.push(`[${cur}]${ch.join(',')}[${o}]`); cur = o; }
    const taps = list => { const sp = list.map(L), d = L(), o = L(); graph.push(`[${cur}]asplit=${list.length + 1}[${d}]${sp.map(x => `[${x}]`).join('')}`);
      const outs = list.map((f, i) => { const x = L(); graph.push(`${f(sp[i])}[${x}]`); return x; });
      graph.push(`[${d}]${outs.map(x => `[${x}]`).join('')}amix=inputs=${list.length + 1}:duration=first:dropout_transition=0:normalize=0[${o}]`); cur = o; };
    if (fx.echo.on) { const S = Math.round(fx.echo.delay / 1000 * 48000); taps(Array.from({ length: AFX.ECHO_TAPS }, (_, k) => x => `[${x}]adelay=${S * (k + 1)}S|${S * (k + 1)}S,volume=${D(fx.echo.mix * Math.pow(fx.echo.feedback, k))}`)); }
    if (fx.reverb.on) { const p = `${tmp}\\${tag}_ir.wav`; await host.writeBinary(p, AFX.wav(AFX.ir(fx.reverb, 48000), 48000)); const ii = addInput('-i', p);
      taps([x => `[${x}][${ii}:a]afir=irnorm=-1:dry=1:wet=${D(fx.reverb.mix)}`]); }
    return cur;
  },
  /* ---------- the FX window (Audio page mixer strips) ---------- */
  panel(target, title, changed) {
    const fx = target.fx = AFX.of(target); let pushed = false;
    const pre = () => { if (!pushed) { App.undoStack.push({ label: 'audio fx', s: snapshot() }); App.redoStack = []; pushed = true; } };
    const done = live => { changed(); if (!live) { pushed = false; App.markDirty(); } draw(); };
    const tog = (o, label) => { const t = el('div', { class: 'toggle' + (o.on ? ' on' : '') }, el('span', null, label), el('span', { class: 'state' }, o.on ? 'On' : 'Off'));
      t.addEventListener('click', () => { pre(); o.on = !o.on; t.classList.toggle('on', o.on); t.lastChild.textContent = o.on ? 'On' : 'Off'; done(false); }); return t; };
    const num = (o, k, label, opt) => App.numProp(label, () => o[k], (v, live) => { pre(); o[k] = v; done(live); }, opt);
    const head = t => el('div', { class: 'section-head', style: 'margin:10px 0 4px' }, t);
    const curve = el('canvas', { width: 520, height: 120, style: 'width:520px;height:120px;background:#07090b;display:block' });
    function draw() { // the EQ's response, from the same biquads the preview runs
      const x = curve.getContext('2d'), W = curve.width, H = curve.height, F = new Float32Array(W), mag = new Float32Array(W), ph = new Float32Array(W), db = new Float32Array(W);
      for (let i = 0; i < W; i++) F[i] = 20 * Math.pow(1000, i / (W - 1));
      if (fx.eq.on) { const oc = new OfflineAudioContext(1, 128, 48000); for (const b of fx.eq.bands.filter(AFX.bandLive)) { const n = oc.createBiquadFilter(); n.type = b.type; n.frequency.value = b.f;
        if (b.type === 'peaking') { n.Q.value = b.q; n.gain.value = b.g; } else if (b.type.endsWith('shelf')) n.gain.value = b.g; else n.Q.value = 20 * Math.log10(Math.SQRT1_2); n.getFrequencyResponse(F, mag, ph); for (let i = 0; i < W; i++) db[i] += 20 * Math.log10(Math.max(mag[i], 1e-6)); } }
      x.fillStyle = '#07090b'; x.fillRect(0, 0, W, H); x.strokeStyle = '#1b222a'; x.fillStyle = '#6c7884'; x.font = '10px "Spline Sans Mono", Consolas, monospace';
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const px = Math.log(f / 20) / Math.log(1000) * (W - 1); x.beginPath(); x.moveTo(px, 0); x.lineTo(px, H); x.stroke(); x.fillText(f >= 1000 ? `${f / 1000}k` : String(f), px + 2, H - 3); }
      for (const g of [-12, 0, 12]) { const y = H / 2 - g / 18 * (H / 2); x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); x.fillText(`${g > 0 ? '+' : ''}${g}`, 2, y - 2); }
      x.strokeStyle = fx.eq.on ? Theme.css(1) : '#3a444e'; x.lineWidth = 2; x.beginPath(); for (let i = 0; i < W; i++) { const y = H / 2 - clamp(db[i], -18, 18) / 18 * (H / 2); i ? x.lineTo(i, y) : x.moveTo(i, y); } x.stroke(); x.lineWidth = 1;
    }
    // three controls share a band row, so each gets a short label column (Hz, dB, Q) and keeps room for its slider
    const compact = e => { e.style.gridTemplateColumns = '22px minmax(24px, 1fr) 56px 16px'; e.style.gap = '4px'; return e; };
    const bands = fx.eq.bands.map((b, i) => el('div', { style: 'display:grid;grid-template-columns:92px repeat(3, minmax(0, 1fr));gap:6px;align-items:center' },
      (() => { const t = el('button', { class: 'chip' + (b.on ? ' lit' : ''), onclick: () => { pre(); b.on = !b.on; t.classList.toggle('lit', b.on); done(false); } }, AFX.EQ_BANDS[i][1]); return t; })(),
      compact(num(b, 'f', 'Hz', { min: 20, max: 20000, step: 1, dec: 0 })), b.type === 'highpass' || b.type === 'lowpass' ? el('span') : compact(num(b, 'g', 'dB', { min: -18, max: 18, step: 0.1, dec: 1 })), b.type === 'peaking' ? compact(num(b, 'q', 'Q', { min: 0.1, max: 10, step: 0.01, dec: 2 })) : el('span')));
    const body = el('div', { style: 'display:grid;gap:4px;width:660px;max-width:100%;max-height:70vh;overflow:auto' },
      head('Equalizer'), tog(fx.eq, 'Equalizer'), curve, ...bands,
      head('Dynamics'), tog(fx.gate, 'Gate / expander'), num(fx.gate, 'threshold', 'Threshold dB', { min: -80, max: 0, step: 0.5, dec: 1 }), num(fx.gate, 'range', 'Range dB', { min: -80, max: 0, step: 0.5, dec: 1 }), num(fx.gate, 'ratio', 'Ratio', { min: 1, max: 20, step: 0.1, dec: 1 }), num(fx.gate, 'attack', 'Attack ms', { min: 0.1, max: 200, step: 0.1, dec: 1 }), num(fx.gate, 'release', 'Release ms', { min: 5, max: 2000, step: 1, dec: 0 }),
      tog(fx.comp, 'Compressor / limiter'), num(fx.comp, 'threshold', 'Threshold dB', { min: -60, max: 0, step: 0.5, dec: 1 }), num(fx.comp, 'ratio', 'Ratio', { min: 1, max: 20, step: 0.1, dec: 1 }), num(fx.comp, 'attack', 'Attack ms', { min: 0.1, max: 200, step: 0.1, dec: 1 }), num(fx.comp, 'release', 'Release ms', { min: 5, max: 2000, step: 1, dec: 0 }), num(fx.comp, 'makeup', 'Makeup dB', { min: 0, max: 24, step: 0.1, dec: 1 }), num(fx.comp, 'knee', 'Knee', { min: 1, max: 8, step: 0.01, dec: 2 }),
      head('Echo'), tog(fx.echo, 'Echo'), num(fx.echo, 'delay', 'Delay ms', { min: 10, max: 1200, step: 1, dec: 0 }), num(fx.echo, 'feedback', 'Repeats', { min: 0, max: 0.95, step: 0.01, dec: 2 }), num(fx.echo, 'mix', 'Level', { min: 0, max: 1, step: 0.01, dec: 2 }),
      head('Reverb'), tog(fx.reverb, 'Reverb'), num(fx.reverb, 'size', 'Decay s', { min: 0.2, max: 6, step: 0.05, dec: 2 }), num(fx.reverb, 'predelay', 'Pre-delay ms', { min: 0, max: 200, step: 1, dec: 0 }), num(fx.reverb, 'damp', 'Damping', { min: 0, max: 1, step: 0.01, dec: 2 }), num(fx.reverb, 'mix', 'Level', { min: 0, max: 1, step: 0.01, dec: 2 }));
    draw(); return popup(`Audio FX: ${title}`, body, [{ label: 'Close' }], { width: 'min(720px, calc(100vw - 32px))' }); // wide enough for the 660 px body
  }
};
