// The Graphics page and its engine: node-graph compositions for titles and graphics. A graphics clip on the timeline points at a comp;
// the comp renders to a canvas for preview and to PNG frames for export.
'use strict';
const NODE_TYPES = {
  Background: { color: '#6a8b3a', inputs: [], params: { color: '#101820', alpha: 1 } },
  Text: { color: '#c9a24a', inputs: [], params: { text: 'Your Title', font: 'Roboto Condensed', size: 0.09, color: '#ffffff', bold: true, italic: false, x: 0.5, y: 0.5, align: 'center', tracking: 0, lineSpacing: 1.15, outline: 0, outlineColor: '#000000', shadow: 0.35, opacity: 1, writeOn: 1,
    shadowColor: '#000000', shadowX: 0, shadowY: 4, shadowBlur: 12, box: 0, boxColor: '#000000', boxPad: 0.35, boxRadius: 0 } }, // shadow sizes in pixels at 1080 lines; box = background opacity
  Rectangle: { color: '#4a8ac9', inputs: [], params: { x: 0.5, y: 0.82, w: 0.62, h: 0.13, color: '#0b0d10', alpha: 0.7, radius: 0.0 } },
  Transform: { color: '#8a6ac9', inputs: ['in'], params: { x: 0, y: 0, size: 1, angle: 0, opacity: 1 } },
  Merge: { color: '#c96a6a', inputs: ['bg', 'fg', 'mask'], params: { opacity: 1, mode: 'source-over', invertMask: '' } }, // mask (blue): the foreground shows only inside it (or outside)
  Ellipse: { color: '#4a8ac9', inputs: [], params: { x: 0.5, y: 0.5, w: 0.3, h: 0.3, angle: 0, color: '#ffffff', alpha: 1, soft: 0 } },
  Polygon: { color: '#4a8ac9', inputs: [], params: { pts: [[0.4, 0.35], [0.62, 0.42], [0.56, 0.66], [0.36, 0.6]], color: '#ffffff', alpha: 1, soft: 0 } },
  Particles: { color: '#d07a3a', inputs: [], params: { rate: 40, life: 2, x: 0.5, y: 0.8, spreadX: 0.05, dir: -90, cone: 30, speed: 0.35, gravity: 0.15, size: 0.012, sizeEnd: 0.002, color: '#ffd28a', colorEnd: '#ff5a1f', alpha: 1, glow: '1', seed: 1, prewarm: 1 } },
  Transform3D: { color: '#8a6ac9', inputs: ['in'], params: { rx: 0, ry: 25, rz: 0, z: 0, fov: 40, x: 0, y: 0, size: 1 } },
  PlanarTrack: { color: '#c96a9a', inputs: ['in'], params: { media: '', srcStart: 0, region: [0.35, 0.35, 0.65, 0.65], track: null, opacity: 1 } }, // pins its input to a tracked plane in the footage
  Blur: { color: '#4ab0a0', inputs: ['in'], params: { size: 0 } },
  Output: { color: '#9aa6b2', inputs: ['in'], params: {} }
};
const FONTS = ['Roboto Condensed', 'Roboto Mono', 'Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Georgia', 'Times New Roman', 'Consolas', 'Verdana', 'Trebuchet MS', 'Bahnschrift'];
const BLEND = [['source-over', 'Normal'], ['screen', 'Screen'], ['multiply', 'Multiply'], ['lighter', 'Add'], ['overlay', 'Overlay'], ['darken', 'Darken'], ['lighten', 'Lighten']];

const Graphics = window.Graphics = {
  versions: {}, pool: new Map(), cache: new Map(),
  comp: id => App.project.comps[id],
  newNode(type, x, y, n) { return { id: uid('fn_'), type, name: `${type}${n || 1}`, x, y, params: deepClone(NODE_TYPES[type].params), inputs: {} }; },
  newComp(kind = 'title') {
    const id = uid('comp_'); const text = Graphics.newNode('Text', 60, 120, 1), out = Graphics.newNode('Output', 320, 120, 1);
    if (kind === 'bodycam') { // a body camera's corner stamp: generic device ID and the date and time, to be edited per job
      const d = new Date(), z = n => String(n).padStart(2, '0');
      Object.assign(text.params, { text: `BODYCAM 02\n${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}  ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`,
        font: 'Roboto Mono', size: 0.034, bold: true, x: 0.955, y: 0.075, align: 'right', lineSpacing: 1.25, shadow: 0.6, outline: 0 });
    }
    out.inputs.in = text.id; App.project.comps[id] = { id, nodes: [text, out] }; return id;
  },
  cloneComp(id, frameShift = 0) {
    const src = Graphics.comp(id); if (!src) return Graphics.newComp();
    const c = deepClone(src); c.id = uid('comp_');
    if (frameShift) for (const n of c.nodes) for (const [k, v] of Object.entries(n.params)) if (v && v.k) v.k = v.k.map(([f, x]) => [f - frameShift, x]);
    App.project.comps[c.id] = c; return c.id;
  },
  bump(id) { Graphics.versions[id] = (Graphics.versions[id] || 0) + 1; for (const k of [...Graphics.cache.keys()]) if (k.startsWith(id + '|')) Graphics.cache.delete(k); },
  /* keyframes: a param is a plain value or {k: [[frame, value], ...]} */
  val(v, f) {
    if (!v || typeof v !== 'object' || !v.k) return v;
    const k = v.k; if (!k.length) return 0; if (f <= k[0][0]) return k[0][1]; if (f >= k[k.length - 1][0]) return k[k.length - 1][1];
    // a key's own value from its own frame on (a stepped value, such as a colour or a text, changes there; the next key's frame is the next segment's)
    for (let i = 0; i < k.length - 1; i++) if (f >= k[i][0] && f < k[i + 1][0]) { const t = (f - k[i][0]) / Math.max(1, k[i + 1][0] - k[i][0]); const e = t * t * (3 - 2 * t); return typeof k[i][1] === 'number' ? lerp(k[i][1], k[i + 1][1], e) : k[i][1]; }
    return k[0][1];
  },
  isAnimated(id) { const c = Graphics.comp(id); return !!c && c.nodes.some(n => n.type === 'Particles' || (n.type === 'PlanarTrack' && n.params.track) || Object.values(n.params).some(v => v && typeof v === 'object' && v.k && v.k.length > 1)); },
  hasKey(n, p, f) { const v = n.params[p]; return !!(v && v.k && v.k.some(k => k[0] === f)); },
  toggleKey(n, p, f) {
    let v = n.params[p];
    if (!v || typeof v !== 'object' || !v.k) { n.params[p] = { k: [[f, v]] }; return; }
    const i = v.k.findIndex(k => k[0] === f);
    if (i >= 0) { v.k.splice(i, 1); if (!v.k.length) n.params[p] = Graphics.val({ k: [[f, 0]] }, f); else if (v.k.length === 1 && false) n.params[p] = v.k[0][1]; }
    else { v.k.push([f, Graphics.val(v, f)]); v.k.sort((a, b) => a[0] - b[0]); }
  },
  setParam(n, p, value, f) {
    const v = n.params[p];
    if (v && typeof v === 'object' && v.k) { const i = v.k.findIndex(k => k[0] === f); if (i >= 0) v.k[i][1] = value; else { v.k.push([f, value]); v.k.sort((a, b) => a[0] - b[0]); } }
    else n.params[p] = value;
  },
  /* Text settings, shared by the Graphics page (Text node) and the Edit page title Inspector: one undo step per gesture, key diamonds on numbers. */
  textControls(comp, n, lf, refresh) {
    const D0 = NODE_TYPES.Text.params; for (const [k, d] of Object.entries(D0)) if (!(k in n.params)) n.params[k] = deepClone(d); // titles made before a setting existed
    let pushed = false; const pre = () => { if (!pushed) { App.undoStack.push({ label: 'edit title', s: snapshot() }); App.redoStack = []; pushed = true; } };
    const changed = live => { Graphics.bump(comp.id); App.emit('comp'); if (!live) { pushed = false; App.markDirty(); } };
    const V = p => Graphics.val(n.params[p], lf()), row = (label, input) => el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, label), input);
    const num = (p, label, o) => App.numProp(label, () => V(p), (v, live) => { pre(); Graphics.setParam(n, p, v, lf()); changed(live); },
      { ...o, def: D0[p], key: { has: () => Graphics.hasKey(n, p, lf()), toggle: () => { pre(); Graphics.toggleKey(n, p, lf()); changed(false); refresh(); } } });
    const color = (p, label) => { const i = el('input', { type: 'color', value: V(p) }); i.addEventListener('input', () => { pre(); Graphics.setParam(n, p, i.value, lf()); changed(true); }); i.addEventListener('change', () => changed(false)); return el('div', { class: 'prop' }, el('span', null, label), i, el('span'), el('span')); };
    const chk = (p, label) => { const t = el('div', { class: 'toggle' + (n.params[p] ? ' on' : '') }, el('span', null, label), el('span', { class: 'state' }, n.params[p] ? 'On' : 'Off')); t.addEventListener('click', () => { pre(); n.params[p] = !n.params[p]; changed(false); refresh(); }); return t; };
    const head = t => el('div', { class: 'section-head', style: 'margin:10px 0 4px' }, t);
    const ta = el('textarea', { class: 'field', style: 'width:100%' }); ta.value = V('text'); ta.addEventListener('input', () => { pre(); n.params.text = ta.value; changed(true); }); ta.addEventListener('change', () => changed(false));
    const font = el('input', { class: 'field', list: 'bf-fonts', value: V('font'), spellcheck: 'false' }); Graphics.fonts(); font.addEventListener('focus', () => Graphics.fonts(true));
    font.addEventListener('change', () => { pre(); n.params.font = font.value.trim() || D0.font; changed(false); });
    const just = el('select', { class: 'field' }, [['left', 'Left'], ['center', 'Center'], ['right', 'Right']].map(([v, t]) => el('option', { value: v, selected: V('align') === v }, t)));
    just.addEventListener('change', () => { pre(); n.params.align = just.value; changed(false); });
    return [ta, row('Font', font), el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:3px 0' }, chk('bold', 'Bold'), chk('italic', 'Italic')), color('color', 'Color'),
      num('size', 'Size', { min: 0.005, max: 0.5, step: 0.001, dec: 3 }), num('tracking', 'Tracking', { min: -5, max: 20, step: 0.1, dec: 1 }), num('lineSpacing', 'Line spacing', { min: 0.6, max: 3, step: 0.01 }), row('Justify', just),
      num('x', 'Center X', { min: -0.5, max: 1.5, step: 0.001, dec: 3 }), num('y', 'Center Y', { min: -0.5, max: 1.5, step: 0.001, dec: 3 }), num('opacity', 'Opacity', { min: 0, max: 1, step: 0.01 }), num('writeOn', 'Write on', { min: 0, max: 1, step: 0.01 }),
      head('Stroke'), num('outline', 'Width', { min: 0, max: 2, step: 0.01 }), color('outlineColor', 'Color'),
      head('Drop shadow'), num('shadow', 'Opacity', { min: 0, max: 1, step: 0.01 }), color('shadowColor', 'Color'), num('shadowX', 'Offset X', { min: -100, max: 100, step: 0.5, dec: 1 }), num('shadowY', 'Offset Y', { min: -100, max: 100, step: 0.5, dec: 1 }), num('shadowBlur', 'Blur', { min: 0, max: 100, step: 0.5, dec: 1 }),
      head('Background'), num('box', 'Opacity', { min: 0, max: 1, step: 0.01 }), color('boxColor', 'Color'), num('boxPad', 'Padding', { min: 0, max: 2, step: 0.01 }), num('boxRadius', 'Roundness', { min: 0, max: 1, step: 0.01 })];
  },
  /* Font names for the Font field: the built-in list, then every installed family once the field is first focused (Local Font Access). */
  fonts(query) {
    let dl = document.getElementById('bf-fonts'); if (!dl) { dl = el('datalist', { id: 'bf-fonts' }, FONTS.map(f => el('option', { value: f }))); document.body.append(dl); }
    if (query && !Graphics._fontsAsked && window.queryLocalFonts) { Graphics._fontsAsked = true;
      queryLocalFonts().then(list => { const fam = [...new Set([...FONTS, ...list.map(f => f.family)])].sort((a, b) => a.localeCompare(b)); dl.replaceChildren(...fam.map(f => el('option', { value: f }))); }).catch(() => { Graphics._fontsAsked = false; }); }
  },
  /* Title animation presets: keyframes on the Text node over the clip's first and last len frames. They replace keys only on the
     params the old and new presets use; x/y move by an offset, size scales, opacity and write-on start (or end) at 0. */
  ANIMS: { fade: { opacity: 0 }, slideUp: { y: 0.06, opacity: 0 }, slideLeft: { x: 0.1, opacity: 0 }, zoom: { size: 0.6, opacity: 0 }, typewriter: { writeOn: 0 } },
  animate(comp, n, dur, a) {
    const A = Graphics.ANIMS, old = n.anim || {}, mid = Math.floor((dur - 1) / 2), L = Math.max(1, Math.min(Math.round(a.len), mid));
    const used = new Set([old.in, old.out, a.in, a.out].flatMap(k => Object.keys(A[k] || {})));
    for (const p of used) {
      const base = Graphics.val(n.params[p] ?? NODE_TYPES.Text.params[p], mid), at = (kind, sign) => { const o = (A[kind] || {})[p]; return o === undefined ? null : p === 'x' || p === 'y' ? base + sign * o : p === 'size' ? base * o : o; };
      const from = at(a.in, 1), to = at(a.out, -1), keys = [];
      if (from !== null) keys.push([0, from], [L, base]); if (to !== null) keys.push([dur - 1 - L, base], [dur - 1, to]);
      n.params[p] = keys.length ? { k: keys } : base;
    }
    n.anim = { in: a.in, out: a.out, len: L }; Graphics.bump(comp.id);
  },
  /* The square-to-quad homography (Heckbert): unit square corners (0,0) (1,0) (1,1) (0,1) to the four corners given, row-major 3x3. */
  quad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
    const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3; let g = 0, h = 0;
    if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) { const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, den = dx1 * dy2 - dx2 * dy1; g = (sx * dy2 - dx2 * sy) / den; h = (dx1 * sy - sx * dy1) / den; }
    return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
  },
  /* A source image drawn through a perspective map: its corners land on cs (top-left, top-right, bottom-right, bottom-left, pixels of a
     w x h result). One WebGL pass, bilinear, transparent outside; the same code serves the viewer and renders (both draw comps here). */
  warp(src, cs, w, h) {
    let g = Graphics._gl;
    if (!g) { const cv = document.createElement('canvas'), gl = cv.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }), p = gl.createProgram();
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
      gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }'));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; uniform sampler2D T; uniform mat3 Hi; uniform float H; out vec4 o;\nvoid main() { vec3 q = Hi * vec3(gl_FragCoord.x, H - gl_FragCoord.y, 1.0); vec2 uv = q.xy / q.z; o = (q.z <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec4(0.0) : texture(T, uv); }'));
      gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      g = Graphics._gl = { cv, gl, p, uHi: gl.getUniformLocation(p, 'Hi'), uH: gl.getUniformLocation(p, 'H') }; }
    const { cv, gl } = g; if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    gl.viewport(0, 0, w, h); gl.useProgram(g.p); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    const m = Stab.inv(Graphics.quad(cs)); gl.uniformMatrix3fv(g.uHi, false, [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]); gl.uniform1f(g.uH, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); return cv;
  },
  /* Transform3D: the layer as a card in 3D (roll, tilt, turn, push), seen by a camera with the given field of view; its projected corners. */
  corners3d(P, w, h) {
    const R = d => d * Math.PI / 180, ax = R(P('rx')), ay = R(P('ry')), az = R(P('rz')), s = P('size'), D = (h / 2) / Math.tan(R(clamp(P('fov'), 5, 150)) / 2), cx = w / 2 + P('x') * w, cy = h / 2 + P('y') * h, out = [];
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { let X = u * w / 2 * s, Y = v * h / 2 * s, Z = 0;
      [X, Y] = [X * Math.cos(az) - Y * Math.sin(az), X * Math.sin(az) + Y * Math.cos(az)]; [Y, Z] = [Y * Math.cos(ax) - Z * Math.sin(ax), Y * Math.sin(ax) + Z * Math.cos(ax)];
      [X, Z] = [X * Math.cos(ay) + Z * Math.sin(ay), -X * Math.sin(ay) + Z * Math.cos(ay)]; Z += P('z') * h; if (D + Z < 1) return null; out.push([cx + X * D / (D + Z), cy + Y * D / (D + Z)]); }
    return out;
  },
  /* Particles, the same at any frame in any order: particle i is born at i / rate (minus the pre-roll), and its spread, speed and so on come
     from a hash of i and the seed, never from earlier frames. */
  hash: (a, b) => { let t = (Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((b + 0x632be5ab) | 0, 0xc2b2ae35)) >>> 0; t = Math.imul(t ^ (t >>> 16), 0x7feb352d); t = Math.imul(t ^ (t >>> 15), 0x846ca68b); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; },
  particles(x, P, f, w, h) {
    const t = f / App.fps() + Math.max(0, P('prewarm')), rate = Math.max(0.01, P('rate')), life = Math.max(0.01, P('life')), seed = Math.round(P('seed')) | 0, rgb = s => [1, 3, 5].map(i => parseInt(String(s).slice(i, i + 2), 16) || 0), c0 = rgb(P('color')), c1 = rgb(P('colorEnd'));
    if (P('glow')) x.globalCompositeOperation = 'lighter';
    for (let i = Math.max(0, Math.floor((t - life) * rate)), i1 = Math.floor(t * rate); i <= i1; i++) {
      const age = t - i / rate; if (age < 0 || age >= life) continue; const k = age / life, r = j => Graphics.hash(i * 7 + j, seed);
      const a = (P('dir') + (r(1) - 0.5) * P('cone')) * Math.PI / 180, sp = P('speed') * h * (0.6 + 0.8 * r(2)), px = P('x') * w + (r(3) - 0.5) * P('spreadX') * w + Math.cos(a) * sp * age, py = P('y') * h + Math.sin(a) * sp * age + 0.5 * P('gravity') * h * age * age;
      x.globalAlpha = clamp(P('alpha'), 0, 1) * (1 - k) * Math.min(1, age * 8); x.fillStyle = `rgb(${c0.map((v, j) => Math.round(lerp(v, c1[j], k))).join(',')})`;
      x.beginPath(); x.arc(px, py, Math.max(0.3, lerp(P('size'), P('sizeEnd'), k) * h), 0, Math.PI * 2); x.fill(); }
  },
  /* PlanarTrack: follow a region of the footage from the comp's first frame (blocks found again in each frame, a homography per frame,
     the stabilizer's tracker limited to the region, re-anchored where the region has moved). Result: path[i] = 8 terms, height units. */
  async trackPlanar(n, frames, onPct) {
    const m = App.media(n.params.media); if (!m || m.kind !== 'video') throw new Error('Pick the video to track');
    const fps = App.fps(); let [sw, sh] = [m.width, m.height]; if (Math.abs(m.rotation || 0) % 180 === 90) [sw, sh] = [sh, sw];
    const AW = 480, AH = Math.max(2, Math.round(AW * sh / sw / 2) * 2), R = Math.round(7 * AW / 320), SR = Math.round(6 * AW / 320), g = n.params.region, path = [];
    const regAt = M => { const pts = [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]].map(([u, v]) => { const [X, Y] = Stab.apply(M, (u - 0.5) * AW / AH, v - 0.5); return [X * AH / AW + 0.5, Y + 0.5]; });
      const xs = pts.map(p => p[0]).sort((a, b) => a - b), ys = pts.map(p => p[1]).sort((a, b) => a - b); return [Math.max(0.02, xs[1]), Math.max(0.02, ys[1]), Math.min(0.98, xs[2]), Math.min(0.98, ys[2])]; }; // the box inside the moved region (no background at its edges)
    let anchor = null, Dlast = null, age = 0; // the anchor is renewed every 12 frames too: templates go stale as the plane turns (the Color page tracker learned this)
    for (let a0 = 0; a0 < frames;) {
      const cnt = Math.min(60, frames - a0), buf = new Uint8Array(await host.grayFrames(m.path, n.params.srcStart + a0 / fps - (m.spanStart || 0), cnt, fps, AW, AH)), got = Math.floor(buf.length / (AW * AH)); if (!got) break;
      for (let i = 0; i < got; i++) { const img = buf.subarray(i * AW * AH, (i + 1) * AW * AH).slice();
        if (!anchor) { anchor = Stab.anchor(img, AW, AH, R, Stab.I(), regAt(Stab.I())); Dlast = Stab.I(); path.push(Stab.I().slice(0, 8)); if (anchor.blocks.length < 6) throw new Error('Too little detail in the region to track: make it bigger or put it on texture'); continue; }
        const r = Stab.track(anchor, img, AW, AH, R, SR, Dlast, 'perspective'); let M;
        if (r) { Dlast = r.D; M = Stab.mul(r.D, anchor.M); } else M = Stab.mul(Dlast, anchor.M);
        M = Stab.norm(M); path.push(M.slice(0, 8).map(v => +v.toFixed(7)));
        if (!r || r.n < Math.max(6, anchor.blocks.length * 0.5) || ++age >= 12) { const nb = Stab.anchor(img, AW, AH, R, M, regAt(M)); if (nb.blocks.length >= 6 || !r) { anchor = nb; Dlast = Stab.I(); age = 0; } } }
      a0 += got; if (onPct) onPct(Math.round(a0 / frames * 100)); if (got < cnt) break;
    }
    return { path, aspect: AW / AH };
  },
  trackCorners(tr, f, w, h) { const H = [...tr.path[clamp(Math.round(f), 0, tr.path.length - 1)], 1]; return [[0, 0], [w, 0], [w, h], [0, h]].map(([u, v]) => { const [X, Y] = Stab.apply(H, (u - w / 2) / h, (v - h / 2) / h); return [X * h + w / 2, Y * h + h / 2]; }); },
  canvas(key, w, h) { let c = Graphics.pool.get(key); if (!c) { c = document.createElement('canvas'); Graphics.pool.set(key, c); } if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const x = c.getContext('2d', { willReadFrequently: true }); /* software canvases: the GPU rasteriser is not bit-stable, and Chromium moves canvases between the two */ x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; x.clearRect(0, 0, w, h); return [c, x]; },
  render(id, f, w, h, opts = {}) {
    const comp = Graphics.comp(id); if (!comp) return null;
    // cached results are copies (a pooled canvas is redrawn, even resized, by the next render); a comp without animation is one picture
    const key = `${id}|${Graphics.versions[id] || 0}|${Graphics.isAnimated(id) ? f : 0}|${w}x${h}`;
    if (!opts.fresh && Graphics.cache.has(key)) return Graphics.cache.get(key);
    const out = comp.nodes.find(n => n.type === 'Output');
    const res = out ? Graphics.evalNode(comp, out.id, f, w, h, opts.prefix || 'p', new Set()) : null;
    if (opts.fresh || !res) return res;
    let copy = null; if (Graphics.cache.size >= 8) { const k0 = Graphics.cache.keys().next().value; copy = Graphics.cache.get(k0); Graphics.cache.delete(k0); }
    if (!copy) copy = document.createElement('canvas'); if (copy.width !== w || copy.height !== h) { copy.width = w; copy.height = h; }
    const cx = copy.getContext('2d', { willReadFrequently: true }); cx.clearRect(0, 0, w, h); cx.drawImage(res, 0, 0); Graphics.cache.set(key, copy);
    return copy;
  },
  evalNode(comp, nodeId, f, w, h, pre, seen) {
    const n = comp.nodes.find(x => x.id === nodeId); if (!n || seen.has(nodeId)) return null; seen.add(nodeId);
    const P = k => Graphics.val(n.params[k] ?? NODE_TYPES[n.type].params[k], f), /* a comp saved before a setting existed draws with its default */ inp = name => n.inputs[name] ? Graphics.evalNode(comp, n.inputs[name], f, w, h, pre, new Set(seen)) : null;
    const [c, x] = Graphics.canvas(`${pre}_${n.id}`, w, h), S = h / 1080;
    switch (n.type) {
      case 'Output': { const i = inp('in'); if (i) x.drawImage(i, 0, 0); break; }
      case 'Ellipse': { const s = P('soft') * h; x.globalAlpha = clamp(P('alpha'), 0, 1); x.fillStyle = P('color'); if (s > 0) x.filter = `blur(${s}px)`;
        x.beginPath(); x.ellipse(P('x') * w, P('y') * h, Math.max(0.5, P('w') * w / 2), Math.max(0.5, P('h') * h / 2), P('angle') * Math.PI / 180, 0, Math.PI * 2); x.fill(); break; }
      case 'Polygon': { const pts = P('pts') || [], s = P('soft') * h; if (pts.length < 3) break; x.globalAlpha = clamp(P('alpha'), 0, 1); x.fillStyle = P('color'); if (s > 0) x.filter = `blur(${s}px)`;
        x.beginPath(); pts.forEach(([px, py], i) => i ? x.lineTo(px * w, py * h) : x.moveTo(px * w, py * h)); x.closePath(); x.fill(); break; }
      case 'Particles': Graphics.particles(x, P, f, w, h); break;
      case 'Transform3D': { const i = inp('in'); if (!i) break; const cs = Graphics.corners3d(P, w, h); if (cs) x.drawImage(Graphics.warp(i, cs, w, h), 0, 0); break; }
      case 'PlanarTrack': { const i = inp('in'); if (!i) break; const tr = P('track'); x.globalAlpha = clamp(P('opacity'), 0, 1);
        if (!tr || !tr.path || !tr.path.length) x.drawImage(i, 0, 0); else x.drawImage(Graphics.warp(i, Graphics.trackCorners(tr, f, w, h), w, h), 0, 0); break; }
      case 'Background': { x.globalAlpha = clamp(P('alpha'), 0, 1); x.fillStyle = P('color'); x.fillRect(0, 0, w, h); break; }
      case 'Rectangle': {
        const rw = P('w') * w, rh = P('h') * h, rx = P('x') * w - rw / 2, ry = P('y') * h - rh / 2, rad = P('radius') * Math.min(rw, rh) / 2;
        x.globalAlpha = clamp(P('alpha'), 0, 1); x.fillStyle = P('color'); x.beginPath(); x.roundRect(rx, ry, rw, rh, rad); x.fill(); break;
      }
      case 'Text': {
        const size = Math.max(1, P('size') * h), str = String(P('text') ?? ''); const wo = clamp(P('writeOn'), 0, 1);
        const shown = str.slice(0, Math.round(str.length * wo));
        x.font = `${P('italic') ? 'italic ' : ''}${P('bold') ? '700' : '400'} ${size}px "${P('font')}"`;
        x.textAlign = P('align'); x.textBaseline = 'middle'; x.globalAlpha = clamp(P('opacity'), 0, 1);
        if ('letterSpacing' in x) x.letterSpacing = `${P('tracking') * size / 10}px`;
        // lines are placed for the whole text, so writing on does not move them
        const all = str.split('\n'), lines = shown.split('\n'), lh = size * P('lineSpacing'), cx = P('x') * w, cy = P('y') * h - (all.length - 1) * lh / 2;
        const sh = P('shadow'), rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${clamp(a, 0, 1)})`;
        if (P('box') > 0) { // background box around the whole text, behind everything
          const mw = Math.max(...all.map(l => x.measureText(l).width)), pad = P('boxPad') * size, bw = mw + 2 * pad, bh = (all.length - 1) * lh + size + 2 * pad;
          const bx = P('align') === 'left' ? cx - pad : P('align') === 'right' ? cx - mw - pad : cx - bw / 2;
          x.save(); x.globalAlpha *= clamp(P('box'), 0, 1); x.fillStyle = P('boxColor'); x.beginPath(); x.roundRect(bx, cy - size / 2 - pad, bw, bh, clamp(P('boxRadius'), 0, 1) * Math.min(bw, bh) / 2); x.fill(); x.restore(); }
        lines.forEach((ln, i) => {
          const yy = cy + i * lh;
          if (sh > 0) { x.save(); x.shadowColor = rgba(P('shadowColor'), sh); x.shadowBlur = P('shadowBlur') * S; x.shadowOffsetX = P('shadowX') * S; x.shadowOffsetY = P('shadowY') * S; x.fillStyle = P('color'); x.fillText(ln, cx, yy); x.restore(); }
          if (P('outline') > 0) { x.lineWidth = P('outline') * size * 0.08; x.strokeStyle = P('outlineColor'); x.lineJoin = 'round'; x.strokeText(ln, cx, yy); }
          x.fillStyle = P('color'); x.fillText(ln, cx, yy);
        });
        break;
      }
      case 'Transform': {
        const i = inp('in'); if (!i) break; x.globalAlpha = clamp(P('opacity'), 0, 1);
        x.translate(w / 2 + P('x') * w, h / 2 + P('y') * h); x.rotate(-P('angle') * Math.PI / 180); x.scale(P('size'), P('size')); x.drawImage(i, -w / 2, -h / 2); break;
      }
      case 'Merge': {
        const bg = inp('bg'), mk = inp('mask'); let fg = inp('fg'); if (bg) x.drawImage(bg, 0, 0);
        if (fg && mk) { const [mc, mx] = Graphics.canvas(`${pre}_${n.id}_mask`, w, h); mx.drawImage(fg, 0, 0); mx.globalCompositeOperation = P('invertMask') ? 'destination-out' : 'destination-in'; mx.drawImage(mk, 0, 0); fg = mc; }
        if (fg) { x.globalAlpha = clamp(P('opacity'), 0, 1); x.globalCompositeOperation = P('mode') || 'source-over'; x.drawImage(fg, 0, 0); }
        break;
      }
      case 'Blur': { const i = inp('in'); if (!i) break; const s = P('size') * S; x.filter = s > 0 ? `blur(${s}px)` : 'none'; x.drawImage(i, 0, 0); break; }
    }
    return c;
  }
};

/* ================= Graphics page ================= */
App.registerPage('graphics', {
  label: 'Graphics', panelState: {},
  panels: [{ id: 'inspector', label: 'Inspector', icon: 'gear' }, { id: 'nodes', label: 'Nodes', icon: 'graphics' }],
  mount() {
    const page = this; const st = page.st = page.st || { sel: null };
    const target = () => {
      const sel = App.selectedClips().find(c => c.type === 'graphics'); if (sel) return sel;
      const f = App.playhead; return App.tl().clips.filter(c => c.type === 'graphics' && f >= c.start && f < c.start + c.dur).sort((a, b) => App.videoTracks().findIndex(t => t.id === a.track) - App.videoTracks().findIndex(t => t.id === b.track))[0] || null;
    };
    // comp viewer
    const view = el('canvas', { width: 960, height: 540, style: 'background:repeating-conic-gradient(#2a2f36 0 25%, #1c2026 0 50%) 0 0/24px 24px;max-width:100%;max-height:100%' });
    const vmsg = el('div', { class: 'ov-msg' });
    const stage = el('div', { class: 'viewer-stage' }, view, vmsg);
    const frameRO = el('span', { class: 'tc' });
    const kbar = el('canvas', { height: 26, style: 'width:100%;height:26px;display:block;cursor:pointer;background:#12161b' });
    const transport = App.TransportBar({ right: [] });
    const viewerPane = pane('Comp viewer', el('div', { class: 'viewer' }, stage, kbar, transport), { badge: '' });
    // node graph
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const graph = el('div', { class: 'node-graph' }); graph.append(svg);
    const addBtns = Object.keys(NODE_TYPES).filter(t => t !== 'Output').map(t => el('button', { class: 'btn sm outline', onclick: () => addNode(t) }, el('span', { style: { width: '8px', height: '8px', background: NODE_TYPES[t].color, display: 'inline-block', borderRadius: '50%' } }), t));
    const nodesPane = pane('Nodes', el('div', { style: 'display:flex;flex-direction:column;height:100%' }, el('div', { class: 'tools-row' }, ...addBtns, el('span', { class: 'grow' }), el('span', { class: 'hint', style: 'align-self:center' }, 'Drag an orange output onto an input. Del removes a node.')), el('div', { style: 'flex:1;min-height:0;position:relative' }, graph)), { id: 'nodes' });
    const insp = el('div');
    const inspPane = pane('Inspector', insp, { id: 'inspector' });
    const empty = el('div', { class: 'empty', style: 'grid-column:1/-1;grid-row:1/-1;display:grid;place-items:center;gap:10px;align-content:center' },
      el('div', null, 'No title or graphics clip under the playhead.'), el('button', { class: 'btn primary', onclick: () => { App.addTitle(); render(); } }, icon('text'), 'Create title at playhead'),
      el('div', { class: 'hint' }, 'Select a title or graphics clip on the Edit page, or park the playhead over one.'));
    const root = el('div', { class: 'page', style: { gridTemplateColumns: 'minmax(0,1fr) 360px', gridTemplateRows: 'minmax(0,1.2fr) minmax(0,1fr)' } });
    page.applyPanels = () => { inspPane.hidden = page.panelState.inspector === false; nodesPane.hidden = page.panelState.nodes === false; root.style.gridTemplateColumns = inspPane.hidden ? 'minmax(0,1fr)' : 'minmax(0,1fr) 360px'; root.style.gridTemplateRows = nodesPane.hidden ? 'minmax(0,1fr)' : 'minmax(0,1.2fr) minmax(0,1fr)'; };
    viewerPane.style.gridColumn = '1'; viewerPane.style.gridRow = '1'; inspPane.style.gridColumn = '2'; inspPane.style.gridRow = '1 / span 2'; nodesPane.style.gridColumn = '1'; nodesPane.style.gridRow = '2';
    root.append(viewerPane, inspPane, nodesPane, empty);

    let clip = null, comp = null;
    const lf = () => clip ? clamp(App.playhead - clip.start, 0, clip.dur - 1) : 0;
    function addNode(type) {
      if (!comp) return;
      App.commit('add node', () => {
        // nodes are drawn about 112 x 28 and the graph neither scrolls nor pans: each new one goes to the free place nearest its
        // spot inside the visible graph, never over another node
        const free = (x, y, self) => {
          const W = Math.max(400, graph.clientWidth || 900) - 124, H = Math.max(120, graph.clientHeight || 260) - 34;
          const ok = ([cx, cy]) => cx >= 8 && cy >= 8 && cx <= W && cy <= H && !comp.nodes.some(o => o !== self && Math.abs(o.x - cx) < 124 && Math.abs(o.y - cy) < 36);
          x = clamp(x, 8, W); y = clamp(y, 8, H); const tries = [];
          for (let i = -9; i <= 9; i++) for (let j = -8; j <= 8; j++) tries.push([x + i * 132, y + j * 40]);
          tries.sort((a, b) => Math.hypot(a[0] - x, (a[1] - y) * 2) - Math.hypot(b[0] - x, (b[1] - y) * 2));
          return tries.find(ok) || [x, y];
        };
        const place = (node, x, y) => { [node.x, node.y] = free(x, y, node); };
        const n = Graphics.newNode(type, 40, 40, comp.nodes.filter(x => x.type === type).length + 1);
        comp.nodes.push(n); place(n, 40, 40);
        const sel = comp.nodes.find(x => x.id === st.sel), out = comp.nodes.find(x => x.type === 'Output');
        if (type === 'Merge' && out) { n.inputs.bg = out.inputs.in || null; place(n, (out.x || 300) - 130, out.y); out.inputs.in = n.id; }
        if (type === 'PlanarTrack') { const under = App.tl().clips.filter(c => c.type === 'media' && c !== clip && (App.track(c.track) || {}).kind === 'video' && c.start <= clip.start && c.start + c.dur > clip.start).map(c => ({ c, m: App.media(c.mediaId) })).find(x => x.m && x.m.kind === 'video');
          if (under) { n.params.media = under.m.id; n.params.srcStart = +(((under.c.in || 0) + (clip.start - under.c.start)) / App.fps()).toFixed(4); } } // the footage under this title, at the title's first frame
        if (['Transform', 'Blur', 'Transform3D', 'PlanarTrack'].includes(type) && sel && sel.type !== 'Output') { for (const o of comp.nodes) for (const [k, v] of Object.entries(o.inputs)) if (v === sel.id && o !== n) o.inputs[k] = n.id; n.inputs.in = sel.id; place(n, sel.x + 130, sel.y + 60); }
        else if (out && ['Text', 'Rectangle', 'Background', 'Ellipse', 'Polygon', 'Particles'].includes(type)) {
          // generators join the output through a merge so nothing already there is lost
          const prev = out.inputs.in; if (prev) { const mg = Graphics.newNode('Merge', 0, 0, comp.nodes.filter(x => x.type === 'Merge').length + 1); place(mg, (out.x || 300) - 130, out.y + 70); if (type === 'Background') { mg.inputs.bg = n.id; mg.inputs.fg = prev; } else { mg.inputs.bg = prev; mg.inputs.fg = n.id; } comp.nodes.push(mg); out.inputs.in = mg.id; } else out.inputs.in = n.id;
        }
        st.sel = n.id; Graphics.bump(comp.id);
      });
      App.emit('comp');
    }
    function drawGraph() {
      graph.querySelectorAll('.fnode').forEach(e => e.remove()); svg.innerHTML = '';
      if (!comp) return;
      const pos = {}; for (const n of comp.nodes) pos[n.id] = n;
      for (const n of comp.nodes) for (const [k, src] of Object.entries(n.inputs)) {
        const s = pos[src]; if (!s) continue;
        const x1 = s.x + 112, y1 = s.y + 14, x2 = k === 'fg' || k === 'mask' ? n.x + 56 : n.x, y2 = k === 'fg' ? n.y - 2 : k === 'mask' ? n.y + 30 : n.y + 14, c2 = k === 'fg' ? [x2, y2 - 60] : k === 'mask' ? [x2, y2 + 60] : [x2 - 60, y2];
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', `M${x1},${y1} C${x1 + 60},${y1} ${c2[0]},${c2[1]} ${x2},${y2}`);
        p.setAttribute('stroke', k === 'fg' ? '#3ab05a' : k === 'bg' ? '#d8c040' : k === 'mask' ? '#4a8ac9' : Theme.css(0.9)); p.setAttribute('stroke-width', '2'); p.setAttribute('fill', 'none'); svg.append(p);
      }
      for (const n of comp.nodes) {
        const d = el('div', { class: 'fnode' + (st.sel === n.id ? ' sel' : ''), style: { left: n.x + 'px', top: n.y + 'px' } }, el('span', { class: 'dot', style: { background: NODE_TYPES[n.type].color } }), n.name);
        const ins = NODE_TYPES[n.type].inputs;
        if (ins.includes('in')) d.append(el('span', { class: 'port in', 'data-port': 'in', title: 'Input' }));
        if (ins.includes('bg')) d.append(el('span', { class: 'port in', 'data-port': 'bg', title: 'Background (yellow)', style: { background: '#d8c040' } }));
        if (ins.includes('fg')) d.append(el('span', { class: 'port in3', 'data-port': 'fg', title: 'Foreground (green)', style: { top: '-6px', bottom: 'auto' } }));
        if (ins.includes('mask')) d.append(el('span', { class: 'port in3', 'data-port': 'mask', title: 'Mask (blue): the foreground shows inside it', style: { top: 'auto', bottom: '-6px', background: '#4a8ac9' } }));
        if (n.type !== 'Output') d.append(el('span', { class: 'port out', title: 'Output' }));
        d.addEventListener('mousedown', e => {
          e.stopPropagation(); st.sel = n.id; renderInspector(); graph.querySelectorAll('.fnode').forEach(x => x.classList.remove('sel')); d.classList.add('sel');
          if (e.target.classList.contains('out')) return wire(e, n);
          if (e.target.dataset.port) { App.commit('disconnect', () => { delete n.inputs[e.target.dataset.port]; Graphics.bump(comp.id); }); App.emit('comp'); return; }
          const x0 = e.clientX - n.x, y0 = e.clientY - n.y;
          const mv = ev => { n.x = Math.max(0, ev.clientX - x0); n.y = Math.max(8, ev.clientY - y0); d.style.left = n.x + 'px'; d.style.top = n.y + 'px'; drawWiresOnly(); };
          const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); App.markDirty(); };
          addEventListener('mousemove', mv); addEventListener('mouseup', up);
        });
        d.addEventListener('contextmenu', e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
          { label: 'Rename node', on: async () => { const nm = await prompt2('Rename node', 'Node name', n.name); if (nm) { n.name = nm; App.markDirty(); drawGraph(); } } },
          { label: 'Disconnect inputs', on: () => { App.commit('disconnect', () => { n.inputs = {}; Graphics.bump(comp.id); }); App.emit('comp'); } },
          '-', { label: 'Delete node', danger: true, disabled: n.type === 'Output', on: () => delNode(n) }]); });
        graph.append(d);
      }
    }
    function drawWiresOnly() { const sel = st.sel; drawGraph(); st.sel = sel; }
    function wire(e, src) {
      const r = graph.getBoundingClientRect(); const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('stroke', Theme.css(1)); line.setAttribute('stroke-width', '2'); line.setAttribute('stroke-dasharray', '4 3');
      line.setAttribute('x1', src.x + 112); line.setAttribute('y1', src.y + 14); svg.append(line);
      const mv = ev => { line.setAttribute('x2', ev.clientX - r.left); line.setAttribute('y2', ev.clientY - r.top); };
      const up = ev => {
        removeEventListener('mousemove', mv); removeEventListener('mouseup', up); line.remove();
        const t = document.elementFromPoint(ev.clientX, ev.clientY); const port = t && t.dataset && t.dataset.port; const nd = t && t.closest('.fnode');
        if (!port || !nd) return;
        const tgt = comp.nodes[[...graph.querySelectorAll('.fnode')].indexOf(nd)]; if (!tgt || tgt === src) return;
        App.commit('connect', () => { tgt.inputs[port] = src.id; Graphics.bump(comp.id); }); App.emit('comp');
      };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    }
    function delNode(n) {
      if (n.type === 'Output') return;
      App.commit('delete node', () => {
        const upstream = n.inputs.in || n.inputs.bg || n.inputs.fg || null;
        for (const o of comp.nodes) for (const [k, v] of Object.entries(o.inputs)) if (v === n.id) { if (upstream) o.inputs[k] = upstream; else delete o.inputs[k]; }
        comp.nodes = comp.nodes.filter(x => x !== n); st.sel = null; Graphics.bump(comp.id);
      });
      App.emit('comp');
    }
    function renderInspector() {
      const n = comp && comp.nodes.find(x => x.id === st.sel);
      if (!n) { insp.replaceChildren(el('div', { class: 'empty' }, comp ? 'Select a node to edit it' : '')); return; }
      const f = lf(), rows = [el('div', { class: 'section-head', style: 'margin:0 0 6px' }, el('span', { style: { width: '8px', height: '8px', background: NODE_TYPES[n.type].color, display: 'inline-block', borderRadius: '50%' } }), n.name, el('span', { class: 'grow' }), el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px' }, `Frame ${f}`))];
      const changed = (live) => { Graphics.bump(comp.id); if (!live) App.markDirty(); App.emit('comp'); };
      let pushed = false; const pre = () => { if (!pushed) { App.undoStack.push({ label: 'edit node', s: snapshot() }); App.redoStack = []; pushed = true; } };
      const num = (p, label, o) => App.numProp(label, () => Graphics.val(n.params[p], lf()), (v, live) => { pre(); Graphics.setParam(n, p, v, lf()); changed(live); if (!live) pushed = false; },
        { ...o, key: { has: () => Graphics.hasKey(n, p, lf()), toggle: () => { pre(); Graphics.toggleKey(n, p, lf()); pushed = false; changed(false); drawKeys(); } } });
      const color = (p, label) => { const i = el('input', { type: 'color', value: Graphics.val(n.params[p], f) }); i.addEventListener('input', () => { pre(); Graphics.setParam(n, p, i.value, lf()); changed(true); }); i.addEventListener('change', () => { pushed = false; App.markDirty(); }); return el('div', { class: 'prop' }, el('span', null, label), i, el('span'), el('span')); };
      const sel = (p, label, opts2) => { const s = el('select', { class: 'field' }, opts2.map(([v, t]) => el('option', { value: v, selected: Graphics.val(n.params[p], f) === v }, t))); s.addEventListener('change', () => { pre(); n.params[p] = s.value; pushed = false; changed(false); }); return el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, label), s); };
      if (n.type === 'Text') rows.push(...Graphics.textControls(comp, n, lf, renderInspector));
      if (n.type === 'Background') rows.push(color('color', 'Color'), num('alpha', 'Alpha', { min: 0, max: 1, step: 0.01, def: 1 }));
      if (n.type === 'Rectangle') rows.push(color('color', 'Color'), num('alpha', 'Alpha', { min: 0, max: 1, step: 0.01, def: 0.7 }), num('x', 'Center X', { min: -0.5, max: 1.5, step: 0.001, dec: 3, def: 0.5 }), num('y', 'Center Y', { min: -0.5, max: 1.5, step: 0.001, dec: 3, def: 0.82 }), num('w', 'Width', { min: 0, max: 2, step: 0.001, dec: 3, def: 0.62 }), num('h', 'Height', { min: 0, max: 2, step: 0.001, dec: 3, def: 0.13 }), num('radius', 'Corner radius', { min: 0, max: 1, step: 0.01, def: 0 }));
      if (n.type === 'Transform') rows.push(num('x', 'Offset X', { min: -2, max: 2, step: 0.001, dec: 3, def: 0 }), num('y', 'Offset Y', { min: -2, max: 2, step: 0.001, dec: 3, def: 0 }), num('size', 'Size', { min: 0, max: 10, step: 0.01, def: 1 }), num('angle', 'Angle', { min: -360, max: 360, step: 0.1, dec: 1, def: 0 }), num('opacity', 'Opacity', { min: 0, max: 1, step: 0.01, def: 1 }));
      if (n.type === 'Merge') rows.push(sel('mode', 'Apply mode', BLEND), num('opacity', 'Blend', { min: 0, max: 1, step: 0.01, def: 1 }), sel('invertMask', 'Mask', [['', 'Show inside'], ['1', 'Show outside']]));
      if (n.type === 'Ellipse') rows.push(color('color', 'Color'), num('alpha', 'Alpha', { min: 0, max: 1, step: 0.01, def: 1 }), num('x', 'Center X', { min: -0.5, max: 1.5, step: 0.001, dec: 3, def: 0.5 }), num('y', 'Center Y', { min: -0.5, max: 1.5, step: 0.001, dec: 3, def: 0.5 }), num('w', 'Width', { min: 0, max: 2, step: 0.001, dec: 3, def: 0.3 }), num('h', 'Height', { min: 0, max: 2, step: 0.001, dec: 3, def: 0.3 }), num('angle', 'Angle', { min: -360, max: 360, step: 0.1, dec: 1, def: 0 }), num('soft', 'Soft edge', { min: 0, max: 0.2, step: 0.001, dec: 3, def: 0 }));
      if (n.type === 'Polygon') rows.push(color('color', 'Color'), num('alpha', 'Alpha', { min: 0, max: 1, step: 0.01, def: 1 }), num('soft', 'Soft edge', { min: 0, max: 0.2, step: 0.001, dec: 3, def: 0 }), el('p', { class: 'hint' }, 'Drag the points in the viewer. Shift+click adds a point, Alt+click removes the nearest one.'));
      if (n.type === 'Particles') rows.push(num('rate', 'Per second', { min: 0.1, max: 400, step: 0.5, dec: 1, def: 40 }), num('life', 'Life s', { min: 0.05, max: 10, step: 0.05, dec: 2, def: 2 }), num('x', 'Emitter X', { min: -0.5, max: 1.5, step: 0.001, dec: 3, def: 0.5 }), num('y', 'Emitter Y', { min: -0.5, max: 1.5, step: 0.001, dec: 3, def: 0.8 }), num('spreadX', 'Emitter width', { min: 0, max: 2, step: 0.005, dec: 3, def: 0.05 }),
        num('dir', 'Direction', { min: -180, max: 180, step: 1, dec: 0, def: -90 }), num('cone', 'Cone', { min: 0, max: 360, step: 1, dec: 0, def: 30 }), num('speed', 'Speed', { min: 0, max: 3, step: 0.01, def: 0.35 }), num('gravity', 'Gravity', { min: -2, max: 2, step: 0.01, def: 0.15 }), num('size', 'Size', { min: 0, max: 0.2, step: 0.001, dec: 3, def: 0.012 }), num('sizeEnd', 'End size', { min: 0, max: 0.2, step: 0.001, dec: 3, def: 0.002 }),
        color('color', 'Color'), color('colorEnd', 'End color'), num('alpha', 'Alpha', { min: 0, max: 1, step: 0.01, def: 1 }), sel('glow', 'Blend', [['1', 'Glow (add)'], ['', 'Normal']]), num('seed', 'Seed', { min: 0, max: 9999, step: 1, dec: 0, def: 1 }), num('prewarm', 'Pre-roll s', { min: 0, max: 10, step: 0.1, dec: 1, def: 1 }));
      if (n.type === 'Transform3D') rows.push(num('rx', 'Tilt (X)', { min: -180, max: 180, step: 0.1, dec: 1, def: 0 }), num('ry', 'Turn (Y)', { min: -180, max: 180, step: 0.1, dec: 1, def: 25 }), num('rz', 'Roll (Z)', { min: -180, max: 180, step: 0.1, dec: 1, def: 0 }), num('z', 'Depth', { min: -2, max: 10, step: 0.01, def: 0 }), num('fov', 'Field of view', { min: 5, max: 150, step: 0.5, dec: 1, def: 40 }), num('x', 'Offset X', { min: -2, max: 2, step: 0.001, dec: 3, def: 0 }), num('y', 'Offset Y', { min: -2, max: 2, step: 0.001, dec: 3, def: 0 }), num('size', 'Size', { min: 0, max: 10, step: 0.01, def: 1 }));
      if (n.type === 'PlanarTrack') { const vids = App.project.media.filter(m => m.kind === 'video'), msg = el('div', { class: 'hint' }, n.params.track ? `Tracked ${n.params.track.path.length} frames. The input follows the region.` : 'Not tracked yet: drag the region onto the plane to follow, then Track.');
        const reg = (i, label) => App.numProp(label, () => n.params.region[i], (v, live) => { pre(); const r = n.params.region.slice(); r[i] = clamp(v, 0, 1); n.params.region = r; n.params.track = null; changed(live); if (!live) pushed = false; }, { min: 0, max: 1, step: 0.001, dec: 3 });
        const ms = el('select', { class: 'field' }, [el('option', { value: '' }, 'Pick a video'), ...vids.map(m => el('option', { value: m.id, selected: n.params.media === m.id }, m.name))]); ms.addEventListener('change', () => { pre(); n.params.media = ms.value; n.params.track = null; pushed = false; changed(false); renderInspector(); });
        rows.push(el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Footage'), ms), App.numProp('Starts at s', () => n.params.srcStart, (v, live) => { pre(); n.params.srcStart = Math.max(0, v); n.params.track = null; changed(live); if (!live) pushed = false; }, { min: 0, max: 36000, step: 0.04, dec: 2 }),
          reg(0, 'Region left'), reg(1, 'Region top'), reg(2, 'Region right'), reg(3, 'Region bottom'), num('opacity', 'Opacity', { min: 0, max: 1, step: 0.01, def: 1 }),
          el('div', { style: 'display:flex;gap:6px;padding-top:6px' }, el('button', { class: 'btn sm primary', onclick: async () => { msg.textContent = 'Tracking...'; try { const tr = await Graphics.trackPlanar(n, clip.dur, p => { msg.textContent = `Tracking... ${p}%`; }); App.commit('planar track', () => { n.params.track = tr; Graphics.bump(comp.id); }); App.emit('comp'); renderInspector(); } catch (e) { msg.textContent = 'Not tracked: ' + e.message; } } }, 'Track'),
            el('button', { class: 'btn sm', onclick: () => { App.commit('clear track', () => { n.params.track = null; Graphics.bump(comp.id); }); App.emit('comp'); renderInspector(); } }, 'Clear')), msg); }
      if (n.type === 'Blur') rows.push(num('size', 'Blur size', { min: 0, max: 100, step: 0.5, dec: 1, def: 0 }));
      if (n.type === 'Output') rows.push(el('p', { class: 'hint' }, 'Output is the comp result that the timeline shows. Connect the last node into it.'));
      if (n.type !== 'Output') rows.push(el('div', { style: 'padding-top:10px' }, el('button', { class: 'btn danger sm', onclick: () => delNode(n) }, icon('trash'), 'Delete node')));
      rows.push(el('p', { class: 'hint', style: 'margin-top:12px' }, 'The diamond sets a keyframe at the current frame; values ease between keyframes.'));
      insp.replaceChildren(el('div', { class: 'pane-body pad', style: 'overflow:visible' }, rows));
    }
    function drawView() {
      if (!comp) return;
      const W = App.project.width, H = App.project.height, k = Math.min(960 / W, 540 / H);
      view.width = Math.round(W * k); view.height = Math.round(H * k);
      const c = Graphics.render(comp.id, lf(), view.width, view.height), x = view.getContext('2d'); x.clearRect(0, 0, view.width, view.height);
      const n = comp.nodes.find(q => q.id === st.sel), vw = view.width, vh = view.height;
      if (n && n.type === 'PlanarTrack' && n.params.media) { const fr = footage(n, lf(), vw, vh); if (fr) { x.globalAlpha = 0.85; x.drawImage(fr, 0, 0); x.globalAlpha = 1; } } // the footage being tracked, under the comp
      if (c) x.drawImage(c, 0, 0);
      if (n && n.type === 'Polygon') { x.fillStyle = '#fff'; x.strokeStyle = '#000'; for (const [px, py] of Graphics.val(n.params.pts, lf()) || []) { x.beginPath(); x.arc(px * vw, py * vh, 4, 0, Math.PI * 2); x.fill(); x.stroke(); } }
      if (n && n.type === 'PlanarTrack') { const g = n.params.region, tr = n.params.track; let pts = [[g[0], g[1]], [g[2], g[1]], [g[2], g[3]], [g[0], g[3]]].map(([u, v]) => [u * vw, v * vh]);
        if (tr && tr.path.length) { const H = [...tr.path[clamp(lf(), 0, tr.path.length - 1)], 1]; pts = pts.map(([u, v]) => { const [X, Y] = Stab.apply(H, (u - vw / 2) / vh, (v - vh / 2) / vh); return [X * vh + vw / 2, Y * vh + vh / 2]; }); }
        x.strokeStyle = Theme.css(1); x.lineWidth = 2; x.setLineDash([6, 4]); x.beginPath(); pts.forEach(([u, v], i) => i ? x.lineTo(u, v) : x.moveTo(u, v)); x.closePath(); x.stroke(); x.setLineDash([]); x.lineWidth = 1; }
      drawKeys();
    }
    /* The tracked footage at a comp frame, decoded by ffmpeg (as renders decode it), cached; the view redraws when it arrives. */
    const frames = new Map();
    function footage(n, f, w, h) {
      const m = App.media(n.params.media); if (!m) return null; const t = n.params.srcStart + f / App.fps(), key = `${m.id}|${t.toFixed(3)}|${w}x${h}`;
      if (frames.has(key)) return frames.get(key); frames.set(key, null); if (frames.size > 60) frames.delete(frames.keys().next().value);
      host.rgbFrame(m.path, t - (m.spanStart || 0), w, h).then(buf => { const d = new Uint8Array(buf), cv = document.createElement('canvas'); cv.width = w; cv.height = h; const im = cv.getContext('2d').createImageData(w, h);
        for (let i = 0, j = 0; i < w * h; i++, j += 3) { im.data[i * 4] = d[j]; im.data[i * 4 + 1] = d[j + 1]; im.data[i * 4 + 2] = d[j + 2]; im.data[i * 4 + 3] = 255; } cv.getContext('2d').putImageData(im, 0, 0); frames.set(key, cv); drawView(); }).catch(() => {});
      return null;
    }
    /* Viewer edits: drag polygon points (Shift+click adds, Alt+click removes); drag the planar tracker's region (corners resize). */
    view.addEventListener('mousedown', e => {
      const n = comp && comp.nodes.find(q => q.id === st.sel); if (!n || (n.type !== 'Polygon' && n.type !== 'PlanarTrack')) return;
      const r = view.getBoundingClientRect(), at = ev => [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height], [u0, v0] = at(e), near = (pts, u, v) => pts.reduce((b, p, i) => { const d = Math.hypot((p[0] - u) * r.width, (p[1] - v) * r.height); return d < b.d ? { i, d } : b; }, { i: -1, d: 1e9 });
      let pushed2 = false; const pre2 = () => { if (!pushed2) { App.undoStack.push({ label: 'edit shape', s: snapshot() }); App.redoStack = []; pushed2 = true; } }, upd = () => { Graphics.bump(comp.id); App.emit('comp'); };
      if (n.type === 'Polygon') { const pts = (Graphics.val(n.params.pts, lf()) || []).map(p => p.slice()), h = near(pts, u0, v0);
        if (e.shiftKey) { pre2(); pts.splice(h.i + 1, 0, [u0, v0]); n.params.pts = pts; upd(); App.markDirty(); return; }
        if (e.altKey) { if (pts.length > 3 && h.i >= 0) { pre2(); pts.splice(h.i, 1); n.params.pts = pts; upd(); App.markDirty(); } return; }
        if (h.d > 10) return; const mv = ev => { const [u, v] = at(ev); pre2(); pts[h.i] = [+u.toFixed(4), +v.toFixed(4)]; n.params.pts = pts.map(p => p.slice()); upd(); };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); App.markDirty(); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); return; }
      const g0 = n.params.region.slice(), cs = [[g0[0], g0[1]], [g0[2], g0[1]], [g0[2], g0[3]], [g0[0], g0[3]]], h = near(cs, u0, v0), inside = u0 > g0[0] && u0 < g0[2] && v0 > g0[1] && v0 < g0[3];
      if (h.d > 10 && !inside) return;
      const mv = ev => { const [u, v] = at(ev), du = u - u0, dv = v - v0; pre2(); let g;
        if (h.d <= 10) { g = g0.slice(); const ix = h.i === 0 || h.i === 3 ? 0 : 2, iy = h.i < 2 ? 1 : 3; g[ix] = clamp(u, 0, 1); g[iy] = clamp(v, 0, 1); g = [Math.min(g[0], g[2]), Math.min(g[1], g[3]), Math.max(g[0], g[2]), Math.max(g[1], g[3])]; }
        else g = [g0[0] + du, g0[1] + dv, g0[2] + du, g0[3] + dv].map(q => clamp(q, 0, 1));
        n.params.region = g.map(q => +q.toFixed(4)); n.params.track = null; upd(); };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); App.markDirty(); renderInspector(); }; addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });
    function drawKeys() {
      const w = kbar.clientWidth || 600, dpr = devicePixelRatio || 1; kbar.width = w * dpr; kbar.height = 26 * dpr;
      const x = kbar.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.fillStyle = '#12161b'; x.fillRect(0, 0, w, 26);
      if (!clip) return; const d = clip.dur, fx = f => 8 + (w - 16) * f / Math.max(1, d - 1);
      x.fillStyle = '#353e48'; for (let f = 0; f < d; f += Math.max(1, Math.round(d / 40))) x.fillRect(Math.round(fx(f)), 18, 1, 7);
      x.font = '10px "Spline Sans Mono", Consolas'; x.fillStyle = '#6c7884'; x.fillText('0', 6, 11); x.textAlign = 'right'; x.fillText(String(d - 1), w - 6, 11); x.textAlign = 'left';
      const n = comp && comp.nodes.find(nn => nn.id === st.sel);
      for (const nn of comp ? comp.nodes : []) for (const v of Object.values(nn.params)) if (v && v.k) for (const [kf] of v.k) { x.fillStyle = nn === n ? Theme.css(1) : '#a3afba'; const xx = fx(kf); x.beginPath(); x.moveTo(xx, 8); x.lineTo(xx + 5, 13); x.lineTo(xx, 18); x.lineTo(xx - 5, 13); x.fill(); }
      x.fillStyle = Theme.css(1); x.fillRect(Math.round(fx(lf())) - 1, 0, 2, 26);
    }
    kbar.addEventListener('mousedown', e => { if (!clip) return; const seek = ev => { const r = kbar.getBoundingClientRect(); const f = Math.round((ev.clientX - r.left - 8) / (r.width - 16) * (clip.dur - 1)); Engine.pause(); App.setPlayhead(clip.start + clamp(f, 0, clip.dur - 1)); }; seek(e); const up = () => { removeEventListener('mousemove', seek); removeEventListener('mouseup', up); }; addEventListener('mousemove', seek); addEventListener('mouseup', up); });
    function render() {
      clip = target(); comp = clip ? Graphics.comp(clip.compId) : null;
      const has = !!comp; empty.hidden = has; viewerPane.hidden = !has; nodesPane.hidden = !has || page.panelState.nodes === false; inspPane.hidden = !has || page.panelState.inspector === false;
      if (has) { viewerPane.setBadge(App.clipName(clip)); if (st.sel && !comp.nodes.some(n => n.id === st.sel)) st.sel = null; if (!st.sel) st.sel = (comp.nodes.find(n => n.type === 'Text') || comp.nodes[0]).id; drawGraph(); renderInspector(); drawView(); }
    }
    graph.addEventListener('mousedown', e => { if (e.target === graph || e.target === svg) { st.sel = null; drawGraph(); renderInspector(); } });
    page.offs = [App.on('comp', () => { drawGraph(); drawView(); }), App.on('playhead', () => { const was = clip && clip.id; const c2 = target(); if ((c2 && c2.id) !== was) render(); else { drawView(); renderInspector(); } }), App.on('timeline', render), App.on('theme', drawGraph)];
    const u1 = App.bindKeys(App.timelineKeys());
    const u2 = App.bindKeys(k => { if ((k === 'delete' || k === 'backspace') && comp && st.sel) { delNode(comp.nodes.find(n => n.id === st.sel)); return true; } return false; }); // checked first
    page.unkeys = () => { u1(); u2(); };
    page.transport = transport;
    setTimeout(render, 0);
    return root;
  },
  unmount() { this.offs.forEach(f => f()); this.unkeys(); this.transport.destroy(); }
});
