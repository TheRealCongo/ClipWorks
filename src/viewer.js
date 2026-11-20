// Playback engine: WebGL compositor for the program monitor, a Web Audio mixer, and the render plan
// (the per-clip layout after fades and dissolves) that the Deliver page reuses for ffmpeg.
'use strict';

/* ---------------- render plan (shared with export) ---------------- */
App.clipVideo = c => Object.assign({ opacity: 100, zoom: 1, x: 0, y: 0, rotation: 0, fadeIn: 0, fadeOut: 0, flipH: false }, c.video || {});
/* Stereoscopic 3D: a stereo clip is left-eye media whose m.stereoR names its right-eye media. One grade serves both eyes;
   c.stereo3d = { conv (project pixels between the eyes; + puts the picture behind the screen), swap }. The viewer and renders
   draw each eye as its own timeline (App.eyeTimeline) and combine them (side by side, top/bottom, anaglyph). */
App.STEREO_VIEWS = [['left', '3D: left eye'], ['right', '3D: right eye'], ['sbs', '3D: side by side'], ['tb', '3D: top / bottom'], ['anaglyph', '3D: anaglyph (color)'], ['anaglyphMono', '3D: anaglyph (mono)'], ['diff', '3D: difference']];
App.stereoView = 'left';
App.isStereo = c => { const m = c && c.type === 'media' ? App.media(c.mediaId) : null; return !!(m && m.stereoR && App.media(m.stereoR)); };
App.hasStereo = (tl = App.tl()) => tl.clips.some(App.isStereo);
App.eyeOf = (c, eye) => c.stereo3d && c.stereo3d.swap ? (eye === 'L' ? 'R' : 'L') : eye; // which eye's media this eye shows
App.eyeShift = (c, eye) => ((c.stereo3d && c.stereo3d.conv) || 0) / 2 * (eye === 'L' ? -1 : 1);
App.eyeTimeline = (tl, eye) => ({ ...tl, clips: tl.clips.map(c => {
  if (!App.isStereo(c)) return c; const m = App.media(c.mediaId), d = App.eyeShift(c, eye), v = App.clipVideo(c);
  const c2 = { ...c, mediaId: App.eyeOf(c, eye) === 'R' ? m.stereoR : c.mediaId, video: { ...v, x: v.x + d } };
  if (c.vkeys && c.vkeys.x) c2.vkeys = { ...c.vkeys, x: c.vkeys.x.map(k => [k[0], k[1] + d, ...k.slice(2)]) };
  return c2; }) });
App.clipAudio = c => Object.assign({ gain: 0, fadeIn: 0, fadeOut: 0 }, c.audio || {});
/* YUV matrices. The render follows the file's matrix tag (Rec.709 when there is none). Chromium only trusts the tags when primaries,
   transfer and matrix are all set; otherwise it guesses Rec.601 below 720 lines and Rec.709 from 720 up. When the two differ, the preview
   turns Chromium's RGB back into YCbCr with its matrix and out again with the file's (one 3x3 in the shader). */
const KRB = { bt709: [0.2126, 0.0722], bt601: [0.299, 0.114], bt2020: [0.2627, 0.0593] };
App.yuvMatrix = m => /470bg|170m|601/.test(m.colorSpace || '') ? 'bt601' : /2020/.test(m.colorSpace || '') ? 'bt2020' : 'bt709';
App.browserMatrix = m => m.colorSpace && m.colorPrimaries && m.colorTransfer && !/unknown|reserved/.test(m.colorSpace + m.colorPrimaries + m.colorTransfer) ? App.yuvMatrix(m) : (m.height >= 720 ? 'bt709' : 'bt601');
const yuvFixes = new Map();
App.yuvFix = m => {
  const a = App.browserMatrix(m), b = App.yuvMatrix(m); if (a === b) return null;
  const k = a + b; if (yuvFixes.has(k)) return yuvFixes.get(k);
  const toYuv = ([kr, kb]) => { const kg = 1 - kr - kb; return [[kr, kg, kb], [-kr / (2 * (1 - kb)), -kg / (2 * (1 - kb)), 0.5], [0.5, -kg / (2 * (1 - kr)), -kb / (2 * (1 - kr))]]; };
  const toRgb = ([kr, kb]) => { const kg = 1 - kr - kb; return [[1, 0, 2 * (1 - kr)], [1, -2 * (1 - kb) * kb / kg, -2 * (1 - kr) * kr / kg], [1, 2 * (1 - kb), 0]]; };
  const A = toRgb(KRB[b]), B = toYuv(KRB[a]), M = A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
  const col = new Float32Array([0, 1, 2].flatMap(j => [M[0][j], M[1][j], M[2][j]])); yuvFixes.set(k, col); return col; // column-major for GLSL
};
App.mediaFrames = (m, fps) => m.kind === 'image' ? Infinity : Math.floor(m.duration * fps);
// Source frames a clip can draw from: its media, the length of a compound clip's timeline, or unlimited for generators and stills.
App.srcFrames = c => c.type === 'media' ? App.mediaFrames(App.media(c.mediaId) || { duration: 0 }, App.fps()) : c.type === 'compound' ? App.tlEnd(App.project.timelines.find(t => t.id === c.tlId) || { clips: [] }) : Infinity;
App.hasHead = c => c.type === 'compound' || (c.type === 'media' && (App.media(c.mediaId) || {}).kind !== 'image'); // false: can extend before frame 0 freely
/* Keyframed transform: c.vkeys[param] = [[localFrame, value], ...], linear between keys (export uses the same rule). */
App.KEYABLE = ['zoom', 'x', 'y', 'rotation', 'opacity', 'crop0', 'crop1', 'crop2', 'crop3']; // cropN: one side of v.crop (left, right, top, bottom)
// keyframes are [frame, value, easing]; the easing shapes the move to the next key (linear, in, out, inout, hold)
/* A bezier ease ({ b: [x1, y1, x2, y2] }, like CSS cubic-bezier) is used as the straight-line path through 24 points of the true curve:
   renders (Exporter.keyExpr) use the same 24 points, so the viewer and the render agree exactly. */
App.bezierPts = b => { const k = b.join(','), m = App.bezierPts.cache || (App.bezierPts.cache = new Map()); if (m.has(k)) return m.get(k);
  const [x1, y1, x2, y2] = b, B = (p1, p2, s) => 3 * (1 - s) * (1 - s) * s * p1 + 3 * (1 - s) * s * s * p2 + s * s * s, out = [];
  for (let i = 0; i <= 24; i++) { let lo = 0, hi = 1; for (let n = 0; n < 40; n++) { const md = (lo + hi) / 2; if (B(x1, x2, md) < i / 24) lo = md; else hi = md; } out.push(B(y1, y2, (lo + hi) / 2)); }
  m.set(k, out); return out; };
App.ease = (ez, t) => ez && ez.b ? (s => { const p = clamp(t, 0, 1) * 24, i = Math.min(23, Math.floor(p)); return s[i] + (s[i + 1] - s[i]) * (p - i); })(App.bezierPts(ez.b)) : ez === 'hold' ? 0 : ez === 'in' ? t * t : ez === 'out' ? 1 - (1 - t) * (1 - t) : ez === 'inout' ? t * t * (3 - 2 * t) : t;
// a key's own value from its own frame on (a hold key changes there, as in renders; the next key's frame is the next segment's)
App.keyValue = (keys, f) => { if (!keys || !keys.length) return null; if (f <= keys[0][0]) return keys[0][1]; const n = keys.length; if (f >= keys[n - 1][0]) return keys[n - 1][1]; for (let i = 0; i < n - 1; i++) if (f >= keys[i][0] && f < keys[i + 1][0]) return lerp(keys[i][1], keys[i + 1][1], App.ease(keys[i][2], (f - keys[i][0]) / Math.max(1, keys[i + 1][0] - keys[i][0]))); return keys[0][1]; };
App.genCanvas = (c, W, H) => {
  const key = [c.gen, ...(c.colors || []), c.shape, c.size, c.soft, W, H].join('|'), cache = App.genCanvas.cache = App.genCanvas.cache || new Map(); if (cache.has(key)) return cache.get(key);
  const cv = el('canvas', { width: W, height: H }), x = cv.getContext('2d');
  if (c.gen === 'bars') { // 75% bars, reverse strip, then -I, white, +Q, black and a PLUGE
    const top = [[191, 191, 191], [191, 191, 0], [0, 191, 191], [0, 191, 0], [191, 0, 191], [191, 0, 0], [0, 0, 191]], mid = [[0, 0, 191], [19, 19, 19], [191, 0, 191], [19, 19, 19], [0, 191, 191], [19, 19, 19], [191, 191, 191]];
    const bw = W / 7, h1 = Math.round(H * 0.67), h2 = Math.round(H * 0.75);
    top.forEach((col, i) => { x.fillStyle = `rgb(${col})`; x.fillRect(Math.round(i * bw), 0, Math.ceil(bw), h1); });
    mid.forEach((col, i) => { x.fillStyle = `rgb(${col})`; x.fillRect(Math.round(i * bw), h1, Math.ceil(bw), h2 - h1); });
    const low = [[0, 33, 76, 1.25], [255, 255, 255, 1.25], [50, 0, 106, 1.25], [19, 19, 19, 1.25], [9, 9, 9, 1 / 3], [19, 19, 19, 1 / 3], [29, 29, 29, 1 / 3], [19, 19, 19, 1]]; let px = 0;
    for (const [r, g, b, w] of low) { x.fillStyle = `rgb(${r},${g},${b})`; x.fillRect(Math.round(px), h2, Math.ceil(w * bw), H - h2); px += w * bw; }
  } else if (c.gen === 'gray') { for (let i = 0; i < 11; i++) { const v = Math.round(i * 25.5); x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(Math.round(i * W / 11), 0, Math.ceil(W / 11), H); } }
  else if (c.gen === 'gradient') { // bilinear blend of the four corner colours
    const [tl, tr, bl, br] = (c.colors || []).map(h => [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16))), img = x.createImageData(W, H);
    for (let yy = 0; yy < H; yy++) { const v = yy / Math.max(1, H - 1); for (let xx = 0; xx < W; xx++) { const u = xx / Math.max(1, W - 1), i = (yy * W + xx) * 4; for (let k = 0; k < 3; k++) img.data[i + k] = Math.round((tl[k] * (1 - u) + tr[k] * u) * (1 - v) + (bl[k] * (1 - u) + br[k] * u) * v); img.data[i + 3] = 255; } }
    x.putImageData(img, 0, 0);
  } else { // window: a soft white shape on black, sized in picture heights
    x.fillStyle = '#000'; x.fillRect(0, 0, W, H); const r = (c.size || 0.5) * H / 2, sf = (c.soft || 0) * H, img = x.getImageData(0, 0, W, H);
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) { const dx = xx + 0.5 - W / 2, dy = yy + 0.5 - H / 2, d = c.shape === 'rect' ? Math.max(Math.abs(dx), Math.abs(dy)) - r : Math.hypot(dx, dy) - r;
      const t = sf > 0 ? clamp(0.5 - d / sf, 0, 1) : d <= 0 ? 1 : 0, v = Math.round(t * t * (3 - 2 * t) * 255), i = (yy * W + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; }
    x.putImageData(img, 0, 0);
  }
  if (cache.size > 16) cache.delete(cache.keys().next().value); cache.set(key, cv); return cv;
};
App.clipVideoAt = (c, lf) => { const v = App.clipVideo(c); if (c.vkeys) for (const k of App.KEYABLE) { const kv = App.keyValue(c.vkeys[k], lf); if (kv === null) continue; if (k.startsWith('crop')) { v.crop = (v.crop || [0, 0, 0, 0]).slice(); v.crop[+k[4]] = kv; } else v[k] = kv; } return v; };
/* One keyable property at a clip frame, and setting it where it is not keyed (cropN is a side of the crop). */
App.propAt = (c, k, lf) => { const v = App.clipVideoAt(c, lf); return k.startsWith('crop') ? (v.crop || [0, 0, 0, 0])[+k[4]] : v[k]; };
App.propSet = (c, k, val) => { const v = App.clipVideo(c); if (k.startsWith('crop')) { const cr = (v.crop || [0, 0, 0, 0]).slice(); cr[+k[4]] = val; c.video = Object.assign(v, { crop: cr }); } else c.video = Object.assign(v, { [k]: val }); };
App.clipGainAt = (c, lf) => { const k = c.akeys && c.akeys.gain; return k && k.length ? App.keyValue(k, lf) : App.clipAudio(c).gain; }; // clip volume, with keyframes
App.isKeyed = (c, k) => !!(c.vkeys && c.vkeys[k] && c.vkeys[k].length);
/* Speed: 100 = normal. Reverse plays the same source range backwards; freeze holds the first frame. */
/* Retime speed points: c.retime = [{ src, speed }] in source frames from c.in; c.retimeSrc = source frames covered.
   Each section plays at its own speed, so its length on the timeline is (source length / speed). */
App.retimeSegments = c => {
  if (!c.retime || !c.retime.length) return null; const pts = c.retime.slice().sort((a, b) => a.src - b.src), total = c.retimeSrc || c.dur;
  let t = 0; return pts.map((p, i) => { const L = Math.max(0, (i < pts.length - 1 ? pts[i + 1].src : total) - p.src), sp = Math.max(0.01, p.speed / 100), seg = { a: p.src, L, sp, t0: t, tl: L / sp }; t += L / sp; return seg; });
};
App.retimeDur = c => { const s = App.retimeSegments(c); return s ? Math.max(1, Math.round(s.reduce((n, x) => n + x.tl, 0))) : c.dur; };
App.retimeSrcAt = (c, local) => { // timeline frames from clip start -> source frames from c.in
  const segs = App.retimeSegments(c); if (!segs) return local;
  if (local <= 0) return local * segs[0].sp;
  for (const s of segs) if (local < s.t0 + s.tl) return s.a + (local - s.t0) * s.sp;
  const last = segs[segs.length - 1]; return last.a + last.L + (local - last.t0 - last.tl) * last.sp;
};
App.retimeSpeedAt = (c, local) => { const segs = App.retimeSegments(c); if (!segs) return null; for (const s of segs) if (local < s.t0 + s.tl) return s.sp; return segs[segs.length - 1].sp; };
/* Retime process (Inspector): how a speed-changed clip makes its in-between frames. Renders resample with these filters; the viewer,
   when it stops, shows the same frame made by ffmpeg (Engine.retimeFrame). */
App.RETIME_PROCS = [['nearest', 'Nearest'], ['blend', 'Frame blend'], ['flow', 'Optical flow'], ['flow+', 'Optical flow (enhanced)']];
App.needsRate = (c, fps) => { const s = App.clipSpeed(c), m = c.type === 'media' ? App.media(c.mediaId) : null; return !s.freeze && (s.retime || s.sp !== 1 || !!(m && m.fps && Math.abs(m.fps - fps) > 0.01)); };
App.rateFilter = (c, fps) => { const p = (App.needsRate(c, fps) && c.retimeProc) || 'nearest';
  return p === 'blend' ? `minterpolate=fps=${fps}:mi_mode=blend` : p === 'flow' ? `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=obmc:me_mode=bidir` : p === 'flow+' ? `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1` : `fps=${fps}`; };
// speed curves and reverse with a retime process: their in-between frames come from the render pipeline when the viewer stops
App.renderOnlyRate = c => { const s = App.clipSpeed(c); return (s.retime || s.reverse) && !!c.retimeProc && c.retimeProc !== 'nearest' && App.needsRate(c, App.fps()); };
App.clipSpeed = c => c.retime && c.retime.length ? { sp: 1, reverse: false, freeze: false, retime: true } : ({ sp: Math.max(0.01, (c.speed || 100) / 100), reverse: !!c.reverse, freeze: !!c.freeze });
App.srcFrame = (it, f) => { // source frame shown at timeline frame f for a plan item
  const c = it.clip, { sp, reverse, freeze, retime } = App.clipSpeed(c); if (freeze) return it.srcIn;
  if (retime) return (c.in || 0) + App.retimeSrcAt(c, f - c.start);
  if (reverse) return (c.in || 0) + Math.max(0, (c.dur - 1 - (f - c.start))) * sp;
  return it.srcIn + (f - it.s) * sp;
};
App.renderPlan = (tl = App.tl(), kind = 'video') => {
  const fps = tl.fps, items = [];
  const tracks = tl.tracks.filter(t => t.kind === kind);
  const order = kind === 'video' ? tracks.slice().reverse() : tracks; // bottom video track draws first
  order.forEach((t, z) => {
    const clips = tl.clips.filter(c => c.track === t.id && c.enabled !== false).sort((a, b) => a.start - b.start);
    for (const c of clips) {
      const v = kind === 'video' ? App.clipVideo(c) : App.clipAudio(c);
      items.push({ clip: c, track: t, z, s: c.start, e: c.start + c.dur, srcIn: c.in || 0, fadeIn: v.fadeIn || 0, fadeOut: v.fadeOut || 0 });
    }
  });
  for (const tr of (tl.transitions || [])) {
    const a = items.find(i => i.track.id === tr.track && i.e === tr.at), b = items.find(i => i.track.id === tr.track && i.s === tr.at && i !== a);
    if (!a || !b) continue;
    const type = tr.type || 'dissolve', half = Math.round(tr.dur / 2);
    if (type === 'dip') { a.fadeOut = Math.max(a.fadeOut, half); b.fadeIn = Math.max(b.fadeIn, half); a.fadeColor = b.fadeColor = tr.color || '#000000'; continue; } // fade through a color, no overlap
    if (type === 'flash') { a.flashOut = true; b.flashIn = true; continue; } // Exposure Flash: a brightness curve either side of the cut (FX.FLASH), no overlap
    const ma = a.clip.type === 'media' ? App.media(a.clip.mediaId) : null;
    const postAvail = ma ? Math.max(0, App.mediaFrames(ma, fps) - (a.srcIn + a.clip.dur)) : Infinity;
    const bHasHead = App.hasHead(b.clip); // stills and generators can extend freely
    const post = Math.min(half, postAvail), pre = bHasHead ? Math.min(half, b.srcIn) : half, span = pre + post, t0 = tr.at - pre;
    a.e += post;                       // outgoing clip runs past the cut
    b.s -= pre; b.srcIn -= bHasHead ? pre : 0; b.preroll = pre;
    if (kind === 'audio') { a.fadeOut = Math.max(a.fadeOut, span); b.fadeIn = Math.max(b.fadeIn, span); continue; } // crossfade: both ramps
    if (type === 'dissolve') b.fadeIn = Math.max(b.fadeIn, span);                           // incoming clip fades in over the outgoing one
    else { b.transIn = { type, t0, dur: span }; if (type === 'push') a.transOut = { type, t0, dur: span }; } // a clip can carry one incoming and one outgoing move
  }
  return items;
};
App.transProgress = (tr, f) => clamp((f - tr.t0 + 1) / (tr.dur + 1), 0, 1);
/* The plan plus the clips inside compound clips, each with a map from the outer frame to its own timeline's frame,
   a test for whether its compound clip is showing, and the outer track its sound plays through. */
App.flatPlan = (kind, tl = App.tl(), depth = 0, map = f => f, cond = () => true, bus = null, gain = 1) => {
  const out = [];
  for (const it of App.renderPlan(tl, kind)) {
    const c = it.clip;
    if (c.type === 'compound') {
      const inner = App.project.timelines.find(t => t.id === c.tlId); if (!inner || depth > 3) continue;
      const g = kind === 'audio' ? gain * dbToGain(App.clipAudio(c).gain) : gain;
      out.push(...App.flatPlan(kind, inner, depth + 1, f => map(f) - c.start + (c.in || 0), f => cond(f) && map(f) >= it.s && map(f) < it.e, bus || it.track.id, g));
    } else out.push({ it, map, cond, bus: bus || it.track.id, gain });
  }
  return out;
};
App.planAlpha = (it, f) => {
  let a = 1;
  if (it.fadeIn > 0 && f < it.s + it.fadeIn) a = Math.min(a, (f - it.s + 1) / (it.fadeIn + 1));
  if (it.fadeOut > 0 && f >= it.e - it.fadeOut) a = Math.min(a, (it.e - f) / (it.fadeOut + 1));
  return clamp(a, 0, 1);
};

/* ---------------- engine ---------------- */
/* Tetrahedral interpolation of a colour table, as ffmpeg's lut3d and haldclut do (trilinear filtering differs where a table bends sharply,
   e.g. into clipping). Tables are r fastest, so x = red, y = green, z = blue. */
const TETRA_GLSL = `
vec3 tetra(sampler3D t, vec3 c, float N) {
  vec3 p = clamp(c, 0.0, 1.0) * (N - 1.0), f = p - floor(p); ivec3 b = ivec3(floor(p)), e = min(b + 1, ivec3(int(N) - 1));
  vec3 c000 = texelFetch(t, b, 0).rgb, c111 = texelFetch(t, e, 0).rgb;
  if (f.r > f.g) {
    if (f.g > f.b) return (1.0 - f.r) * c000 + (f.r - f.g) * texelFetch(t, ivec3(e.x, b.y, b.z), 0).rgb + (f.g - f.b) * texelFetch(t, ivec3(e.x, e.y, b.z), 0).rgb + f.b * c111;
    if (f.r > f.b) return (1.0 - f.r) * c000 + (f.r - f.b) * texelFetch(t, ivec3(e.x, b.y, b.z), 0).rgb + (f.b - f.g) * texelFetch(t, ivec3(e.x, b.y, e.z), 0).rgb + f.g * c111;
    return (1.0 - f.b) * c000 + (f.b - f.r) * texelFetch(t, ivec3(b.x, b.y, e.z), 0).rgb + (f.r - f.g) * texelFetch(t, ivec3(e.x, b.y, e.z), 0).rgb + f.g * c111;
  }
  if (f.b > f.g) return (1.0 - f.b) * c000 + (f.b - f.g) * texelFetch(t, ivec3(b.x, b.y, e.z), 0).rgb + (f.g - f.r) * texelFetch(t, ivec3(b.x, e.y, e.z), 0).rgb + f.r * c111;
  if (f.b > f.r) return (1.0 - f.g) * c000 + (f.g - f.b) * texelFetch(t, ivec3(b.x, e.y, b.z), 0).rgb + (f.b - f.r) * texelFetch(t, ivec3(b.x, e.y, e.z), 0).rgb + f.r * c111;
  return (1.0 - f.g) * c000 + (f.g - f.r) * texelFetch(t, ivec3(b.x, e.y, b.z), 0).rgb + (f.r - f.b) * texelFetch(t, ivec3(e.x, e.y, b.z), 0).rgb + f.b * c111;
}`;
const VS = `#version 300 es
in vec2 p; uniform mat3 m; uniform bool flip; uniform bool flipV; out vec2 uv;
void main(){ uv = vec2(flip ? 0.5 - p.x : p.x + 0.5, flipV ? 0.5 + p.y : 0.5 - p.y); vec3 q = m * vec3(p, 1.0); gl_Position = vec4(q.xy, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; uniform sampler2D tex; uniform sampler3D lut; uniform bool useLut; uniform float lutSize; uniform float alpha; uniform vec4 solid; uniform bool isSolid; uniform bool useFix; uniform mat3 yfix;
uniform vec4 crop; uniform float cropSoft; // crop left, right, top, bottom in picture fractions
${TETRA_GLSL}
uniform int tmode; uniform float tprog; uniform vec2 vsize; uniform int comp; uniform sampler2D backdrop; // mask transition, composite mode
uniform mat3 sm; uniform bool useSm; uniform bool flipV; // stabilization: picture position -> source position (y down)
out vec4 o;
float ce(float d) { return cropSoft > 0.0 ? smoothstep(-0.5 * cropSoft, 0.5 * cropSoft, d) : step(0.0, d); }
float tmask() { // the incoming clip shows where this is 1 (frame space, y down); matches App.MASK_FX in the render
  if (tmode == 0) return 1.0; float W = vsize.x, H = vsize.y, X = gl_FragCoord.x, Y = H - gl_FragCoord.y, p = tprog;
  if (tmode == 1) return step(W * (1.0 - p), X); if (tmode == 2) return step(Y, H * p); if (tmode == 3) return step(H * (1.0 - p), Y);
  if (tmode == 4) return step(abs(X - W * 0.5), W * 0.5 * p); if (tmode == 5) return step(abs(Y - H * 0.5), H * 0.5 * p);
  if (tmode == 6) return step(length(vec2(X - W * 0.5, Y - H * 0.5)), p * length(vec2(W, H)) * 0.5);
  if (tmode == 7) { float a = atan(X - W * 0.5, -(Y - H * 0.5)); if (a < 0.0) a += 6.28318531; return step(a, 6.28318531 * p); }
  return step(mod(Y, H / 10.0), H / 10.0 * p);
}
vec3 blendc(vec3 s, vec3 b) { // s: this clip, b: what is under it; the same formulas as the render's blend expressions
  if (comp == 1) return min(s + b, 1.0); if (comp == 2) return max(b - s, 0.0); if (comp == 3) return s * b; if (comp == 4) return 1.0 - (1.0 - s) * (1.0 - b);
  if (comp == 5) return mix(2.0 * s * b, 1.0 - 2.0 * (1.0 - s) * (1.0 - b), step(0.5, b)); if (comp == 6) return mix(2.0 * s * b, 1.0 - 2.0 * (1.0 - s) * (1.0 - b), step(0.5, s));
  if (comp == 7) return (1.0 - 2.0 * s) * b * b + 2.0 * s * b; if (comp == 8) return max(s, b); if (comp == 9) return min(s, b); if (comp == 10) return abs(s - b); if (comp == 11) return s + b - 2.0 * s * b;
  if (comp == 12) return mix(min(vec3(1.0), b / max(1.0 - s, vec3(1e-5))), vec3(1.0), step(vec3(0.9999), s));
  return mix(1.0 - min(vec3(1.0), (1.0 - b) / max(s, vec3(1e-5))), vec3(0.0), step(s, vec3(0.0001)));
}
void main(){
  vec2 tuv = uv; float inside = 1.0;
  if (useSm) { vec3 s3 = sm * vec3(uv.x, flipV ? 1.0 - uv.y : uv.y, 1.0); vec2 s = s3.xy / s3.z; inside = step(0.0, s.x) * step(s.x, 1.0) * step(0.0, s.y) * step(s.y, 1.0); tuv = vec2(s.x, flipV ? 1.0 - s.y : s.y); }
  vec4 c = isSolid ? solid : texture(tex, tuv);
  if (useFix) c.rgb = clamp(yfix * c.rgb, 0.0, 1.0);
  if (useLut) c.rgb = tetra(lut, c.rgb, lutSize);
  if (comp > 0) c.rgb = blendc(clamp(c.rgb, 0.0, 1.0), texture(backdrop, gl_FragCoord.xy / vsize).rgb);
  o = vec4(c.rgb, inside * tmask() * c.a * alpha * ce(uv.x - crop.x) * ce(1.0 - crop.y - uv.x) * ce(uv.y - crop.z) * ce(1.0 - crop.w - uv.y));
}`;

/* Stereo views: both eyes (render targets, bottom-up) side by side or top/bottom (squeezed), as anaglyphs (red from the left eye,
   green and blue from the right; mono uses each eye's luma), or the difference between them. */
const STEREO_FS = `#version 300 es
precision highp float; uniform sampler2D L; uniform sampler2D R; uniform int mode; uniform vec2 size; out vec4 o;
void main() { vec2 u = gl_FragCoord.xy / size; vec3 c;
  if (mode == 1) c = u.x < 0.5 ? texture(L, vec2(u.x * 2.0, u.y)).rgb : texture(R, vec2(u.x * 2.0 - 1.0, u.y)).rgb;
  else if (mode == 2) c = u.y >= 0.5 ? texture(L, vec2(u.x, u.y * 2.0 - 1.0)).rgb : texture(R, vec2(u.x, u.y * 2.0)).rgb;
  else { vec3 l = texture(L, u).rgb, r = texture(R, u).rgb, w = vec3(0.2126, 0.7152, 0.0722);
    c = mode == 3 ? vec3(l.r, r.g, r.b) : mode == 4 ? vec3(dot(l, w), dot(r, w), dot(r, w)) : abs(l - r); }
  o = vec4(c, 1.0); }`;
/* Keyed-grade stage shader. Buffers hold the picture bottom-up; the source video texture is top-down (aTop).
   modes: 0 mix(A, lut(A), mask)  1 mix(B, lut(A), mask)  2 copy  3 mask only  4 highlight (A in colour where B, grey elsewhere)  5 mix(B, A, gain)
          6 qualifier key only  7 Gaussian blur of A along dir (the qualifier's matte blur, read back through KT) */
const SVS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p * 2.0, 0.0, 1.0); }`;
const SFS = `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D A; uniform sampler2D B; uniform sampler3D lut; uniform sampler3D key; uniform sampler2D KT; uniform bool useKeyTex; uniform bool keyInv; uniform vec2 dir; uniform float sigma;
uniform bool aTop; uniform bool useLut; uniform bool useKey; uniform float lutSize; uniform vec2 size; uniform int mode; uniform float gain; uniform bool useFix; uniform mat3 yfix;
uniform sampler2D AM; uniform bool useAM; uniform vec4 amP; uniform bool amInv; // AI matte: amP = (depth?, from, to, soft)
uniform sampler2D C; uniform bool useC; uniform int comb; uniform float amt; uniform int fxType; uniform vec4 fxP; uniform vec4 fxQ; uniform float fxSeed;
uniform highp sampler2DArray T; uniform int tk; uniform vec3 thra; uniform vec3 thrb; uniform int nlR; uniform int nlP; uniform vec3 nlScale; uniform vec3 nlMax;
${Grade.MASK_GLSL}
out vec4 o;
vec3 sampA(vec2 iu) { vec3 s = texture(A, aTop ? iu : vec2(iu.x, 1.0 - iu.y)).rgb; return useFix ? clamp(yfix * s, 0.0, 1.0) : s; } // by image position (y down)
vec3 q8(vec3 v) { return floor(clamp(v, 0.0, 1.0) * 255.0 + 0.5); } // the 8-bit value a render holds
${TETRA_GLSL}
vec3 lk(sampler3D t, vec3 c) { return tetra(t, c, lutSize); }
void main(){
  vec2 fc = gl_FragCoord.xy / size, iuv = vec2(fc.x, 1.0 - fc.y);
  vec3 a = texture(A, aTop ? iuv : fc).rgb; if (useFix) a = clamp(yfix * a, 0.0, 1.0);
  if (mode == 2) { o = vec4(a, 1.0); return; }
  if (mode == 18) { o = vec4(q8(a) / 255.0, 1.0); return; } // the 8-bit value a render holds between grade stages
  if (mode == 4) { o = vec4(mix(vec3(0.5), a, texture(B, fc).r), 1.0); return; }
  if (mode == 5) { o = vec4(mix(texture(B, fc).rgb, a, gain), 1.0); return; }
  if (mode == 6) { o = vec4(vec3(useKey ? lk(key, a).r : 1.0), 1.0); return; }
  if (mode == 7) { float s = max(sigma, 0.5), acc = 0.0, ws = 0.0; int r = int(min(ceil(3.0 * s), 64.0));
    for (int i = -64; i <= 64; i++) { if (i < -r || i > r) continue; float w = exp(-float(i * i) / (2.0 * s * s)); acc += w * texture(A, fc + dir * float(i) / size).r; ws += w; }
    o = vec4(vec3(acc / ws), 1.0); return; }
  if (mode == 13) { vec3 q = q8(a); float Y = dot(q, vec3(0.2126, 0.7152, 0.0722)); // to 8-bit Y'CbCr, BT.709 full range, as swscale rounds it (luma rounded, chroma floored)
    o = vec4(clamp(vec3(floor(Y + 0.5), floor((q.b - Y) / 1.8556 + 128.001), floor((q.r - Y) / 1.5748 + 128.001)), 0.0, 255.0) / 255.0, 1.0); return; }
  if (mode == 14) { vec3 y = q8(a); float cb = y.y - 128.0, cr = y.z - 128.0; // back to 8-bit RGB
    o = vec4(clamp(floor(vec3(y.x + 1.5748 * cr, y.x - 0.187324 * cb - 0.468124 * cr, y.x + 1.8556 * cb) + 0.5), 0.0, 255.0) / 255.0, 1.0); return; }
  if (mode == 15) { // non-local means per channel, as ffmpeg nlmeans: patch SSDs with edge-clamped patches, the centre at weight 1
    ivec2 P0 = ivec2(gl_FragCoord.xy), S = ivec2(size) - 1; vec3 tw = vec3(1.0), sm = q8(texelFetch(A, P0, 0).rgb);
    for (int oy = -4; oy <= 4; oy++) for (int ox = -4; ox <= 4; ox++) {
      if (abs(ox) > nlR || abs(oy) > nlR || (ox == 0 && oy == 0)) continue;
      ivec2 Q = P0 + ivec2(ox, oy); if (Q.x < 0 || Q.y < 0 || Q.x > S.x || Q.y > S.y) continue;
      vec3 ssd = vec3(0.0);
      for (int py = -2; py <= 2; py++) for (int px = -2; px <= 2; px++) { if (abs(px) > nlP || abs(py) > nlP) continue;
        vec3 d = q8(texelFetch(A, clamp(P0 + ivec2(px, py), ivec2(0), S), 0).rgb) - q8(texelFetch(A, clamp(Q + ivec2(px, py), ivec2(0), S), 0).rgb); ssd += d * d; }
      vec3 dd = min(ssd, nlMax), w = exp(-dd * nlScale) * (vec3(1.0) - step(nlMax, dd));
      tw += w; sm += w * q8(texelFetch(A, Q, 0).rgb);
    }
    o = vec4(clamp(floor(sm / tw + 0.5), 0.0, 255.0) / 255.0, 1.0); return; }
  if (mode == 16) { // adaptive temporal averaging, as ffmpeg atadenoise (parallel): outwards from the centre frame until a difference breaks a threshold
    ivec2 P0 = ivec2(gl_FragCoord.xy); vec3 c = q8(texelFetch(T, ivec3(P0, tk), 0).rgb), sum = c, n = vec3(1.0), alive = vec3(1.0), ls = vec3(0.0), rs = vec3(0.0);
    for (int i = 1; i <= 5; i++) { if (i > tk) break;
      vec3 L = q8(texelFetch(T, ivec3(P0, tk - i), 0).rgb), ld = abs(c - L); ls += ld; alive *= step(ld, thra) * step(ls, thrb); sum += alive * L; n += alive;
      vec3 R = q8(texelFetch(T, ivec3(P0, tk + i), 0).rgb), rd = abs(c - R); rs += rd; alive *= step(rd, thra) * step(rs, thrb); sum += alive * R; n += alive; }
    o = vec4(floor((sum + floor(n * 0.5)) / n) / 255.0, 1.0); return; }
  if (mode == 10) { float s = max(sigma, 0.5), ws = 0.0; vec3 acc = vec3(0.0); int r = int(min(ceil(3.0 * s), 64.0)); // colour Gaussian blur along dir
    for (int i = -64; i <= 64; i++) { if (i < -r || i > r) continue; float w = exp(-float(i * i) / (2.0 * s * s)); acc += w * sampA(iuv + dir * float(i) / size); ws += w; }
    o = vec4(acc / ws, 1.0); return; }
  if (mode == 11) { vec3 b = texture(B, fc).rgb, c2 = comb == 1 ? a + amt * (a - b) : comb == 2 ? a + amt * ((1.0 - (1.0 - a) * (1.0 - b)) - a) : comb == 4 ? mix(a, b, smoothstep(fxP.y, fxP.y + max(fxP.z, 1e-3), abs(iuv.y - fxP.x))) : comb == 5 ? a + amt * b.r * fxQ.xyz : a + amt * b; o = vec4(clamp(c2, 0.0, 1.0), 1.0); return; } // sharpen, mist, glow
  if (mode == 17) { float m = floor(texture(B, fc).r * 255.0 + 0.5) / 255.0; /* 8-bit, as the render stores it */ o = comb == 1 ? vec4(vec3(a.r * m), 1.0) : vec4(a, m); return; } // a key's matte: the picture's alpha, or multiplied into another matte
  if (mode == 12) { // point effects (FX.GLTYPE); the render's FX.graph says the same in ffmpeg
    vec2 iu = iuv; float asp = size.x / size.y; vec3 c = a;
    if (fxType == 1) { float d = length((iu - 0.5) * vec2(asp, 1.0)) / length(vec2(asp, 1.0) * 0.5); c = a * (1.0 - fxP.x * smoothstep(fxP.y, fxP.y + max(fxP.z, 1e-3), d)); }
    else if (fxType == 2) { vec2 q = gl_FragCoord.xy + fxSeed * vec2(37.0, 17.0); // uniform grain per channel, +-amount/2 (as ffmpeg's noise=allf=u)
      vec3 n = fract(sin(vec3(dot(q, vec2(12.9898, 78.233)), dot(q, vec2(39.3468, 11.135)), dot(q, vec2(73.156, 52.235)))) * 43758.5453); c = a + fxP.x * (n - 0.5); }
    else if (fxType == 3) { vec2 B = vec2(max(1.0, floor(fxP.x * size.y + 0.5))), px = floor(iu * size); c = sampA(min((floor(px / B) * B + floor(B * 0.5) + 0.5) / size, (size - 0.5) / size)); }
    else if (fxType == 4) { vec2 q = iu; if (fxP.x < 0.5) q.x = q.x < 0.5 ? q.x : 1.0 - q.x; else q.y = q.y < 0.5 ? q.y : 1.0 - q.y; c = sampA(q); }
    else if (fxType == 5) { vec2 p = (iu - 0.5) * size; float r2 = dot(p, p) / dot(size * 0.5, size * 0.5); vec2 q = p * (1.0 + fxP.x * r2) / size + 0.5; c = (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) ? vec3(0.0) : sampA(q); }
    else if (fxType == 6) { vec2 p = iu - 0.5; c = vec3(sampA(0.5 + p * (1.0 + fxP.x)).r, a.g, sampA(0.5 + p * (1.0 - fxP.x)).b); }
    else if (fxType == 7 || fxType == 8) { vec2 t = 1.0 / size; vec3 s00 = sampA(iu + t * vec2(-1.0, -1.0)), s10 = sampA(iu + t * vec2(0.0, -1.0)), s20 = sampA(iu + t * vec2(1.0, -1.0)), s01 = sampA(iu + t * vec2(-1.0, 0.0)),
        s21 = sampA(iu + t * vec2(1.0, 0.0)), s02 = sampA(iu + t * vec2(-1.0, 1.0)), s12 = sampA(iu + t * vec2(0.0, 1.0)), s22 = sampA(iu + t * vec2(1.0, 1.0));
      if (fxType == 7) { vec3 gx = -s00 - 2.0 * s01 - s02 + s20 + 2.0 * s21 + s22, gy = -s00 - 2.0 * s10 - s20 + s02 + 2.0 * s12 + s22; c = sqrt(gx * gx + gy * gy) * fxP.x; }
      else c = -2.0 * s00 - s10 - s01 + a + s21 + s12 + 2.0 * s22; }
    else if (fxType == 9) c = 1.0 - a;
    else if (fxType == 10) { float n = fxP.x; c = min(floor(clamp(a, 0.0, 1.0) * n), vec3(n - 1.0)) / (n - 1.0); }
    else if (fxType == 11) { float vis = asp > fxP.x ? step(abs(iu.x - 0.5) * asp, fxP.x * 0.5) : step(abs(iu.y - 0.5), asp / fxP.x * 0.5); c = a * vis; }
    else if (fxType == 12) c = max(a - fxP.x, 0.0) / max(1.0 - fxP.x, 1e-3); // glow threshold
    else if (fxType >= 13 && fxType <= 15) { c = vec3(0.0); vec2 C = fxP.yz, P = iu * size - C * size; // 24 taps: along a line, towards a centre, around a centre
      for (int i = 0; i < 24; i++) { float u = float(i) / 23.0;
        if (fxType == 13) c += sampA(iu + vec2(cos(fxP.y), sin(fxP.y)) * fxP.x * size.y * (u - 0.5) / size);
        else if (fxType == 14) c += sampA(C + (iu - C) * (1.0 - fxP.x * u));
        else { float t = fxP.x * (u - 0.5), cs = cos(t), sn = sin(t); c += sampA((C * size + vec2(P.x * cs - P.y * sn, P.x * sn + P.y * cs)) / size); } }
      c /= 24.0; }
    else if (fxType == 16) c = a * (1.0 - fxP.x * (0.5 - 0.5 * cos(6.2831853 * iu.y * size.y / max(fxP.y * size.y, 1.0)))); // scanlines
    else if (fxType == 17) { float b = floor(iu.y * fxP.y), on = step(1.0 - fxP.x, abs(sin(b * 1.7 + fxQ.x) * sin(b * 0.83 - fxQ.y + 0.5))); // glitch: fxQ the step's phases
      float off = on * sin(b * 3.1 + fxQ.z) * fxP.x * 0.08, sp = on * fxP.x * 0.01; c = vec3(sampA(vec2(iu.x + off + sp, iu.y)).r, sampA(vec2(iu.x + off, iu.y)).g, sampA(vec2(iu.x + off - sp, iu.y)).b); }
    else if (fxType == 18) { vec2 C = 0.5 * size, p = iu * size - C; float seg = 6.2831853 / max(fxP.x, 1.0), th = mod(atan(p.y, p.x) - fxP.y, seg); th = (th > seg * 0.5 ? seg - th : th) + fxP.y; c = sampA((C + length(p) * vec2(cos(th), sin(th))) / size); } // kaleidoscope
    else if (fxType == 19) { vec2 C = 0.5 * size, p = iu * size - C; float r = length(p), k = 1.0 + fxP.x * size.y * sin(6.2831853 * (r / max(fxP.y * size.y, 1.0) - fxP.z)) / max(r, 1e-6); c = sampA((C + p * k) / size); } // ripple
    else if (fxType >= 20 && fxType <= 24) { float l = dot(a, vec3(0.2126, 0.7152, 0.0722));
      if (fxType == 20) c = mix(a, mix(fxQ.xyz, fxP.xyz, l), fxP.w); // duotone
      else if (fxType == 21) c = mix(a, vec3(l), fxP.x); // black and white
      else if (fxType == 22) c = mix(a, min(vec3(dot(a, vec3(0.393, 0.769, 0.189)), dot(a, vec3(0.349, 0.686, 0.168)), dot(a, vec3(0.272, 0.534, 0.131))), 1.0), fxP.x); // sepia
      else if (fxType == 23) c = mix(a, min(l * fxP.xyz, 1.0), fxP.w); // tint
      else c = vec3(step(fxP.x, l)); } // threshold
    else if (fxType == 25) c = mix(a, 1.0 - a, step(fxP.x, a)); // solarize
    else if (fxType == 26) { vec2 C = 0.5 * size, u = (iu * size - C) / fxP.w; float cs = cos(fxP.z), sn = sin(fxP.z); c = sampA((C + vec2(u.x * cs + u.y * sn, -u.x * sn + u.y * cs) - fxP.xy * size.y) / size); } // camera shake
    else if (fxType == 27) c = a * fxP.x; // flicker, and the Exposure Flash transition's gain
    else if (fxType == 32) { // strip split (FX.STRIP): fxP = angle, open (0..1), opacity, punch-in; fxQ = width, horizontal, tilt, on. In picture heights;
      // the render builds the same shapes from rotated bands, so edges are boxes with one pixel of anti-aliasing
      float col = min(asp, 0.5625), hw = fxQ.x * col * 0.5 * fxP.y, px = 1.0 / size.y, ew = 3.0 / 1080.0 * min(asp, 1.0);
      vec2 n = vec2(cos(fxP.x), sin(fxP.x)), P = (iu - 0.5) * vec2(asp, 1.0), pv = vec2(fxQ.y > 0.5 ? 0.0 : -0.02 * col, 0.0), k = vec2(asp, 1.0);
      float d = dot(P - pv, n), over = 1.0 + 2.0 * (hw * abs(sin(fxQ.z)) + 0.002 * fxQ.w) / (fxQ.y > 0.5 ? asp : 1.0);
      vec3 hL = sampA((P + hw * n) / over / k + 0.5), hR = sampA((P - hw * n) / over / k + 0.5); // the halves, moved apart
      float l = clamp(dot(sampA(P / fxP.w / k + 0.5), vec3(0.2126, 0.7152, 0.0722)) * 1.35 - 0.225, 0.0, 1.0); // the strip: luma, contrast 1.35, -0.05
      c = mix(mix(hR, hL, clamp(-d / px + 0.5, 0.0, 1.0)), vec3(l), fxP.z * clamp((hw - abs(d)) / px + 0.5, 0.0, 1.0));
      c *= 1.0 - 0.55 * fxQ.w * clamp((ew - abs(abs(d) - hw)) / px + 0.5, 0.0, 1.0); // the dark hairline at each edge
    }
    else if (fxType == 33) { // bodycam (FX.bodycamMatrix): Lens Distortion's maths per channel (the rim fringe), one colour matrix, the lens circle
      vec2 p = (iu - 0.5) * size; float r2 = dot(p, p) / dot(size * 0.5, size * 0.5), z = 1.0 + fxP.x * max(asp * asp, 1.0) / (asp * asp + 1.0); // z: the long side's mid-edges stay on the picture, only corners fall away
      vec2 qr = p * (1.0 + (fxP.x + fxP.y) * r2) / z / size + 0.5, qg = p * (1.0 + fxP.x * r2) / z / size + 0.5, qb = p * (1.0 + (fxP.x - fxP.y) * r2) / z / size + 0.5;
      vec3 s = vec3(all(greaterThanEqual(qr, vec2(0.0))) && all(lessThanEqual(qr, vec2(1.0))) ? sampA(qr).r : 0.0,
                    all(greaterThanEqual(qg, vec2(0.0))) && all(lessThanEqual(qg, vec2(1.0))) ? sampA(qg).g : 0.0,
                    all(greaterThanEqual(qb, vec2(0.0))) && all(lessThanEqual(qb, vec2(1.0))) ? sampA(qb).b : 0.0);
      float lum = dot(s, vec3(0.2126, 0.7152, 0.0722)), rr = length(p), hd = length(size) * 0.5;
      c = clamp(fxQ.y * vec3(1.0 - 0.05 * fxQ.w, 1.0, 1.0 + 0.06 * fxQ.w) * mix(vec3(lum), s, fxQ.z), 0.0, 1.0); // as the render's colorchannelmixer, clipped there too
      c *= (1.0 - 0.14 * smoothstep(0.4 * hd, 0.8 * hd, rr)) * (1.0 - (1.0 - fxQ.x) * smoothstep((fxP.z - fxP.w * 0.5) * hd, (fxP.z + fxP.w * 0.5) * hd, rr));
    }
    else if (fxType >= 28 && fxType <= 31) { float y = dot(a, vec3(0.2126, 0.7152, 0.0722)); vec2 pc = vec2((a.b - y) / 1.8556, (a.r - y) / 1.5748), K = fxP.xy; float kn = max(length(K), 1e-4);
      if (fxType == 28) { float m = smoothstep(fxP.z, fxP.z + max(fxP.w, 1e-3), length(pc - K) / kn); c = vec3(m); } // chroma key matte
      else if (fxType == 29) { vec2 q = pc - max(dot(pc, K / kn), 0.0) * fxQ.x * K / kn; float R = y + 1.5748 * q.y, B2 = y + 1.8556 * q.x; c = vec3(R, (y - 0.2126 * R - 0.0722 * B2) / 0.7152, B2); } // spill removal
      else if (fxType == 30) { float m = smoothstep(fxP.x, fxP.x + max(fxP.y, 1e-3), y); c = vec3(fxP.z > 0.5 ? 1.0 - m : m); } // luma key matte
      else c = vec3(clamp((y - fxP.x) / max(1.0 - fxP.x, 1e-3), 0.0, 1.0)); } // halation threshold
    o = vec4(clamp(c, 0.0, 1.0), 1.0); return; }
  float m = winMask(iuv);
  if (useAM) { float d = texture(AM, iuv).r, k = amP.x > 0.5 ? smoothstep(amP.y - amP.w, amP.y, d) * (1.0 - smoothstep(amP.z, amP.z + amP.w, d)) : d; m *= amInv ? 1.0 - k : k; }
  if (useKeyTex) m *= texture(KT, fc).r; else if (useKey) m *= lk(key, a).r;
  if (keyInv) m = 1.0 - m; // outside node: the node's whole key turned inside out
  if (mode == 3) { o = vec4(vec3(m), 1.0); return; }
  vec3 g = mode == 8 ? texture(B, fc).rgb : useLut ? lk(lut, a) : a; // mode 8: a picture made by earlier passes, mixed in by this node's key
  o = vec4(mix(mode == 1 ? texture(B, fc).rgb : mode == 8 && useC ? texture(C, fc).rgb : a, g, m), 1.0);
}`;

const Engine = window.Engine = {
  canvas: null, gl: null, els: new Map(), images: new Map(), texs: new Map(), luts: new Map(),
  playing: false, rate: 1, loop: false, override: null, raf: 0, actx: null, tracksAudio: {}, lastDrawn: -1,

  init() {
    const c = this.canvas = el('canvas', { width: 1280, height: 720 });
    const gl = this.gl = c.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false, alpha: false, antialias: true });
    if (!gl) { toast('WebGL2 is unavailable; the viewer cannot draw.'); return; }
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
    const p = this.prog = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); gl.useProgram(p);
    this.u = {}; for (const n of ['m', 'tex', 'lut', 'useLut', 'lutSize', 'alpha', 'solid', 'isSolid', 'flip', 'flipV', 'useFix', 'yfix', 'crop', 'cropSoft', 'tmode', 'tprog', 'vsize', 'comp', 'backdrop', 'sm', 'useSm']) this.u[n] = gl.getUniformLocation(p, n);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.uniform1i(this.u.tex, 0); gl.uniform1i(this.u.lut, 1); gl.uniform1i(this.u.backdrop, 5);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.cbf = !!gl.getExtension('EXT_color_buffer_float'); // half-float buffers for keyed grades
    this.lutFmt = gl.getExtension('OES_texture_float_linear') ? gl.RGBA32F : gl.RGBA16F; // full-float colour tables where they can be filtered (the 36-point grid is not exact in half floats)
    this.sizeToProject();
    App.on('timeline', () => { this.gc(); this.request(); });
    App.on('project', () => { this.disposeAll(); this.sizeToProject(); this.request(); });
    App.on('grade', () => this.request());
    App.on('comp', () => this.request());
    App.on('playhead', () => { if (!this.playing) { this.syncPaused(); this.request(); } });
    this.loopTick = this.loopTick.bind(this);
  },
  sizeToProject() {
    const W = App.project ? App.project.width : 1920, H = App.project ? App.project.height : 1080, k = Math.min(1, 1280 / Math.max(W, H));
    this.canvas.width = Math.round(W * k); this.canvas.height = Math.round(H * k); this.scale = k;
  },
  attach(stage) { stage.prepend(this.canvas); this.request(); },

  /* ----- media elements ----- */
  elFor(item, kind, busId) { // busId: audio of a clip inside a compound plays through the compound clip's track
    const key = item.clip.id + ':' + kind + (kind === 'v' ? ':' + item.clip.mediaId : ''); // a stereo clip has one picture element per eye
    let rec = this.els.get(key);
    const m = App.media(item.clip.mediaId); if (!m) return null;
    const src = fileUrl(App.previewPath(m));
    if (rec && rec.src !== src) { this.dispose(key); rec = null; }
    if (!rec) {
      const e = kind === 'v' ? el('video', { preload: 'auto', playsinline: true }) : el('audio', { preload: 'auto' });
      e.crossOrigin = 'anonymous'; e.muted = kind === 'v'; e.src = src; // CORS-clean so WebGL and Web Audio may read it
      rec = { el: e, src, kind, ready: false };
      e.addEventListener('seeked', () => { if (!this.playing) this.request(); });
      e.addEventListener('loadeddata', () => { rec.ready = true; if (!this.playing) { this.syncPaused(); this.request(); } });
      e.addEventListener('error', () => { rec.error = true; this.request(); });
      if (kind === 'a') this.routeAudio(rec, busId || item.track.id, m.channels === 1);
      this.els.set(key, rec);
    }
    rec.used = performance.now();
    return rec;
  },
  imageFor(m) {
    let img = this.images.get(m.id);
    const src = fileUrl(App.previewPath(m));
    if (img && img.dataset.src !== src) img = null;
    if (!img) { img = new Image(); img.crossOrigin = 'anonymous'; img.onload = () => this.request(); img.dataset.src = src; img.src = src; this.images.set(m.id, img); }
    return img.complete && img.naturalWidth ? img : null;
  },
  dispose(key) { const r = this.els.get(key); if (!r) return; r.el.pause(); r.el.removeAttribute('src'); r.el.load(); if (r.node) try { r.node.disconnect(); } catch (e) {} this.els.delete(key); const t = this.texs.get(key.split(':')[0]); if (t) { this.gl.deleteTexture(t); this.texs.delete(key.split(':')[0]); } },
  disposeAll() { for (const k of [...this.els.keys()]) this.dispose(k); this.images.clear(); },
  gc() {
    const ids = new Set(App.project.timelines.flatMap(t => t.clips.map(c => c.id))), now = performance.now(); // includes clips inside compound clips
    for (const [k, r] of this.els) { if (!ids.has(k.split(':')[0]) || (now - r.used > 20000 && r.el.paused)) this.dispose(k); }
  },

  /* ----- audio graph ----- */
  ensureAudio() {
    if (this.actx) return;
    const a = this.actx = new AudioContext({ latencyHint: 'playback' });
    this.master = a.createGain(); this.masterSplit = a.createChannelSplitter(2); this.masterIn = a.createGain(); this.masterIn.connect(this.master); // main-bus FX go between masterIn and master
    this.masterAn = [a.createAnalyser(), a.createAnalyser()]; this.masterAn.forEach(n => n.fftSize = 1024);
    this.master.connect(a.destination); this.master.connect(this.masterSplit);
    this.masterSplit.connect(this.masterAn[0], 0); this.masterSplit.connect(this.masterAn[1], 1);
  },
  trackBus(id) {
    this.ensureAudio(); let t = this.tracksAudio[id];
    if (!t) {
      // clips > FX (fxIn..in) > fader (in) > balance (the render's linear pan law) > main bus
      const a = this.actx; t = { fxIn: a.createGain(), in: a.createGain(), bal: a.createChannelSplitter(2), gl: a.createGain(), gr: a.createGain(), merge: a.createChannelMerger(2), split: a.createChannelSplitter(2), an: [a.createAnalyser(), a.createAnalyser()], fxKey: '' };
      t.fxIn.channelCount = 2; t.fxIn.channelCountMode = 'explicit'; t.fxIn.channelInterpretation = 'speakers'; // mono on both sides, as renders upmix it
      t.an.forEach(n => n.fftSize = 1024); t.fxIn.connect(t.in); t.in.connect(t.bal); t.bal.connect(t.gl, 0); t.bal.connect(t.gr, 1); t.gl.connect(t.merge, 0, 0); t.gr.connect(t.merge, 0, 1);
      t.merge.connect(this.masterIn); t.merge.connect(t.split); t.split.connect(t.an[0], 0); t.split.connect(t.an[1], 1);
      this.tracksAudio[id] = t;
    }
    return t;
  },
  routeAudio(rec, trackId, mono) {
    this.ensureAudio();
    rec.node = this.actx.createMediaElementSource(rec.el); rec.gain = this.actx.createGain(); rec.trackId = trackId;
    if (mono) { const up = this.actx.createGain(); up.gain.value = Math.SQRT1_2; rec.node.connect(up); up.connect(rec.gain); } else rec.node.connect(rec.gain); // renders spread mono at -3 dB per side (ffmpeg's centre mix level)
    rec.gain.connect(this.trackBus(trackId).fxIn);
  },
  applyMix() {
    if (!this.actx) return;
    const tl = App.tl(), anySolo = tl.tracks.some(t => t.kind === 'audio' && t.solo);
    for (const t of tl.tracks.filter(t => t.kind === 'audio')) {
      const b = this.trackBus(t.id), on = !t.mute && (!anySolo || t.solo);
      const p = clamp((t.pan || 0) / 100, -1, 1); b.in.gain.value = on ? dbToGain(t.volume || 0) : 0; b.gl.gain.value = p > 0 ? 1 - p : 1; b.gr.gain.value = p < 0 ? 1 + p : 1;
      this.setBusFx(b, t.fx, b.fxIn, b.in);
      const sub = t.bus && (tl.buses || []).some(x => x.id === t.bus) ? this.subBus(t.bus) : null, dest = sub ? sub.in : this.masterIn; // routing: a submix bus or the main bus
      if (b.routed !== dest) { b.merge.disconnect(); b.merge.connect(b.split); b.merge.connect(dest); b.routed = dest; }
    }
    for (const x of tl.buses || []) { const s = this.subBus(x.id); s.fader.gain.value = dbToGain(x.volume || 0); this.setBusFx(s, x.fx, s.in, s.fader); }
    this.master.gain.value = dbToGain((tl.master && tl.master.volume) || 0);
    this.masterBus = this.masterBus || { fxKey: '' }; this.setBusFx(this.masterBus, tl.master && tl.master.fx, this.masterIn, this.master);
  },
  /* A submix bus: summed tracks > FX (in..fader) > fader > main bus; metered like a track (levels key 'sub:<id>'). */
  subBus(id) {
    const k = 'sub:' + id; let s = this.tracksAudio[k]; if (s) return s; const a = this.actx;
    s = this.tracksAudio[k] = { in: a.createGain(), fader: a.createGain(), split: a.createChannelSplitter(2), an: [a.createAnalyser(), a.createAnalyser()], fxKey: '' };
    s.in.channelCount = 2; s.in.channelCountMode = 'explicit'; s.an.forEach(n => n.fftSize = 1024);
    s.in.connect(s.fader); s.fader.connect(this.masterIn); s.fader.connect(s.split); s.split.connect(s.an[0], 0); s.split.connect(s.an[1], 1);
    return s;
  },
  /* A track's (or the main bus's) FX between two nodes, rebuilt only when its settings change (AFX). */
  async setBusFx(bus, fx, from, to) {
    const key = AFX.key(fx); if (key === bus.fxKey) return; bus.fxKey = key;
    if (key) await AFX.ready(this.actx); if (bus.fxKey !== key) return; // changed again while the worklet loaded
    from.disconnect(); if (bus.chain) bus.chain.nodes.forEach(n => n.disconnect()); bus.chain = null;
    if (!key) { from.connect(to); return; }
    bus.chain = AFX.build(this.actx, fx); from.connect(bus.chain.input); bus.chain.output.connect(to);
  },
  peak(an) { if (!this._buf) this._buf = new Float32Array(1024); an.getFloatTimeDomainData(this._buf); let m = 0; for (let i = 0; i < this._buf.length; i++) { const v = Math.abs(this._buf[i]); if (v > m) m = v; } return m; },
  levels() {
    const out = { tracks: {}, master: [0, 0] };
    if (!this.actx || !this.playing) return out;
    for (const [id, t] of Object.entries(this.tracksAudio)) out.tracks[id] = [this.peak(t.an[0]), this.peak(t.an[1])];
    out.master = [this.peak(this.masterAn[0]), this.peak(this.masterAn[1])];
    return out;
  },

  /* ----- timing ----- */
  frame() { return App.playhead; },
  play(rate = 1) {
    if (this.override && this.override.kind === 'still') return;
    this.ensureAudio(); if (this.actx.state === 'suspended') this.actx.resume();
    const end = App.tlEnd(); if (rate > 0 && App.playhead >= end - 1 && end > 0) App.setPlayhead(App.tl().inF ?? 0);
    this.rate = rate; this.playing = true; this.t0 = performance.now(); this.f0 = App.playhead; this.lastNow = 0; this.stallStart = 0;
    cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(this.loopTick); App.emit('transport');
  },
  pause() {
    this.playing = false; cancelAnimationFrame(this.raf);
    for (const r of this.els.values()) if (!r.el.paused) r.el.pause();
    this.syncPaused(); this.request(); App.emit('transport');
  },
  toggle() { this.playing ? this.pause() : this.play(1); },
  shuttle(dir) {
    if (dir === 0) return this.pause();
    if (!this.playing || Math.sign(this.rate) !== dir) return this.play(dir);
    const r = clamp(Math.abs(this.rate) * 2, 1, 8) * dir; this.play(r);
  },
  loopTick(now) {
    if (!this.playing) return;
    const dt = now - (this.lastNow || now); this.lastNow = now;
    if (this.stallStart && now - this.stallStart < 1500) this.t0 += dt; // hold the clock while media buffers (max 1.5 s)
    const fps = App.fps(); let f = this.f0 + Math.max(0, now - this.t0) / 1000 * fps * this.rate; // a frame's timestamp can precede the moment play was pressed
    const tl = App.tl(), end = App.tlEnd(), lo = this.loop && tl.inF != null ? tl.inF : 0, hi = this.loop && tl.outF != null ? tl.outF : end;
    if (f >= hi || f < 0) {
      if (this.loop && hi > lo) { this.t0 = now; this.f0 = lo; f = lo; }
      else { App.setPlayhead(clamp(Math.round(f), 0, Math.max(0, hi - 1)), { playing: true }); this.pause(); return; }
    }
    App.setPlayhead(Math.floor(f), { playing: true });
    const stalled = this.syncPlaying(Math.floor(f));
    this.stallStart = stalled ? (this.stallStart || now) : 0;
    this.draw(Math.floor(f));
    this.raf = requestAnimationFrame(this.loopTick);
  },
  /* Keep media elements following the clock. Returns true while an element that should be playing is still buffering,
     so the clock can wait for it. Re-seeks are rate-limited: seeking a lagging element empties its buffer and makes it lag again. */
  syncPlaying(f) {
    const fps = App.fps(), active = new Set(), fwd = this.rate === 1, now = performance.now(); let stalled = false;
    const follow = (r, target, live, rate) => {
      const el = r.el;
      // reverse and freeze clips can't stream backwards: they're stepped by seeking each frame
      if (!fwd || !live) { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - target) > 0.5 / fps && !el.seeking) el.currentTime = target; return; }
      if (el.playbackRate !== rate) el.playbackRate = rate;
      if (el.paused) { if (Math.abs(el.currentTime - target) > 0.05) { el.currentTime = target; r.lastSeek = now; } el.play().catch(() => {}); }
      else if (Math.abs(el.currentTime - target) > 0.3 * rate && !el.seeking && now - (r.lastSeek || 0) > 1000) { el.currentTime = target; r.lastSeek = now; }
      if (el.seeking || el.readyState < 3) stalled = true;
    };
    if (!this.override) {
      for (const w of App.flatPlan('video')) {
        const it = w.it, fl = w.map(f); if (!w.cond(f) || it.clip.type !== 'media' || fl < it.s - fps || fl >= it.e) continue;
        const m = App.media(it.clip.mediaId); if (!m || m.kind !== 'video') continue;
        const r = this.elFor(it, 'v'); if (!r || r.error) continue; active.add(r);
        const sp = App.clipSpeed(it.clip);
        follow(r, App.srcFrame(it, Math.max(fl, it.s)) / fps, fl >= it.s && !sp.reverse && !sp.freeze, sp.retime ? App.retimeSpeedAt(it.clip, fl - it.clip.start) : sp.sp); // retimed clips change rate per section
        for (const ei of this.eyeItems(it)) { const r2 = this.elFor(ei, 'v'); if (r2 && !r2.error) { active.add(r2); follow(r2, App.srcFrame(it, Math.max(fl, it.s)) / fps, fl >= it.s && !sp.reverse && !sp.freeze, sp.retime ? App.retimeSpeedAt(it.clip, fl - it.clip.start) : sp.sp); } }
      }
      this.applyMix();
      for (const w of App.flatPlan('audio')) {
        const it = w.it, fl = w.map(f); if (!w.cond(f) || it.clip.type !== 'media' || fl < it.s - fps || fl >= it.e) continue;
        const r = this.elFor(it, 'a', w.bus); if (!r || r.error) continue; active.add(r);
        const sp0 = App.clipSpeed(it.clip), sp = sp0.retime ? { ...sp0, sp: App.retimeSpeedAt(it.clip, fl - it.clip.start) } : sp0, audible = !sp.reverse && !sp.freeze && sp.sp >= 0.25 && sp.sp <= 4;
        r.gain.gain.value = fl >= it.s && audible ? dbToGain(App.clipGainAt(it.clip, fl - it.clip.start)) * w.gain * App.planAlpha(it, fl) : 0;
        follow(r, App.srcFrame(it, Math.max(fl, it.s)) / fps, fl >= it.s && audible, sp.sp);
      }
    }
    for (const r of this.els.values()) if (!active.has(r) && !r.el.paused) r.el.pause();
    return stalled;
  },
  /* For a stereo clip, plan items for the other eye's media the current 3D view shows (each eye has its own picture element). */
  eyeItems(it) {
    if (!App.isStereo(it.clip)) return []; const m = App.media(it.clip.mediaId), sv = App.stereoView, eyes = sv === 'left' ? ['L'] : sv === 'right' ? ['R'] : ['L', 'R'];
    const ids = [...new Set(eyes.map(e => App.eyeOf(it.clip, e) === 'R' ? m.stereoR : it.clip.mediaId))].filter(id => id !== it.clip.mediaId);
    return ids.map(id => ({ ...it, clip: { ...it.clip, mediaId: id } }));
  },
  syncPaused() {
    const f = App.playhead, fps = App.fps();
    if (this.override || !App.project) return;
    for (const w of App.flatPlan('video')) {
      const it = w.it, fl = w.map(f); if (!w.cond(f) || it.clip.type !== 'media' || fl < it.s || fl >= it.e) continue;
      const m = App.media(it.clip.mediaId); if (!m || m.kind !== 'video') continue;
      const r = this.elFor(it, 'v'); if (!r) continue;
      const target = (App.srcFrame(it, fl) + 0.05) / fps;
      for (const x of [r, ...this.eyeItems(it).map(ei => this.elFor(ei, 'v')).filter(Boolean)]) if (Math.abs(x.el.currentTime - target) > 0.4 / fps) x.el.currentTime = target;
    }
    // load the audio under the playhead now, so pressing play starts sound immediately
    for (const w of App.flatPlan('audio')) {
      const it = w.it, fl = w.map(f); if (!w.cond(f) || it.clip.type !== 'media' || fl < it.s || fl >= it.e) continue;
      const r = this.elFor(it, 'a', w.bus); if (!r) continue;
      const target = App.srcFrame(it, fl) / fps;
      if (Math.abs(r.el.currentTime - target) > 0.1) r.el.currentTime = target;
    }
  },

  /* ----- drawing ----- */
  request() { if (this.playing || this.pending || !this.gl) return; this.pending = true; requestAnimationFrame(() => { this.pending = false; this.draw(App.playhead); }); },
  texFor(key) { let t = this.texs.get(key); if (!t) { const gl = this.gl; t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); this.texs.set(key, t); } return t; },
  /* ----- keyed grades: the stages run as full-frame passes at source resolution (capped), in half-float buffers ----- */
  initStage() {
    const gl = this.gl, sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, SVS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, SFS)); gl.bindAttribLocation(p, gl.getAttribLocation(this.prog, 'p'), 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) console.error(gl.getProgramInfoLog(p));
    const u = {}; for (const n of ['A', 'B', 'lut', 'key', 'KT', 'useKeyTex', 'keyInv', 'dir', 'sigma', 'aTop', 'useLut', 'useKey', 'lutSize', 'size', 'mode', 'gain', 'useFix', 'yfix', 'nWin', 'wA', 'wB', 'wC', 'pts', 'aspect', 'AM', 'useAM', 'amP', 'amInv', 'C', 'useC', 'comb', 'amt', 'fxType', 'fxP', 'fxQ', 'fxSeed', 'T', 'tk', 'thra', 'thrb', 'nlR', 'nlP', 'nlScale', 'nlMax']) u[n] = gl.getUniformLocation(p, n);
    gl.useProgram(p); gl.uniform1i(u.A, 0); gl.uniform1i(u.lut, 1); gl.uniform1i(u.B, 2); gl.uniform1i(u.key, 3); gl.uniform1i(u.KT, 4); gl.uniform1i(u.AM, 5); gl.uniform1i(u.C, 6); gl.uniform1i(u.T, 7); gl.useProgram(this.prog);
    return (this.gstage = { p, u });
  },
  acquire(w, h) {
    const gl = this.gl, pool = this.gpool = this.gpool || []; let o = pool.find(x => !x.busy && x.w === w && x.h === h);
    if (!o) {
      for (const x of pool.filter(x => !x.busy && (x.w !== w || x.h !== h)).slice(0, Math.max(0, pool.length - 12))) { gl.deleteFramebuffer(x.fb); gl.deleteTexture(x.tex); pool.splice(pool.indexOf(x), 1); }
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      o = { fb, tex, w, h }; pool.push(o);
    }
    o.busy = true; return o;
  },
  release(o) { if (o && o.fb) o.busy = false; },
  keyTex(q) {
    const k = 'key|' + JSON.stringify(q); let t = this.luts.get(k); if (t) return t;
    const gl = this.gl, N = Grade.SIZE; t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t);
    gl.texImage3D(gl.TEXTURE_3D, 0, this.lutFmt, N, N, N, 0, gl.RGBA, gl.FLOAT, Grade.bakeKey(q));
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
    this.luts.set(k, t); return t;
  },
  nrArray(w, h, n) { // a layered buffer for temporal noise reduction (one layer per frame)
    const key = `${w}x${h}x${n}`; if (this._nrArr && this._nrArr.key === key) return this._nrArr;
    const gl = this.gl; if (this._nrArr) { gl.deleteTexture(this._nrArr.tex); this._nrArr.fbs.forEach(f => gl.deleteFramebuffer(f)); }
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA16F, w, h, n);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
    const fbs = Array.from({ length: n }, (_, i) => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, i); return f; });
    return (this._nrArr = { key, tex, fbs });
  },
  /* The frames either side of timeline frame f for temporal noise reduction, decoded as a render decodes them and held as textures.
     Clamped to the clip (a render starts the clip's frames there). Returns null until all are decoded; asks for a redraw when they are. */
  nrFrames(it, f, k, sw, sh) {
    const c = it.clip, m = App.media(c.mediaId); if (!m || m.kind !== 'video') return null;
    const [w, h] = this.procSize(sw, sh), fps = App.fps(), lo = Math.max(it.s, c.start), hi = Math.min(it.e, c.start + c.dur) - 1;
    const cache = this.nrCache || (this.nrCache = new Map()), out = []; let missing = false;
    for (let i = -k; i <= k; i++) {
      const sf = App.srcFrame(it, Math.min(hi, Math.max(lo, f + i))), key = `${m.path}|${sf}|${w}x${h}`, e = cache.get(key);
      if (e && e.tex) { cache.delete(key); cache.set(key, e); out.push(e.tex); continue; }
      missing = true; if (e) continue;
      const ent = { tex: null }; cache.set(key, ent);
      host.rgbFrameExact(m.path, Math.max(0, (sf - 0.25) / fps - (m.spanStart || 0)), w, h, !m.colorSpace).then(buf => {
        if (!buf || buf.byteLength < w * h * 3) { cache.delete(key); return; }
        const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, w * h * 3)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        ent.tex = t;
        for (const [k0, v0] of cache) { if (cache.size <= 33) break; if (v0.tex) { gl.deleteTexture(v0.tex); cache.delete(k0); } }
        this.request();
      }).catch(() => cache.delete(key));
    }
    return missing ? null : out;
  },
  /* A speed-changed clip's frame as the render makes it (frame blend, optical flow), for the stopped viewer. The window starts on a source
     frame that falls on the render's own frame grid (so the in-between phase matches), a few frames before. Returns a texture or null. */
  retimeFrame(it, f, m, sw, sh) {
    const c = it.clip, s = App.clipSpeed(c), fps = App.fps(); if (s.retime || s.reverse || s.freeze || !c.retimeProc || c.retimeProc === 'nearest' || !App.needsRate(c, fps)) return null;
    const [w, h] = this.procSize(sw, sh), j = f - it.s; let mm = Math.max(0, j - 2); while (mm > 0 && Math.abs(mm * s.sp - Math.round(mm * s.sp)) > 1e-6) mm--;
    const a = it.srcIn + mm * s.sp, rate = App.rateFilter(c, fps), key = `${m.path}|${a}|${j - mm}|${s.sp}|${rate}|${w}x${h}`;
    const cache = this.rtCache || (this.rtCache = new Map()), e = cache.get(key); if (e) return e.tex;
    const ent = { tex: null }; cache.set(key, ent);
    host.retimeFrame(m.path, a / fps - (m.spanStart || 0), j - mm, s.sp, rate, w, h, !m.colorSpace).then(buf => {
      if (!buf || buf.byteLength < w * h * 3) { cache.delete(key); return; }
      const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, w * h * 3)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      ent.tex = t; for (const [k0, v0] of cache) { if (cache.size <= 24) break; if (v0.tex) { gl.deleteTexture(v0.tex); cache.delete(k0); } }
      this.request();
    }).catch(() => cache.delete(key));
    return null;
  },
  /* Frames only ffmpeg can make (motion blur): when the viewer stops on one, a few frames around it go through the render pipeline at the
     viewer's size and the frame is shown as rendered. Until it is ready (and while playing) the viewer draws as usual, without the blur. */
  renderedFrame(f) {
    const tl = App.tl(), at = tl.clips.filter(c => c.enabled !== false && c.start <= f && f < c.start + c.dur);
    if (!at.some(c => (c.grade && Grade.allNodes(c.grade).some(n => n.enabled && Grade.nodeHasMB(n))) || App.renderOnlyRate(c))) return null;
    const cw = this.canvas.width, ch = this.canvas.height, key = JSON.stringify([f, cw, ch, App.project.outputSpace, tl.grade, at]);
    const rf = this.rf || (this.rf = { key: null, img: null, busy: false, want: null });
    if (rf.key === key && rf.img) return rf.img;
    rf.want = { f, key, cw, ch }; if (!rf.busy) this.renderFrameNow();
    return null;
  },
  async renderFrameNow() {
    const rf = this.rf, w = rf.want; rf.busy = true; rf.want = null; let tmp = null;
    try {
      tmp = await host.tempDir('render'); const a = Math.max(0, w.f - 3), b = Math.min(App.tlEnd(App.tl()), w.f + 2);
      await App.renderTimeline(Object.assign(Exporter.defaults(), { res: `${w.cw}x${w.ch}`, container: 'png', vcodec: 'png', audio: false, span: [a, b] }), App.tl(), `${tmp}\\rf.png`);
      const img = new Image(); img.crossOrigin = 'anonymous'; await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = fileUrl(`${tmp}\\rf\\rf_${String(w.f - a).padStart(6, '0')}.png`); });
      rf.key = w.key; rf.img = img; this.request();
    } catch (e) { console.warn('Rendered frame failed', e && e.message); }
    if (tmp) host.removeDir(tmp);
    rf.busy = false; if (rf.want) this.renderFrameNow();
  },
  procSize(sw, sh) { const k = Math.min(1, 1920 / Math.max(sw, sh)); return [Math.max(2, Math.round(sw * k)), Math.max(2, Math.round(sh * k))]; },
  /* One pass of the stage shader into a fresh buffer. A: input image ({tex, top, fix}); B: second image for blends. */
  stagePass(w, h, F, mode, A, B, opt = {}) {
    const gl = this.gl, G = this.gstage, u = G.u, o = opt.out || this.acquire(w, h);
    // make (or fetch) both 3D tables before binding units: creating one binds it to whatever unit is active
    const q = opt.node && opt.node.qual && opt.node.qual.on ? opt.node.qual : null, lt = opt.lut ? this.lutTex(opt.lut) : null, kt = q ? this.keyTex(q) : null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, o.fb);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, B ? B.tex : null);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, opt.keyTex ? opt.keyTex.tex : null); gl.uniform1i(u.useKeyTex, opt.keyTex ? 1 : 0);
    gl.uniform1i(u.keyInv, opt.node && opt.node.keyInv ? 1 : 0); gl.uniform2fv(u.dir, opt.dir || [0, 0]); gl.uniform1f(u.sigma, opt.sigma || 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, A ? A.tex : null);
    gl.uniform1i(u.aTop, A && A.top ? 1 : 0); gl.uniform1i(u.useFix, A && A.fix ? 1 : 0); if (A && A.fix) gl.uniformMatrix3fv(u.yfix, false, A.fix);
    gl.uniform1i(u.useLut, lt ? 1 : 0); if (lt) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, lt); }
    gl.uniform1i(u.useKey, kt ? 1 : 0); if (kt) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_3D, kt); }
    const P = opt.node ? Grade.packWindows(opt.node, F) : null; gl.uniform1i(u.nWin, P ? P.n : 0);
    if (P && P.n) { gl.uniform4fv(u.wA, P.A); gl.uniform4fv(u.wB, P.B); gl.uniform2fv(u.wC, P.C); gl.uniform2fv(u.pts, P.P); }
    const ai = opt.node && Grade.nodeHasAI(opt.node) ? opt.node.ai : null, am = ai ? this.aiTex(ai, F) : null; gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, am); gl.uniform1i(u.useAM, ai ? 1 : 0);
    if (ai) { gl.uniform4fv(u.amP, ai.kind === 'depth' ? [1, ai.lo, ai.hi, ai.soft] : [0, 0, 0, 0]); gl.uniform1i(u.amInv, ai.inv ? 1 : 0); }
    gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, opt.C ? opt.C.tex : null); gl.uniform1i(u.useC, opt.C ? 1 : 0);
    gl.uniform1i(u.comb, opt.comb || 0); gl.uniform1f(u.amt, opt.amt ?? 1); gl.uniform1i(u.fxType, opt.fx || 0); gl.uniform4fv(u.fxP, opt.p || [0, 0, 0, 0]); gl.uniform4fv(u.fxQ, opt.q || [0, 0, 0, 0]); gl.uniform1f(u.fxSeed, F % 997);
    if (mode === 16) { gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D_ARRAY, opt.T); gl.uniform1i(u.tk, opt.tk); gl.uniform3fv(u.thra, opt.thra); gl.uniform3fv(u.thrb, opt.thrb); }
    if (mode === 15) { gl.uniform1i(u.nlR, opt.nlR); gl.uniform1i(u.nlP, opt.nlP); gl.uniform3fv(u.nlScale, opt.nlScale); gl.uniform3fv(u.nlMax, opt.nlMax); }
    gl.uniform1i(u.mode, mode); gl.uniform1f(u.gain, opt.gain ?? 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); return o;
  },
  /* Runs a keyed grade on a source texture; returns the result buffer (release it after use). hl: node id to highlight. */
  runStages(src, sw, sh, cs, F, hl, fx = []) {
    const gl = this.gl; if (!this.gstage) this.initStage();
    const [w, h] = this.procSize(sw, sh), u = this.gstage.u;
    gl.useProgram(this.gstage.p); gl.disable(gl.BLEND); gl.viewport(0, 0, w, h);
    gl.uniform2f(u.size, w, h); gl.uniform1f(u.aspect, sw / sh); gl.uniform1f(u.lutSize, Grade.SIZE);
    const pass = (...a) => this.stagePass(w, h, F, ...a), free = x => this.release(x);
    let mask = null;
    const blurRGB = (t, sg) => { const hh = pass(10, t, null, { dir: [1, 0], sigma: sg }), vv = pass(10, hh, null, { dir: [0, 1], sigma: sg }); free(hh); return vv; };
    // blur, or a blur combined back with the picture: sharpen, mist, glow (glow blurs only what is above its threshold)
    const spatial = (L, kind, sg, amount, thr) => {
      if (kind === 'blur') return blurRGB(L, sg);
      let t = null; if (kind === 'glow') t = pass(12, L, null, { fx: 12, p: [thr || 0, 0, 0, 0] });
      const b = blurRGB(t || L, sg); free(t); const o = pass(11, L, b, { comb: kind === 'sharpen' ? 1 : kind === 'mist' ? 2 : 3, amt: amount }); free(b); return o;
    };
    const stl = Grade.stages(cs), nbIn = new Map(); let stageIdx = 0, quiet = false;
    const runList = (list, inp) => { let c = inp; for (const st of list) { const nx = st.group ? evalGroup(st, c) : evalPart(st, c); free(c); c = nx; } return c; };
    const neighbours = si => { // this stage's input in the frames either side (decoded when the viewer stops)
      if (!this.nb) return null; if (nbIn.has(si)) return nbIn.get(si);
      quiet = true; const list = stl.slice(0, si), r = this.nb.frames.map(t => runList(list, { tex: t, top: true })); quiet = false; nbIn.set(si, r); return r;
    };
    const denoise = (inp, nr) => {
      const P = Grade.nrParams(nr), Y0 = pass(13, inp); let Yc = Y0;
      const nbs = P.k ? neighbours(stageIdx) : null;
      if (nbs) { const n = 2 * P.k + 1, arr = this.nrArray(w, h, n), off = (nbs.length - n) / 2;
        for (let i = 0; i < n; i++) this.stagePass(w, h, F, 13, nbs[off + i], null, { out: { fb: arr.fbs[i] } });
        gl.viewport(0, 0, w, h); Yc = pass(16, Y0, null, { T: arr.tex, tk: P.k, thra: P.thra, thrb: P.thrb }); }
      if (P.spatial) { const s = pass(15, Yc, null, { nlR: (P.r - 1) / 2, nlP: (P.p - 1) / 2, nlScale: P.scale, nlMax: P.max }); if (Yc !== Y0) free(Yc); Yc = s; }
      const o = pass(14, Yc); if (Yc !== Y0) free(Yc); free(Y0);
      if (!P.blend) return o;
      const orig = inp.fb ? inp : pass(2, inp), b = pass(5, o, orig, { gain: 1 - P.blend }); if (orig !== inp) free(orig); free(o); return b;
    };
    const keyed = (pt, inp0, base) => {
      if (!(Grade.nodeHasNR(pt.node) && pt.node.nr)) return keyedCore(pt, inp0, base);
      /* a keyed node's NR stays inside its key: outside is the node's input, as a framebuffer like any second input */
      const own = !base && Grade.nodeHasMask(pt.node) ? (inp0.fb ? inp0 : pass(2, inp0)) : null, d = denoise(inp0, pt.node.nr), r = keyedCore(pt, d, base || own); free(d); if (own && own !== inp0) free(own); return r;
    };
    const keyedCore = (pt, inp, base) => {
      const q = pt.node.qual && pt.node.qual.on ? pt.node.qual : null, sg = Grade.keySigma(q, h); let kb = null;
      if (sg > 0.3) { const k0 = pass(6, inp, null, { node: pt.node }), k1 = pass(7, k0, null, { dir: [1, 0], sigma: sg }); free(k0); kb = pass(7, k1, null, { dir: [0, 1], sigma: sg }); free(k1); } // matte blur
      if (hl && pt.node.id === hl && !mask && !quiet) mask = pass(3, inp, null, { node: pt.node, keyTex: kb });
      const sp = Grade.nodeHasSpatial(pt.node) && pt.node.blur;
      if (sp) { // the node's correction, then its blur palette, then its key
        const L = pass(0, inp, null, { lut: pt.lut }), Sx = spatial(L, sp.mode || 'blur', Math.max(0.3, FX.sigma(sp.radius, h)), sp.amount ?? 1); free(L);
        if (!Grade.nodeHasMask(pt.node)) { free(kb); return Sx; }
        const o = pass(8, inp, Sx, { node: pt.node, keyTex: kb, C: base }); free(Sx); free(kb); return o;
      }
      const o = pass(base ? 1 : 0, inp, base, { lut: pt.lut, node: pt.node, keyTex: kb }); free(kb); return o;
    };
    const evalPart = (pt, inp) => pt.group ? evalGroup(pt, inp) : pt.node ? keyed(pt, inp) : pass(0, inp, null, { lut: pt.lut });
    const evalGroup = (g, inp) => {
      if (!g.parts.length) return pass(2, inp);
      if (g.group === 'parallel') { let acc = evalPart(g.parts[0], inp); for (let i = 1; i < g.parts.length; i++) { const r = evalPart(g.parts[i], inp), nx = pass(5, r, acc, { gain: 1 / (i + 1) }); free(r); free(acc); acc = nx; } return acc; }
      let s0 = 0; g.parts.forEach((pt, i) => { if (!pt.node) s0 = i; }); // layer mixer: the top unkeyed input covers everything under it
      let acc = evalPart(g.parts[s0], inp);
      for (const pt of g.parts.slice(s0 + 1)) { const nx = keyed(pt, inp, acc); free(acc); acc = nx; }
      return acc;
    };
    let cur = src;
    const q8s = cs && cs.cm && cs.cm !== 'display'; // managed modes carry log values between stages: round them as the render's 8-bit stages do
    stl.forEach((st, si) => { stageIdx = si; let nx = st.group ? evalGroup(st, cur) : evalPart(st, cur); free(cur); if (q8s) { const q = pass(18, nx); free(nx); nx = q; } cur = nx; });
    for (const r of nbIn.values()) r.forEach(free);
    const t = F / App.fps(); let matte = null; // F is the clip's own frame
    for (const e of fx) { // the clip's effects, after its grade (FX.uni: their shader numbers at this time)
      const p = e.p, sg = FX.sigma(p.radius || 0, h), V = FX.uni(e, t); let nx = null;
      if (e.type === 'gblur') nx = sg > 0.3 ? spatial(cur, 'blur', sg) : null;
      else if (e.type === 'sharpen' || e.type === 'glow' || e.type === 'mist') nx = spatial(cur, e.type, Math.max(0.3, sg), p.amount, p.threshold);
      else if (e.type === 'tiltshift') { const b = blurRGB(cur, Math.max(0.3, sg)); nx = pass(11, cur, b, { comb: 4, p: [p.center, p.focus, p.soft, 0] }); free(b); }
      else if (e.type === 'halation') { const th = pass(12, cur, null, { fx: 31, p: [p.threshold, 0, 0, 0] }), b = blurRGB(th, Math.max(0.3, sg)); free(th); nx = pass(11, cur, b, { comb: 5, amt: p.amount, q: FX.HALO.concat(0) }); free(b); }
      else if (FX.LIST[e.type].key) { // the matte is kept for the end (as alpha); spill removal changes the picture
        const m = pass(12, cur, null, { fx: V.matte, p: V.p, q: V.q }); if (matte) { const mm = pass(17, matte, m, { comb: 1 }); free(matte); free(m); matte = mm; } else matte = m;
        if (V.fx) nx = pass(12, cur, null, { fx: V.fx, p: V.p, q: V.q }); }
      else if (FX.GLTYPE[e.type]) nx = pass(12, cur, null, { fx: FX.GLTYPE[e.type], p: V.p, q: V.q });
      if (nx) { free(cur); cur = nx; }
    }
    if (matte) { const nx = pass(17, cur, matte); free(cur); free(matte); cur = nx; }
    if (mask) { const nx = pass(4, cur, mask); free(cur); free(mask); cur = nx; }
    gl.useProgram(this.prog); gl.enable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbStack && this.fbStack.length ? this.fbStack[this.fbStack.length - 1] : null); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    return cur;
  },
  /* Grade what is already drawn (the timeline grade, adjustment clips): copy the frame, then draw it back through the grade. */
  /* Per-clip extras for the next draws: a mask transition [type, progress] and a composite mode (index into App.COMPOSITES). */
  setFx(tm, cm) {
    const gl = this.gl, cw = this.canvas.width, ch = this.canvas.height, u = this.u;
    gl.uniform1i(u.tmode, tm ? tm[0] : 0); gl.uniform1f(u.tprog, tm ? tm[1] : 0); gl.uniform2f(u.vsize, cw, ch); gl.uniform1i(u.comp, cm > 0 ? cm : 0);
    if (cm > 0) { // what is under the clip, for the blend
      let t = this.backTex; if (!t) { t = this.backTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); }
      gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, t); gl.copyTexImage2D(gl.TEXTURE_2D, 0, this.fbStack && this.fbStack.length ? gl.RGBA : gl.RGB, 0, 0, cw, ch, 0); gl.activeTexture(gl.TEXTURE0);
    }
  },
  gradeDrawn(spec, F, hl, alpha = 1, fx = []) {
    const gl = this.gl, cw = this.canvas.width, ch = this.canvas.height; let t = this.copyTex;
    if (!t) { t = this.copyTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); const inFbo = this.fbStack && this.fbStack.length; gl.copyTexImage2D(gl.TEXTURE_2D, 0, inFbo ? gl.RGBA : gl.RGB, 0, 0, cw, ch, 0); // bottom-up, like the stage buffers; the canvas itself has no alpha
    if ((Grade.hasMasks(spec.grade) || fx.length) && this.cbf) { const out = this.runStages({ tex: t, top: false }, cw, ch, spec, F, hl, fx); this.drawSource(null, cw, ch, App.clipVideo({}), alpha, null, { full: true, tex: out.tex }); this.release(out); }
    else this.drawSource(null, cw, ch, App.clipVideo({}), alpha, spec, { full: true, tex: t });
  },
  drawGraded(src, srcW, srcH, v, alpha, cs, opts, F) {
    const hl = this.highlight && opts.clip && this.highlight.clipId === opts.clip.id ? this.highlight.nodeId : null;
    const fx = FX.active(opts.clip).concat(FX.flashAt(opts.it || opts.flash, opts.f, App.fps())); // opts.flash: the plan item for clips that aren't video
    if ((!cs || !Grade.hasMasks(cs.grade)) && !fx.length || !this.cbf) return this.drawSource(src, srcW, srcH, v, alpha, cs, opts.srcTex ? { ...opts, tex: opts.srcTex } : opts);
    let input; const gl = this.gl, kNR = !this.playing && opts.it ? Grade.nrFrames(cs) : 0, nb = kNR ? this.nrFrames(opts.it, opts.f, kNR, srcW, srcH) : null;
    this.nb = nb ? { frames: nb } : null;
    if (nb) input = { tex: nb[kNR], top: true }; // the frames either side are decoded as renders decode them; so is this one
    else if (opts.srcTex) input = { tex: opts.srcTex, top: !!opts.texTop }; // a compound clip's buffer, or a frame made by ffmpeg
    else { const t = this.texFor(opts.texKey); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch (e) { return; } input = { tex: t, top: true, fix: opts.fix }; }
    const out = this.runStages(input, srcW, srcH, cs, F, hl, fx); this.nb = null;
    this.drawSource(null, srcW, srcH, v, alpha, null, { tex: out.tex, full: opts.full, sm: opts.sm }); this.release(out); // the main program keeps this clip's transition and composite settings
  },
  /* A node's window mask as a grey image (the render feeds these to ffmpeg, so its keys match the viewer). */
  /* The AI matte's picture at source frame F as a texture (black while its file loads; the viewer redraws when it has it). */
  aiTex(ai, F) {
    const gl = this.gl, d = AI.matteFrame(ai, F), k = d ? ai.file + '|' + AI.matteIndex(ai, F) : 'none'; gl.activeTexture(gl.TEXTURE5); if (!this.amTex) this.amTex = gl.createTexture(); /* its own unit: binding elsewhere would replace an input */
    gl.bindTexture(gl.TEXTURE_2D, this.amTex); if (this.amKey === k) return this.amTex; this.amKey = k;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, d ? ai.w : 1, d ? ai.h : 1, 0, gl.RED, gl.UNSIGNED_BYTE, d || new Uint8Array(1)); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
    return this.amTex;
  },
  maskImage(node, F, sw, sh) {
    const gl = this.gl; if (!this.gstage) this.initStage();
    const [w, h] = this.procSize(sw, sh), u = this.gstage.u, onlyWin = { ...node, qual: null, keyInv: false };
    gl.useProgram(this.gstage.p); gl.disable(gl.BLEND); gl.viewport(0, 0, w, h); gl.uniform2f(u.size, w, h); gl.uniform1f(u.aspect, sw / sh);
    const o = this.stagePass(w, h, F, 3, null, null, { node: onlyWin }), px = new Float32Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px); this.release(o);
    gl.useProgram(this.prog); gl.enable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const c = el('canvas', { width: w, height: h }), x = c.getContext('2d'), img = x.createImageData(w, h);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) { const v = Math.round(clamp(px[((h - 1 - yy) * w + xx) * 4], 0, 1) * 255), i = (yy * w + xx) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; } // buffers are bottom-up
    x.putImageData(img, 0, 0); return c;
  },
  lutTex(spec) { // spec = grade + input space + output space (a bare grade also works)
    if (spec && spec.nodes) spec = Grade.spec(spec); if (Grade.specNeutral(spec)) return null;
    const k = Grade.key(spec); let t = this.luts.get(k);
    if (!t) {
      const gl = this.gl, N = spec.size || Grade.SIZE; t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texImage3D(gl.TEXTURE_3D, 0, this.lutFmt, N, N, N, 0, gl.RGBA, gl.FLOAT, Grade.bake(spec));
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, p, gl.LINEAR);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, p, gl.CLAMP_TO_EDGE);
      if (this.luts.size > 40) { const [k0, t0] = this.luts.entries().next().value; gl.deleteTexture(t0); this.luts.delete(k0); }
      this.luts.set(k, t);
    }
    return t;
  },
  quad(srcW, srcH, v, full) {
    // project pixels -> NDC. Fit source inside the frame, then apply zoom, rotation and position.
    const W = App.project.width, H = App.project.height;
    const s = full ? 1 : Math.min(W / srcW, H / srcH);
    const w = (full ? W : srcW * s) * v.zoom, h = (full ? H : srcH * s) * v.zoom, a = v.rotation * Math.PI / 180; // positive = counter-clockwise
    const sx = 2 / W, sy = 2 / H, cos = Math.cos(a), sin = Math.sin(a);
    // Rotate in pixel space (no aspect skew), then pixels -> NDC. Column-major mat3; project y grows downward.
    return new Float32Array([cos * w * sx, sin * w * sy, 0, -sin * h * sx, cos * h * sy, 0, v.x * sx, -v.y * sy, 1]);
  },
  drawSource(src, srcW, srcH, v, alpha, grade, opts = {}) {
    const gl = this.gl;
    gl.uniformMatrix3fv(this.u.m, false, this.quad(srcW, srcH, v, opts.full));
    gl.uniform1i(this.u.useFix, opts.fix ? 1 : 0); if (opts.fix) gl.uniformMatrix3fv(this.u.yfix, false, opts.fix);
    gl.uniform1i(this.u.useSm, opts.sm ? 1 : 0); if (opts.sm) gl.uniformMatrix3fv(this.u.sm, false, opts.sm);
    gl.uniform1f(this.u.alpha, alpha); gl.uniform1i(this.u.flip, v.flipH ? 1 : 0); gl.uniform1i(this.u.flipV, opts.tex && !opts.texTop ? 1 : 0); // render targets are stored bottom-up
    const cr = v.crop || [0, 0, 0, 0]; gl.uniform4f(this.u.crop, cr[0], cr[1], opts.tex && !opts.texTop ? cr[3] : cr[2], opts.tex && !opts.texTop ? cr[2] : cr[3]); gl.uniform1f(this.u.cropSoft, v.cropSoft || 0);
    if (opts.solid) { gl.uniform1i(this.u.isSolid, 1); gl.uniform4fv(this.u.solid, opts.solid); }
    else if (opts.tex) { gl.uniform1i(this.u.isSolid, 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, opts.tex); }
    else {
      gl.uniform1i(this.u.isSolid, 0);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texFor(opts.texKey));
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch (e) { return; }
    }
    const lt = grade ? this.lutTex(grade) : null;
    gl.uniform1i(this.u.useLut, lt ? 1 : 0);
    if (lt) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, lt); gl.uniform1f(this.u.lutSize, (grade && grade.size) || Grade.SIZE); }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  },
  draw(f) {
    const gl = this.gl; if (!gl || !App.project) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    const ov = this.override;
    if (ov) {
      const m = App.media(ov.mediaId); if (!m) return;
      if (m.kind === 'image') { const img = this.imageFor(m); if (img) this.drawSource(img, img.naturalWidth, img.naturalHeight, App.clipVideo({}), 1, Grade.spec(ov.grade, m.inputSpace, App.project.outputSpace), { texKey: 'ov_' + m.id }); }
      this.lastDrawn = f; App.emit('drawn'); return;
    }
    const sv = App.hasStereo() ? App.stereoView : null;
    if (sv && sv !== 'left' && sv !== 'right') { // both eyes into their own buffers, then combined
      const tex = ['L', 'R'].map(e => { const o = this.fbo('eye' + e); this.fbStack = this.fbStack || []; this.fbStack.push(o.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, o.fb); gl.viewport(0, 0, o.w, o.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        this.drawFrame(f, App.eyeTimeline(App.tl(), e)); this.fbStack.pop(); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); return o.tex; });
      this.combineEyes(sv, tex[0], tex[1]);
    } else this.drawFrame(f, sv ? App.eyeTimeline(App.tl(), sv === 'right' ? 'R' : 'L') : App.tl());
    this.drawOver(f);
  },
  /* One eye's (or a mono) frame: the timeline, its grade and the HDR signal. */
  drawFrame(f, tl) {
    const gl = this.gl, rb = this.playing || tl !== App.tl() ? null : this.renderedFrame(f);
    if (rb) this.drawSource(rb, rb.naturalWidth, rb.naturalHeight, App.clipVideo({}), 1, null, { full: true, texKey: '__rendered' }); // made by the render pipeline itself
    else {
      this.drawPlan(tl, f, 0);
      const tsp = App.timelineSpec(); if (tsp) this.gradeDrawn(tsp, f, this.highlight && this.highlight.clipId === 'timeline' ? this.highlight.nodeId : null);
      const hsp = App.hdrSpec(); if (hsp) this.gradeDrawn(hsp, f, null); // the HDR signal, as it looks without an HDR monitor
    }
  },
  /* Both eyes in one picture, as the stereo views (and the render's stereo outputs) show them. */
  combineEyes(sv, tL, tR) {
    const gl = this.gl;
    if (!this.gstereo) { const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, SVS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, STEREO_FS)); gl.bindAttribLocation(p, gl.getAttribLocation(this.prog, 'p'), 'p'); gl.linkProgram(p);
      this.gstereo = { p, u: Object.fromEntries(['L', 'R', 'mode', 'size'].map(n => [n, gl.getUniformLocation(p, n)])) }; }
    const { p, u } = this.gstereo; gl.useProgram(p); gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tL); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tR); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.L, 0); gl.uniform1i(u.R, 2); gl.uniform1i(u.mode, { sbs: 1, tb: 2, anaglyph: 3, anaglyphMono: 4, diff: 5 }[sv] || 0); gl.uniform2f(u.size, this.canvas.width, this.canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.enable(gl.BLEND); gl.useProgram(this.prog);
  },
  /* What goes over the finished frame: the gallery wipe and subtitles. */
  drawOver(f) {
    const gl = this.gl, cw = this.canvas.width, ch = this.canvas.height;
    // gallery still wipe (Color page): the still over the frame on one side of the wipe line, or mixed half and half
    const wp = this.wipe; if (wp && wp.img && wp.img.complete && wp.img.naturalWidth) {
      if (wp.mode !== 'mix') { const p = clamp(wp.pos, 0, 1); gl.enable(gl.SCISSOR_TEST);
        if (wp.mode === 'v') { const hh = Math.round(ch * p); wp.inv ? gl.scissor(0, 0, cw, ch - hh) : gl.scissor(0, ch - hh, cw, hh); }
        else { const ww = Math.round(cw * p); wp.inv ? gl.scissor(ww, 0, cw - ww, ch) : gl.scissor(0, 0, ww, ch); } }
      this.drawSource(wp.img, wp.img.naturalWidth, wp.img.naturalHeight, App.clipVideo({}), wp.mode === 'mix' ? 0.5 : 1, null, { full: true, texKey: '__wipe' });
      gl.disable(gl.SCISSOR_TEST);
    }
    if (App.subtitleCanvas) { const sc = App.subtitleCanvas(f, cw, ch); if (sc) this.drawSource(sc, cw, ch, App.clipVideo({}), 1, null, { full: true, texKey: '__subs' }); }
    this.lastDrawn = f; App.emit('drawn');
  },
  /* Offscreen target (same size as the viewer) for drawing a compound clip's own timeline. */
  fbo(key) {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height; this.fbos = this.fbos || new Map(); let o = this.fbos.get(key);
    if (!o || o.w !== w || o.h !== h) {
      if (o) { gl.deleteFramebuffer(o.fb); gl.deleteTexture(o.tex); }
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
      const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      o = { fb, tex, w, h }; this.fbos.set(key, o); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbStack && this.fbStack.length ? this.fbStack[this.fbStack.length - 1] : null);
    }
    return o;
  },
  drawCompound(c, f, depth) {
    const gl = this.gl, inner = App.project.timelines.find(t => t.id === c.tlId); if (!inner || depth > 3) return null;
    const o = this.fbo('cmp_' + c.id + '_' + depth); this.fbStack = this.fbStack || [];
    this.fbStack.push(o.fb); gl.bindFramebuffer(gl.FRAMEBUFFER, o.fb); gl.viewport(0, 0, o.w, o.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // keep alpha so lower tracks show through empty areas
    this.drawPlan(inner, f - c.start + (c.in || 0), depth + 1);
    this.fbStack.pop(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbStack.length ? this.fbStack[this.fbStack.length - 1] : null); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (!this.fbStack.length) gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    return o.tex;
  },
  drawPlan(tl, f, depth) {
    const gl = this.gl, W = App.project.width, cw = this.canvas.width, ch = this.canvas.height;
    for (const it of App.renderPlan(tl, 'video')) {
      if (f < it.s || f >= it.e || it.track.enabled === false) continue;
      const c = it.clip, v = App.clipVideoAt(c, f - c.start), fade = App.planAlpha(it, f);
      const alpha = (v.opacity / 100) * (it.fadeColor ? 1 : fade); // dips fade through a color instead of to transparent
      if (alpha <= 0) continue;
      // wipe reveals left to right, slide brings the clip in from the right, push also moves the outgoing clip out
      let scissor = null;
      const ti = it.transIn, to = it.transOut;
      if (ti && f >= ti.t0 && f < ti.t0 + ti.dur) {
        const p = App.transProgress(ti, f);
        if (ti.type === 'wipe') scissor = Math.round(cw * p);
        if (ti.type === 'slide' || ti.type === 'push') v.x += (1 - p) * W;
      }
      if (to && to.type === 'push' && f >= to.t0 && f < to.t0 + to.dur) v.x -= App.transProgress(to, f) * W;
      if (scissor !== null) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, scissor, ch); }
      const tm = ti && App.MASK_TYPE[ti.type] && f >= ti.t0 && f < ti.t0 + ti.dur ? [App.MASK_TYPE[ti.type], App.transProgress(ti, f)] : null, cm = App.COMPOSITES.indexOf(v.comp || 'normal');
      this.setFx(tm, cm);
      if (c.type === 'adjust') { const cs = App.colorSpec(c, f - c.start), fx = FX.active(c, true); if (!Grade.specNeutral(cs) || fx.length) { this.setFx(null, 0); this.gradeDrawn(cs, f - c.start, this.highlight && this.highlight.clipId === c.id ? this.highlight.nodeId : null, alpha, fx); } }
      else if (c.type === 'solid') { const col = c.color || '#000000'; const rgb = [1, 3, 5].map(i => parseInt(col.substr(i, 2), 16) / 255); this.drawSource(null, 1, 1, v, alpha, App.colorSpec(c, f - c.start), { full: true, solid: [...rgb, 1] }); }
      else if (c.type === 'gen') this.drawGraded(App.genCanvas(c, cw, ch), cw, ch, v, alpha, App.colorSpec(c, f - c.start), { full: true, texKey: c.id, clip: c, flash: it, f }, f - c.start);
      else if (c.type === 'graphics') { const cv = Graphics.render(c.compId, f - c.start, cw, ch); if (cv) this.drawGraded(cv, cv.width, cv.height, v, alpha, App.colorSpec(c, f - c.start), { full: true, texKey: c.id, clip: c, flash: it, f }, f - c.start); }
      else if (c.type === 'compound') { const tex = this.drawCompound(c, f, depth); if (tex) { this.setFx(tm, cm); this.drawGraded(null, cw, ch, v, alpha, App.colorSpec(c, f - c.start), { full: true, srcTex: tex, clip: c, flash: it, f }, f - c.start); } }
      else if (c.type === 'media') {
        const m = App.media(c.mediaId);
        if (!m) { /* missing */ }
        else if (App.isOffline(m)) this.drawSource(null, 1, 1, App.clipVideo({}), 1, null, { full: true, solid: [0.32, 0.05, 0.05, 1] }); // offline media shows red
        else if (m.kind === 'image') { const img = this.imageFor(m); if (img) this.drawGraded(img, img.naturalWidth, img.naturalHeight, v, alpha, App.colorSpec(c, f - c.start), { texKey: c.id, clip: c, flash: it, f }, f - c.start); }
        else if (m.kind === 'video') { const r = this.elFor(it, 'v'); const rt = !this.playing && r && r.el.videoWidth ? this.retimeFrame(it, f, m, r.el.videoWidth, r.el.videoHeight) : null; if (rt) this.drawGraded(null, r.el.videoWidth, r.el.videoHeight, v, alpha, App.colorSpec(c, f - c.start), { srcTex: rt, texTop: true, clip: c, it, f, sm: Stab.uvMatrix(c, App.srcFrame(it, f)) }, App.srcFrame(it, f)); else if (r && r.el.readyState >= 2 && r.el.videoWidth) this.drawGraded(r.el, r.el.videoWidth, r.el.videoHeight, v, alpha, App.colorSpec(c, f - c.start), { texKey: c.id, fix: App.previewPath(m) === m.path ? App.yuvFix(m) : null, clip: c, it, f, sm: Stab.uvMatrix(c, App.srcFrame(it, f)) }, App.srcFrame(it, f)); }
      }
      this.setFx(null, 0);
      if (it.fadeColor && fade < 1) { const col = it.fadeColor; this.drawSource(null, 1, 1, App.clipVideo({}), 1 - fade, null, { full: true, solid: [1, 3, 5].map(i => parseInt(col.substr(i, 2), 16) / 255).concat(1) }); }
      if (scissor !== null) gl.disable(gl.SCISSOR_TEST);
    }
  },
  /* Downscaled copy of the current frame for scopes and gallery stills. */
  /* The source colour (0..1, as the viewer decodes it) of a clip at image position u, v (top-down), averaged over 3x3 pixels. */
  samplePixel(c, u, v) {
    const m = App.media(c.mediaId); if (!m) return null;
    const src = m.kind === 'image' ? this.images.get(m.id) : (this.els.get(c.id + ':v:' + c.mediaId) || {}).el; if (!src) return null;
    const sw = src.videoWidth || src.naturalWidth, sh = src.videoHeight || src.naturalHeight; if (!sw) return null;
    const cv = this._px || (this._px = el('canvas', { width: 3, height: 3 })), x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, clamp(u * sw - 1.5, 0, sw - 3), clamp(v * sh - 1.5, 0, sh - 3), 3, 3, 0, 0, 3, 3);
    const d = x.getImageData(0, 0, 3, 3).data, s = [0, 0, 0]; for (let i = 0; i < 36; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; }
    let rgb = s.map(t => t / 9 / 255); const fix = m.kind === 'video' && App.previewPath(m) === m.path ? App.yuvFix(m) : null;
    if (fix) rgb = [0, 1, 2].map(i => clamp(fix[i] * rgb[0] + fix[3 + i] * rgb[1] + fix[6 + i] * rgb[2], 0, 1)); // column-major
    return rgb;
  },
  grab(w, h) {
    const c = this._grab || (this._grab = el('canvas')); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(this.canvas, 0, 0, w, h); return { canvas: c, ctx: x };
  }
};

/* ---------------- viewer components ---------------- */
App.TransportBar = (opts = {}) => {
  const tc = el('span', { class: 'tc' });
  const playBtn = iconBtn('play', 'Play/Pause (Space)', () => Engine.toggle());
  const loopBtn = iconBtn('loop', 'Loop playback', () => { Engine.loop = !Engine.loop; loopBtn.classList.toggle('lit', Engine.loop); });
  loopBtn.classList.toggle('lit', Engine.loop);
  const bar = el('div', { class: 'transport' }, tc, el('span', { class: 'grow' }), el('span', { class: 'tgroup' }, // the buttons wrap together when the viewer is narrow
    iconBtn('start', 'Go to start (Home)', () => App.setPlayhead(0)), iconBtn('back', 'Previous frame (Left)', () => { Engine.pause(); App.setPlayhead(App.playhead - 1); }),
    iconBtn('stop', 'Stop (K)', () => Engine.pause()), playBtn,
    iconBtn('fwd', 'Next frame (Right)', () => { Engine.pause(); App.setPlayhead(App.playhead + 1); }), iconBtn('end', 'Go to end (End)', () => App.setPlayhead(Math.max(0, App.tlEnd() - 1))), loopBtn),
    el('span', { class: 'grow' }), ...(opts.right || []));
  const upd = () => { tc.textContent = fmtTC(App.playhead, App.fps()); setIcon(playBtn, Engine.playing ? 'pause' : 'play'); };
  const offs = [App.on('playhead', upd), App.on('transport', upd), App.on('project', upd)]; upd();
  bar.destroy = () => offs.forEach(f => f());
  return bar;
};
App.ScrubBar = () => {
  const head = el('div', { class: 'head' }), io = el('div', { class: 'io', hidden: true }), fill = el('div', { class: 'fill' });
  const s = el('div', { class: 'scrub', title: 'Scrub' }, fill, io, head);
  const upd = () => {
    const end = Math.max(1, App.tlEnd()), tl = App.tl(); const x = clamp(App.playhead / end, 0, 1) * 100;
    head.style.left = x + '%'; fill.style.width = x + '%';
    if (tl.inF != null || tl.outF != null) { const a = (tl.inF ?? 0) / end * 100, b = (tl.outF ?? end) / end * 100; io.hidden = false; io.style.left = a + '%'; io.style.width = Math.max(0, b - a) + '%'; } else io.hidden = true;
  };
  const seek = e => { const r = s.getBoundingClientRect(); App.setPlayhead(clamp((e.clientX - r.left) / r.width, 0, 1) * App.tlEnd()); };
  s.addEventListener('mousedown', e => { Engine.pause(); seek(e); const mv = ev => seek(ev); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
  const offs = [App.on('playhead', upd), App.on('timeline', upd)]; upd(); s.destroy = () => offs.forEach(f => f());
  return s;
};
/* Program monitor: the shared engine canvas plus scrub bar and transport. */
App.ProgramViewer = (opts = {}) => {
  const stage = el('div', { class: 'viewer-stage' });
  const msg = el('div', { class: 'ov-msg' });
  stage.append(msg);
  const transport = App.TransportBar(opts), scrub = App.ScrubBar();
  const v = el('div', { class: 'viewer' }, stage, scrub, transport);
  const st3 = el('select', { class: 'field', title: 'Stereo 3D view', style: 'position:absolute;top:6px;right:6px;z-index:3;height:22px;width:auto' }, App.STEREO_VIEWS.map(([k, t]) => el('option', { value: k }, t)));
  st3.addEventListener('change', () => { App.stereoView = st3.value; Engine.request(); }); stage.append(st3);
  const upd = () => { msg.textContent = !App.tl().clips.length && !Engine.override ? (opts.empty || 'Timeline is empty. Drag clips from the media pool.') : ''; st3.style.display = App.hasStereo() ? '' : 'none'; st3.value = App.stereoView; };
  const offs = [App.on('timeline', upd)]; upd();
  v.mount = () => Engine.attach(stage);
  v.destroy = () => { offs.forEach(f => f()); transport.destroy(); scrub.destroy(); };
  setTimeout(v.mount, 0);
  return v;
};
/* Multicam viewer: every angle of the multicam clip under the playhead, in sync; click (or 1-9) to cut to an angle. */
App.MulticamViewer = () => {
  const grid = el('div', { style: 'display:grid;gap:3px;height:100%;padding:3px;background:#050608;min-height:0' });
  const mode = el('select', { class: 'field', style: 'height:22px' }, [['video', 'Switch video'], ['audio', 'Switch audio'], ['both', 'Switch both']].map(([v, t]) => el('option', { value: v }, t)));
  const info = el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px;padding:0 8px' });
  const v = el('div', { class: 'viewer' }, el('div', { style: 'flex:1;min-height:0' }, grid), el('div', { class: 'transport' }, info, el('span', { class: 'grow' }), el('span', { class: 'hint', style: 'padding-right:8px' }, 'Click an angle or press 1 to 9 to cut'), mode));
  let cells = [], mcId = null;
  const current = () => { const f = App.playhead; return App.tl().clips.filter(c => c.mc && App.track(c.track).kind === 'video' && f >= c.start && f < c.start + c.dur)[0] || App.tl().clips.find(c => c.mc && f >= c.start && f < c.start + c.dur) || null; };
  function build(mc) {
    mcId = mc ? mc.id : null; cells.forEach(x => { x.video.pause(); x.video.removeAttribute('src'); x.video.load(); }); cells = [];
    if (!mc) { grid.replaceChildren(el('div', { class: 'empty', style: 'align-self:center' }, 'Park the playhead on a multicam clip')); return; }
    const n = mc.angles.length, cols = Math.ceil(Math.sqrt(n)); grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0,1fr))`;
    cells = mc.angles.map((a, k) => {
      const m = App.media(a.mediaId), video = el('video', { preload: 'auto', muted: true, style: 'width:100%;height:100%;object-fit:contain;display:block;background:#000' }); video.muted = true;
      if (m && m.hasVideo) video.src = fileUrl(App.previewPath(m));
      const box = el('div', { style: 'position:relative;min-height:0;cursor:pointer;border:2px solid transparent', title: `Cut to ${a.name} (${k + 1})`, onclick: () => App.mcSwitch(k, App.playhead, mode.value) },
        video, el('span', { class: 'mono', style: 'position:absolute;left:6px;top:4px;font-size:12px;background:rgba(0,0,0,0.6);padding:0 6px' }, `${k + 1}  ${m ? m.name : a.name}`));
      return { box, video, k };
    });
    grid.replaceChildren(...cells.map(x => x.box));
  }
  function sync() {
    const c = current(); const mc = c && App.media(c.mc.id);
    if ((mc && mc.id) !== mcId) build(mc); if (!mc) { info.textContent = ''; return; }
    const fps = App.fps(), mcF = c.in + (App.playhead - c.start) + Math.round(mc.angles[c.mc.angle].offset * fps);
    const vClip = App.tl().clips.find(x => x.mc && x.mc.id === mc.id && App.track(x.track).kind === 'video' && App.playhead >= x.start && App.playhead < x.start + x.dur);
    const aClip = App.tl().clips.find(x => x.mc && x.mc.id === mc.id && App.track(x.track).kind === 'audio' && App.playhead >= x.start && App.playhead < x.start + x.dur);
    info.textContent = `${mc.name}  V${vClip ? vClip.mc.angle + 1 : '-'}  A${aClip ? aClip.mc.angle + 1 : '-'}`;
    for (const x of cells) {
      const t = (mcF - mc.angles[x.k].offset * fps) / fps, live = Engine.playing;
      x.box.style.borderColor = vClip && vClip.mc.angle === x.k ? Theme.css(1) : aClip && aClip.mc.angle === x.k ? 'rgba(63,191,90,0.8)' : 'transparent';
      if (!x.video.src || t < 0 || t > (x.video.duration || Infinity)) { x.video.pause(); continue; }
      if (live) { if (x.video.paused) { x.video.currentTime = t; x.video.play().catch(() => {}); } else if (Math.abs(x.video.currentTime - t) > 0.25) x.video.currentTime = t; }
      else { if (!x.video.paused) x.video.pause(); if (Math.abs(x.video.currentTime - t) > 0.5 / fps) x.video.currentTime = t; }
    }
  }
  const offs = [App.on('playhead', sync), App.on('transport', sync), App.on('timeline', sync)];
  v.destroy = () => { offs.forEach(f => f()); cells.forEach(x => { x.video.pause(); x.video.removeAttribute('src'); x.video.load(); }); };
  v.api = { switchTo: k => App.mcSwitch(k, App.playhead, mode.value), sync };
  setTimeout(sync, 0);
  return v;
};
/* Source tape (Cut page): every clip in the current bin end to end, scrubbed as one reel. */
App.TapeViewer = (opts = {}) => {
  const video = el('video', { preload: 'auto' }), img = el('img', { hidden: true }), msg = el('div', { class: 'ov-msg' });
  const stage = el('div', { class: 'viewer-stage' }, video, img, msg);
  const bar = el('canvas', { height: 22, style: 'width:100%;height:22px;display:block;cursor:pointer;background:#12161b' });
  const tc = el('span', { class: 'tc' }), name = el('span', { style: 'color:var(--muted);font-size:12px;padding:0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' });
  const playBtn = iconBtn('play', 'Play/Pause', () => toggle());
  const st = { items: [], idx: 0, inS: null, outS: null, total: 0 };
  const items = () => App.project.media.filter(m => (opts.filter ? opts.filter(m) : true) && (App.sel.bin && !App.sel.bin.startsWith('sb_') ? m.binId === App.sel.bin : true));
  const len = m => { const r = App.mediaRange(m); return r[1] - r[0]; };
  function rebuild() { st.items = items(); let t = 0; st.starts = st.items.map(m => { const s = t; t += len(m); return s; }); st.total = t; if (st.idx >= st.items.length) st.idx = 0; }
  const cur = () => st.items[st.idx];
  function load(i, at = null) {
    st.idx = clamp(i, 0, Math.max(0, st.items.length - 1)); st.inS = null; st.outS = null; const m = cur();
    if (!m) { msg.textContent = 'This bin is empty'; video.removeAttribute('src'); img.hidden = true; draw(); return; }
    msg.textContent = m.kind === 'audio' ? `${m.name}  (audio)` : ''; name.textContent = m.name;
    if (m.kind === 'image') { video.hidden = true; video.pause(); img.hidden = false; img.src = fileUrl(App.previewPath(m)); }
    else { img.hidden = true; video.hidden = m.kind === 'audio'; const src = fileUrl(App.previewPath(m)); if (video.dataset.src !== src) { video.dataset.src = src; video.src = src; } const t = at ?? App.mediaRange(m)[0]; if (video.readyState >= 1) video.currentTime = t; else video.addEventListener('loadedmetadata', () => { video.currentTime = t; }, { once: true }); }
    draw();
  }
  const localT = () => { const m = cur(); if (!m) return 0; return m.kind === 'image' ? 0 : video.currentTime - App.mediaRange(m)[0]; };
  const tapeT = () => (st.starts[st.idx] || 0) + localT();
  function seekTape(t) {
    t = clamp(t, 0, st.total); let i = st.starts.findIndex((s, k) => t >= s && t < s + len(st.items[k])); if (i < 0) i = st.items.length - 1;
    const m = st.items[i]; if (!m) return; const at = App.mediaRange(m)[0] + (t - st.starts[i]);
    if (i !== st.idx) load(i, at); else if (m.kind !== 'image') video.currentTime = at; draw();
  }
  function draw() {
    const w = bar.clientWidth || 600, dpr = devicePixelRatio || 1; bar.width = w * dpr; bar.height = 22 * dpr; const x = bar.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.fillStyle = '#12161b'; x.fillRect(0, 0, w, 22); if (!st.total) return;
    st.items.forEach((m, i) => { const a = st.starts[i] / st.total * w, b = (st.starts[i] + len(m)) / st.total * w; x.fillStyle = i === st.idx ? Theme.css(0.28) : i % 2 ? '#1a2027' : '#161b21'; x.fillRect(a, 3, b - a, 16); x.fillStyle = '#2a323b'; x.fillRect(a, 0, 1, 22); });
    const m = cur(); if (m && (st.inS != null || st.outS != null)) { const base = st.starts[st.idx] - App.mediaRange(m)[0], r = api.range(); x.fillStyle = 'rgba(255,255,255,0.22)'; x.fillRect((base + r[0]) / st.total * w, 3, (r[1] - r[0]) / st.total * w, 16); }
    x.fillStyle = Theme.css(1); x.fillRect(Math.round(tapeT() / st.total * w) - 1, 0, 2, 22);
    tc.textContent = fmtTC(Math.round(tapeT() * App.fps()), App.fps(), 0); setIcon(playBtn, video.paused ? 'play' : 'pause');
  }
  const toggle = () => { const m = cur(); if (!m || m.kind === 'image') return; if (video.paused) { if (Engine.playing) Engine.pause(); video.play(); } else video.pause(); };
  video.addEventListener('timeupdate', () => { const m = cur(); if (m && m.sub && video.currentTime >= m.sub[1]) { if (!video.paused && st.idx < st.items.length - 1) { load(st.idx + 1); video.play(); } else video.pause(); } draw(); });
  video.addEventListener('ended', () => { if (st.idx < st.items.length - 1) { load(st.idx + 1); video.play(); } }); // the tape plays straight through
  ['play', 'pause', 'seeked'].forEach(e => video.addEventListener(e, draw));
  bar.addEventListener('mousedown', e => { const r = bar.getBoundingClientRect(); const go = ev => seekTape((ev.clientX - r.left) / r.width * st.total); go(e); const up = () => { removeEventListener('mousemove', go); removeEventListener('mouseup', up); }; addEventListener('mousemove', go); addEventListener('mouseup', up); });
  const transport = el('div', { class: 'transport' }, tc, name, el('span', { class: 'grow' }), el('span', { class: 'tgroup' },
    iconBtn('start', 'Previous clip', () => load(st.idx - 1)), iconBtn('back', 'Previous frame', () => { video.pause(); video.currentTime -= 1 / App.fps(); }), playBtn,
    iconBtn('fwd', 'Next frame', () => { video.pause(); video.currentTime += 1 / App.fps(); }), iconBtn('end', 'Next clip', () => load(st.idx + 1)),
    el('button', { class: 'btn sm', title: 'Mark in (I)', onclick: () => api.markIn() }, 'In'), el('button', { class: 'btn sm', title: 'Mark out (O)', onclick: () => api.markOut() }, 'Out')));
  const v = el('div', { class: 'viewer' }, stage, bar, transport);
  const api = v.api = {
    get media() { return cur() || null; },
    range() { const m = cur(); if (!m) return null; const full = App.mediaRange(m); const a = st.inS ?? full[0], b = st.outS ?? full[1]; return b > a ? [a, b] : full; },
    markIn() { const m = cur(); if (m) { st.inS = m.kind === 'image' ? App.mediaRange(m)[0] : video.currentTime; draw(); } },
    markOut() { const m = cur(); if (m) { st.outS = m.kind === 'image' ? App.mediaRange(m)[1] : video.currentTime; draw(); } },
    toggle, refresh() { rebuild(); load(st.idx); }, seekTape, get index() { return st.idx; }, get count() { return st.items.length; }, tapeTime: tapeT, totalTime: () => st.total
  };
  const offs = [App.on('media', () => { const keep = cur(); rebuild(); const i = keep ? st.items.indexOf(keep) : 0; load(i < 0 ? 0 : i); })];
  v.destroy = () => { offs.forEach(f => f()); video.pause(); video.removeAttribute('src'); video.load(); };
  rebuild(); setTimeout(() => load(0), 0);
  return v;
};
/* Source viewer: plays one media item directly, with its own in/out marks. */
App.SourceViewer = (opts = {}) => {
  const video = el('video', { preload: 'auto' }), img = el('img', { hidden: true }), msg = el('div', { class: 'ov-msg' }, opts.empty || 'Double-click a clip to view it here');
  const stage = el('div', { class: 'viewer-stage' }, video, img, msg);
  const tc = el('span', { class: 'tc' }), inOut = el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px;padding:0 8px' });
  const head = el('div', { class: 'head' }), io = el('div', { class: 'io', hidden: true });
  const scrub = el('div', { class: 'scrub' }, io, head);
  const playBtn = iconBtn('play', 'Play/Pause', () => toggle());
  const st = { media: null, inS: null, outS: null };
  const fps = () => App.fps();
  const toggle = () => { if (!st.media || st.media.kind === 'image') return; if (video.paused) { if (Engine.playing) Engine.pause(); video.play(); } else video.pause(); };
  const upd = () => {
    const d = st.media ? (st.media.kind === 'image' ? 5 : st.media.duration) : 1, t = st.media && st.media.kind !== 'image' ? video.currentTime : 0;
    tc.textContent = fmtTC(Math.round(t * fps()), fps(), 0); head.style.left = (t / d * 100) + '%';
    setIcon(playBtn, video.paused ? 'play' : 'pause');
    if (st.inS != null || st.outS != null) { io.hidden = false; const a = (st.inS ?? 0) / d * 100, b = (st.outS ?? d) / d * 100; io.style.left = a + '%'; io.style.width = (b - a) + '%'; } else io.hidden = true;
    inOut.textContent = st.media ? `In ${fmtTC(Math.round((st.inS ?? 0) * fps()), fps(), 0)}  Out ${fmtTC(Math.round((st.outS ?? d) * fps()), fps(), 0)}` : '';
  };
  ['timeupdate', 'play', 'pause', 'seeked', 'loadedmetadata'].forEach(ev => video.addEventListener(ev, upd));
  const seek = e => { if (!st.media || st.media.kind === 'image') return; const r = scrub.getBoundingClientRect(); video.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * st.media.duration; };
  scrub.addEventListener('mousedown', e => { seek(e); const mv = ev => seek(ev); const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
  const transport = el('div', { class: 'transport' }, tc, inOut, el('span', { class: 'grow' }), el('span', { class: 'tgroup' },
    iconBtn('back', 'Previous frame', () => { video.pause(); video.currentTime = Math.max(0, video.currentTime - 1 / fps()); }), playBtn,
    iconBtn('fwd', 'Next frame', () => { video.pause(); video.currentTime += 1 / fps(); }),
    el('button', { class: 'btn sm', title: 'Mark in (I)', onclick: () => api.markIn() }, 'In'), el('button', { class: 'btn sm', title: 'Mark out (O)', onclick: () => api.markOut() }, 'Out'),
    el('button', { class: 'btn sm', title: 'Make a subclip from the in and out marks', onclick: () => api.makeSubclip() }, 'Subclip'),
    ...(opts.right || [])));
  const v = el('div', { class: 'viewer' }, stage, scrub, transport);
  const api = v.api = {
    load(m, at) { /* at: seconds to open at (a picture search result) */
      st.media = m; st.inS = m && m.sub ? m.sub[0] : null; st.outS = m && m.sub ? m.sub[1] : null; msg.textContent = '';
      if (!m) { video.removeAttribute('src'); video.load(); img.hidden = true; msg.textContent = opts.empty || ''; upd(); return; }
      if (m.kind === 'image') { video.hidden = true; img.hidden = false; img.src = fileUrl(App.previewPath(m)); }
      else {
        img.hidden = true; video.hidden = m.kind === 'audio'; video.src = fileUrl(App.previewPath(m)); if (m.kind === 'audio') msg.textContent = `${m.name}  (audio)`;
        if (m.sub || at != null) video.addEventListener('loadedmetadata', () => { video.currentTime = at != null ? at : m.sub[0]; }, { once: true }); // a subclip opens at its own start
      }
      upd();
    },
    get media() { return st.media; },
    markIn() { if (st.media) { st.inS = st.media.kind === 'image' ? 0 : video.currentTime; upd(); } },
    markOut() { if (st.media) { st.outS = st.media.kind === 'image' ? 5 : video.currentTime; upd(); } },
    range() { if (!st.media) return null; const full = App.mediaRange(st.media); const a = st.inS ?? full[0], b = st.outS ?? full[1]; return b > a ? [a, b] : full; },
    makeSubclip() { const m = st.media; if (!m || m.kind === 'image') return toast('Load a video or audio clip first'); const s = App.makeSubclip(m, api.range(), `${m.name.replace(/\.[^.]+$/, '')} subclip`); if (s) { App.markDirty(); App.emit('media'); toast('Subclip added to the media pool'); } },
    toggle, pause: () => video.pause(), playing: () => !video.paused
  };
  v.destroy = () => { video.pause(); video.removeAttribute('src'); video.load(); };
  upd();
  return v;
};
