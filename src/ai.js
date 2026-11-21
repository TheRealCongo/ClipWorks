// AI tools that run models inside the app: ONNX Runtime Web on the GPU (WebGPU; CPU wasm without one). Models download
// once, with the user's OK, into the app's models folder (like the speech model). Each tool turns its results into ordinary project
// data (keyframes, grade windows, audio stems, new media), so the viewer and renders use them the same way.
'use strict';
const AI = window.AI = {
  MODELS: Object.fromEntries(BF.MODELS.map(m => [m.key, m])), /* the catalogue (models.js), shared with the installer */
  /* ---- System check: can this computer run the local models? Only what Windows and the browser engine report (memory, graphics card,
     WebGPU support) is read; nothing is measured or sent anywhere. The models that run on the graphics card need WebGPU from a real
     graphics card (on software graphics or the processor alone they would take hours) and about 8 GB of memory; the face detector and the
     speech model also run on the processor and need about 4 GB. A tool that can't run here shows "Hardware does not support this feature". */
  NEEDS: BF.NEEDS,
  hw: null,
  async systemCheck(force) {
    if (AI.hw && !force) return AI.hw;
    const sys = await host.systemInfo(), VENDOR = { nvidia: 0x10de, amd: 0x1002, ati: 0x1002, intel: 0x8086, qualcomm: 0x5143 }; let gpu = 'none', vendor = '';
    try { const a = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (a) { vendor = (a.info && a.info.vendor) || ''; if ((a.info && a.info.isFallbackAdapter) || a.isFallbackAdapter) gpu = 'software'; else { (await a.requestDevice()).destroy(); gpu = 'ok'; } } } catch (e) { gpu = 'none'; }
    const card = (sys.gpus.find(g => g.vendorId === VENDOR[vendor]) || sys.gpus.find(g => g.active) || sys.gpus[0] || {}).name || 'none found'; /* the card WebGPU uses */
    return (AI.hw = { ...sys, gpu, card });
  },
  /* Why a feature can't run on this computer, in a sentence; '' when it can. Memory counts as enough at three quarters of the figure
     (Windows reports less than is fitted when a graphics chip borrows some). */
  why(f, hw = AI.hw) { return BF.why(AI.NEEDS[f], hw); },
  async need(f) { const w = AI.why(f, await AI.systemCheck()); if (w) throw Object.assign(new Error(w), { hardware: true }); },
  async allow(f) { try { await AI.need(f); return true; } catch (e) { AI.fail(e, AI.NEEDS[f].name); return false; } },
  /* A tool's failure, told to the user: a hardware limit (found before the run, or a graphics card running out of memory during it) gets
     the plain hardware notice; anything else a short message. */
  fail(e, title) {
    const oom = !e.hardware && /out of memory|OutOfMemory|device (was )?lost|DeviceLost|failed to allocate/i.test(e.message || '');
    if (!e.hardware && !oom) return toast(`${title} stopped: ${e.message}`);
    popup('Hardware does not support this feature', el('p', { style: 'margin:0;max-width:420px;color:var(--muted)' }, e.hardware ? e.message : `${title} ran out of graphics card memory on this computer.`));
  },
  /* The check's findings, for the first-launch notice and Settings. */
  report(hw) {
    const off = Object.keys(AI.NEEDS).filter(f => AI.why(f, hw)), row = (k, v) => el('div', { style: 'display:grid;grid-template-columns:90px 1fr;gap:8px' }, el('span', { style: 'color:var(--muted)' }, k), el('span', null, v));
    return el('div', { style: 'display:grid;gap:6px;max-width:460px' }, row('Graphics', hw.card + (hw.gpu === 'ok' ? '' : hw.gpu === 'software' ? ' (software graphics only)' : ' (no WebGPU)')), row('Memory', `${hw.ramGB} GB`), row('Processor', `${hw.cpu} (${hw.cores} threads)`),
      off.length ? el('div', { style: 'display:grid;gap:4px;margin-top:4px' }, el('span', null, 'These AI tools can\'t run on this computer:'), ...off.map(f => el('span', { class: 'hint' }, AI.why(f, hw)))) : el('span', { style: 'margin-top:4px' }, 'All the AI tools can run on this computer.'),
      el('span', { class: 'hint' }, 'Read from what Windows reports. Nothing leaves this computer.'));
  },
  /* Once after startup, and again if the hardware changes: what the check found. Done once the notice is closed (or not needed), so
     What's new waits its turn (boot.js). */
  async notice() {
    const hw = await AI.systemCheck(), sig = [hw.card, hw.gpu, Math.round(hw.ramGB)].join('|'); let seen = null; try { seen = localStorage.getItem('bf.syscheck'); } catch (e) {}
    if (seen === sig) return; try { localStorage.setItem('bf.syscheck', sig); } catch (e) {}
    await new Promise(res => popup('System check', AI.report(hw), [{ label: 'OK', cls: 'primary', on: res }], { onClose: res }));
  },
  async ort() {
    if (window.ort) return window.ort; const dist = new URL('../node_modules/onnxruntime-web/dist/', location.href);
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = dist.href + 'ort.webgpu.min.js'; s.onload = res; s.onerror = () => rej(new Error('The model runtime is missing')); document.head.append(s); });
    ort.env.wasm.wasmPaths = dist.href; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error'; return window.ort; /* no notes about shape ops running on the CPU */
  },
  /* The models a tool needs, downloaded once with the user's say-so. */
  /* A tool's models: when one isn't on this computer (left out at install, or never fetched), the tool stays blocked with a plain
     "model not installed" note and the offer to download it now. The system check has passed by then (AI.need comes first). */
  async ensure(keys, f) {
    const have = new Set((await host.modelsList()).map(x => x.name)), need = keys.map(k => AI.MODELS[k]).filter(m => m.files.some(([f]) => !have.has(f)));
    if (!need.length) return true; const mb = need.reduce((s, m) => s + m.mb, 0), n = AI.NEEDS[f] || { name: 'This tool' }, one = need.length === 1;
    const go = await new Promise(res => popup('Model not installed', el('div', { style: 'display:grid;gap:6px;max-width:440px' },
      el('p', { style: 'margin:0;color:var(--muted)' }, `${n.name} ${n.plural ? 'need' : 'needs'} ${need.map(m => m.label).join(' and ')}, which ${one ? 'isn\'t' : 'aren\'t'} installed on this computer.`),
      el('p', { class: 'hint', style: 'margin:0' }, `Download ${one ? 'it' : 'them'} now? About ${mb < 1 ? 1 : Math.round(mb)} MB, kept with ClipWorks' settings and used offline after that.`)),
      [{ label: 'Cancel', on: () => res(false) }, { label: 'Download', cls: 'primary', on: () => res(true) }], { onClose: () => res(false) }));
    if (!go) return false;
    const msg = el('div', { class: 'mono' }, 'Starting...'), pp = popup('Downloading', msg, []); AI._mp = (n, got, total) => { msg.textContent = `${n}  ${(got / 1048576).toFixed(0)} / ${(total / 1048576 || 0).toFixed(0)} MB`; };
    try { for (const m of need) for (const [f] of m.files) if (!have.has(f)) await host.modelDownload(f); return true; } catch (e) { toast('Download failed: ' + e.message); return false; } finally { pp.close(); AI._mp = null; }
  },
  sessions: new Map(),
  async session(file, { external = [], f64 = false, options = {} } = {}) {
    if (!AI.sessions.has(file)) AI.sessions.set(file, (async () => { const o = await AI.ort(), dir = await host.modelsDir(), bytes = async f => new Uint8Array(await (await fetch(fileUrl(`${dir}\\${f}`))).arrayBuffer());
      const model = f64 ? AI.f64to32(await bytes(file)) : await bytes(file);
      /* external: [local file, the name the model refers to it by]; options: more session options (e.g. outputs kept on the GPU) */
      return o.InferenceSession.create(model, { executionProviders: ['webgpu', 'wasm'], logSeverityLevel: 3, ...options, ...(external.length ? { externalData: await Promise.all(external.map(async ([f, ref]) => ({ path: ref, data: await bytes(f) }))) } : {}) }); })().catch(e => { AI.sessions.delete(file); throw e; }));
    return AI.sessions.get(file);
  },
  /* Some exports work out small parts in float64, which the web runtime has no kernels for. This turns float64 tensors (node attributes
     and initializers) and casts to float64 into float32 by rewriting the model's protobuf: only the messages on the way to a change are
     rebuilt (ModelProto 7 graph > GraphProto 1 node / 5 initializer > NodeProto 5 attribute > AttributeProto 5 tensor, 3 int). */
  f64to32(b) {
    const rd = (s, e) => { const out = []; let p = s; const vi = () => { let r = 0, m = 1; for (;;) { const x = b[p++]; r += (x & 127) * m; if (!(x & 128)) return r; m *= 128; } };
      while (p < e) { const k = p, key = vi(), f = Math.floor(key / 8), w = key & 7; let v = 0, s1 = p; if (w === 0) v = vi(); else if (w === 2) { const l = vi(); s1 = p; p += l; } else p += w === 5 ? 4 : 8; out.push({ k, f, w, v, s: s1, e: p }); } return out; };
    const vint = n => { const a = []; do { const x = n % 128; n = Math.floor(n / 128); a.push(n ? x | 128 : x); } while (n); return Uint8Array.from(a); };
    const size = cs => cs.reduce((t, c) => t + c.length, 0), wrap = (f, cs) => [vint(f * 8 + 2), vint(size(cs)), ...cs], copy = x => b.subarray(x.k, x.e);
    const toF32 = (s, e) => { const n = (e - s) / 8, dv = new DataView(b.buffer, b.byteOffset + s, e - s), o = new Uint8Array(n * 4), ov = new DataView(o.buffer); for (let i = 0; i < n; i++) ov.setFloat32(i * 4, dv.getFloat64(i * 8, true), true); return o; };
    const tensor = x => { const fs = rd(x.s, x.e); if (!fs.some(y => y.f === 2 && y.v === 11)) return null; /* data_type 11 double -> 1 float; raw_data 9 / double_data 10 -> float32 */
      return fs.flatMap(y => y.f === 2 ? [vint(16), vint(1)] : y.f === 9 ? wrap(9, [toF32(y.s, y.e)]) : y.f === 10 ? wrap(4, [y.w === 2 ? toF32(y.s, y.e) : toF32(y.k + 1, y.e)]) : [copy(y)]); };
    const node = x => { const fs = rd(x.s, x.e), cast = fs.some(y => y.f === 4 && new TextDecoder().decode(b.subarray(y.s, y.e)) === 'Cast'); let hit = false;
      const out = fs.flatMap(y => { if (y.f !== 5) return [copy(y)]; const af = rd(y.s, y.e); let ch = false;
        const a = af.flatMap(z => { if (z.f === 5) { const t = tensor(z); if (t) { ch = true; return wrap(5, t); } } if (cast && z.f === 3 && z.v === 11) { ch = true; return [vint(24), vint(1)]; } return [copy(z)]; });
        if (!ch) return [copy(y)]; hit = true; return wrap(5, a); });
      return hit ? out : null; };
    const top = rd(0, b.length), g = top.find(x => x.f === 7); let hits = 0;
    const graph = rd(g.s, g.e).flatMap(x => { const r = x.f === 1 ? node(x) : x.f === 5 ? tensor(x) : null; if (!r) return [copy(x)]; hits++; return wrap(x.f, r); });
    if (!hits) return b; const parts = top.flatMap(x => x.f === 7 ? wrap(7, graph) : [copy(x)]), out = new Uint8Array(size(parts)); let p = 0; for (const c of parts) { out.set(c, p); p += c.length; } return out;
  },
  /* Faces in an RGB frame (w x h, 3 bytes a pixel), as OpenCV runs YuNet: the picture fitted into 640 x 640 (BGR, 0-255, zero padding),
     score sqrt(cls * obj), boxes from the stride 8/16/32 grids, then NMS at IoU 0.3. Returns [{ x, y, w, h, score }] in frame pixels. */
  /* Faces in an RGB frame. YuNet sees 640 x 640, so a whole HD frame fitted into it shrinks small faces below what it finds (a 45-pixel
     face in 1080p: nothing fitted, 0.90 at native size). So it looks at the whole frame fitted (large faces) and at 640 x 640 tiles at
     native resolution, overlapping by 128: all of them, or with a hint ([x, y] in frame pixels, where a face was) only the tile around it. */
  async faces(rgb, w, h, thr = 0.8, hint = null) {
    const T = 640, all = await AI.facesIn(rgb, w, h, 0, 0, w, h, thr);
    if (Math.max(w, h) > T) { const at = (n, c) => n <= T ? [0] : c != null ? [clamp(Math.round(c - T / 2), 0, n - T)] : [...Array(Math.ceil((n - T) / (T - 128)) + 1).keys()].map(i => Math.min(i * (T - 128), n - T));
      for (const y0 of at(h, hint && hint[1])) for (const x0 of at(w, hint && hint[0])) all.push(...await AI.facesIn(rgb, w, h, x0, y0, Math.min(T, w), Math.min(T, h), thr)); }
    all.sort((a, b) => b.score - a.score); const keep = []; for (const f of all) if (keep.every(g => AI.iou(f, g) < 0.3)) keep.push(f); return keep;
  },
  /* YuNet on the region (x0, y0, cw x ch) of the frame as OpenCV runs it: fitted into 640 x 640 (BGR, 0-255, zero padding), score
     sqrt(cls * obj), boxes from the stride 8/16/32 grids. Returns [{ x, y, w, h, score }] in frame pixels. */
  async facesIn(rgb, w, h, x0, y0, cw, ch, thr) {
    const s = await AI.session('face_detection_yunet_2023mar.onnx'), k = Math.min(640 / cw, 640 / ch), sw = Math.round(cw * k), sh = Math.round(ch * k), N = 640 * 640, d = new Float32Array(3 * N);
    for (let y = 0; y < sh; y++) { const sy = Math.min(h - 1, y0 + Math.floor(y / k)); for (let x = 0; x < sw; x++) { const i = (sy * w + Math.min(w - 1, x0 + Math.floor(x / k))) * 3, o = y * 640 + x; d[o] = rgb[i + 2]; d[N + o] = rgb[i + 1]; d[2 * N + o] = rgb[i]; } }
    const out = await s.run({ input: new (await AI.ort()).Tensor('float32', d, [1, 3, 640, 640]) }), cand = [];
    for (const st of [8, 16, 32]) { const cols = 640 / st, cls = out['cls_' + st].data, obj = out['obj_' + st].data, bb = out['bbox_' + st].data, kp = out['kps_' + st].data;
      for (let i = 0; i < cls.length; i++) { const sc = Math.sqrt(clamp(cls[i], 0, 1) * clamp(obj[i], 0, 1)); if (sc < thr) continue;
        const r = Math.floor(i / cols), c = i % cols, cx = (c + bb[i * 4]) * st, cy = (r + bb[i * 4 + 1]) * st, bw = Math.exp(bb[i * 4 + 2]) * st, bh = Math.exp(bb[i * 4 + 3]) * st;
        cand.push({ x: x0 + (cx - bw / 2) / k, y: y0 + (cy - bh / 2) / k, w: bw / k, h: bh / k, score: sc, kps: [0, 1, 2, 3, 4].map(n => [x0 + (c + kp[i * 10 + 2 * n]) * st / k, y0 + (r + kp[i * 10 + 2 * n + 1]) * st / k]) }); } } /* landmarks: eyes, nose, mouth corners (face_detect.cpp) */
    return cand;
  },
  iou(a, b) { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h), i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0); return i / (a.w * a.h + b.w * b.h - i); },
  /* A clip's source frames, sampled `rate` times a second from its in point, as w-wide RGB (decoded as renders decode them). */
  async sampleFrames(c, rate, w, each) {
    const m = App.media(c.mediaId), fps = App.fps(); let [sw, sh] = [m.width, m.height]; if (Math.abs(m.rotation || 0) % 180 === 90) [sw, sh] = [sh, sw];
    const h = Math.max(2, Math.round(w * sh / sw / 2) * 2), total = Math.max(1, Math.ceil(c.dur / fps * rate)), sp = App.clipSpeed(c).sp;
    for (let i = 0; i < total;) { const n = Math.min(30, total - i), buf = new Uint8Array(await host.rgbFrames(m.path, ((c.in || 0) + i / rate * fps * sp) / fps - (m.spanStart || 0), n, rate / sp, w, h)), got = Math.floor(buf.length / (w * h * 3)); if (!got) break;
      for (let j = 0; j < got; j++) await each(i + j, buf.subarray(j * w * h * 3, (j + 1) * w * h * 3), w, h); i += got; if (got < n) break; }
    return { sw, sh, total };
  },
  /* Smart Reframe: the picture fills the frame (zoom) and its position follows the faces, as keyframes (so the viewer and renders agree).
     Faces are looked for 5 times a second; gaps are filled, the path smoothed over a second and kept inside the picture. */
  async smartReframe(ids, onPct) {
    await AI.need('faces'); if (!await AI.ensure(['yunet'], 'faces')) return null; const fps = App.fps(), W = App.project.width, H = App.project.height, report = [];
    for (const c of ids.map(App.clip).filter(c => c && c.type === 'media' && (App.media(c.mediaId) || {}).kind === 'video')) {
      const rate = 5, pts = [], m = App.media(c.mediaId); let seen = 0, hint = null; /* frames at source size (to 1920 wide): a full search each second, the last face's tile between */
      const [dw, dh] = AI.srcDims(m), { sw, sh, total } = await AI.sampleFrames(c, rate, Math.round(dw * Math.min(1, 1920 / Math.max(dw, dh)) / 2) * 2, async (i, rgb, w, h) => { const fs = await AI.faces(rgb, w, h, 0.8, i % rate ? hint : null);
        if (fs.length) { seen++; const f = fs.reduce((a, b) => (b.w * b.h * b.score > a.w * a.h * a.score ? b : a)); pts[i] = [(f.x + f.w / 2) / w, (f.y + f.h / 2) / h]; hint = [f.x + f.w / 2, f.y + f.h / 2]; } else hint = null;
        if (onPct) onPct(Math.round((i + 1) / Math.max(1, Math.ceil(c.dur / fps * rate)) * 100)); });
      if (!seen) { report.push({ id: c.id, faces: 0 }); continue; }
      const idx = pts.map((p, i) => p ? i : -1).filter(i => i >= 0), at = i => { if (pts[i]) return pts[i]; const a = [...idx].reverse().find(j => j < i), b = idx.find(j => j > i); if (a === undefined) return pts[b]; if (b === undefined) return pts[a]; const t = (i - a) / (b - a); return [lerp(pts[a][0], pts[b][0], t), lerp(pts[a][1], pts[b][1], t)]; };
      const raw = Array.from({ length: total }, (_, i) => at(i)), R = rate, sm = raw.map((_, i) => { const r = Math.min(R, i, total - 1 - i); let u = 0, v = 0, n = 0; for (let j = i - r; j <= i + r; j++) { u += raw[j][0]; v += raw[j][1]; n++; } return [u / n, v / n]; }); /* symmetric near the ends, so steady motion is not pulled inwards */
      const fit = Math.min(W / sw, H / sh), zoom = Math.max(W / sw, H / sh) / fit, bw = sw * fit * zoom, bh = sh * fit * zoom, lx = Math.max(0, (bw - W) / 2), ly = Math.max(0, (bh - H) / 2);
      App.commit('smart reframe', () => {
        c.video = Object.assign(App.clipVideo(c), { zoom }); c.vkeys = c.vkeys || {}; delete c.vkeys.zoom;
        const keys = sm.map(([u, v], i) => [Math.min(c.dur - 1, Math.round(i / rate * fps)), clamp(-(u - 0.5) * bw, -lx, lx), clamp(-(v - 0.5) * bh, -ly, ly)]).filter((k, i, a) => !i || k[0] !== a[i - 1][0]);
        c.vkeys.x = keys.map(k => [k[0], +k[1].toFixed(2)]); if (ly > 0.5) c.vkeys.y = keys.map(k => [k[0], +k[2].toFixed(2)]); else delete c.vkeys.y;
      });
      report.push({ id: c.id, faces: Math.round(seen / total * 100), zoom: +zoom.toFixed(3), keys: total });
    }
    Engine.request(); App.emit('timeline'); return report;
  },
  /* Face Refinement: a grade node named Face whose oval window follows the face (a window track, as the Color page's tracker writes,
     from faces found on every other source frame) and whose noise reduction smooths the skin inside it. It grades like any node. */
  async faceRefine(ids, onPct) {
    await AI.need('faces'); if (!await AI.ensure(['yunet'], 'faces')) return null; const fps = App.fps(), ST = 2, report = [];
    for (const c of ids.map(App.clip).filter(c => c && c.type === 'media' && (App.media(c.mediaId) || {}).kind === 'video')) {
      const m = App.media(c.mediaId), it = { clip: c, srcIn: c.in || 0, s: c.start }; let lo = Infinity, hi = -Infinity, [sw, sh] = [m.width, m.height];
      for (let f = c.start; f < c.start + c.dur; f++) { const s = App.srcFrame(it, f); lo = Math.min(lo, s); hi = Math.max(hi, s); }
      if (Math.abs(m.rotation || 0) % 180 === 90) [sw, sh] = [sh, sw];
      const first = Math.max(0, Math.floor(lo)), last = Math.max(first, Math.min(App.mediaFrames(m, fps) - 1, Math.ceil(hi))), n = Math.floor((last - first) / ST) + 1;
      const w = Math.round(sw * Math.min(1, 1920 / Math.max(sw, sh)) / 2) * 2, h = Math.max(2, Math.round(w * sh / sw / 2) * 2), A = sw / sh, S = []; let prev = null, prevI = -1e9; /* source size, to 1920 */
      for (let i = 0; i < n;) { const k = Math.min(30, n - i), buf = new Uint8Array(await host.rgbFrames(m.path, (first + i * ST) / fps - (m.spanStart || 0), k, fps / ST, w, h)), got = Math.floor(buf.length / (w * h * 3)); if (!got) break;
        for (let j = 0; j < got; j++) { /* faces in window space: centre, width and height in picture heights; a full search each second, the face's own tile between */
          const hint = prev && i + j - prevI <= 1 && (i + j) % Math.round(fps / ST) ? [(prev[0] / A + 0.5) * w, (prev[1] + 0.5) * h] : null;
          const fs = (await AI.faces(buf.subarray(j * w * h * 3, (j + 1) * w * h * 3), w, h, 0.8, hint)).map(f => [((f.x + f.w / 2) / w - 0.5) * A, (f.y + f.h / 2) / h - 0.5, f.w / h, f.h / h]), d = f => Math.hypot(f[0] - prev[0], f[1] - prev[1]);
          /* the same face as before (the nearest within a face and a half); after a second without it, the largest */
          const near = prev ? fs.filter(f => d(f) < 1.5 * prev[3]).sort((a, b) => d(a) - d(b))[0] : null, pick = near || (i + j - prevI > fps / ST ? fs.sort((a, b) => b[3] - a[3])[0] : null);
          if (pick) { S[i + j] = prev = pick; prevI = i + j; } if (onPct) onPct(Math.round((i + j + 1) / n * 100)); }
        i += got; if (got < k) break; }
      const idx = S.map((p, i) => p ? i : -1).filter(i => i >= 0); if (!idx.length) { report.push({ id: c.id, faces: 0 }); continue; }
      /* gaps up to half a second (a turned head, a blink of the detector) are bridged; where the face is gone longer, the window is moved
         off the picture (100 picture heights away), so the node grades nothing there */
      const G = Math.round(fps / ST / 2), at = i => { if (S[i]) return S[i]; const a = [...idx].reverse().find(j => j < i), b = idx.find(j => j > i); if (a === undefined || b === undefined || b - a > G) return null; return S[a].map((v, q) => lerp(v, S[b][q], (i - a) / (b - a))); };
      const raw = Array.from({ length: n }, (_, i) => at(i)), sm = raw.map((p, i) => { if (!p) return null; const r = Math.min(2, i, n - 1 - i), acc = [0, 0, 0, 0]; let k = 0; for (let j = i - r; j <= i + r; j++) if (raw[j]) { raw[j].forEach((v, q) => acc[q] += v); k++; } return acc.map(v => v / k); });
      const per = Array.from({ length: last - first + 1 }, (_, F) => { const u = Math.min(n - 1, F / ST), a = Math.floor(u), b = Math.min(n - 1, a + 1); return sm[a] && sm[b] ? sm[a].map((v, q) => lerp(v, sm[b][q], u - a)) : sm[Math.round(u)]; });
      const [x0, y0, bw0, bh0] = per.find(Boolean);
      App.commit('face refinement', () => {
        if (!c.grade) c.grade = Grade.newGrade(); const nd = Grade.newNode(Grade.allNodes(c.grade).filter(x => !Grade.isGroup(x)).length + 1); nd.name = 'Face';
        nd.windows = [Object.assign(Grade.newWindow('circle'), { c: [x0, y0], size: [bw0, bh0 * 1.15], soft: +(0.2 * bw0).toFixed(4) })];
        nd.track = { ref: [x0, y0], start: first, d: per.map(p => p ? [+(p[0] - x0).toFixed(5), +(p[1] - y0).toFixed(5), +(p[3] / bh0).toFixed(5), 0] : [100, 100, 1, 0]) };
        nd.nr = Object.assign(Grade.newNR(), { sl: 30, sc: 15 }); c.grade.nodes.push(nd); if (c.versions) c.versions[c.vIdx].grade = c.grade;
      });
      report.push({ id: c.id, faces: Math.round(idx.length / n * 100) });
    }
    Engine.request(); App.emit('grade'); return report;
  },
  /* Music Remixer: an audio clip split into drums, bass, other and vocals by HT-Demucs, as four stereo stems on new audio tracks, the clip
     itself switched off. Each stem is an ordinary clip (same timing, speed, gain and fades), so faders, FX and renders treat it like any
     other; undo puts the clip back. The model takes 7.8 s at a time: windows overlap by a quarter and cross-fade with linear ramps. */
  STEMS: ['Drums', 'Bass', 'Other', 'Vocals'],
  async remix(ids, onPct) {
    await AI.need('remix'); if (!await AI.ensure(['demucs'], 'remix')) return null; const fps = App.fps(), SR = 44100, N = 343980, OV = N >> 2, STEP = N - OV, report = [];
    const ramp = new Float32Array(N).fill(1); for (let i = 0; i < OV; i++) ramp[i] = ramp[N - 1 - i] = i / (OV - 1);
    const clips = ids.map(App.clip).filter(c => c && c.type === 'media' && (App.track(c.track) || {}).kind === 'audio' && (App.media(c.mediaId) || {}).hasAudio);
    for (const [ci, c] of clips.entries()) {
      const m = App.media(c.mediaId), it = { clip: c, srcIn: c.in || 0, s: c.start }; let lo = Infinity, hi = -Infinity;
      for (let f = c.start; f <= c.start + c.dur; f++) { const s = App.srcFrame(it, f); lo = Math.min(lo, s); hi = Math.max(hi, s); }
      const dir = await host.dataDir('stems'), base = `${m.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_')}_${Math.round(lo)}-${Math.round(hi)}`, paths = AI.STEMS.map(n => `${dir}\\${base}_${n.toLowerCase()}.wav`);
      if (!(await Promise.all(paths.map(p => host.exists(p)))).every(Boolean)) { /* separate (files from an earlier run, after an undo say, are reused) */
        const u8 = new Uint8Array(await host.pcm(m.path, lo / fps - (m.spanStart || 0), (hi - lo) / fps, SR, 2)), pcm = new Float32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + (u8.length & ~3))), T = pcm.length >> 1;
        if (!T) continue; const s = await AI.session('htdemucs_fp16weights.onnx', { f64: true }), o = await AI.ort(), K = Math.max(1, Math.ceil(T / STEP));
        const out = AI.STEMS.map(() => [new Float32Array(T), new Float32Array(T)]), wsum = new Float32Array(T), x = new Float32Array(2 * N);
        for (let k = 0; k < K; k++) { const s0 = k * STEP, n = Math.min(N, T - s0); x.fill(0); for (let t = 0; t < n; t++) { x[t] = pcm[(s0 + t) * 2]; x[N + t] = pcm[(s0 + t) * 2 + 1]; }
          const y = (await s.run({ mix: new o.Tensor('float32', x, [1, 2, N]) })).stems.data; /* [stem][channel][sample] */
          for (let st = 0; st < 4; st++) for (let ch = 0; ch < 2; ch++) { const a = out[st][ch], off = (st * 2 + ch) * N; for (let t = 0; t < n; t++) a[s0 + t] += y[off + t] * ramp[t]; }
          for (let t = 0; t < n; t++) wsum[s0 + t] += ramp[t]; if (onPct) onPct(Math.round(((ci + (k + 1) / K) / clips.length) * 100)); }
        for (const p of out) for (const a of p) for (let t = 0; t < T; t++) a[t] /= Math.max(wsum[t], 1e-8);
        for (const [st, [L, R]] of out.entries()) await host.writeBinary(paths[st], AI.wav24(L, R, SR)); }
      await App.importPaths(paths); const media = paths.map(p => App.project.media.find(x => x.path === p)); if (!media.every(Boolean)) throw new Error('The stems could not be imported');
      const made = []; App.commit('music remixer', () => {
        for (const [st, nm] of media.entries()) { const t = App.addTrack('audio', true); t.name = `${AI.STEMS[st]}`; const k = App.makeClip({ ...deepClone(c), id: uid('c_'), mediaId: nm.id, track: t.id, in: (c.in || 0) - lo, link: null, enabled: true });
          App.tl().clips.push(k); made.push({ stem: AI.STEMS[st], clip: k.id, track: t.id }); }
        c.enabled = false; });
      report.push({ id: c.id, seconds: +((hi - lo) / fps).toFixed(2), stems: made });
    }
    App.emit('timeline'); return report;
  },
  /* ---- AI mattes (Magic Mask, Depth Map): one 8-bit picture (w x h, long side 384) per source frame from start, in the app's mattes
     folder. The node's ai holds { kind, file, start, count, w, h, on, inv } and for depth the range { lo, hi, soft } (0 far .. 1 near). */
  mattes: new Map(),
  matteIndex: (ai, F) => clamp(Math.round(F) - ai.start, 0, ai.count - 1),
  matteLoad(ai) {
    if (!AI.mattes.has(ai.file)) { if (AI.mattes.size >= 6) AI.mattes.delete(AI.mattes.keys().next().value);
      AI.mattes.set(ai.file, fetch(fileUrl(ai.file)).then(r => { if (!r.ok) throw new Error('A matte file is missing: analyse the clip again'); return r.arrayBuffer(); })
        .then(b => { const d = new Uint8Array(b); AI.mattes.set(ai.file, d); Engine.request(); return d; }).catch(e => { AI.mattes.delete(ai.file); throw e; })); }
    return Promise.resolve(AI.mattes.get(ai.file));
  },
  matteFrame(ai, F) { const d = AI.mattes.get(ai.file); if (!(d instanceof Uint8Array)) { if (!d) AI.matteLoad(ai).catch(e => console.warn(e.message)); return null; } const n = ai.w * ai.h, i = AI.matteIndex(ai, F); return d.subarray(i * n, (i + 1) * n); },
  async mattePath(m, kind, parts) { const dir = await host.dataDir('mattes'), key = [m.path, kind, ...parts].join('|'), tag = Array.from(key).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36);
    return `${dir}\\${m.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_')}_${kind}_${tag}.bfm`; },
  msize(sw, sh, L = 384) { const k = L / Math.max(sw, sh); return [Math.max(2, Math.round(sw * k)), Math.max(2, Math.round(sh * k))]; },
  srcDims(m) { return Math.abs(m.rotation || 0) % 180 === 90 ? [m.height, m.width] : [m.width, m.height]; },
  /* The source frames a clip shows (its speed, reverse and retime included). */
  srcRange(c) { const m = App.media(c.mediaId), it = { clip: c, srcIn: c.in || 0, s: c.start }; let lo = Infinity, hi = -Infinity;
    for (let f = c.start; f < c.start + c.dur; f++) { const s = App.srcFrame(it, f); lo = Math.min(lo, s); hi = Math.max(hi, s); }
    const first = Math.max(0, Math.floor(lo)); return { first, last: Math.max(first, Math.min(App.mediaFrames(m, App.fps()) - 1, Math.ceil(hi))) }; },
  /* Source frames first..last as w x h RGB, decoded 30 at a time; forwards, or backwards with dir -1. */
  async eachFrame(m, first, last, w, h, fn, dir = 1) {
    const fps = App.fps();
    for (let a = dir > 0 ? first : last; dir > 0 ? a <= last : a >= first;) {
      const lo = dir > 0 ? a : Math.max(first, a - 29), n = dir > 0 ? Math.min(30, last - a + 1) : a - lo + 1;
      const buf = new Uint8Array(await host.rgbFrames(m.path, lo / fps - (m.spanStart || 0), n, fps, w, h)), got = Math.floor(buf.length / (w * h * 3)); if (!got) break;
      const js = [...Array(got).keys()]; if (dir < 0) js.reverse();
      for (const j of js) await fn(lo + j, buf.subarray(j * w * h * 3, (j + 1) * w * h * 3));
      if (dir > 0) { a += got; if (got < n) break; } else a = lo - 1;
    }
  },
  imagenet(rgb, w, h) { const N = w * h, d = new Float32Array(3 * N), M = [0.485, 0.456, 0.406], S = [0.229, 0.224, 0.225]; for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) d[c * N + i] = (rgb[i * 3 + c] / 255 - M[c]) / S[c]; return d; },
  /* A gw x gh float grid, bilinearly resized to w x h, mapped to 0..1 and stored as bytes at out[off]. */
  resample(src, gw, gh, w, h, map, out, off) {
    for (let y = 0; y < h; y++) { const sy = clamp((y + 0.5) * gh / h - 0.5, 0, gh - 1), y0 = Math.floor(sy), y1 = Math.min(gh - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < w; x++) { const sx = clamp((x + 0.5) * gw / w - 0.5, 0, gw - 1), x0 = Math.floor(sx), x1 = Math.min(gw - 1, x0 + 1), fx = sx - x0;
        const v = (src[y0 * gw + x0] * (1 - fx) + src[y0 * gw + x1] * fx) * (1 - fy) + (src[y1 * gw + x0] * (1 - fx) + src[y1 * gw + x1] * fx) * fy; out[off + y * w + x] = Math.round(clamp(map(v), 0, 1) * 255); } }
  },
  /* Puts an AI matte on a clip's node (opts.node: its id, or its number from 1) or on a new node; returns the node's number. */
  setMatte(c, opts, ai, name) { let idx = 0;
    App.commit(name.toLowerCase(), () => { if (!c.grade) c.grade = Grade.newGrade(); const ns = () => Grade.allNodes(c.grade).filter(x => !Grade.isGroup(x));
      let nd = opts.node ? ns().find(x => x.id === opts.node) || ns()[opts.node - 1] : null;
      if (!nd) { nd = Grade.newNode(ns().length + 1); nd.name = name; c.grade.nodes.push(nd); }
      nd.ai = ai; idx = ns().indexOf(nd) + 1; if (c.versions) c.versions[c.vIdx].grade = c.grade; });
    return { id: c.id, node: idx };
  },
  /* Depth Map: Depth Anything V2 on every source frame of each clip, as a matte of nearness scaled once for the whole clip (the 2nd to
     98th percentile over up to 8 frames, so it doesn't flicker); it keys the node to a depth range (from..to, softness). */
  async depthMap(ids, opts = {}, onPct) {
    await AI.need('depth'); if (!await AI.ensure(['depth'], 'depth')) return null; const fps = App.fps(), report = [];
    const clips = ids.map(App.clip).filter(c => c && c.type === 'media' && (App.media(c.mediaId) || {}).kind === 'video');
    for (const [ci, c] of clips.entries()) {
      const m = App.media(c.mediaId), { first, last } = AI.srcRange(c), [sw, sh] = AI.srcDims(m), count = last - first + 1, [w, h] = AI.msize(sw, sh);
      const k = 518 / Math.min(sw, sh), iw = Math.ceil(sw * k / 14) * 14, ih = Math.ceil(sh * k / 14) * 14, file = await AI.mattePath(m, 'depth', [first, last]); /* the model's input: short side 518, sides multiples of 14 */
      if (!await host.exists(file)) {
        const s = await AI.session('depth_anything_v2_small_fp16.onnx'), o = await AI.ort(), depth = async rgb => (await s.run({ pixel_values: new o.Tensor('float32', AI.imagenet(rgb, iw, ih), [1, 3, ih, iw]) })).predicted_depth;
        let lo = Infinity, hi = -Infinity; const S = Math.min(8, count);
        for (let i = 0; i < S; i++) { const F = first + Math.round(i * (count - 1) / Math.max(1, S - 1)), rgb = new Uint8Array(await host.rgbFrames(m.path, F / fps - (m.spanStart || 0), 1, fps, iw, ih)); if (rgb.length < iw * ih * 3) continue;
          const d = (await depth(rgb)).data, smp = []; for (let j = 0; j < d.length; j += Math.max(1, Math.floor(d.length / 4096))) smp.push(d[j]); smp.sort((a, b) => a - b);
          lo = Math.min(lo, smp[Math.floor(smp.length * 0.02)]); hi = Math.max(hi, smp[Math.floor(smp.length * 0.98)]); }
        if (!(hi > lo)) { report.push({ id: c.id, error: 'No frames could be read' }); continue; }
        const out = new Uint8Array(count * w * h);
        await AI.eachFrame(m, first, last, iw, ih, async (F, rgb) => { const t = await depth(rgb); AI.resample(t.data, t.dims[2], t.dims[1], w, h, v => (v - lo) / (hi - lo), out, (F - first) * w * h); if (onPct) onPct(Math.round((ci + (F - first + 1) / count) / clips.length * 100)); });
        await host.writeBinary(file, out); }
      report.push(AI.setMatte(c, opts, { kind: 'depth', file, start: first, count, w, h, on: true, inv: !!opts.invert, lo: opts.from ?? 0.5, hi: opts.to ?? 1, soft: opts.soft ?? 0.1 }, 'Depth'));
    }
    Engine.request(); App.emit('grade'); return report;
  },
  /* Magic Mask: SAM 2.1 finds the object under a point (u, v from 0 to 1 across the picture) at source frame F0, then follows it through
     the clip both ways: each frame is prompted with the box and centre of the last frame's mask, and of SAM's three masks the one that
     overlaps the last most is kept. The matte is SAM's mask (soft edges). */
  async magicMask(id, u, v, F0, opts = {}, onPct) {
    await AI.need('mask'); const c = App.clip(id); if (!c || c.type !== 'media' || (App.media(c.mediaId) || {}).kind !== 'video') throw new Error('Magic Mask needs a video clip');
    if (!await AI.ensure(['sam'], 'mask')) return null; const m = App.media(c.mediaId), { first, last } = AI.srcRange(c), [sw, sh] = AI.srcDims(m), count = last - first + 1, [w, h] = AI.msize(sw, sh);
    F0 = clamp(Math.round(F0), first, last); const file = await AI.mattePath(m, 'mask', [first, last, F0, u.toFixed(4), v.toFixed(4)]);
    if (!await host.exists(file)) {
      const ext = f => ({ external: [[`sam21t_${f}.onnx_data`, `${f}.onnx_data`]] }), o = await AI.ort();
      const enc = await AI.session('sam21t_vision_encoder_fp16.onnx', ext('vision_encoder_fp16')), dec = await AI.session('sam21t_prompt_encoder_mask_decoder_fp16.onnx', ext('prompt_encoder_mask_decoder_fp16'));
      const out = new Uint8Array(count * w * h); let done = 0, start = null;
      const segment = async (rgb, prompt, prev) => { /* SAM sees the frame squashed to 1024 x 1024; prompts are in those pixels */
        const e = await enc.run({ pixel_values: new o.Tensor('float32', AI.imagenet(rgb, 1024, 1024), [1, 3, 1024, 1024]) });
        const r = await dec.run({ input_points: new o.Tensor('float32', Float32Array.from(prompt.pt || [0, 0]), [1, 1, 1, 2]), input_labels: new o.Tensor('int64', BigInt64Array.from([prompt.pt ? 1n : -1n]), [1, 1, 1]),
          input_boxes: new o.Tensor('float32', Float32Array.from(prompt.box || []), [1, prompt.box ? 1 : 0, 4]), 'image_embeddings.0': e['image_embeddings.0'], 'image_embeddings.1': e['image_embeddings.1'], 'image_embeddings.2': e['image_embeddings.2'] });
        const dm = r.pred_masks.dims, K = dm[2], gh = dm[3], gw = dm[4], P = gh * gw, md = r.pred_masks.data, iou = r.iou_scores.data; let best = 0, bs = -Infinity;
        for (let k = 0; k < K; k++) { let s = iou[k]; if (prev) { let i = 0, un = 0; for (let p = 0; p < P; p++) { const a = md[k * P + p] > 0, b = prev[p] > 0; if (a && b) i++; if (a || b) un++; } s = un ? i / un : 0; } if (s > bs) { bs = s; best = k; } }
        return { mask: md.slice(best * P, (best + 1) * P), gw, gh, present: r.object_score_logits.data[0] > 0 };
      };
      const promptOf = (mk, gw, gh) => { let n = 0, sx = 0, sy = 0, x0 = gw, y0 = gh, x1 = -1, y1 = -1;
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) if (mk[y * gw + x] > 0) { n++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (!n) return null; const cx = sx / n, cy = sy / n, ex = 0.05 * (x1 - x0 + 1), ey = 0.05 * (y1 - y0 + 1), X = 1024 / gw, Y = 1024 / gh;
        return { box: [(x0 - ex) * X, (y0 - ey) * Y, (x1 + 1 + ex) * X, (y1 + 1 + ey) * Y].map(q => clamp(q, 0, 1024)), pt: mk[Math.round(cy) * gw + Math.round(cx)] > 0 ? [(cx + 0.5) * X, (cy + 0.5) * Y] : null }; };
      for (const dir of [1, -1]) { if (dir < 0 && (F0 <= first || !start)) break; let { prompt, prev } = dir > 0 ? { prompt: { pt: [u * 1024, v * 1024] }, prev: null } : start;
        await AI.eachFrame(m, dir > 0 ? F0 : first, dir > 0 ? last : F0 - 1, 1024, 1024, async (F, rgb) => {
          const r = await segment(rgb, prompt, prev);
          if (r.present) { AI.resample(r.mask, r.gw, r.gh, w, h, x => 1 / (1 + Math.exp(-x)), out, (F - first) * w * h); const p = promptOf(r.mask, r.gw, r.gh); if (p) { prompt = p; prev = r.mask; } }
          if (F === F0) start = { prompt, prev }; done++; if (onPct) onPct(Math.round(done / count * 100)); }, dir); }
      await host.writeBinary(file, out); }
    const res = AI.setMatte(c, opts, { kind: 'mask', file, start: first, count, w, h, on: true, inv: !!opts.invert }, 'Magic Mask'); Engine.request(); App.emit('grade'); return res;
  },
  /* Super Scale: each video clip's picture made 2, 3 or 4 times larger by Real-ESRGAN (its compact general x4 model), resized to the
     factor with Lanczos, as new media (H.264, Rec.709) that the clip switches to; its framing, grades and keys stay as they were. */
  async superScale(ids, factor = 2, onPct) {
    await AI.need('scale'); if (!await AI.ensure(['esrgan'], 'scale')) return null; const fps = App.fps(), report = []; factor = clamp(Math.round(factor), 2, 4);
    const clips = ids.map(App.clip).filter(c => c && c.type === 'media' && (App.media(c.mediaId) || {}).kind === 'video');
    for (const [ci, c] of clips.entries()) {
      const m = App.media(c.mediaId), { first, last } = AI.srcRange(c), [sw, sh] = AI.srcDims(m), count = last - first + 1, ev = n => Math.round(n / 2) * 2;
      const out = `${await host.dataDir('superscale')}\\${m.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_')}_x${factor}_${first}-${last}.mp4`;
      if (!await host.exists(out)) {
        const s = await AI.session('realesrgan_x4.onnx', { external: [['realesrgan_x4.data', 'model.data']] }), o = await AI.ort(), enc = await host.encodeStart(out, sw * 4, sh * 4, fps, ev(sw * factor), ev(sh * factor)); let ok = false;
        try { await AI.eachFrame(m, first, last, sw, sh, async (F, rgb) => { await host.encodeWrite(enc, await AI.upscale4(s, o, rgb, sw, sh)); if (onPct) onPct(Math.round((ci + (F - first + 1) / count) / clips.length * 100)); }); ok = true; }
        finally { await host.encodeEnd(enc, !ok).catch(e => { if (ok) throw e; }); } }
      await App.importPaths([out]); const nm = App.project.media.find(x => x.path === out); if (!nm) throw new Error('The scaled clip could not be imported');
      App.commit('super scale', () => { c.mediaId = nm.id; c.in = (c.in || 0) - first; });
      report.push({ id: c.id, size: [ev(sw * factor), ev(sh * factor)], frames: count, media: nm.id });
    }
    Engine.request(); App.emit('timeline'); return report;
  },
  /* One RGB picture (w x h) four times larger: 128 x 128 tiles (the model's fixed size) that overlap by 24 pixels; each keeps the part of
     an overlap nearer its own centre, so no tile edge is used. Pictures smaller than a tile repeat their edge pixels. */
  async upscale4(s, o, rgb, w, h) {
    const T = 128, S = T - 24, W4 = w * 4, out = new Uint8Array(W4 * h * 4 * 3), x = new Float32Array(3 * T * T), TT = T * T, O = 16 * TT;
    const starts = n => { if (n <= T) return [0]; const a = []; for (let p = 0; p + T < n; p += S) a.push(p); a.push(n - T); return a; };
    const keep = (a, i, n) => [i ? (a[i - 1] + T + a[i]) >> 1 : 0, i < a.length - 1 ? (a[i] + T + a[i + 1]) >> 1 : n], xs = starts(w), ys = starts(h);
    for (const [yi, y0] of ys.entries()) for (const [xi, x0] of xs.entries()) {
      for (let yy = 0; yy < T; yy++) { const r0 = Math.min(h - 1, y0 + yy) * w; for (let xx = 0; xx < T; xx++) { const i = (r0 + Math.min(w - 1, x0 + xx)) * 3, k = yy * T + xx; x[k] = rgb[i] / 255; x[TT + k] = rgb[i + 1] / 255; x[2 * TT + k] = rgb[i + 2] / 255; } }
      const r = (await s.run({ image: new o.Tensor('float32', x, [1, 3, T, T]) })).upscaled_image.data, [ya, yb] = keep(ys, yi, h), [xa, xb] = keep(xs, xi, w);
      for (let yy = ya * 4; yy < Math.min(yb, y0 + T) * 4; yy++) { const ty = (yy - y0 * 4) * 512; for (let xx = xa * 4; xx < Math.min(xb, x0 + T) * 4; xx++) { const t = ty + xx - x0 * 4, q = (yy * W4 + xx) * 3;
        out[q] = Math.max(0, Math.min(255, Math.round(r[t] * 255))); out[q + 1] = Math.max(0, Math.min(255, Math.round(r[O + t] * 255))); out[q + 2] = Math.max(0, Math.min(255, Math.round(r[2 * O + t] * 255))); } }
    }
    return out;
  },
  /* ---- Facial recognition: who appears in which clips, as people tags and a smart bin per person. YuNet finds faces of 40 pixels or more about once a
     second; each is aligned to SFace's 112 x 112 template from its five landmarks (a least-squares similarity transform, as OpenCV's
     alignCrop does) and described by SFace's 128 numbers. Faces whose descriptions are close (cosine above 0.363, OpenCV's threshold for
     SFace) are one person. People named before (kept with the project) are matched first, so names carry over between runs. ---- */
  SFACE_REF: [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]],
  /* the face's 128 numbers (unit length) and its aligned 112 x 112 picture (RGBA, for a thumbnail) */
  async faceCode(rgb, w, h, f) {
    const D = AI.SFACE_REF, sm = [0, 1].map(k => f.kps.reduce((a, p) => a + p[k], 0) / 5), dm = [0, 1].map(k => D.reduce((a, p) => a + p[k], 0) / 5);
    let a = 0, b = 0, n = 0; for (let i = 0; i < 5; i++) { const sx = f.kps[i][0] - sm[0], sy = f.kps[i][1] - sm[1], dx = D[i][0] - dm[0], dy = D[i][1] - dm[1]; a += sx * dx + sy * dy; b += sx * dy - sy * dx; n += sx * sx + sy * sy; }
    const c = a / n, s = b / n, q = c * c + s * s, N = 112 * 112, x = new Float32Array(3 * N), img = new Uint8ClampedArray(4 * N); /* src -> dst: [c -s; s c] p + t; each output pixel samples src at the inverse */
    for (let v = 0; v < 112; v++) for (let u = 0; u < 112; u++) { const du = u - dm[0], dv = v - dm[1], px = (c * du + s * dv) / q + sm[0], py = (-s * du + c * dv) / q + sm[1];
      const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0, o = v * 112 + u;
      for (let ch = 0; ch < 3; ch++) { const at = (xx, yy) => xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : rgb[(yy * w + xx) * 3 + ch];
        const val = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy; x[ch * N + o] = val; img[o * 4 + ch] = val; } img[o * 4 + 3] = 255; }
    const ss = await AI.session('face_recognition_sface_2021dec.onnx'), r = await ss.run({ [ss.inputNames[0]]: new (await AI.ort()).Tensor('float32', x, [1, 3, 112, 112]) }), e = Float32Array.from(r[ss.outputNames[0]].data);
    const len = Math.hypot(...e) || 1; for (let i = 0; i < e.length; i++) e[i] /= len; return { e, img };
  },
  /* Faces in media files, about one look a second (at most 600 a file), then grouped into people. */
  async findPeople(mediaIds, onPct) {
    await AI.need('people'); if (!await AI.ensure(['yunet', 'sface'], 'people')) return null;
    const list = mediaIds.map(App.media).filter(m => m && m.kind === 'video'), faces = [];
    for (const [mi, m] of list.entries()) {
      const [sw, sh] = AI.srcDims(m), k = Math.min(1, 1920 / Math.max(sw, sh)), w = Math.round(sw * k / 2) * 2, h = Math.round(sh * k / 2) * 2, dur = m.duration || 0, step = Math.max(1, dur / 600), total = Math.max(1, Math.floor(dur / step));
      for (let i = 0; i < total;) { const n = Math.min(10, total - i), buf = new Uint8Array(await host.rgbFrames(m.path, i * step - (m.spanStart || 0), n, 1 / step, w, h)), got = Math.floor(buf.length / (w * h * 3)); if (!got) break;
        for (let j = 0; j < got; j++) { const rgb = buf.subarray(j * w * h * 3, (j + 1) * w * h * 3);
          for (const f of (await AI.faces(rgb, w, h, 0.8)).filter(f => f.w / k >= 40)) faces.push({ mediaId: m.id, t: +((i + j) * step).toFixed(2), score: f.score, ...(await AI.faceCode(rgb, w, h, f)) });
          if (onPct) onPct(Math.round((mi + (i + j + 1) / total) / list.length * 100)); }
        i += got; if (got < n) break; }
    }
    const dot = (p, q) => { let s = 0; for (let i = 0; i < p.length; i++) s += p[i] * q[i]; return s; }, unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
    const people = (App.project.faces || []).map(p => ({ name: p.name, known: true, sum: Float32Array.from(p.e), c: Float32Array.from(p.e), faces: [] }));
    for (const f of faces.sort((p, q) => q.score - p.score)) { let best = null, bs = 0.363; for (const p of people) { const s = dot(f.e, p.c); if (s > bs) { bs = s; best = p; } }
      if (!best) people.push(best = { sum: new Float32Array(f.e.length), faces: [] }); best.faces.push(f); for (let i = 0; i < f.e.length; i++) best.sum[i] += f.e[i]; best.c = Float32Array.from(unit(Array.from(best.sum))); }
    let k = 0; const taken = new Set(people.filter(p => p.known).map(p => p.name)), next = () => { let s; do s = `Person ${++k}`; while (taken.has(s)); return s; };
    return people.filter(p => p.faces.length >= 2 || (p.known && p.faces.length)).sort((p, q) => q.faces.length - p.faces.length)
      .map(p => ({ name: p.name || next(), known: !!p.known, was: p.name, e: Array.from(p.c, v => +v.toFixed(5)), media: [...new Set(p.faces.map(f => f.mediaId))], sightings: p.faces.length, face: p.faces[0].img, at: p.faces[0] }));
  },
  /* Names onto media (people tags), a smart bin per person, and the people kept for next time. A renamed known person is renamed everywhere. */
  applyPeople(people) {
    App.commit('facial recognition', () => { const P = App.project; P.faces = P.faces || []; P.smartBins = P.smartBins || [];
      for (const p of people) { const name = p.name.trim() || p.was || 'Person';
        if (p.was && p.was !== name) { for (const m of P.media) if (m.people && m.people.includes(p.was)) m.people = m.people.map(x => x === p.was ? name : x); for (const sb of P.smartBins) if (sb.rule && sb.rule.person === p.was) { sb.rule.person = name; sb.name = name; } }
        for (const id of p.media) { const m = App.media(id); if (m && !(m.people || []).includes(name)) m.people = [...(m.people || []), name]; }
        const rec = P.faces.find(f => f.name === (p.was || name)); if (rec) Object.assign(rec, { name, e: p.e }); else P.faces.push({ name, e: p.e });
        if (!P.smartBins.some(sb => sb.rule && sb.rule.person === name)) P.smartBins.push({ id: uid('sb_'), name, rule: { kind: 'any', minRating: 0, text: '', flag: '', label: '', person: name } }); } });
    App.emit('media');
  },
  /* The media pool's "Find people": analysis, then the people found with a face each and a name to keep or type. */
  async peopleDialog(mediaIds) {
    const msg = el('div', { class: 'mono', style: 'min-width:300px' }, 'Looking for faces...'); let pp = null, people;
    try { people = await AI.findPeople(mediaIds, p => { if (!pp) pp = popup('Facial recognition', msg, []); msg.textContent = `Looking for faces... ${p}%`; }); } catch (e) { return AI.fail(e, 'Facial recognition'); } finally { if (pp) pp.close(); }
    if (!people) return; if (!people.length) return toast('No faces found that are large enough to recognise');
    const rows = people.map(p => { const cv = el('canvas', { width: 112, height: 112, style: 'width:56px;height:56px;border:1px solid var(--line)' }); cv.getContext('2d').putImageData(new ImageData(p.face, 112, 112), 0, 0);
      const name = el('input', { class: 'field', value: p.name }); name.addEventListener('input', () => { p.name = name.value; });
      return el('div', { style: 'display:grid;grid-template-columns:56px 1fr auto;gap:10px;align-items:center' }, cv, name, el('span', { class: 'hint' }, `${p.media.length} clip${p.media.length > 1 ? 's' : ''}, seen ${p.sightings}x`)); });
    popup('People found', el('div', { style: 'display:grid;gap:8px;max-width:460px' }, el('p', { class: 'hint', style: 'margin:0' }, 'Name each person. Their clips get a people tag and a smart bin of their own; names are remembered for next time.'), ...rows),
      [{ label: 'Cancel' }, { label: 'Apply', cls: 'primary', on: () => { AI.applyPeople(people); toast(`People tagged: ${people.map(p => p.name).join(', ')}`); } }]);
  },
  /* ---- Object search: finding what's in the picture by describing it. CLIP describes a frame every 2 seconds (at most 1000 a file)
     with 512 numbers, kept per file in the app's search folder; a typed description gets 512 numbers from CLIP's text half, and the
     moments whose numbers point the same way rank first. Preprocessing as CLIP's: shortest side 224, its mean and spread; but where CLIP
     keeps only the centre square, each look keeps three (left, centre, right for wide frames) and the best of them counts, so things at
     the sides are found too (the centre square of a 16:9 frame misses over a third of it).
     Its tokenizer as tokenizer.json says: NFC, spaces collapsed, lower case, split by its pattern, byte-level BPE with </w> word ends,
     between <|startoftext|> (49406) and <|endoftext|> (49407). ---- */
  CLIP_MEAN: [0.48145466, 0.4578275, 0.40821073], CLIP_STD: [0.26862954, 0.26130258, 0.27577711],
  searchIdx: new Map(),
  /* a file's search index: { t: seconds per look, c: squares per look, e: Int8Array of 512 numbers per square (x127) }; file: n, c (u32),
     the seconds (f32), the numbers (i8) */
  async indexMedia(m, onFrac) {
    const key = [m.path, m.duration || 0, m.size || 0].join('|'); if (AI.searchIdx.has(key)) return AI.searchIdx.get(key);
    const tag = Array.from(key).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36), file = `${await host.dataDir('search')}\\${m.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_')}_${tag}.bfs2`;
    let idx = null;
    if (await host.exists(file)) { const b = await (await fetch(fileUrl(file))).arrayBuffer(), [n, c] = new Uint32Array(b, 0, 2); idx = { t: Array.from(new Float32Array(b, 8, n)), c, e: new Int8Array(b, 8 + n * 4, n * c * 512) }; }
    else {
      const [sw, sh] = AI.srcDims(m), k = 224 / Math.min(sw, sh), w = Math.max(224, Math.round(sw * k)), h = Math.max(224, Math.round(sh * k)), L = Math.max(w, h) - 224;
      const at = [...new Set([0, L >> 1, L])].map(p => w >= h ? [p, 0] : [0, p]), c = at.length; /* the squares along the long side */
      const dur = m.kind === 'image' ? 0 : m.duration || 0, step = Math.max(2, dur / 1000), total = Math.max(1, Math.floor(dur / step)), s = await AI.session('clip_b32_vision_fp16.onnx'), o = await AI.ort(), t = [], E = [], N = 224 * 224, x = new Float32Array(3 * N);
      for (let i = 0; i < total;) { const n = Math.min(30, total - i), buf = new Uint8Array(await host.rgbFrames(m.path, i * step - (m.spanStart || 0), n, 1 / step, w, h)), got = Math.floor(buf.length / (w * h * 3)); if (!got) break;
        for (let j = 0; j < got; j++) { const off = j * w * h * 3;
          for (const [x0, y0] of at) { for (let yy = 0; yy < 224; yy++) for (let xx = 0; xx < 224; xx++) { const q = off + ((yy + y0) * w + xx + x0) * 3, p = yy * 224 + xx; for (let ch = 0; ch < 3; ch++) x[ch * N + p] = (buf[q + ch] / 255 - AI.CLIP_MEAN[ch]) / AI.CLIP_STD[ch]; }
            const v = (await s.run({ pixel_values: new o.Tensor('float32', x, [1, 3, 224, 224]) })).image_embeds.data, l = Math.hypot(...v) || 1; E.push(Int8Array.from(v, a => Math.round(a / l * 127))); }
          t.push(+((i + j) * step).toFixed(2)); if (onFrac) onFrac((i + j + 1) / total); }
        i += got; if (got < n) break; }
      idx = { t, c, e: new Int8Array(E.length * 512) }; E.forEach((r, i) => idx.e.set(r, i * 512));
      const out = new Uint8Array(8 + t.length * 4 + idx.e.length); new Uint32Array(out.buffer, 0, 2).set([t.length, c]); out.set(new Uint8Array(Float32Array.from(t).buffer), 8); out.set(new Uint8Array(idx.e.buffer), 8 + t.length * 4); await host.writeBinary(file, out);
    }
    AI.searchIdx.set(key, idx); return idx;
  },
  async tokenize(text) {
    if (!AI._tok) { const j = JSON.parse(await (await fetch(fileUrl(`${await host.modelsDir()}\\clip_b32_tokenizer.json`))).text()), bs = [];
      for (let i = 33; i <= 126; i++) bs.push(i); for (let i = 161; i <= 172; i++) bs.push(i); for (let i = 174; i <= 255; i++) bs.push(i); /* GPT-2's byte-to-character table */
      const cs = bs.slice(); let n = 0; for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
      const special = Object.fromEntries(j.added_tokens.map(t => [t.content, t.id]));
      AI._tok = { vocab: j.model.vocab, ranks: new Map(j.model.merges.map((m, i) => [Array.isArray(m) ? m.join(' ') : m, i])), chr: new Map(bs.map((b, i) => [b, String.fromCharCode(cs[i])])), bos: special['<|startoftext|>'], eos: special['<|endoftext|>'] }; }
    const { vocab, ranks, chr, bos, eos } = AI._tok, ids = [bos], clean = text.normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
    for (const word of clean.match(/<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu) || []) {
      const parts = [...new TextEncoder().encode(word)].map(b => chr.get(b)); parts[parts.length - 1] += '</w>';
      for (;;) { let best = -1, rank = Infinity; for (let i = 0; i < parts.length - 1; i++) { const r = ranks.get(parts[i] + ' ' + parts[i + 1]); if (r !== undefined && r < rank) { rank = r; best = i; } } if (best < 0) break; parts.splice(best, 2, parts[best] + parts[best + 1]); }
      for (const p of parts) if (vocab[p] !== undefined) ids.push(vocab[p]);
    }
    return [...ids.slice(0, 76), eos];
  },
  /* The moments (media, seconds) that look most like the description: each file's best looks at least 3 seconds apart. */
  async searchPictures(query, mediaIds, limit = 12, onPct) {
    await AI.need('search'); if (!String(query || '').trim()) throw new Error('Type what to look for'); if (!await AI.ensure(['clip'], 'search')) return null;
    const list = (mediaIds || App.project.media.map(m => m.id)).map(App.media).filter(m => m && (m.kind === 'video' || m.kind === 'image')), o = await AI.ort(), hits = [];
    for (const [i, m] of list.entries()) await AI.indexMedia(m, f => onPct && onPct(Math.round((i + f) / list.length * 100)));
    const ids = await AI.tokenize(query), ts = await AI.session('clip_b32_text_fp16.onnx'), v = (await ts.run({ input_ids: new o.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]) })).text_embeds.data, l = Math.hypot(...v) || 1;
    for (const m of list) { const idx = await AI.indexMedia(m), sc = idx.t.map((_, j) => { let best = -1; for (let k = 0; k < idx.c; k++) { let s = 0; const o0 = (j * idx.c + k) * 512; for (let d = 0; d < 512; d++) s += v[d] * idx.e[o0 + d]; best = Math.max(best, s / l / 127); } return best; }); /* a look's best square */
      const order = sc.map((s, j) => j).sort((a, b) => sc[b] - sc[a]), kept = []; for (const j of order) { if (kept.length >= 3) break; if (kept.every(q => Math.abs(idx.t[q] - idx.t[j]) >= 3)) kept.push(j); }
      for (const j of kept) hits.push({ mediaId: m.id, name: m.name, seconds: idx.t[j], score: +sc[j].toFixed(3) }); }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  },
  /* The media pool's picture search: the moments found, each with its frame; clicking one opens it there. */
  async searchDialog(query, onOpen) {
    if (!String(query || '').trim()) return toast('Type what to look for in the search box, then search the pictures');
    const msg = el('div', { class: 'mono', style: 'min-width:300px' }, 'Looking...'); let pp = null, hits;
    try { hits = await AI.searchPictures(query, null, 12, p => { if (!pp) pp = popup('Search pictures', msg, []); msg.textContent = `Learning what's in the clips (once per clip)... ${p}%`; }); } catch (e) { return AI.fail(e, 'Object search'); } finally { if (pp) pp.close(); }
    if (!hits) return; if (!hits.length) return toast('No clips with pictures to search');
    let box = null; const rows = await Promise.all(hits.map(async h => { const m = App.media(h.mediaId), cv = el('canvas', { width: 160, height: 90, style: 'width:120px;height:68px;border:1px solid var(--line)' });
      try { const b = new Uint8Array(await host.rgbFrames(m.path, h.seconds - (m.spanStart || 0), 1, 1, 160, 90)), im = new ImageData(160, 90); for (let i = 0; i < 160 * 90; i++) { im.data[i * 4] = b[i * 3]; im.data[i * 4 + 1] = b[i * 3 + 1]; im.data[i * 4 + 2] = b[i * 3 + 2]; im.data[i * 4 + 3] = 255; } cv.getContext('2d').putImageData(im, 0, 0); } catch (e) {}
      return el('div', { style: 'display:grid;grid-template-columns:120px 1fr;gap:10px;align-items:center;cursor:pointer;padding:3px', title: 'Open here', onclick: () => { if (onOpen) onOpen(m, h.seconds); if (box) box.close(); } },
        cv, el('div', null, el('div', null, m.name), el('div', { class: 'mono hint' }, fmtTC(Math.round(h.seconds * App.fps()), App.fps(), 0)))); }));
    box = popup(`"${query.trim()}" in the pictures`, el('div', { style: 'display:grid;gap:4px;max-height:60vh;overflow:auto;min-width:380px' }, el('p', { class: 'hint', style: 'margin:0 0 4px' }, 'Best matches first. Click one to open it there. It finds what fills much of the picture (a map, a face, a field); small or partly hidden things are often missed.'), ...rows));
  },
  /* ---- Text to speech, two engines. Piper (the default): the LibriTTS-R voice, 904 speakers numbered 0 to 903; the engine is its own
     program (like ffmpeg), unpacked once into the models folder, and runs on the processor. Chatterbox (engine 'chatterbox'): speaks in
     the voice of a short reference clip, on the graphics card. Speech is a WAV kept with the app's data (the same words and settings
     reuse it) and goes on the timeline as an ordinary clip. ---- */
  VOICE: 'en_US-libritts_r-medium.onnx',
  async speak(text, opts = {}) {
    if (opts.engine === 'chatterbox') return AI.speakChatterbox(String(text || '').replace(/\s+/g, ' ').trim(), opts);
    await AI.need('tts'); text = String(text || '').replace(/\s+/g, ' ').trim(); if (!text) throw new Error('Type the words to speak'); if (!await AI.ensure(['tts'], 'tts')) return null;
    const dir = await host.modelsDir(); if (!await host.exists(`${dir}\\piper\\piper.exe`)) await host.aiUnpack();
    const voice = clamp(Math.round(opts.voice || 0), 0, 903), speed = clamp(Number(opts.speed) || 1, 0.5, 2), tag = Array.from([text, voice, speed].join('|')).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36);
    const out = `${await host.dataDir('speech')}\\${(text.slice(0, 28).replace(/[^\w]+/g, '_').replace(/^_|_$/g, '') || 'speech')}_v${voice}_${tag}.wav`;
    if (!await host.exists(out)) await host.speak(text, AI.VOICE, out, voice, speed);
    return out;
  },
  /* Chatterbox-Turbo (Resemble AI's ONNX export): the text as GPT-2 tokens, the voice from the reference clip through the speech
     encoder, then speech tokens one at a time (the language model's cache kept on the graphics card), and the decoder turns them into
     24 kHz audio. Tokens are sampled as Resemble's own package does (temperature 0.8, top-k 1000, top-p 0.95, repetition penalty 1.2):
     the greedy pick of their ONNX example drifts into mumbling after a few words. Tags such as [laugh], [sigh] or [whispering] in the
     text are performed. The voice is the reference clip's: only use someone's voice with their permission. */
  CBT: { SR: 24000, START: 6561, STOP: 6562, SILENCE: 4299, HEADS: 16, DIM: 64, MAX: 1024, PENALTY: 1.2, TEMP: 0.8, TOP_K: 1000, TOP_P: 0.95, REF: 10 },
  /* The reference clip: { path, start, seconds } from a file path or a media pool clip (its first 10 seconds unless told otherwise). */
  async cbtReference(opts) {
    const r = opts.reference, m = r && App.media(r), path = m ? m.path : r;
    if (!path) throw new Error('Chatterbox needs a reference clip: a few seconds of the voice to speak in (5 to 10 seconds of clear speech works best)');
    if (!m && !App.isMedia(path)) throw new Error('The reference clip must be an audio or video file'); /* a path from an agent reaches ffmpeg only if it is media ClipWorks could import */
    if (!await host.exists(path)) throw new Error(`The reference clip ${path} can't be found`);
    return { path, start: Math.max(0, Number(opts.refStart) || 0), seconds: clamp(Number(opts.refSeconds) || AI.CBT.REF, 1, 30) };
  },
  /* GPT-2 byte-level BPE (the tokenizer.json Chatterbox ships): the style tags are single tokens, and two <|endoftext|> close the text. */
  async cbtTokenize(text) {
    if (!AI._cbtTok) { const j = JSON.parse(await (await fetch(fileUrl(`${await host.modelsDir()}\\cbt_tokenizer.json`))).text()), bs = [];
      for (let i = 33; i <= 126; i++) bs.push(i); for (let i = 161; i <= 172; i++) bs.push(i); for (let i = 174; i <= 255; i++) bs.push(i); /* GPT-2's byte-to-character table */
      const cs = bs.slice(); let n = 0; for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
      const eos = j.added_tokens.find(t => t.content === '<|endoftext|>').id, tags = new Map(j.added_tokens.filter(t => t.id !== eos).map(t => [t.content, t.id]));
      AI._cbtTok = { vocab: j.model.vocab, ranks: new Map(j.model.merges.map((m, i) => [Array.isArray(m) ? m.join(' ') : m, i])), chr: new Map(bs.map((b, i) => [b, String.fromCharCode(cs[i])])), eos, tags,
        split: new RegExp(`(${[...tags.keys()].map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`), words: new Map() }; }
    const T = AI._cbtTok, ids = [];
    for (const part of text.split(T.split)) { if (!part) continue; if (T.tags.has(part)) { ids.push(T.tags.get(part)); continue; }
      for (const word of part.match(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu) || []) {
        let w = T.words.get(word);
        if (!w) { const p = [...new TextEncoder().encode(word)].map(b => T.chr.get(b));
          for (;;) { let best = -1, rank = Infinity; for (let i = 0; i < p.length - 1; i++) { const r = T.ranks.get(p[i] + ' ' + p[i + 1]); if (r !== undefined && r < rank) { rank = r; best = i; } } if (best < 0) break; p.splice(best, 2, p[best] + p[best + 1]); }
          T.words.set(word, w = p.map(x => T.vocab[x])); }
        ids.push(...w); } }
    return [...ids, T.eos, T.eos];
  },
  /* Half floats: what the fp16 / q4f16 graphs take and give (as Uint16 bits, or a Float16Array where the browser has one). */
  f16to32(d) {
    if (!(d instanceof Uint16Array)) return Float32Array.from(d); const out = new Float32Array(d.length);
    for (let i = 0; i < d.length; i++) { const h = d[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023; out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15); }
    return out;
  },
  f32to16(a) {
    const out = new Uint16Array(a.length), f = new Float32Array(1), u = new Uint32Array(f.buffer);
    for (let i = 0; i < a.length; i++) { f[0] = a[i]; const x = u[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff;
      out[i] = e <= 0 ? (e < -10 ? s : s | ((m | 0x800000) >> (1 - e + 13))) : e >= 31 ? s | 0x7c00 : s | (e << 10) | (m >> 13); }
    return out;
  },
  async speakChatterbox(text, opts = {}) {
    const onStep = opts.onStep;
    await AI.need('clone'); if (!text) throw new Error('Type the words to speak'); const ref = await AI.cbtReference(opts);
    if (!await AI.ensure(['chatterbox'], 'clone')) return null;
    const tag = Array.from(['cb', text, ref.path, ref.start, ref.seconds].join('|')).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36);
    const out = `${await host.dataDir('speech')}\\${(text.slice(0, 28).replace(/[^\w]+/g, '_').replace(/^_|_$/g, '') || 'speech')}_cb_${tag}.wav`; if (await host.exists(out)) return out;
    const C = AI.CBT, dir = await host.modelsDir();
    // the voice: the reference clip at 24 kHz, mono; the text as tokens; the models and the speaking are the worker's (cbt-worker.js)
    const u8 = new Uint8Array(await host.pcm(ref.path, ref.start, ref.seconds, C.SR, 1)), wav = new Float32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + (u8.length & ~3)));
    if (wav.length < C.SR) throw new Error('The reference clip needs at least a second of speech (5 to 10 seconds of clear speech works best)');
    let pk = 0; for (let i = 0; i < wav.length; i++) pk = Math.max(pk, Math.abs(wav[i])); if (pk > 0) { const g = 0.7 / pk; for (let i = 0; i < wav.length; i++) wav[i] *= g; } /* a quiet take (a raw microphone recording) gives the voice encoder little to go on: peaks to -3 dB */
    // the line is allowed two and a half times the tokens its words should take (plus a margin): a voice that runs on past the words is cut there, not at C.MAX minutes later
    const ids = await AI.cbtTokenize(text), urls = Object.fromEntries(AI.MODELS.chatterbox.files.map(([f]) => [f, fileUrl(`${dir}\\${f}`)])), limit = clamp(Math.round(AI.cbtExpected(text) * 2.5) + 50, 1, C.MAX);
    const { pcm, cut } = await AI.cbtRun({ dist: new URL('../node_modules/onnxruntime-web/dist/', location.href).href, urls, C, ids, wav, limit }, onStep);
    if (!pcm.length) throw new Error('Chatterbox made no audio for this text');
    const file = cut ? out.replace(/\.wav$/, '_cut.wav') : out; /* a cut line is kept under its own name, so the same words try again next time instead of reusing it */
    await host.writeBinary(file, AI.wav24(pcm, pcm, C.SR)); if (cut && onStep) onStep({ type: 'cut' }); return file;
  },
  /* The worker that speaks (src/cbt-worker.js), off the window's thread: one for the whole session, so its model sessions stay loaded
     and the second line is quick; one line at a time. onStep gets its progress: { type: 'phase', phase } and { type: 'step', n }. */
  cbtRun(job, onStep) {
    return new Promise((res, rej) => {
      if (AI._cbtBusy) return rej(new Error('Chatterbox is already speaking a line'));
      if (!AI._cbtW) AI._cbtW = new Worker(new URL('cbt-worker.js', location.href));
      const w = AI._cbtW, done = () => { AI._cbtBusy = false; w.onmessage = w.onerror = null; }; AI._cbtBusy = true;
      w.onmessage = e => { const m = e.data; if (m.type === 'phase' || m.type === 'step') { if (onStep) onStep(m); return; } done(); if (m.type === 'done') res(m); else rej(Object.assign(new Error(m.message), { stopped: m.stopped })); };
      w.onerror = e => { done(); w.terminate(); AI._cbtW = null; rej(new Error(e.message || 'Chatterbox failed')); }; /* the worker itself broke: a fresh one next time */
      w.postMessage({ type: 'speak', ...job }, [job.wav.buffer]);
    });
  },
  cbtStop() { if (AI._cbtW && AI._cbtBusy) AI._cbtW.postMessage({ type: 'stop' }); },
  /* About how many speech tokens a text takes, for the dialog's progress bar (Chatterbox makes 25 tokens a second of speech, and stops
     at C.MAX). The bar's width is tokens so far over this; the number is also shown, so a rough figure is fine. */
  cbtExpected(text) {
    const s = String(text || ''), tags = (s.match(/\[[^\]]+\]/g) || []).length, plain = s.replace(/\[[^\]]+\]/g, ' '); /* a tag is performed as a sound, about half a second */
    const words = (plain.match(/[\p{L}\p{N}']+/gu) || []).length, pauses = (plain.match(/[,.;:!?]+/g) || []).length; /* measured: 76 tokens for nine words and a full stop */
    return clamp(Math.round(20 + words * 8 + pauses * 5 + tags * 12), 1, AI.CBT.MAX);
  },
  /* The speech as a clip at frame `at` (the playhead), on the first audio track free there for its length (or a new one), or on the
     track an AI app names (opts.track: App.namedTrack, checked before speaking; what is there is replaced); undoable. */
  async speakToTimeline(text, opts = {}) {
    const named = opts.track ? App.namedTrack(opts.track, { name: 'The speech', hasAudio: true }) : null;
    const out = await AI.speak(text, opts); if (!out) return null; await App.importPaths([out]); const m = App.project.media.find(x => x.path === out); if (!m) throw new Error('The speech could not be imported');
    const fps = App.fps(), f = Math.max(0, Math.round(opts.at ?? App.playhead)), dur = Math.max(1, Math.round(m.duration * fps)), tl = App.tl(); let tr = named ? null : tl.tracks.find(t => t.kind === 'audio' && !t.locked && !tl.clips.some(c => c.track === t.id && c.start < f + dur && c.start + c.dur > f)), made = null;
    App.commit('text to speech', () => { if (named) { tr = App.track(App.namedTrack(named, m, true)); App.clearRange(tr.id, f, f + dur); } if (!tr) tr = App.addTrack('audio', true); made = App.makeClip({ mediaId: m.id, track: tr.id, start: f, in: 0, dur }); tl.clips.push(made); });
    App.emit('timeline'); return { clip: made.id, track: tr.id, at: f, seconds: +m.duration.toFixed(2) };
  },
  speechDialog() {
    const ta = el('textarea', { class: 'field', rows: 5, style: 'width:440px;resize:vertical;font:inherit', placeholder: 'Type what to say' }), o = { engine: 'piper', voice: 0, speed: 1, reference: '', refStart: 0, refSeconds: 10 }, audio = el('audio', { controls: true, style: 'width:100%;height:32px' });
    const msg = el('div', { class: 'hint' }), hint = () => { msg.textContent = o.engine === 'chatterbox' ? 'Speaks in the voice of the reference clip (5 to 10 seconds of one clear speaker works best). Tags like [laugh], [sigh], [whispering] or [dramatic] in the text are performed. Only use a voice with the speaker\'s permission.' : 'Voices are numbered 0 to 903. Preview to listen; Add at playhead puts it on a free audio track.'; };
    const clips = App.project.media.filter(m => m.hasAudio && (m.kind === 'audio' || m.kind === 'video'));
    const refSel = el('select', { class: 'field' }, el('option', { value: '' }, clips.length ? 'Choose a clip from the media pool' : 'Import a clip of the voice first'), ...clips.map(m => el('option', { value: m.id }, m.name)));
    refSel.addEventListener('change', () => { o.reference = refSel.value; });
    const piperRows = el('div', { style: 'display:grid;gap:8px' }, App.numProp('Voice', () => o.voice, v => { o.voice = v; }, { min: 0, max: 903, step: 1, dec: 0, def: 0 }), App.numProp('Speed', () => o.speed, v => { o.speed = v; }, { min: 0.5, max: 2, step: 0.05, dec: 2, def: 1 }));
    const cbRows = el('div', { style: 'display:none;gap:8px' }, el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Voice clip'), refSel),
      App.numProp('Clip start (s)', () => o.refStart, v => { o.refStart = v; }, { min: 0, max: 36000, step: 0.1, dec: 1, def: 0 }), App.numProp('Clip length (s)', () => o.refSeconds, v => { o.refSeconds = v; }, { min: 1, max: 30, step: 0.5, dec: 1, def: 10 }));
    const engSel = el('select', { class: 'field' }, el('option', { value: 'piper' }, 'Piper: 904 stock voices'), el('option', { value: 'chatterbox' }, 'Chatterbox: the voice of a clip'));
    engSel.addEventListener('change', () => { o.engine = engSel.value; piperRows.style.display = o.engine === 'piper' ? 'grid' : 'none'; cbRows.style.display = o.engine === 'chatterbox' ? 'grid' : 'none'; hint(); }); hint();
    // Chatterbox's progress (it speaks on its own thread): a bar and the phase, and STOP ends the line; closing the dialog stops it too
    const bar = el('div', { style: 'display:none;height:5px;background:#2e333a;position:relative' }, el('i', { style: 'position:absolute;left:0;top:0;bottom:0;width:0;background:var(--accent)' })), fill = bar.firstChild;
    const PHASE = { loading: 'Loading the voice model... (the first line of a session takes about a minute)', voice: 'Reading the voice clip...', speaking: 'Speaking...', decoding: 'Making the audio...' }; let expect = 1;
    let cut = false; const CUT = ' The voice ran on past the words and was cut short: try again for another take, or shorten the line.';
    const run = { ...o, onStep: m => { if (m.type === 'cut') { cut = true; return; } if (m.type === 'phase') { msg.textContent = PHASE[m.phase] || 'Speaking...'; if (m.phase === 'decoding') fill.style.width = '100%'; return; }
      msg.textContent = `Speaking... ${m.n} of about ${expect} speech tokens`; fill.style.width = `${Math.min(100, 100 * m.n / expect).toFixed(1)}%`; } };
    let btns = [], stopBtn = null; const working = on => { const cb = on && o.engine === 'chatterbox'; btns.forEach(b => { b.disabled = on; }); stopBtn.style.display = cb ? '' : 'none'; bar.style.display = cb ? '' : 'none'; if (on) fill.style.width = '0'; };
    const go = async place => { expect = Math.max(1, AI.cbtExpected(ta.value)); cut = false; working(true); msg.textContent = 'Speaking...'; Object.assign(run, o);
      try { if (place) { const r = await AI.speakToTimeline(ta.value, run); if (r) msg.textContent = `Added at the playhead (${r.seconds} s).` + (cut ? CUT : ''); } else { const f = await AI.speak(ta.value, run); if (f) { audio.src = fileUrl(f); audio.play().catch(() => {}); msg.textContent = 'Preview below.' + (cut ? CUT : ''); } } }
      catch (e) { hint(); if (e.stopped) msg.textContent = 'Stopped.'; else AI.fail(e, 'Text to speech'); } finally { working(false); } };
    const p = popup('Text to speech', el('div', { style: 'display:grid;gap:8px' }, ta, el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Engine'), engSel), piperRows, cbRows, bar, audio, msg),
      [{ label: 'Close', on: () => AI.cbtStop() }, { label: 'Stop', cls: 'danger', keep: true, on: () => AI.cbtStop() }, { label: 'Preview', keep: true, on: () => go(false) }, { label: 'Add at playhead', cls: 'primary', keep: true, on: () => go(true) }], { onClose: () => AI.cbtStop() });
    const acts = [...p.box.querySelectorAll('.acts button')]; stopBtn = acts.find(b => b.textContent === 'Stop'); btns = acts.filter(b => b !== stopBtn && b.textContent !== 'Close'); stopBtn.style.display = 'none';
  },
  /* 24-bit stereo WAV. */
  wav24(L, R, sr) {
    const n = L.length, b = new Uint8Array(44 + n * 6), v = new DataView(b.buffer), str = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 6, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 6, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true); str(36, 'data'); v.setUint32(40, n * 6, true);
    for (let i = 0, o = 44; i < n; i++) for (const a of [L, R]) { const q = Math.max(-8388608, Math.min(8388607, Math.round(a[i] * 8388607))); b[o++] = q & 255; b[o++] = (q >> 8) & 255; b[o++] = (q >> 16) & 255; }
    return b;
  }
};
host.onModelProgress((...a) => AI._mp && AI._mp(...a));
