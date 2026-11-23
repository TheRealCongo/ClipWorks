// Deliver page: render settings, render queue, and the exporter that turns a timeline into one ffmpeg job.
'use strict';
App.ffPath = p => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\''");

const CODECS = {
  h264: { label: 'H.264', containers: ['mp4', 'mov', 'mkv'], nv: 'h264_nvenc' },
  h265: { label: 'H.265 / HEVC', containers: ['mp4', 'mov', 'mkv'], nv: 'hevc_nvenc' },
  av1: { label: 'AV1', containers: ['mp4', 'mkv', 'webm'], nv: 'av1_nvenc' },
  prores: { label: 'Apple ProRes 422 HQ', containers: ['mov'] },
  dnxhr: { label: 'DNxHR HQ', containers: ['mov', 'mxf'] },
  vp9: { label: 'VP9', containers: ['webm', 'mkv'] },
  prores4444: { label: 'Apple ProRes 4444', containers: ['mov'], alpha: true },
  png: { label: 'PNG image sequence', containers: ['png'], seq: 'png', alpha: true },
  tiff: { label: 'TIFF image sequence (16-bit)', containers: ['tif'], seq: 'tiff', alpha: true },
  dpx: { label: 'DPX image sequence (10-bit)', containers: ['dpx'], seq: 'dpx' },
  exr: { label: 'OpenEXR image sequence (float)', containers: ['exr'], seq: 'exr', alpha: true }
};
// image sequences: picture format with and without alpha
const SEQ_PIX = { png: ['rgb24', 'rgba'], tiff: ['rgb48le', 'rgba64le'], dpx: ['gbrp10le', 'gbrp10le'], exr: ['gbrpf32le', 'gbrapf32le'] };
/* Seconds as hours, minutes and seconds for the render queue ("1 h 4 min 12 s", "4 min 12 s", "12 s"). */
const hms = sec => { sec = Math.max(0, Math.ceil(sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h} h ${m} min ${s} s` : m ? `${m} min ${s} s` : `${s} s`; };
const AUDIO_CODECS = { aac: 'AAC', pcm: 'Linear PCM', opus: 'Opus', mp3: 'MP3' };
const PRESETS = [
  ['custom', 'Custom', {}],
  ['yt1080', 'YouTube 1080p', { container: 'mp4', vcodec: 'h264', res: '1920x1080', quality: 'high', acodec: 'aac', abitrate: 320, video: true, audio: true }],
  ['yt4k', 'YouTube 4K', { container: 'mp4', vcodec: 'h264', res: '3840x2160', quality: 'high', acodec: 'aac', abitrate: 320, video: true, audio: true }],
  ['vertical', 'Vertical 9:16', { container: 'mp4', vcodec: 'h264', res: '1080x1920', quality: 'high', acodec: 'aac', abitrate: 256, video: true, audio: true }],
  ['hevc', 'H.265 master', { container: 'mp4', vcodec: 'h265', res: 'timeline', quality: 'best', acodec: 'aac', abitrate: 320, video: true, audio: true }],
  ['prores', 'ProRes 422 HQ', { container: 'mov', vcodec: 'prores', res: 'timeline', quality: 'best', acodec: 'pcm', video: true, audio: true }],
  ['dnxhr', 'DNxHR HQ', { container: 'mov', vcodec: 'dnxhr', res: 'timeline', quality: 'best', acodec: 'pcm', video: true, audio: true }],
  ['webm', 'WebM VP9', { container: 'webm', vcodec: 'vp9', res: 'timeline', quality: 'high', acodec: 'opus', abitrate: 192, video: true, audio: true }],
  ['wav', 'Audio WAV', { container: 'wav', acodec: 'pcm', video: false, audio: true }],
  ['mp3', 'Audio MP3', { container: 'mp3', acodec: 'mp3', abitrate: 320, video: false, audio: true }]
];
const CRF = { best: 16, high: 19, medium: 23, low: 28 }, CQ = { best: 18, high: 21, medium: 25, low: 30 }, AV1_CRF = { best: 22, high: 28, medium: 34, low: 42 };

const Exporter = window.Exporter = {
  defaults() { return { preset: 'yt1080', name: '', dir: '', container: 'mp4', vcodec: 'h264', encoder: 'software', res: '1920x1080', quality: 'high', acodec: 'aac', abitrate: 320, video: true, audio: true, alpha: false, bits: 8, audioMode: 'mix', range: 'all', mode: 'single', burnTC: false, burnName: false, burnText: '', burnPos: 'bottom', subs: 'none' }; },
  /* Timeline holding one clip (and its linked audio) at frame 0, for "Individual clips" renders. */
  soloTimeline(tl, clip) {
    const t = deepClone(tl); const keep = new Set([clip.id, ...tl.clips.filter(c => clip.link && c.link === clip.link && c.start === clip.start).map(c => c.id)]);
    t.clips = t.clips.filter(c => keep.has(c.id)).map(c => ({ ...c, start: c.start - clip.start })); t.transitions = []; t.markers = []; t.inF = null; t.outF = null; return t;
  },
  /* Retime as a timestamp map: input seconds T (from source offset a0) -> output seconds, piecewise by section speed. */
  retimeExpr(c, a0, fps) {
    const segs = App.retimeSegments(c), D = x => Number(x).toFixed(6);
    const term = s => `clip(${D(a0)}+T*${fps}-${D(s.a)},0,${D(s.L)})/${D(s.sp)}`, base = segs.reduce((n, s) => n + clamp(a0 - s.a, 0, s.L) / s.sp, 0);
    return `(${segs.map(term).join('+')}-${D(base)})/${fps}`;
  },
  /* Audio pieces for a retimed clip between source offsets a0 and b0: each section trimmed and re-tempoed. */
  retimePieces(c, a0, b0, fps) { return App.retimeSegments(c).map(s => ({ a: Math.max(a0, s.a), b: Math.min(b0, s.a + s.L), sp: s.sp })).filter(p => p.b - p.a > 0.5).map(p => ({ start: (p.a - a0) / fps, end: (p.b - a0) / fps, sp: p.sp })); },
  tempo(sp) { const t = []; let r = sp; while (r > 100) { t.push('atempo=100'); r /= 100; } while (r < 0.5) { t.push('atempo=0.5'); r /= 0.5; } if (Math.abs(r - 1) > 1e-6) t.push(`atempo=${r.toFixed(6)}`); return t; },
  individualClips(tl) { return tl.clips.filter(c => c.enabled !== false && (c.type !== 'media' || (App.media(c.mediaId) || {}).hasVideo) && (tl.tracks.find(t => t.id === c.track) || {}).kind === 'video').sort((a, b) => a.start - b.start || a.track.localeCompare(b.track)); },
  // audio-only file endings: m4a for AAC, mp3, opus for Opus (an Ogg Opus file: ffmpeg's ogg muxer takes libopus, and browsers, VLC and phones play .opus; WAV can not hold Opus), wav for PCM
  ext(s) { return s.video ? s.container : ({ mp3: 'mp3', aac: 'm4a', opus: 'opus' }[s.acodec] || 'wav'); },
  /* The settings an agent's render call may give: the preset first, then the settings object over it. Anything the exporter does not
     read, or a value it does not know, is an error that names it (ffmpeg takes the container from the file name, so that must match). */
  fromCall(a) {
    const bad = m => { throw new Error(m); }, list = o => Object.keys(o).join(', ');
    const known = ['container', 'vcodec', 'encoder', 'res', 'quality', 'acodec', 'abitrate', 'video', 'audio', 'alpha', 'bits', 'audioMode', 'range', 'burnTC', 'burnName', 'burnText', 'burnPos', 'subs', 'hdr10plus', 'stereo'];
    if (typeof a.path !== 'string' || !a.path) bad('path is required: the file to render to, ending in the container (for example .mp4)');
    let p = {};
    if (a.preset !== undefined && a.preset !== null && a.preset !== '') { const f = PRESETS.find(x => x[0] === a.preset); if (!f) bad(`Unknown preset "${a.preset}". Presets: ${PRESETS.map(x => x[0]).join(', ')}`); p = f[2]; }
    let g = a.settings; if (typeof g === 'string') { try { g = JSON.parse(g); } catch (e) { bad('settings must be an object (it was text that is not JSON)'); } }
    if (g === undefined || g === null) g = {}; if (typeof g !== 'object' || Array.isArray(g)) bad('settings must be an object, for example {"vcodec":"h265","quality":"best"}');
    for (const k of Object.keys(g)) if (!known.includes(k)) bad(`Unknown render setting "${k}", which would be ignored. Settings: ${known.join(', ')}. There is no bitrate setting: the picture's size follows quality (${list(CRF)}).`);
    const s = Object.assign(Exporter.defaults(), p, g), oneOf = (k, set) => { if (!set.includes(s[k])) bad(`Unknown ${k} "${s[k]}". Use one of: ${set.join(', ')}`); };
    oneOf('vcodec', Object.keys(CODECS)); oneOf('quality', Object.keys(CRF)); oneOf('acodec', Object.keys(AUDIO_CODECS)); oneOf('encoder', ['software', 'nvidia']);
    oneOf('audioMode', ['mix', 'tracks']); oneOf('range', ['all', 'inout']); oneOf('burnPos', ['top', 'bottom']); oneOf('subs', ['none', 'burn', 'srt', 'both']);
    if (s.res !== 'timeline' && !/^[1-9]\d*x[1-9]\d*$/.test(String(s.res))) bad(`res "${s.res}" is not "timeline" or WIDTHxHEIGHT, for example "1920x1080"`);
    if (s.video) {
      const cdc = CODECS[s.vcodec]; if (!cdc.containers.includes(s.container)) bad(`${cdc.label} can not go in a ${s.container} container. Containers for ${s.vcodec}: ${cdc.containers.join(', ')}`);
    }
    if (!(s.video && (CODECS[s.vcodec] || {}).seq)) { const want = Exporter.ext(s), have = (a.path.match(/\.([^.\\/]+)$/) || [])[1]; if (!have || have.toLowerCase() !== want) bad(`The file name must end in .${want} to match the settings (ffmpeg picks the container from it); path is ${a.path}`); }
    return s;
  },
  summary(s) { return s.video ? `${(CODECS[s.vcodec] || {}).label} ${s.res === 'timeline' ? 'timeline res' : s.res.replace('x', ' x ')} ${s.container.toUpperCase()}` : `Audio ${AUDIO_CODECS[s.acodec]}`; },
  /* A colour table per frame (keyframed grades and keys): Hald CLUT pictures applied by haldclut. head: the filter text feeding it.
     tableAt(f) -> [key, () => 36^3 RGBA table]; frames with the same key share their table. Returns the output label. */
  async haldSeq(graph, addInput, tmp, fps, head, s0, e0, tableAt, tag) {
    const dir = `${tmp}\\${tag}`, made = new Map();
    for (let f = s0; f < e0; f++) { const [k, bake] = tableAt(f); let b = made.get(k); if (!b) { b = Grade.haldPPM(bake()); made.set(k, b); } await host.writeBinary(`${dir}\\h_${String(f - s0).padStart(5, '0')}.ppm`, b); }
    const idx = addInput('-framerate', String(fps), '-start_number', '0', '-i', `${dir}\\h_%05d.ppm`);
    graph.push(`${head},format=rgb48le[${tag}a]`, `[${tag}a][${idx}:v]haldclut,format=gbrp[${tag}]`); return tag; // haldclut reads planar tables with the channels rotated; packed RGB is right
  },
  /* Stereo outputs from the left eye (labels L) and right eye (R): squeezed side by side or top/bottom, or anaglyph planes
     (gbrp planes are G, B, R: red from the left eye, green and blue from the right), as the viewer's 3D views show them. */
  stereoCombine(mode, L, R, W, H, out) {
    const w2 = Math.round(W / 4) * 2, h2 = Math.round(H / 4) * 2;
    if (mode === 'sbs') return [`[${L}]scale=${w2}:${H}:flags=bilinear[${out}a]`, `[${R}]scale=${W - w2}:${H}:flags=bilinear[${out}b]`, `[${out}a][${out}b]hstack[${out}]`];
    if (mode === 'tb') return [`[${L}]scale=${W}:${h2}:flags=bilinear[${out}a]`, `[${R}]scale=${W}:${H - h2}:flags=bilinear[${out}b]`, `[${out}a][${out}b]vstack[${out}]`];
    const grey = 'colorchannelmixer=rr=0.2126:rg=0.7152:rb=0.0722:gr=0.2126:gg=0.7152:gb=0.0722:br=0.2126:bg=0.7152:bb=0.0722';
    return [`[${L}]${mode === 'anaglyphMono' ? grey : 'null'}[${out}a]`, `[${R}]${mode === 'anaglyphMono' ? grey : 'null'}[${out}b]`, `[${out}a][${out}b]mergeplanes=map0s=1:map0p=0:map1s=1:map1p=1:map2s=0:map2p=2:format=gbrp[${out}]`];
  },
  /* One render of a timeline as its stereo setting asks (mono timelines render once). run(args, duration, label, pct). */
  async renderStereo(s, tl, out, tmp, run) {
    const mode = App.hasStereo(tl) ? (s.stereo || 'left') : null;
    const one = (st, t, o, label, pct) => Exporter.renderOne(st, t, o, tmp, (args, duration, part, p) => run(args, duration, [label, part].filter(Boolean).join(', ') || null, q => pct(p(q))));
    if (!mode) return one(s, tl, out, null, p => p);
    if (mode === 'left' || mode === 'right') return one(s, App.eyeTimeline(tl, mode === 'left' ? 'L' : 'R'), out, null, p => p);
    if (mode === 'separate') { const dot = out.lastIndexOf('.'), name = e => dot > out.lastIndexOf('\\') ? `${out.slice(0, dot)}_${e}${out.slice(dot)}` : `${out}_${e}`;
      await one(s, App.eyeTimeline(tl, 'L'), name('L'), 'left eye', p => p / 2); return one(s, App.eyeTimeline(tl, 'R'), name('R'), 'right eye', p => 50 + p / 2); }
    const rOut = `${tmp}\\eye_R.mkv`; await one({ ...s, intermediate: true, audio: false }, App.eyeTimeline(tl, 'R'), rOut, 'right eye', p => p / 2);
    return one({ ...s, stereoR: rOut, stereoMode: mode }, App.eyeTimeline(tl, 'L'), out, 'both eyes', p => 50 + p / 2);
  },
  /* Long renders go in pieces of about PIECE_S seconds. One ffmpeg job carries every layer of the timeline through every frame, and
     the job holds every clip's decoder open at once; a piece holds only the clips it shows (a 2-minute promo: 94 min as one job,
     16 min in pieces). The pieces are joined by copying, and the sound is rendered once over the whole range at the join, so it has
     no clicks or shifts at the cuts. Returns the cut frames [first, ..., end], or null for one job. */
  PIECE_S: 15,
  pieces(s, tl) {
    const fps = tl.fps, P = Math.round(Exporter.PIECE_S * fps), [rs, re] = Exporter.range(s, tl);
    // one job: short renders; image sequences and pre-renders; stereo 3D combined from two eyes; HDR10+ (its metadata counts every frame
    // of the one stream); MXF (stream copy into it is unreliable)
    if (re - rs < 2 * P || !s.video || s.intermediate || (CODECS[s.vcodec] || {}).seq || s.stereoR || s.hdr10 || !['mp4', 'mov', 'mkv', 'webm'].includes(s.container)) return null;
    // a cut may not fall where a clip needs the frames either side of it (noise reduction, motion blur, in-between frames for a speed
    // or frame rate change), inside a fade or a transition (they ramp over the render's own frames), or anywhere with such a timeline grade
    const temporal = cs => !!(cs && cs.grade) && Grade.allNodes(cs.grade).some(n => n.enabled && (Grade.nodeHasNR(n) || Grade.nodeHasMB(n)));
    if (temporal(App.timelineSpec(tl))) return null;
    const items = App.renderPlan(tl, 'video').filter(it => it.track.enabled !== false && it.e > rs && it.s < re);
    const across = (tr, f) => tr && tr.t0 < f && f < tr.t0 + tr.dur;
    const safe = f => items.every(it => { const c = it.clip; if (!(it.s < f && f < it.e)) return true;
      if (f < it.s + it.fadeIn || f > it.e - it.fadeOut || across(it.transIn, f) || across(it.transOut, f)) return false;
      if ((c.type === 'media' || c.type === 'compound') && (App.media(c.mediaId) || {}).kind !== 'image' && App.needsRate(c, fps)) return false; // a still repeats one picture
      return !temporal(App.colorSpec(c, clamp(f - c.start, 0, c.dur - 1))); });
    // cut on the edits when one is near the target (most of the time nothing but titles and overlays carries across those), else on a safe frame
    const edits = [...new Set(items.flatMap(it => [it.s, it.e]))].sort((a, b) => a - b), cuts = [rs];
    for (let a = rs; re - a > 1.5 * P;) {
      const t = a + P, lo = a + Math.round(P / 2), hi = Math.min(a + 2 * P, re - Math.round(P / 2)), near = (x, y) => Math.abs(x - t) - Math.abs(y - t);
      let f = edits.filter(e => e >= lo && e <= hi && safe(e)).sort(near)[0];
      for (let d = 0; f == null && (t - d >= lo || t + d <= hi); d++) f = [t - d, t + d].find(x => x >= lo && x <= hi && safe(x));
      if (f == null) break; cuts.push(f); a = f;
    }
    cuts.push(re);
    // pieces pay off by leaving clips out; when every piece would still hold every clip (one long clip, say), one job is as fast
    const n = cuts.length - 1; if (n < 2 || cuts.slice(0, -1).every((a, k) => items.every(it => it.s < cuts[k + 1] && it.e > a))) return null;
    return cuts;
  },
  /* One render of a timeline: one ffmpeg job, or the pieces (Exporter.pieces) and then a job that joins them with the sound.
     run(args, duration, part, pct): part names the piece for the queue, pct maps the job's percent onto the render's. */
  async renderOne(s, tl, out, tmp, run) {
    const cuts = Exporter.pieces(s, tl);
    if (!cuts) { const { args, duration } = await Exporter.build(s, tl, out, tmp, () => {}); return run(args, duration, null, p => p); }
    const n = cuts.length - 1, total = cuts[n] - cuts[0], files = [], JOIN = 3; // the join's share of the bar, in percent
    for (let k = 0; k < n; k++) {
      const a = cuts[k], b = cuts[k + 1], dir = `${tmp}\\piece_${k}`, file = `${tmp}\\piece_${k}.${s.container}`; files.push(file);
      // each piece in its own folder (titles, colour tables, masks); burned-in subtitles stay in the pieces, the SRT and the sound come at the join
      const { args, duration } = await Exporter.build({ ...s, span: [a, b], audio: false, subs: s.subs === 'burn' || s.subs === 'both' ? 'burn' : 'none' }, tl, file, dir, () => {});
      await run(args, duration, `part ${k + 1} of ${n}`, p => ((a - cuts[0]) + p / 100 * (b - a)) / total * (100 - JOIN));
      await host.removeDir(dir);
    }
    const list = `${tmp}\\pieces.txt`; await host.writeText(list, files.map(f => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'\n`).join(''));
    const { args, duration } = await Exporter.build({ ...s, videoFrom: list }, tl, out, tmp, () => {});
    await run(args, duration, s.audio ? 'sound and join' : 'join', p => 100 - JOIN + p / 100 * JOIN); // the pieces go with the render's temp folder
  },
  async pngWrite(canvas, path) { const blob = await new Promise(r => canvas.toBlob(r, 'image/png')); await host.writeBinary(path, new Uint8Array(await blob.arrayBuffer())); },

  /* Build ffmpeg arguments for one job. Uses the same render plan as the viewer. */
  /* A keyed grade as an ffmpeg graph, stage for stage like the viewer: tables are lut3d, a keyed node is
     maskedmerge(input, lut3d(input), key) where key = qualifier table (lut3d to grey) x window images (drawn by the viewer's shader).
     Returns the output label. Every label read more than once gets a split. */
  async gradeGraph(x, cs, inL) {
    const { graph, addInput, tmp, fps, seg, it, s0, e0, gW, gH, tag, csAt } = x, D = v => Number(v).toFixed(6);
    const lines = [], uses = new Map(); let n = 0;
    const lab = () => `${tag}_${n++}`, use = L => { const k = uses.get(L) || 0; uses.set(L, k + 1); return `${L}u${k}`; };
    const file = async (text, ext) => { const p = `${tmp}\\${lab()}.${ext}`; await host.writeText(p, text); return App.ffPath(p); };
    const varies = (pt, f) => !!(pt && pt.at && pt.at.some(q => q && f(q) !== f(pt.at[0])));
    const lut = async (spec, inL2, pt) => { await Grade.ensureLuts(spec.grade);
      if (varies(pt, q => Grade.key(q.lut))) return Exporter.haldSeq(lines, addInput, tmp, fps, `[${use(inL2)}]format=gbrp`, s0, e0, f => { const q = pt.at[f - s0], sp = (q && q.lut) || spec; return [Grade.key(sp), () => Grade.bake(sp)]; }, lab()); // keyframed
      const o = lab(); lines.push(`[${use(inL2)}]lut3d=file='${await file(Grade.toCube(spec, undefined, Grade.RB), 'cube')}'[${o}]`); return o; };
    const srcF = f => it.clip.type === 'media' ? App.srcFrame(it, f) : f - it.clip.start;
    const winInput = async (node, pt) => {
      const animW = varies(pt, q => JSON.stringify(q.node && q.node.windows)), nodeAt = f => animW && pt.at[f - s0] ? pt.at[f - s0].node : node;
      if (Grade.nodeHasAI(node)) await AI.matteLoad(node.ai); // the AI matte changes every frame
      if (!animW && !(node.track && node.track.d && node.track.d.length) && !Grade.nodeHasAI(node)) { const p = `${tmp}\\${lab()}.png`; await Exporter.pngWrite(Engine.maskImage(node, srcF(s0), gW, gH), p); return addInput('-loop', '1', '-framerate', String(fps), '-t', D(seg), '-i', p); }
      const dir = `${tmp}\\${lab()}`; // tracked: one mask per frame
      for (let f = s0; f < e0; f++) await Exporter.pngWrite(Engine.maskImage(nodeAt(f), srcF(f), gW, gH), `${dir}\\m_${String(f - s0).padStart(5, '0')}.png`);
      return addInput('-framerate', String(fps), '-start_number', '0', '-i', `${dir}\\m_%05d.png`);
    };
    const keyOf = async (node, inL2, pt) => {
      const q = node.qual && node.qual.on ? node.qual : null; let qk = null, wk = null;
      if (q && varies(pt, p => JSON.stringify(p.node && p.node.qual))) qk = await Exporter.haldSeq(lines, addInput, tmp, fps, `[${use(inL2)}]format=gbrp`, s0, e0, f => { const p = pt.at[f - s0], qq = p && p.node && p.node.qual && p.node.qual.on ? p.node.qual : null; return ['k' + JSON.stringify(qq), () => qq ? Grade.bakeKey(qq) : new Float32Array(Grade.SIZE ** 3 * 4).fill(1)]; }, lab()); // keyframed qualifier
      else if (q) { qk = lab(); lines.push(`[${use(inL2)}]lut3d=file='${await file(Grade.keyCube(q, Grade.RB), 'cube')}'[${qk}]`); }
      if (q) { const sg = Grade.keySigma(q, gH); if (sg > 0.3) { const b = lab(); lines.push(`[${qk}]${FX.blurF(sg)}[${b}]`); qk = b; } } // matte blur
      if ((node.windows || []).some(w => w.on) || Grade.nodeHasAI(node)) { wk = lab(); lines.push(`[${await winInput(node, pt)}:v]scale=${gW}:${gH}:flags=bilinear,format=gbrp,setpts=PTS-STARTPTS[${wk}]`); }
      let k = qk || wk; if (qk && wk) { k = lab(); lines.push(`[${qk}][${wk}]blend=all_mode=multiply[${k}]`); }
      if (node.keyInv) { const ki = lab(); lines.push(`[${k}]negate[${ki}]`); k = ki; } // outside node
      return k;
    };
    // blur palette: blur, or blur combined back (sharpen, mist), with the viewer's formulas
    const spatialE = (g, kind, s, amount) => { const o = lab(); if (kind === 'blur') { lines.push(`[${g}]${FX.blurF(s)}[${o}]`); return o; } const a = lab(), b = lab(), bl = lab();
      lines.push(`[${g}]split=2[${a}][${b}]`, `[${b}]${FX.blurF(s)}[${bl}]`, ...FX.combine(kind === 'sharpen' ? 'sharpen' : 'mist', a, bl, amount, o)); return o; };
    // noise reduction on the node's input: 8-bit Y'CbCr, atadenoise (temporal), nlmeans per plane (spatial), back to RGB, blend
    const SWS = 'flags=bilinear+full_chroma_int+full_chroma_inp+accurate_rnd';
    const nrE = (inL2, nr) => {
      const P = Grade.nrParams(nr), y = lab();
      const ata = P.k ? `,atadenoise=s=${2 * P.k + 1}:0a=${D(P.fa[0])}:0b=${D(P.fb[0])}:1a=${D(P.fa[1])}:1b=${D(P.fb[1])}:2a=${D(P.fa[1])}:2b=${D(P.fb[1])}` : '';
      lines.push(`[${use(inL2)}]scale=out_color_matrix=bt709:out_range=full:${SWS},format=yuv444p${ata}[${y}]`); let cur = y;
      if (P.spatial) { const [Yp, Up, Vp, Y2, U2, V2, mg] = Array.from({ length: 7 }, lab), nl = s => s > 0 ? `nlmeans=s=${D(s)}:p=${P.p}:r=${P.r}` : 'null';
        lines.push(`[${cur}]extractplanes=y+u+v[${Yp}][${Up}][${Vp}]`, `[${Yp}]${nl(P.sY)}[${Y2}]`, `[${Up}]${nl(P.sC)}[${U2}]`, `[${Vp}]${nl(P.sC)}[${V2}]`,
          `[${Y2}][${U2}][${V2}]mergeplanes=map0s=0:map0p=0:map1s=1:map1p=0:map2s=2:map2p=0:format=yuv444p[${mg}]`); cur = mg; }
      const o = lab(); lines.push(`[${cur}]scale=in_color_matrix=bt709:in_range=full:${SWS},format=gbrp[${o}]`);
      if (!P.blend) return o; const b = lab(); lines.push(`[${o}][${use(inL2)}]blend=all_mode=normal:all_opacity=${D(1 - P.blend)}[${b}]`); return b;
    };
    const mbE = (inL2, mb) => { const o = lab(); lines.push(`[${use(inL2)}]${Grade.mbFilter(mb, fps, (e0 - s0) / fps)}[${o}]`); return o; }; // motion blur on the node's input
    const keyed = async (pt, inL0, baseL) => { const inL1 = Grade.nodeHasNR(pt.node) && pt.node.nr ? nrE(inL0, pt.node.nr) : inL0, inL2 = Grade.nodeHasMB(pt.node) ? mbE(inL1, pt.node.mblur) : inL1; let g = await lut(pt.lut, inL2, pt); const sp = Grade.nodeHasSpatial(pt.node) && pt.node.blur;
      if (sp) g = spatialE(g, sp.mode || 'blur', Math.max(0.3, FX.sigma(sp.radius, gH)), sp.amount ?? 1);
      if (!Grade.nodeHasMask(pt.node)) return g;
      const k = await keyOf(pt.node, inL2, pt), o = lab(); lines.push(`[${use(baseL || inL0)}][${g}][${k}]maskedmerge[${o}]`); return o; }; // outside the key: the node's input before its NR / motion blur
    const part = (pt, inL2) => pt.group ? group(pt, inL2) : pt.node ? keyed(pt, inL2) : lut(pt.lut, inL2, pt);
    const group = async (g, inL2) => {
      if (g.group === 'parallel') {
        const outs = []; for (const pt of g.parts) outs.push(await part(pt, inL2));
        if (outs.length < 2) return outs[0] || inL2; const o = lab(); lines.push(`${outs.map(L => `[${use(L)}]`).join('')}mix=inputs=${outs.length}[${o}]`); return o;
      }
      let top = 0; g.parts.forEach((pt, i) => { if (!pt.node) top = i; }); // layer mixer: the top unkeyed input covers what is under it
      let acc = g.parts.length ? await part(g.parts[top], inL2) : inL2;
      for (const pt of g.parts.slice(top + 1)) acc = await keyed(pt, inL2, acc);
      return acc;
    };
    // keyframed: each part carries its counterpart at every frame (the stage layout is the first frame's)
    const stl = Grade.stages(cs);
    if (csAt) { const per = Array.from({ length: e0 - s0 }, (_, i) => Grade.stages(csAt(s0 + i))), ann = (parts, at) => parts.forEach((p, i) => { p.at = at.map(q => q && q[i]); if (p.group) ann(p.parts, p.at.map(q => q && q.parts)); }); ann(stl, per); }
    let cur = inL; for (const st of stl) cur = await part(st, cur);
    for (const [L, k] of uses) lines.push(`[${L}]split=${k}${Array.from({ length: k }, (_, i) => `[${L}u${i}]`).join('')}`);
    graph.push(...lines); return cur;
  },
  /* Keyframes [frame, value, easing] as an ffmpeg expression of tv, a frame number (whole for pictures, so a hold key switches on its own
     frame: a time in seconds rounded to 6 places fell on either side of it); baseFrame is the timeline frame where tv is 0. */
  keyExpr(keys, c, fps, tv, baseFrame) {
    const D = x => Number(x).toFixed(6), ks = keys.map(([f, val, ez]) => [c.start + f - baseFrame, val, ez]); let e = String(ks[ks.length - 1][1]);
    for (let i = ks.length - 2; i >= 0; i--) { const [t1, a1, ez] = ks[i], [t2, a2] = ks[i + 1], u = `((${tv}-${D(t1)})/${D(Math.max(1e-6, t2 - t1))})`;
      const bz = ez && ez.b ? App.bezierPts(ez.b) : null, piece = j => `${D(bz[j])}+(${D(bz[j + 1] - bz[j])})*(${u}*24-${j})`; // a bezier: the same 24-point path as App.ease
      const E = bz ? (() => { let x = piece(23); for (let j = 22; j >= 0; j--) x = `if(lt(${u},${D((j + 1) / 24)}),${piece(j)},${x})`; return x; })()
        : ez === 'hold' ? '0' : ez === 'in' ? `${u}*${u}` : ez === 'out' ? `(1-(1-${u})*(1-${u}))` : ez === 'inout' ? `${u}*${u}*(3-2*${u})` : u; // the viewer's easing (App.ease)
      e = `if(lt(${tv},${D(t2)}),${a1}+(${a2 - a1})*${E},${e})`; }
    return `if(lt(${tv},${D(ks[0][0])}),${ks[0][1]},${e})`;
  },
  // composite modes as blend expressions (A = this clip, B = what is under it, 0..255), the same formulas as the viewer's shader
  BLEND: { add: 'min(A+B,255)', subtract: 'max(B-A,0)', multiply: 'A*B/255', screen: '255-(255-A)*(255-B)/255', overlay: 'if(lt(B,127.5),2*A*B/255,255-2*(255-A)*(255-B)/255)',
    hardlight: 'if(lt(A,127.5),2*A*B/255,255-2*(255-A)*(255-B)/255)', softlight: '(255-2*A)*B*B/65025+2*A*B/255', lighten: 'max(A,B)', darken: 'min(A,B)', difference: 'abs(A-B)',
    exclusion: 'A+B-2*A*B/255', dodge: 'if(gte(A,254.97),255,min(255,B*255/max(255-A,0.001)))', burn: 'if(lte(A,0.0255),0,255-min(255,(255-B)*255/max(A,0.001)))' },
  // ffmpeg's own blend mode for each of those formulas, about 8x faster per frame and the same picture (identical, or within rounding:
  // 72 dB or better). ffmpeg's overlay and hardlight are each other's here, and subtract takes its inputs the other way round.
  // Soft light has no match, so it keeps its formula.
  BLEND_NATIVE: { add: 'addition', subtract: 'subtract', multiply: 'multiply', screen: 'screen', overlay: 'hardlight', hardlight: 'overlay', lighten: 'lighten',
    darken: 'darken', difference: 'difference', exclusion: 'exclusion', dodge: 'dodge', burn: 'burn' },
  /* The frames a render covers, [first, end): a span given by the exporter itself (compound pre-renders, pieces), the in/out range, or all. */
  range(s, tl) { const end = App.tlEnd(tl); return s.span ? [s.span[0], s.span[1]] : s.range === 'inout' && tl.inF != null ? [tl.inF, tl.outF != null ? Math.min(tl.outF, end) : end] : [0, s.range === 'inout' && tl.outF != null ? Math.min(tl.outF, end) : end]; },
  async writeSrt(s, tl, out, rs, re) { // the subtitles beside the render as an .srt, timed from the render's first frame
    const subs = App.timelineSubs(tl).filter(sc => sc.start < re && sc.start + sc.dur > rs); if (!subs.length || (s.subs !== 'srt' && s.subs !== 'both')) return;
    await host.writeText(out.replace(/\.[^.\\/]+$/, '') + '.srt', App.toSRT(subs.map(sc => ({ ...sc, start: Math.max(sc.start, rs), dur: Math.min(sc.start + sc.dur, re) - Math.max(sc.start, rs) })), tl.fps, rs));
  },
  outSize(s) { let [W, H] = s.res === 'timeline' ? [App.project.width, App.project.height] : s.res.split('x').map(Number); return [W - W % 2, H - H % 2]; },
  /* Every compound clip's timeline is rendered first (innermost first) to a lossless RGBA + PCM file at the output size;
     the timelines that use it then read that file like any other media. */
  async nested(s, tl, tmp, run, done = {}, depth = 0) {
    for (const c of tl.clips) {
      if (c.type !== 'compound' || done[c.tlId] || depth > 3) continue;
      const inner = App.project.timelines.find(t => t.id === c.tlId); if (!inner || !App.tlEnd(inner)) continue;
      await Exporter.nested(s, inner, tmp, run, done, depth + 1);
      const [W, H] = Exporter.outSize(s), path = `${tmp}\\cmp_${inner.id}.mkv`;
      // only the stretch any compound clip uses (plus room for transition handles), so a short use of a long timeline stays small on disk
      const uses = App.project.timelines.flatMap(t => t.clips).filter(x => x.type === 'compound' && x.tlId === inner.id);
      const pad = Math.max(inner.fps * 2, ...App.project.timelines.flatMap(t => (t.transitions || []).map(tr => tr.dur)));
      const span = [Math.max(0, Math.min(...uses.map(x => x.in || 0)) - pad), Math.min(App.tlEnd(inner), Math.max(...uses.map(x => (x.in || 0) + x.dur)) + pad)];
      const ns = { ...s, range: 'all', span, video: true, audio: true, burnTC: false, burnName: false, burnText: '', subs: 'none', intermediate: true, nested: done };
      const { args, duration } = await Exporter.build(ns, inner, path, tmp, () => {});
      await run(args, duration, inner.name);
      done[inner.id] = { kind: 'compound', path, audioPath: path.replace(/\.mkv$/, '.wav'), spanStart: span[0] / inner.fps, width: W, height: H, hasVideo: true, hasAudio: true, duration };
    }
    return done;
  },
  async build(s, tl, out, tmp, onStage) {
    const proj = App.project, fps = tl.fps;
    const [W, H] = Exporter.outSize(s);
    const srcOf = c => c.type === 'media' ? App.media(c.mediaId) : c.type === 'compound' ? (s.nested || {})[c.tlId] : null; // a compound clip reads its pre-rendered timeline
    const kx = W / proj.width, ky = H / proj.height;
    const [rs, re] = Exporter.range(s, tl);
    if (re <= rs) throw new Error('Nothing to render. The timeline (or the in/out range) is empty.');
    const dur = (re - rs) / fps, D = x => Number(x).toFixed(6);
    const inputs = [], graph = []; let ni = 0;
    const addInput = (...a) => { inputs.push(...a); return ni++; }; // inputs open only the stream they feed (-an / -vn): a file opened for both picture and sound otherwise stalls the graph
    let vout = null;
    const cdc = CODECS[s.vcodec] || {}, alphaOut = !s.intermediate && s.alpha && cdc.alpha, seq = !s.intermediate && s.video && cdc.seq;
    if (s.video && !s.videoFrom) {
      graph.push(s.intermediate || alphaOut ? `color=c=black@0:s=${W}x${H}:r=${fps}:d=${D(dur)},format=gbrap[base]` : `color=c=black:s=${W}x${H}:r=${fps}:d=${D(dur)},format=gbrp[base]`); // composite in RGB (with alpha inside compound clips); convert to YUV once at the end
      let prev = 'base', vi = 0;
      const plan = App.renderPlan(tl, 'video').filter(it => it.track.enabled !== false).sort((a, b) => a.z - b.z || a.s - b.s);
      for (const it of plan) {
        const s0 = Math.max(it.s, rs), e0 = Math.min(it.e, re); if (e0 <= s0) continue;
        const c = it.clip, v = App.clipVideoAt(c, s0 - c.start), seg = (e0 - s0) / fps, spd = App.clipSpeed(c);
        // where the clip sits in the render as output frame numbers (k0 its first, k1 its last): placing it and switching it on compare whole
        // frames, since a time in seconds rounded to 6 places falls on either side of a frame (a black first or last frame at the cut)
        const k0 = s0 - rs, k1 = e0 - rs - 1, during = `enable='between(n,${k0},${k1})'`;
        // keyframes become piecewise-linear ffmpeg expressions of the frame number, from the filter's time tv (t or T: whole frames of 1/fps
        // here); baseFrame is the timeline frame where that time is 0. Not the filters' n: overlay and scale count from 1, geq and rotate from 0
        const keyExpr = (k, tv, baseFrame) => Exporter.keyExpr(c.vkeys[k], c, fps, `round(${tv}*${fps})`, baseFrame);
        if (c.type === 'adjust') {
          const at = F => App.colorSpec(c, clamp(F - c.start, 0, c.dur - 1)), anim = !!(c.grade && Grade.changesIn(c.grade, 0, c.dur)), cs = at(s0), fxl = FX.active(c, true); if (Grade.specNeutral(cs) && !fxl.length && !anim) continue;
          graph.push(`[${prev}]format=gbrp,split=2[aja${vi}][ajb${vi}]`); let g;
          if (Grade.hasMasks(cs.grade)) g = await Exporter.gradeGraph({ graph, addInput, tmp, fps, seg: dur, it: { clip: { type: 'timeline', start: c.start } }, s0: rs, e0: re, gW: W, gH: H, tag: `aj${vi}`, csAt: anim ? at : null }, cs, `ajb${vi}`);
          else if (anim) { await Grade.ensureLuts(cs.grade); g = await Exporter.haldSeq(graph, addInput, tmp, fps, `[ajb${vi}]null`, rs, re, f => { const sp = at(f); return [Grade.key(sp), () => Grade.bake(sp)]; }, `ajh${vi}`); }
          else { await Grade.ensureLuts(cs.grade); const cube = `${tmp}\\aj_${c.id}.cube`; await host.writeText(cube, Grade.toCube(cs, undefined, Grade.RB)); graph.push(`[ajb${vi}]lut3d=file='${App.ffPath(cube)}'[ajg${vi}]`); g = `ajg${vi}`; }
          if (fxl.length) g = FX.graph(graph, g, fxl, W, H, `ajx${vi}`, (rs - c.start) / fps, { fps, frames: re - rs });
          const fx = ['format=rgba']; if (v.opacity < 100) fx.push(`colorchannelmixer=aa=${(v.opacity / 100).toFixed(4)}`);
          if (it.fadeIn > 0) fx.push(`fade=t=in:st=${D((it.s - rs) / fps)}:d=${D(it.fadeIn / fps)}:alpha=1`); if (it.fadeOut > 0) fx.push(`fade=t=out:st=${D((it.e - it.fadeOut - rs) / fps)}:d=${D(it.fadeOut / fps)}:alpha=1`);
          graph.push(`[${g}]${fx.join(',')}[ajf${vi}]`, `[aja${vi}][ajf${vi}]overlay=format=rgb:${during}[b${vi}]`);
          prev = `b${vi}`; vi++; continue;
        }
        let label, srcW, srcH, full = false, still = false;
        if (c.type === 'media' || c.type === 'compound') {
          const m = srcOf(c); if (!m || !m.hasVideo) continue;
          // in-between frames (frame blend, optical flow) need a source frame past the window's end: read two more, trim back after
          const xt = App.rateFilter(c, fps).startsWith('minterpolate') ? 2 / fps : 0;
          // one input per clip: a still loops for the whole window, never seeked or retimed (the same picture at every frame, as the viewer draws it)
          still = m.kind === 'image';
          if (still) label = `[${addInput('-loop', '1', '-framerate', String(fps), '-t', D(seg), '-i', m.raw ? m.proxy : m.path)}:v]`; // camera RAW renders from its decoded picture
          else if (spd.freeze) label = `[${addInput('-an', '-ss', D(it.srcIn / fps - (m.spanStart || 0)), '-t', D(2 / fps), '-i', m.path)}:v]`;
          else if (spd.reverse) { const o0 = s0 - c.start, o1 = e0 - c.start; label = `[${addInput('-an', '-ss', D(Math.max(0, ((c.in || 0) + (c.dur - o1) * spd.sp) / fps - xt)), '-t', D(seg * spd.sp + xt), '-i', m.path)}:v]`; }
          else if (spd.retime) label = `[${addInput('-an', '-ss', D(App.srcFrame(it, s0) / fps), '-t', D((App.srcFrame(it, e0) - App.srcFrame(it, s0)) / fps + xt), '-i', m.path)}:v]`;
          else label = `[${addInput('-an', '-ss', D(App.srcFrame(it, s0) / fps - (m.spanStart || 0)), '-t', D(seg * spd.sp + xt), '-i', m.path)}:v]`;
          srcW = m.width; srcH = m.height; if (Math.abs(m.rotation || 0) % 180 === 90) [srcW, srcH] = [srcH, srcW];
        } else if (c.type === 'graphics') {
          onStage && onStage(`Rendering graphics for ${App.clipName(c)}`);
          if (Graphics.isAnimated(c.compId)) {
            const dir = `${tmp}\\${c.id}`; for (let f = s0; f < e0; f++) { const cv = Graphics.render(c.compId, f - c.start, W, H, { fresh: true, prefix: 'x' }); await Exporter.pngWrite(cv, `${dir}\\f_${String(f - s0).padStart(5, '0')}.png`); }
            label = `[${addInput('-framerate', String(fps), '-start_number', '0', '-i', `${dir}\\f_%05d.png`)}:v]`;
          } else {
            const png = `${tmp}\\${c.id}.png`; await Exporter.pngWrite(Graphics.render(c.compId, s0 - c.start, W, H, { fresh: true, prefix: 'x' }), png);
            label = `[${addInput('-loop', '1', '-framerate', String(fps), '-t', D(seg), '-i', png)}:v]`;
          }
          full = true;
        } else if (c.type === 'gen') {
          const png = `${tmp}\\gen_${c.id}.png`; await Exporter.pngWrite(App.genCanvas(c, W, H), png); label = `[${addInput('-loop', '1', '-framerate', String(fps), '-t', D(seg), '-i', png)}:v]`; full = true;
        } else if (c.type === 'solid') {
          graph.push(`color=c=0x${(c.color || '#000000').slice(1)}:s=${W}x${H}:r=${fps}:d=${D(seg)}[sol${vi}]`); label = `[sol${vi}]`; full = true;
        } else continue;
        // timing: speed (setpts), reverse, freeze (hold first frame), then resample to the timeline rate; a still's input is already the window at the timeline rate
        const ch = still ? ['setpts=PTS-STARTPTS'] : spd.freeze ? ['trim=end_frame=1', `loop=loop=${Math.ceil(seg * fps) + 1}:size=1:start=0`, `setpts=N/(${fps}*TB)`, `fps=${fps}`, `trim=duration=${D(seg)}`]
          : spd.retime ? ['setpts=PTS-STARTPTS', `setpts='(${Exporter.retimeExpr(c, App.srcFrame(it, s0) - (c.in || 0), fps)})/TB'`, App.rateFilter(c, fps), `trim=duration=${D(seg)}`, 'setpts=PTS-STARTPTS']
          : [...(spd.reverse ? ['reverse'] : []), spd.sp !== 1 ? `setpts=(PTS-STARTPTS)/${spd.sp}` : 'setpts=PTS-STARTPTS', App.rateFilter(c, fps), `trim=duration=${D(seg)}`, 'setpts=PTS-STARTPTS']; // the retime process makes in-between frames
        // untagged video is read as Rec.709 (as the viewer does), so YUV->RGB uses the same matrix everywhere
        { const m = srcOf(c); if (m && m.kind === 'video' && !m.colorSpace) ch.unshift('setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709', 'scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt709:out_range=tv'); } /* the tag alone is lost before the RGB step; a scale that states it is not */
        // a grade with windows or qualifiers runs at source size before sizing (windows sit on the picture, as in the viewer); plain grades stay one LUT after sizing
        const anim = !!(c.grade && Grade.changesIn(c.grade, s0 - c.start, e0 - c.start)), csAt = F => App.colorSpec(c, F - c.start);
        const cs = App.colorSpec(c, s0 - c.start), keyedGrade = Grade.hasMasks(cs.grade);
        if (keyedGrade) {
          graph.push(`${label}${[...ch, 'format=gbrp'].join(',')}[gi${vi}]`); ch.length = 0;
          label = `[${await Exporter.gradeGraph({ graph, addInput, tmp, fps, seg, it, s0, e0, gW: full ? W : srcW, gH: full ? H : srcH, tag: `k${vi}`, csAt: anim ? csAt : null }, cs, `gi${vi}`)}]`;
        }
        const fxl = FX.active(c).concat(it.flashIn || it.flashOut ? [{ type: 'flash', on: true, p: { in: !!it.flashIn, out: !!it.flashOut, dur: c.dur / fps, fps } }] : []); let graded = keyedGrade;
        if (anim && !keyedGrade) { await Grade.ensureLuts(cs.grade); label = `[${await Exporter.haldSeq(graph, addInput, tmp, fps, `${label}${[...ch, 'format=gbrp'].join(',')}`, s0, e0, f => { const sp = csAt(f); return [Grade.key(sp), () => Grade.bake(sp)]; }, `hk${vi}`)}]`; ch.length = 0; graded = true; } // keyframed grade: a table per frame
        if (fxl.length) { // the clip's effects run on the graded picture at source size, before sizing (as in the viewer)
          if (!graded && !Grade.specNeutral(cs)) { await Grade.ensureLuts(cs.grade); const cube = `${tmp}\\g_${c.id}.cube`; await host.writeText(cube, Grade.toCube(cs, undefined, Grade.RB)); ch.push(`lut3d=file='${App.ffPath(cube)}'`); }
          graded = true; graph.push(`${label}${[...ch, 'format=gbrp'].join(',')}[fxi${vi}]`); ch.length = 0; label = `[${FX.graph(graph, `fxi${vi}`, fxl, full ? W : srcW, full ? H : srcH, `fx${vi}`, (s0 - c.start) / fps, { fps, frames: e0 - s0 })}]`;
        }
        if (c.type === 'media') ch.push(...Stab.filters(c, it, s0, e0, srcW, srcH)); // stabilization, on the graded picture at source size (as the viewer samples it)
        const bw = full ? W : srcW * Math.min(W / srcW, H / srcH), bh = full ? H : srcH * Math.min(W / srcW, H / srcH);
        const zKeyed = App.isKeyed(c, 'zoom');
        // video becomes RGB before sizing: chroma then interpolates bilinearly (the graph's default, as the viewer decodes), not with the resize's bicubic, which rings at colour edges
        { const sm = c.type === 'media' ? App.media(c.mediaId) : null; if (sm && sm.kind === 'video' && !graded) ch.push('format=gbrap'); }
        let cw = W, chh = H; // the picture's frame size from here on (crop feather masks are made at it)
        if (zKeyed) { const z = keyExpr('zoom', 't', s0); let zmax = Math.max(...c.vkeys.zoom.map(k => k[1])); for (let f = 0; f < c.dur; f++) zmax = Math.max(zmax, App.keyValue(c.vkeys.zoom, f)); // a bezier can overshoot its keys
          // the size changes every frame, so pad to one canvas at once: later filters (hflip, lut3d, geq) keep the size of their first frame
          ch.push(`scale=w='max(2,trunc(${D(bw)}*(${z})/2)*2)':h='max(2,trunc(${D(bh)}*(${z})/2)*2)':eval=frame:flags=bicubic+full_chroma_int+full_chroma_inp+accurate_rnd`, 'format=rgba', `pad=${Math.ceil(bw * zmax / 2) * 2 + 2}:${Math.ceil(bh * zmax / 2) * 2 + 2}:(ow-iw)/2:(oh-ih)/2:color=black@0:eval=frame`); cw = Math.ceil(bw * zmax / 2) * 2 + 2; chh = Math.ceil(bh * zmax / 2) * 2 + 2; }
        else if (!full || v.zoom !== 1) { cw = Math.max(2, Math.round(bw * v.zoom / 2) * 2); chh = Math.max(2, Math.round(bh * v.zoom / 2) * 2); ch.push(`scale=${cw}:${chh}:flags=bicubic+full_chroma_int+full_chroma_inp+accurate_rnd`); }
        if (v.flipH) ch.push('hflip');
        if (!graded && !Grade.specNeutral(cs)) { // input transform + grade + output transform, as one LUT
          await Grade.ensureLuts(cs.grade); const cube = `${tmp}\\g_${c.id}.cube`; await host.writeText(cube, Grade.toCube(cs, undefined, Grade.RB)); ch.push(`lut3d=file='${App.ffPath(cube)}'`); }
        ch.push('format=rgba');
        const cr = v.crop || [0, 0, 0, 0];
        const cropKeyed = [0, 1, 2, 3].some(i => App.isKeyed(c, 'crop' + i)), side = i => App.isKeyed(c, 'crop' + i) ? `(${keyExpr('crop' + i, 'T', s0)})` : D(cr[i]); // a keyed side follows its keys over time
        if (cr.some(x => x > 0) || cropKeyed) { // crop as alpha, edges shaped like the viewer's (smoothstep over the softness)
          const [l, r] = v.flipH ? [side(1), side(0)] : [side(0), side(1)], sf = v.cropSoft || 0, e = d => sf > 0 ? `(st(0,clip((${d})/${D(sf)}+0.5,0,1))*ld(0)*(3-2*ld(0)))` : `gte(${d},0)`;
          // with keyed zoom the picture sits centred in the padded canvas: its size this frame goes in ld(1), ld(2) (the scale's own formula)
          const zk = zKeyed ? keyExpr('zoom', 'T', s0) : '', a0 = zKeyed ? `(st(1,max(2,trunc(${D(bw)}*(${zk})/2)*2))*0+st(2,max(2,trunc(${D(bh)}*(${zk})/2)*2))*0+alpha(X,Y))` : 'alpha(X,Y)';
          const xr = zKeyed ? '((X-W/2)/ld(1)+0.5)' : 'X/W', yr = zKeyed ? '((Y-H/2)/ld(2)+0.5)' : 'Y/H';
          // the alpha's factor is a function of x times one of y: a row and a column (geq on one line of pixels per frame, or once when
          // nothing is keyed), stretched to the frame and multiplied, then multiplied into the alpha (per-pixel geq rendered at about 1 fps)
          const one = !cropKeyed && !zKeyed, z12 = zKeyed ? `st(1,max(2,trunc(${D(bw)}*(${zk})/2)*2));st(2,max(2,trunc(${D(bh)}*(${zk})/2)*2));` : '';
          const strip = (sw, sh, ex) => `color=black:s=${sw}x${sh}:r=${one ? 1 : fps}:d=${one ? 1 : D(seg)},format=gray,geq=lum='${z12}clip(255*${ex}+0.5,0,255)',scale=${cw}:${chh}:flags=neighbor`;
          graph.push(`${label}${ch.join(',')}[cq${vi}]`); ch.length = 0;
          graph.push(`${strip(cw, 1, `${e(`${xr}-${l}`)}*${e(`1-${r}-${xr}`)}`)}[cqr${vi}]`, `${strip(1, chh, `${e(`${yr}-${side(2)}`)}*${e(`1-${side(3)}-${yr}`)}`)}[cqc${vi}]`,
            `[cqr${vi}][cqc${vi}]blend=all_mode=multiply[cqm${vi}]`, `[cq${vi}]split=2[cqp${vi}][cqs${vi}]`, `[cqs${vi}]alphaextract[cqa${vi}]`,
            `[cqa${vi}][cqm${vi}]blend=all_mode=multiply${one ? ':repeatlast=1' : ''}[cqk${vi}]`, `[cqp${vi}][cqk${vi}]alphamerge[cqo${vi}]`); label = `[cqo${vi}]`;
        }
        if (App.isKeyed(c, 'rotation')) ch.push(`rotate=a='-(${keyExpr('rotation', 't', s0)})*PI/180':c=black@0:ow='hypot(iw,ih)':oh='hypot(iw,ih)'`);
        else if (v.rotation) { const a = (-v.rotation * Math.PI / 180).toFixed(6); ch.push(`rotate=${a}:c=black@0:ow=rotw(${a}):oh=roth(${a})`); }
        if (App.isKeyed(c, 'opacity')) { // the alpha gain set per frame from the keys (sendcmd), where it changes
          const id = `colorchannelmixer@op${vi}`, cmds = []; let last = null;
          for (let i = 0; i < e0 - s0; i++) { const a = clamp(App.keyValue(c.vkeys.opacity, s0 + i - c.start) / 100, 0, 1).toFixed(6); if (a !== last) cmds.push(`${i ? D((i - 0.5) / fps) : '0'} ${id} aa ${a}`); last = a; }
          ch.push(`sendcmd=c='${cmds.join(';')}'`, `${id}=aa=1`); }
        else if (v.opacity < 100) ch.push(`colorchannelmixer=aa=${(v.opacity / 100).toFixed(4)}`);
        // fades: to transparent, or through a color for dips
        const fadeOpt = it.fadeColor ? `:color=0x${it.fadeColor.slice(1)}` : ':alpha=1';
        if (it.fadeIn > 0 && it.s + it.fadeIn > s0) { const st = (it.s - s0) / fps; ch.push(st >= 0 ? `fade=t=in:st=${D(st)}:d=${D(it.fadeIn / fps)}${fadeOpt}` : `fade=t=in:st=0:d=${D((it.s + it.fadeIn - s0) / fps)}${fadeOpt}`); }
        if (it.fadeOut > 0 && it.e - it.fadeOut < e0) { const st = Math.max(0, (it.e - it.fadeOut - s0) / fps); ch.push(`fade=t=out:st=${D(st)}:d=${D(Math.min(it.fadeOut / fps, seg - st))}${fadeOpt}`); }
        ch.push(`settb=1/${fps}`, `setpts=PTS-STARTPTS+${k0}`); // in the base's time base (1/fps) the clip's frames are whole numbers from k0
        // wipe: reveal left to right in output time (here n counts the clip's own frames from its first)
        const ti = it.transIn, to = it.transOut, sec = tr => [(tr.t0 - rs) / fps, tr.dur / fps];
        if (ti && ti.type === 'wipe') { const [a0, ad] = sec(ti); ch.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(X,W*clip((T-${D(a0)})/${D(ad)},0,1)),alpha(X,Y),0)':enable='between(n,${ti.t0 - s0},${ti.t0 + ti.dur - s0})'`); }
        graph.push(`${label}${ch.join(',')}[v${vi}]`);
        // position: static, keyframed, or moving for slide/push
        let xe = App.isKeyed(c, 'x') ? `(${keyExpr('x', 't', rs)})*${kx}` : (v.x * kx).toFixed(2), ye = App.isKeyed(c, 'y') ? `(${keyExpr('y', 't', rs)})*${ky}` : (v.y * ky).toFixed(2);
        if (ti && (ti.type === 'slide' || ti.type === 'push')) { const [a0, ad] = sec(ti); xe += `+${W}*(1-clip((t-${D(a0)})/${D(ad)},0,1))`; }
        if (to && to.type === 'push') { const [a0, ad] = sec(to); xe += `-${W}*clip((t-${D(a0)})/${D(ad)},0,1)`; }
        const moving = /\bt\b/.test(xe + ye);
        const ovr = `overlay=x='(W-w)/2+${xe}':y='(H-h)/2+${ye}':eof_action=pass:format=rgb:eval=${moving || zKeyed || App.isKeyed(c, 'rotation') ? 'frame' : 'init'}:${during}`; // n: the frame under it, numbered from the render's first
        const mfx = ti && App.MASK_FX[ti.type], blendE = v.comp && v.comp !== 'normal' && Exporter.BLEND[v.comp];
        if (blendE) { // the clip on a clear full frame, blended with what is under it, kept where the clip is; blend and merge run only
          // on the clip's own frames (outside them the merge passes the picture under it through, so they would do work for nothing)
          const nat = Exporter.BLEND_NATIVE[v.comp], bl = v.comp === 'subtract' ? `[cpb${vi}][clc${vi}]blend=all_mode=subtract` // a formula with no native mode (soft light) as a table of both values (lut2)
            : nat ? `[clc${vi}][cpb${vi}]blend=all_mode=${nat}` : `[clc${vi}][cpb${vi}]lut2=${[0, 1, 2].map(i => `c${i}='${blendE.replace(/\bA\b/g, 'x').replace(/\bB\b/g, 'y')}'`).join(':')}`;
          graph.push(`color=c=black@0:s=${W}x${H}:r=${fps}:d=${D(dur)},format=rgba[cz${vi}]`, `[cz${vi}][v${vi}]${ovr}[cl${vi}]`, `[cl${vi}]split=2[cla${vi}][clb${vi}]`, `[cla${vi}]alphaextract,format=gbrp[cam${vi}]`, `[clb${vi}]format=gbrp[clc${vi}]`,
            `[${prev}]format=gbrp,split=2[cpa${vi}][cpb${vi}]`, `${bl}:${during}[cbl${vi}]`, `[cpa${vi}][cbl${vi}][cam${vi}]maskedmerge=${during}[b${vi}]`);
        } else if (mfx) { // mask transition: the clip shows through a shape that grows over the transition, in frame space
          const [a0, ad] = sec(ti), pe = `st(0,clip((T-${D(a0)}+${D(1 / fps)})/${D(ad + 1 / fps)},0,1));255*${mfx}`;
          graph.push(`[${prev}]format=gbrp,split=2[mpa${vi}][mpb${vi}]`, `[mpb${vi}][v${vi}]${ovr},format=gbrp[mpo${vi}]`,
            `color=c=white:s=${W}x${H}:r=${fps}:d=${D(dur)},format=gbrp,geq=r='${pe}':g='${pe}':b='${pe}':enable='between(n,${ti.t0 - rs},${ti.t0 + ti.dur - rs})'[mpm${vi}]`, `[mpa${vi}][mpo${vi}][mpm${vi}]maskedmerge[b${vi}]`);
        } else graph.push(`[${prev}][v${vi}]${ovr}[b${vi}]`);
        prev = `b${vi}`; vi++;
      }
      const pix = s.vcodec === 'prores' ? 'yuv422p10le' : s.vcodec === 'dnxhr' ? 'yuv422p' : 'yuv420p';
      // data burn-ins: text goes through files (textfile=) so any characters are safe in the filter graph
      // the timeline grade, on the finished picture
      const tsp = s.intermediate ? null : App.timelineSpec(tl);
      if (tsp && Grade.hasMasks(tsp.grade)) { graph.push(`[${prev}]format=gbrp[tgi]`); prev = await Exporter.gradeGraph({ graph, addInput, tmp, fps, seg: dur, it: { clip: { type: 'timeline', start: 0 } }, s0: rs, e0: re, gW: W, gH: H, tag: 'tg' }, tsp, 'tgi'); }
      else if (tsp) { await Grade.ensureLuts(tsp.grade); const cube = `${tmp}\\tl_grade.cube`; await host.writeText(cube, Grade.toCube(tsp, undefined, Grade.RB)); graph.push(`[${prev}]lut3d=file='${App.ffPath(cube)}'[tg]`); prev = 'tg'; }
      const burns = [], fs = Math.round(34 * H / 1080), pad = Math.round(36 * H / 1080);
      const font = `fontfile='${App.ffPath('C:\\Windows\\Fonts\\arial.ttf')}'`, box = `fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=${Math.round(fs / 3)}:expansion=none`;
      const yFor = slot => s.burnPos === 'top' ? `${pad + slot * Math.round(fs * 1.7)}` : `h-${pad + (slot + 1) * Math.round(fs * 1.7)}`;
      let slot = 0;
      // subtitles: burned in from the subtitle track, and/or written beside the render as an .srt
      const subs = App.timelineSubs(tl).filter(sc => sc.start < re && sc.start + sc.dur > rs);
      if (subs.length && (s.subs === 'burn' || s.subs === 'both')) {
        const sfs = Math.round(H * App.SUB_STYLE.size);
        for (const [i, sc] of subs.entries()) {
          // wrapped to the frame (App.subLines); centred on its line as before, but held above the bottom edge when wrapping makes it tall
          const p = `${tmp}\\sub_${i}.txt`; await host.writeText(p, App.subLines(sc.text, W, H).join('\n'));
          burns.push(`drawtext=${font}:textfile='${App.ffPath(p)}':fontsize=${sfs}:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=${Math.round(sfs / 3)}:line_spacing=${Math.round(sfs * 0.25)}:expansion=none:text_align=C:x=(w-tw)/2:y='min(h*${App.SUB_STYLE.y}-th/2,h*0.98-th-${Math.round(sfs / 3)})':enable='between(n,${Math.max(sc.start, rs) - rs},${Math.min(sc.start + sc.dur, re) - rs - 1})'`); // output frame numbers, as the clips
        }
      }
      await Exporter.writeSrt(s, tl, out, rs, re);
      if (s.burnTC) burns.push(`drawtext=${font}:timecode='${fmtTC(rs, fps).replace(/:/g, '\\:')}':rate=${fps}:fontsize=${fs}:${box.replace(':expansion=none', '')}:x=(w-tw)/2:y=${yFor(slot++)}`);
      if (s.burnText) { const p = `${tmp}\\burn_text.txt`; await host.writeText(p, s.burnText); burns.push(`drawtext=${font}:textfile='${App.ffPath(p)}':fontsize=${fs}:${box}:x=(w-tw)/2:y=${yFor(slot++)}`); }
      if (s.burnName) {
        // name of the top-most visible clip in each stretch of time
        const items = App.renderPlan(tl, 'video').filter(it => it.track.enabled !== false && it.e > rs && it.s < re);
        const cuts = [...new Set([rs, re, ...items.flatMap(it => [it.s, it.e])])].filter(f => f >= rs && f <= re).sort((a, b) => a - b); const ySlot = slot++;
        for (let i = 0; i < cuts.length - 1; i++) {
          const a = cuts[i], b = cuts[i + 1], top = items.filter(it => it.s <= a && it.e >= b).sort((x, y) => y.z - x.z)[0]; if (!top) continue;
          const p = `${tmp}\\burn_name_${i}.txt`; await host.writeText(p, App.clipName(top.clip));
          burns.push(`drawtext=${font}:textfile='${App.ffPath(p)}':fontsize=${fs}:${box}:x=(w-tw)/2:y=${yFor(ySlot)}:enable='between(n,${a - rs},${b - rs - 1})'`);
        }
      }
      // one RGB->YUV conversion with the BT.709 matrix, and the frames tagged so players decode it the same way
      if (s.stereoR) { const ri = addInput('-i', s.stereoR); graph.push(`[${prev}]format=gbrp,settb=AVTB,setpts=N/(${fps}*TB)[stL]`, `[${ri}:v]format=gbrp,settb=AVTB,setpts=N/(${fps}*TB)[stR]`, ...Exporter.stereoCombine(s.stereoMode, 'stL', 'stR', W, H, 'st3')); prev = 'st3'; } // stereo 3D: this render's left eye with the right eye rendered before it
      const hsp = s.intermediate ? null : App.hdrSpec(), hdr = hsp && Grade.OUTPUTS[App.project.outputSpace].hdr; let hdrSteps = [];
      if (hsp) { const cube = `${tmp}\\hdr_out.cube`; await host.writeText(cube, Grade.toCube(hsp)); hdrSteps = ['format=gbrpf32le', `lut3d=file='${App.ffPath(cube)}'`]; } // in float, once, after the burn-ins
      if (s.intermediate) graph.push(`[${prev}]format=gbrap[vout]`);
      else if (seq) graph.push(`[${prev}]${[...burns, ...hdrSteps, `format=${SEQ_PIX[cdc.seq][alphaOut ? 1 : 0]}`].join(',')}[vout]`);
      else {
        const mtx = hdr ? 'bt2020nc' : 'bt709', ten = hdr || ((s.vcodec === 'h265' || s.vcodec === 'av1') && Number(s.bits) === 10), fmt = s.vcodec === 'prores4444' ? (alphaOut ? 'yuva444p10le' : 'yuv444p10le') : ten && pix === 'yuv420p' ? 'yuv420p10le' : pix;
        graph.push(`[${prev}]${[...burns, ...hdrSteps, `scale=out_color_matrix=${mtx}:out_range=tv`, `format=${fmt}`, `setparams=colorspace=${mtx}:color_primaries=${hdr ? 'bt2020' : 'bt709'}:color_trc=${hdr === 'pq' ? 'smpte2084' : hdr === 'hlg' ? 'arib-std-b67' : 'bt709'}:range=tv`].join(',')}[vout]`);
      }
      vout = '[vout]';
    }
    if (s.videoFrom) { // the picture, rendered before in pieces (Exporter.renderOne), joined here by copying them in order
      vout = `${addInput('-f', 'concat', '-safe', '0', '-i', s.videoFrom)}:v:0`; await Exporter.writeSrt(s, tl, out, rs, re);
    }
    let aout = null, stems = null;
    if (s.audio) {
      const items = App.renderPlan(tl, 'audio'), anySolo = tl.tracks.some(t => t.kind === 'audio' && t.solo), labels = [], ltrack = [];
      for (const it of items) {
        const t = it.track; if (t.mute || (anySolo && !t.solo)) continue;
        const s0 = Math.max(it.s, rs), e0 = Math.min(it.e, re); if (e0 <= s0) continue;
        const c = it.clip, m = srcOf(c); if (!m || !m.hasAudio) continue;
        const seg = (e0 - s0) / fps, a = App.clipAudio(c), p = clamp((t.pan || 0) / 100, -1, 1), spd = App.clipSpeed(c);
        if (spd.freeze) continue; // a frozen frame has no sound
        const srcStart = (spd.reverse ? ((c.in || 0) + (c.dur - (e0 - c.start)) * spd.sp) / fps : App.srcFrame(it, s0) / fps) - (m.spanStart || 0); // pre-rendered compounds start partway in
        const srcLen = spd.retime ? (App.srcFrame(it, e0) - App.srcFrame(it, s0)) / fps : seg * spd.sp;
        // read past the end and cut in the graph, timed by sample count: an input's -t stops short of its last packet (10 to 20 ms of silence
        // at the cut), and its timestamps (whole ms in MKV, a seek's pre-roll) put a time-based trim samples off
        const idx = addInput('-vn', '-ss', D(srcStart), '-t', D(srcLen + 0.5), '-i', m.audioPath || m.path);
        graph.push(`[${idx}:a]asetpts=N/SR/TB,atrim=duration=${D(srcLen)}[ai${labels.length}]`); let from = `[ai${labels.length}]`;
        if (spd.retime) { // each speed section trimmed and re-tempoed, then joined back up
          const a0 = App.srcFrame(it, s0) - (c.in || 0), pieces = Exporter.retimePieces(c, a0, App.srcFrame(it, e0) - (c.in || 0), fps), k = labels.length;
          if (pieces.length > 1) {
            graph.push(`${from}asplit=${pieces.length}${pieces.map((_, j) => `[rs${k}_${j}]`).join('')}`);
            pieces.forEach((pc, j) => graph.push(`[rs${k}_${j}]atrim=start=${D(pc.start)}:end=${D(pc.end)},asetpts=PTS-STARTPTS${['', ...Exporter.tempo(pc.sp)].join(',')}[rt${k}_${j}]`));
            graph.push(`${pieces.map((_, j) => `[rt${k}_${j}]`).join('')}concat=n=${pieces.length}:v=0:a=1[rc${k}]`); from = `[rc${k}]`;
          } else if (pieces.length === 1) { graph.push(`${from}${['asetpts=PTS-STARTPTS', ...Exporter.tempo(pieces[0].sp)].join(',')}[rc${k}]`); from = `[rc${k}]`; }
        }
        const ch = [...(spd.reverse ? ['areverse'] : []), ...(spd.retime ? [] : Exporter.tempo(spd.sp)), 'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo', c.akeys && c.akeys.gain && c.akeys.gain.length ? `volume='pow(10,(${Exporter.keyExpr(c.akeys.gain, c, fps, `t*${fps}`, s0)})/20)':eval=frame` : `volume=${(a.gain || 0).toFixed(2)}dB`]; // the track's FX, fader and pan come after its clips are mixed
        if (it.fadeIn > 0 && it.s + it.fadeIn > s0) { const st = (it.s - s0) / fps; ch.push(st >= 0 ? `afade=t=in:st=${D(st)}:d=${D(it.fadeIn / fps)}` : `afade=t=in:st=0:d=${D((it.s + it.fadeIn - s0) / fps)}`); }
        if (it.fadeOut > 0 && it.e - it.fadeOut < e0) { const st = Math.max(0, (it.e - it.fadeOut - s0) / fps); ch.push(`afade=t=out:st=${D(st)}:d=${D(Math.min(it.fadeOut / fps, seg - st))}`); }
        const at = Math.round((s0 - rs) * 48000 / fps); if (at > 0) ch.push(`adelay=${at}S|${at}S`); // in samples: milliseconds leave a gap or an overlap of up to 24 samples at the cut
        graph.push(`${from}${ch.join(',')}[a${labels.length}]`); labels.push(`[a${labels.length}]`); ltrack.push(t);
      }
      const mv = ((tl.master && tl.master.volume) || 0).toFixed(2), tracks = [];
      for (const t of tl.tracks.filter(t => t.kind === 'audio')) { // each track: its clips mixed, then its FX, fader and pan (the mixer's order)
        const mine = labels.filter((_, i) => ltrack[i] === t); if (!mine.length) { tracks.push({ t, L: null }); continue; } const k = tracks.length;
        graph.push(`${mine.join('')}${mine.length > 1 ? `amix=inputs=${mine.length}:duration=longest:dropout_transition=0:normalize=0,` : ''}apad,atrim=0:${D(dur)},asetpts=PTS-STARTPTS[tm${k}]`);
        const fxL = await AFX.graph(graph, `tm${k}`, t.fx && AFX.of(t), addInput, tmp, `tfx${k}`), p = clamp((t.pan || 0) / 100, -1, 1);
        graph.push(`[${fxL}]volume=${(t.volume || 0).toFixed(2)}dB${p ? `,pan=stereo|c0=${(p > 0 ? 1 - p : 1).toFixed(3)}*c0|c1=${(p < 0 ? 1 + p : 1).toFixed(3)}*c1` : ''}[tr${k}]`); tracks.push({ t, L: `[tr${k}]` }); }
      const subOuts = []; for (const [j, b] of (tl.buses || []).entries()) { // submix buses: their tracks summed, then the bus FX and fader
        const mine = tracks.filter(x => x.L && x.t.bus === b.id); if (!mine.length || s.audioMode === 'tracks') continue;
        graph.push(`${mine.map(x => x.L).join('')}${mine.length > 1 ? `amix=inputs=${mine.length}:duration=longest:dropout_transition=0:normalize=0` : 'anull'}[sb${j}]`);
        const fxL = await AFX.graph(graph, `sb${j}`, b.fx && AFX.of(b), addInput, tmp, `sfx${j}`); graph.push(`[${fxL}]volume=${(b.volume || 0).toFixed(2)}dB[sbo${j}]`); subOuts.push({ L: `[sbo${j}]` }); }
      const onSub = x => s.audioMode !== 'tracks' && (tl.buses || []).some(b => b.id === x.t.bus && tracks.some(y => y.L && y.t.bus === b.id));
      const live = [...tracks.filter(x => x.L && !onSub(x)), ...subOuts];
      if (s.audioMode === 'tracks' && !s.intermediate) // stems: each audio track on its own, before the master fader (in place of the main mix)
        stems = tracks.map((x, k) => { const L = `[stem${k}]`; graph.push(x.L ? `${x.L}anull${L}` : `anullsrc=r=48000:cl=stereo,atrim=0:${D(dur)}${L}`); return { L, name: x.t.name }; });
      else if (!live.length) graph.push(`anullsrc=r=48000:cl=stereo,atrim=0:${D(dur)}[aout]`);
      else { graph.push(`${live.map(x => x.L).join('')}${live.length > 1 ? `amix=inputs=${live.length}:duration=longest:dropout_transition=0:normalize=0` : 'anull'}[mbus]`); // main bus: FX, then its fader
        const mfx = await AFX.graph(graph, 'mbus', tl.master && tl.master.fx && AFX.of(tl.master), addInput, tmp, 'mfx'); graph.push(`[${mfx}]volume=${mv}dB,apad,atrim=0:${D(dur)},asetpts=PTS-STARTPTS[aout]`); }
      if (!stems) aout = '[aout]';
    }
    // format conversions interpolate chroma (as the viewer's decoder does) instead of repeating 4:2:0 samples
    const script = `${tmp}\\graph.txt`; await host.writeText(script, 'sws_flags=bilinear+full_chroma_int+full_chroma_inp+accurate_rnd;\n' + graph.join(';\n'));
    const enc = [];
    if (s.videoFrom) enc.push('-c:v', 'copy', ...(s.vcodec === 'h265' ? ['-tag:v', 'hvc1'] : []), ...(['mp4', 'mov'].includes(s.container) ? ['-movflags', '+faststart'] : []));
    else if (s.video && !s.intermediate) {
      const nv = s.encoder === 'nvidia' && CODECS[s.vcodec].nv;
      if (s.vcodec === 'h264' || s.vcodec === 'h265') enc.push(...(nv ? ['-c:v', nv, '-preset', 'p5', '-rc', 'vbr', '-cq', String(CQ[s.quality]), '-b:v', '0'] : ['-c:v', s.vcodec === 'h264' ? 'libx264' : 'libx265', '-preset', 'medium', '-crf', String(CRF[s.quality])]), ...(s.vcodec === 'h265' ? ['-tag:v', 'hvc1'] : []));
      if (s.vcodec === 'av1') { const ho = App.hdrSpec() && Grade.OUTPUTS[App.project.outputSpace].hdr; // colour description (and HDR10 mastering data) go in through SVT's own options
        if (nv) enc.push('-c:v', nv, '-preset', 'p5', '-rc', 'vbr', '-cq', String(CQ[s.quality]), '-b:v', '0');
        else enc.push('-c:v', 'libsvtav1', '-preset', '7', '-crf', String(AV1_CRF[s.quality]), '-svtav1-params', [`color-primaries=${ho ? 9 : 1}`, `transfer-characteristics=${ho === 'pq' ? 16 : ho === 'hlg' ? 18 : 1}`, `matrix-coefficients=${ho ? 9 : 1}`, 'color-range=studio',
          ...(ho === 'pq' ? ['mastering-display=G(0.170,0.797)B(0.131,0.046)R(0.708,0.292)WP(0.3127,0.3290)L(1000,0.0001)', 'content-light=1000,400'] : [])].join(':')); }
      if (s.vcodec === 'prores') enc.push('-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0');
      if (s.vcodec === 'prores4444') enc.push('-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', ...(s.alpha ? ['-alpha_bits', '16'] : []));
      if (seq) enc.push('-c:v', cdc.seq, ...(cdc.seq === 'exr' ? ['-compression', 'zip16'] : cdc.seq === 'tiff' ? ['-compression_algo', 'deflate'] : []));
      const hdrOut = App.hdrSpec() && Grade.OUTPUTS[App.project.outputSpace].hdr;
      if (hdrOut && s.vcodec === 'h265' && s.encoder !== 'nvidia') { // HDR10 / HLG signalling inside the HEVC stream
        const xp = [`colorprim=bt2020`, `transfer=${hdrOut === 'pq' ? 'smpte2084' : 'arib-std-b67'}`, 'colormatrix=bt2020nc', 'range=limited', 'repeat-headers=1', ...(hdrOut === 'pq' ? ['hdr-opt=1', 'master-display=G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,1)', s.hdr10 ? `max-cll=${s.hdr10.cll}` : 'max-cll=1000,400'] : []),
          ...(s.hdr10 ? [`dhdr10-info=${s.hdr10.json.split('\\').join('/').replace(/:/g, '\\:')}`] : [])]; // HDR10+: measured light levels and per-scene metadata
        enc.push('-x265-params', xp.join(':'));
      }
      if (s.vcodec === 'dnxhr') enc.push('-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq');
      if (s.vcodec === 'vp9') enc.push('-c:v', 'libvpx-vp9', '-crf', String(CRF[s.quality] + 12), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4');
      if (['mp4', 'mov'].includes(s.container)) enc.push('-movflags', '+faststart');
      if (!seq) { const ho = App.hdrSpec() && Grade.OUTPUTS[App.project.outputSpace].hdr; enc.push('-colorspace', ho ? 'bt2020nc' : 'bt709', '-color_primaries', ho ? 'bt2020' : 'bt709', '-color_trc', ho === 'pq' ? 'smpte2084' : ho === 'hlg' ? 'arib-std-b67' : 'bt709', '-color_range', 'tv'); }
    }
    if (s.audio && !s.intermediate) {
      const ac = s.acodec, br = `${s.abitrate || 320}k`;
      if (ac === 'aac') enc.push('-c:a', 'aac', '-b:a', br); else if (ac === 'opus') enc.push('-c:a', 'libopus', '-b:a', br);
      else if (ac === 'mp3') enc.push('-c:a', 'libmp3lame', '-b:a', br); else enc.push('-c:a', s.video ? 'pcm_s16le' : 'pcm_s24le');
    }
    // a compound clip's pre-render: lossless RGBA picture and PCM sound as two files (reading both from one big file stalls ffmpeg's scheduler)
    if (s.intermediate) return { duration: dur, args: [...inputs, '-/filter_complex', script, '-map', vout, '-c:v', 'utvideo', '-pix_fmt', 'gbrap', '-t', D(dur), '-y', out, ...(aout ? ['-map', aout, '-c:a', 'pcm_s16le', '-t', D(dur), '-y', out.replace(/\.mkv$/, '.wav')] : [])] };
    const aIdx = enc.indexOf('-c:a'), encV = aIdx >= 0 ? enc.slice(0, aIdx) : enc, encA = aIdx >= 0 ? enc.slice(aIdx) : [];
    if (seq) { // name_000000.ext in a folder named after the file; sound beside the frames as WAV
      const dir = out.replace(/\.[^.\\/]+$/, ''), base = dir.split(/[\\/]/).pop(); await host.mkdir(dir);
      return { duration: dur, args: [...inputs, '-/filter_complex', script, '-map', vout, ...encV, '-start_number', '0', '-t', D(dur), '-y', `${dir}\\${base}_%06d.${cdc.containers[0]}`, ...(aout ? ['-map', aout, '-c:a', 'pcm_s24le', '-t', D(dur), '-y', `${dir}\\${base}.wav`] : [])] };
    }
    if (stems && !vout) { // sound only: one file per track
      const stem = out.replace(/\.[^.\\/]+$/, ''), ext = out.split('.').pop();
      return { duration: dur, args: [...inputs, '-/filter_complex', script, ...stems.flatMap(st => ['-map', st.L, ...encA, '-t', D(dur), '-y', `${stem}_${st.name.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`])] };
    }
    const amaps = stems ? stems.flatMap((st, k) => ['-map', st.L, `-metadata:s:a:${k}`, `title=${st.name}`, `-metadata:s:a:${k}`, `handler_name=${st.name}`]) : aout ? ['-map', aout] : [];
    const args = [...inputs, ...(graph.length ? ['-/filter_complex', script] : []), ...(vout ? ['-map', vout] : []), ...amaps, ...enc, '-t', D(dur), '-y', out];
    return { args, duration: dur };
  }
};

Exporter.PRESETS = PRESETS;
/* Renders a timeline straight to a file (compound clips first), reporting percent; resolves when done. */
/* HDR10+ (H.265, PQ output): a small render of the same range is measured first (per shot: max of each channel, average and
   percentiles of maxRGB), written as x265's HDR10+ JSON (one entry per frame), then the real render carries it. */
Exporter.nvOk = {}; // hardware encoder name -> works on this machine (null while being checked)
Exporter.wantsHdr10 = s => !!(s.hdr10plus && s.video && !s.intermediate && s.vcodec === 'h265' && s.encoder !== 'nvidia' && App.hdrSpec() && Grade.OUTPUTS[App.project.outputSpace].hdr === 'pq');
Exporter.hdr10 = async (s, tl, tmp, onPct, jobRef) => {
  const [W, H] = Exporter.outSize(s), aw = 640, ah = Math.max(2, Math.round(640 * H / W / 2) * 2), file = `${tmp}\\hdr10_analysis.mov`;
  // 4:4:4, so no chroma is rebuilt at colour edges (in PQ that reads as false highlights)
  await App.renderTimeline({ ...s, hdr10plus: false, res: `${aw}x${ah}`, vcodec: 'prores4444', alpha: false, container: 'mov', encoder: 'software', audio: false, subs: 'none', burnTC: false, burnName: false, burnText: '', stereo: s.stereo === 'separate' ? 'left' : s.stereo }, tl, file, onPct, jobRef);
  const [rs, re] = Exporter.range(s, tl);
  const cuts = [...new Set(tl.clips.filter(c => (App.track(c.track) || {}).kind === 'video').flatMap(c => [c.start, c.start + c.dur]).map(f => f - rs).filter(f => f > 0 && f < re - rs))].sort((a, b) => a - b); // scenes: the edits
  const scenes = [0, ...cuts].map((a, i, A) => [a, i + 1 < A.length ? A[i + 1] : re - rs]);
  const st = await host.hdrStats(file, aw, ah, scenes), info = [];
  for (let f = 0, k = 0; f < st.frames; f++) { while (k < scenes.length - 1 && f >= scenes[k][1]) k++; const S = st.scenes[k];
    info.push({ LuminanceParameters: { AverageRGB: S.avg, MaxScl: S.maxScl, LuminanceDistributions: { DistributionIndex: st.pct, DistributionValues: S.vals } }, NumberOfWindows: 1, TargetedSystemDisplayMaximumLuminance: 0, SceneFrameIndex: f - scenes[k][0], SceneId: k, SequenceFrameIndex: f }); }
  const json = `${tmp}\\hdr10plus.json`; await host.writeText(json, JSON.stringify({ JSONInfo: { HDR10plusProfile: 'A', Version: '1.0' }, SceneInfo: info, SceneInfoSummary: { SceneFirstFrameIndex: scenes.map(x => x[0]), SceneFrameNumbers: scenes.map(x => x[1] - x[0]) } }));
  return { json, cll: `${Math.round(st.maxCLL)},${Math.round(st.maxFALL)}`, scenes: scenes.length, frames: st.frames };
};
App.renderTimeline = async (s, tl, out, onPct, jobRef) => {
  const tmp = await host.tempDir('render'), id = uid('qx_'); if (jobRef) jobRef.id = id;
  if (Exporter.wantsHdr10(s)) { try { s = { ...s, hdr10: await Exporter.hdr10(s, tl, tmp, onPct && (p => onPct(p * 0.25)), jobRef) }; } catch (e) { await host.removeDir(tmp); throw e; } if (jobRef) jobRef.id = id; const op = onPct; onPct = op && (p => op(25 + p * 0.75)); }
  const run = (args, duration, pct) => new Promise((res, rej) => { if (jobRef && jobRef.cancel) return rej(new Error('Cancelled')); const h = d => { if (d.id !== id) return; if (d.done) { App.off('render-progress', h); d.ok ? res() : rej(new Error(d.error || 'Render failed')); } else if (onPct && d.pct != null) onPct(pct(d.pct)); }; App.on('render-progress', h); host.renderStart(id, args, duration); });
  try { const nested = await Exporter.nested(s, tl, tmp, (args, duration) => run(args, duration, () => 0)); await Exporter.renderStereo({ ...s, nested }, tl, out, tmp, (args, duration, label, pct) => run(args, duration, pct)); }
  finally { await host.removeDir(tmp); }
  return out;
};
/* Quick Export (Cut and Edit pages): pick a format, pick a file, render the timeline now. */
App.quickExport = () => {
  const sel = el('select', { class: 'field', style: 'width:100%' }, PRESETS.filter(p => p[0] !== 'custom').map(([k, t]) => el('option', { value: k }, t)));
  popup('Quick export', el('div', { style: 'display:grid;gap:8px' }, el('div', { class: 'hint' }, 'Renders the whole timeline in one go.'), sel), [{ label: 'Cancel' }, { label: 'Export', cls: 'primary', on: async () => {
    const p = PRESETS.find(x => x[0] === sel.value), s = Object.assign(Exporter.defaults(), p[2], { preset: p[0] });
    const out = await host.saveDialog({ title: 'Quick export', defaultPath: `${App.tl().name}.${Exporter.ext(s)}`, filters: [{ name: p[1], extensions: [Exporter.ext(s)] }] }); if (!out) return;
    const msg = el('div', { class: 'mono' }, 'Starting...'), job = {}; const pp = popup('Exporting', msg, [{ label: 'Cancel', on: () => { job.cancel = true; if (job.id) host.renderCancel(job.id); } }]);
    try { await App.renderTimeline(s, App.tl(), out, pct => { msg.textContent = `${Math.floor(pct)}%`; }, job); pp.close(); toast('Exported ' + out.split(/[\\/]/).pop()); host.reveal(out); }
    catch (e) { pp.close(); toast('Export stopped: ' + e.message); }
  } }]);
};
App.registerPage('deliver', {
  label: 'Deliver', panelState: {},
  panels: [{ id: 'settings', label: 'Render settings', icon: 'gear' }, { id: 'queue', label: 'Render queue', icon: 'render' }],
  mount() {
    const page = this; const P = App.project;
    const s = P.deliver = Object.assign(Exporter.defaults(), P.deliver || {});
    const settings = el('div');
    const settingsPane = pane('Render settings', settings, { id: 'settings', badge: '' });
    const prog = App.ProgramViewer();
    const picker = timelinePicker();
    const viewerPane = pane('Viewer', prog, { actions: [picker] });
    const tl = App.Timeline({ interactive: false, allowDrop: false, trackH: { video: 40, audio: 30 } });
    const rangeNote = el('span', { class: 'hint' });
    const tlPane = pane('Timeline', tl, { actions: [rangeNote, el('button', { class: 'btn sm', onclick: () => tl.fit() }, 'Fit')] });
    const queue = el('div'); const renderAllBtn = el('button', { class: 'btn primary sm', onclick: () => renderAll() }, icon('render'), 'Render all');
    const queuePane = pane('Render queue', queue, { id: 'queue', actions: [renderAllBtn, el('button', { class: 'btn sm', onclick: () => { P.renderQueue = P.renderQueue.filter(j => !['done', 'failed', 'cancelled'].includes(j.status)); App.markDirty(); renderQueue(); } }, 'Clear finished')] });
    const root = el('div', { class: 'page', style: { gridTemplateColumns: '360px minmax(0,1fr) 360px', gridTemplateRows: 'minmax(0,1.2fr) minmax(0,1fr)' } }, settingsPane, viewerPane, queuePane, tlPane);
    // every pane gets an explicit cell; row-only spans would otherwise be auto-placed ahead of the others
    settingsPane.style.gridRow = '1 / span 2'; queuePane.style.gridRow = '1 / span 2'; viewerPane.style.gridRow = '1'; tlPane.style.gridRow = '2';
    page.applyPanels = () => {
      const a = page.panelState.settings !== false, q = page.panelState.queue !== false; settingsPane.hidden = !a; queuePane.hidden = !q;
      root.style.gridTemplateColumns = `${a ? '360px ' : ''}minmax(0,1fr)${q ? ' 360px' : ''}`;
      settingsPane.style.gridColumn = '1'; viewerPane.style.gridColumn = tlPane.style.gridColumn = a ? '2' : '1'; queuePane.style.gridColumn = a ? '3' : '2';
    };

    const row = (label, ctl) => el('div', { class: 'prop', style: 'grid-template-columns:96px minmax(0,1fr)' }, el('span', null, label), ctl);
    const select = (key, opts, onChange) => { const x = el('select', { class: 'field' }, opts.map(([v, t]) => el('option', { value: v, selected: String(s[key]) === String(v) }, t))); x.addEventListener('change', () => { s[key] = isNaN(Number(x.value)) || key === 'res' ? x.value : Number(x.value); s.preset = 'custom'; onChange && onChange(); App.markDirty(); renderSettings(); }); return x; };
    // each hardware encoder is probed once; every one is probed when the page opens, so a first pick of H.265 or AV1 never re-draws the settings (and swallows a click) a moment later
    function probeEncoder(nv) { if (Exporter.nvOk[nv] === undefined) { Exporter.nvOk[nv] = null; host.encoderWorks(nv).then(ok => { Exporter.nvOk[nv] = ok; renderSettings(); }); } }
    function renderSettings() {
      { const nv = s.video && (CODECS[s.vcodec] || {}).nv; // probe the hardware encoder once, then show the choice only if it works
        if (nv) probeEncoder(nv);
        if (s.encoder === 'nvidia' && nv && Exporter.nvOk[nv] === false) s.encoder = 'software'; }
      if (!s.name) s.name = App.tl().name; const tlx = App.tl();
      settingsPane.setBadge(App.tl().name);
      const name = el('input', { class: 'field', value: s.name }); name.addEventListener('change', () => { s.name = name.value.replace(/[\\/:*?"<>|]/g, '_'); App.markDirty(); });
      const loc = el('input', { class: 'field', value: s.dir, placeholder: 'Choose a folder' }); loc.addEventListener('change', () => { s.dir = loc.value; App.markDirty(); });
      const browse = el('button', { class: 'btn sm outline', onclick: async () => { const from = s.dir ? null : await host.workDir('Renders'), [d] = await host.openDialog({ title: 'Render location', ...(from ? { defaultPath: from } : {}), properties: ['openDirectory', 'createDirectory'] }); if (d) { s.dir = d; App.markDirty(); renderSettings(); } } }, 'Browse');
      const toggle = (key, label) => { const t = el('div', { class: 'toggle' + (s[key] ? ' on' : '') }, el('span', null, label), el('span', { class: 'state' }, s[key] ? 'On' : 'Off')); t.addEventListener('click', () => { s[key] = !s[key]; if (!s.video && !s.audio) s.audio = true; if (!s.video && ['mp4', 'mov', 'mkv', 'webm', 'mxf'].includes(s.container)) { s.container = s.acodec === 'mp3' ? 'mp3' : 'wav'; s.acodec = s.acodec === 'mp3' ? 'mp3' : 'pcm'; } if (s.video && ['wav', 'mp3'].includes(s.container)) { s.container = 'mp4'; s.acodec = 'aac'; } s.preset = 'custom'; App.markDirty(); renderSettings(); }); return t; };
      const vc = CODECS[s.vcodec] || CODECS.h264; if (s.video && !vc.containers.includes(s.container)) s.container = vc.containers[0];
      const audioOpts = s.video ? (s.container === 'webm' ? ['opus'] : s.container === 'mp4' ? ['aac', 'mp3'] : ['aac', 'pcm']) : ['pcm', 'mp3', 'aac'];
      if (!audioOpts.includes(s.acodec)) s.acodec = audioOpts[0];
      const hasIO = tlx.inF != null || tlx.outF != null;
      if (s.range === 'inout' && !hasIO) s.range = 'all';
      const est = estimate();
      settings.replaceChildren(...[ // sections that don't apply are null; replaceChildren would print them as text
        el('div', { class: 'presets' }, PRESETS.map(([id, label, o]) => el('button', { class: 'preset' + (s.preset === id ? ' sel' : ''), onclick: () => { Object.assign(s, o); s.preset = id; App.markDirty(); renderSettings(); } }, label))),
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'File'), row('File name', name), row('Location', el('div', { style: 'display:grid;grid-template-columns:1fr auto;gap:4px' }, loc, browse)),
          row('Render', select('mode', [['single', 'Single clip'], ['individual', 'Individual clips']])),
          s.mode !== 'individual' ? row('Range', select('range', [['all', 'Entire timeline'], ...(hasIO ? [['inout', 'In/out range']] : [])])) : el('div', { class: 'hint' }, `One file per video clip (${Exporter.individualClips(tlx).length}), named from the file name above plus the clip.`)),
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Video'), toggle('video', 'Export video'),
          s.video ? [row('Format', select('container', vc.containers.map(c => [c, c.toUpperCase()]))),
            row('Codec', select('vcodec', Object.entries(CODECS).map(([k, c]) => [k, c.label]))),
            vc.nv && Exporter.nvOk[vc.nv] ? row('Encoder', select('encoder', [['software', 'Software (best quality)'], ['nvidia', 'NVIDIA NVENC (fast)']])) : null,
            row('Resolution', select('res', [['timeline', `Timeline (${P.width} x ${P.height})`], ['3840x2160', '3840 x 2160 Ultra HD'], ['2560x1440', '2560 x 1440'], ['1920x1080', '1920 x 1080 HD'], ['1280x720', '1280 x 720'], ['1080x1920', '1080 x 1920 vertical'], ['1080x1080', '1080 x 1080 square']])),
            row('Frame rate', el('span', { class: 'mono', style: 'color:var(--fg)' }, `${tlx.fps} fps (timeline)`)),
            ['h264', 'h265', 'av1', 'vp9'].includes(s.vcodec) ? row('Quality', select('quality', [['best', 'Best'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Small file']])) : null,
            s.vcodec === 'h265' || s.vcodec === 'av1' ? row('Bit depth', select('bits', [[8, '8-bit'], [10, '10-bit']])) : null,
            P.outputSpace === 'pq' && s.vcodec === 'h265' && s.encoder !== 'nvidia' ? toggle('hdr10plus', 'HDR10+ dynamic metadata (measures the timeline first)') : null,
            vc.alpha ? toggle('alpha', 'Export alpha (transparent where nothing is drawn)') : null,
            App.hasStereo(tlx) ? row('Stereo 3D', select('stereo', [['left', 'Left eye'], ['right', 'Right eye'], ['separate', 'Both eyes, separate files (_L, _R)'], ['sbs', 'Side by side'], ['tb', 'Top and bottom'], ['anaglyph', 'Anaglyph (color)'], ['anaglyphMono', 'Anaglyph (mono)']])) : null,
            vc.seq ? el('div', { class: 'hint' }, 'Frames go in a folder named after the file; sound is saved beside them as WAV.') : null,
            Grade.OUTPUTS[P.outputSpace] && Grade.OUTPUTS[P.outputSpace].hdr ? el('div', { class: 'hint' }, `HDR output: ${Grade.OUTPUTS[P.outputSpace].label}. Use H.265 or AV1 (10-bit), or ProRes, for HDR delivery; HDR10+ needs H.265 with the software encoder.`) : null] : null),
        App.timelineSubs(tlx).length ? el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Subtitles'),
          row('Export', select('subs', [['none', 'Off'], ...(s.video ? [['burn', 'Burn into video']] : []), ['srt', 'Separate SRT file'], ...(s.video ? [['both', 'Burn in and SRT']] : [])])),
          el('div', { class: 'hint' }, `${App.timelineSubs(tlx).length} subtitles on this timeline. The SRT is saved next to the render.`)) : null,
        s.video ? el('div', { class: 'section', style: 'display:grid;gap:4px' }, el('div', { class: 'section-head' }, 'Data burn-in'), toggle('burnTC', 'Record timecode'), toggle('burnName', 'Clip name'),
          row('Custom text', (() => { const i = el('input', { class: 'field', value: s.burnText || '', placeholder: 'For review only' }); i.addEventListener('change', () => { s.burnText = i.value; s.preset = 'custom'; App.markDirty(); }); return i; })()),
          row('Position', select('burnPos', [['bottom', 'Bottom'], ['top', 'Top']])), el('div', { class: 'hint' }, 'Burn-ins are drawn into the rendered file only.')) : null,
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Audio'), toggle('audio', 'Export audio'),
          s.audio ? [row('Output', select('audioMode', [['mix', 'Main mix'], ['tracks', 'Each track (stems)']])), row('Codec', select('acodec', audioOpts.map(a => [a, AUDIO_CODECS[a]]))), ['aac', 'opus', 'mp3'].includes(s.acodec) ? row('Bit rate', select('abitrate', [[128, '128 kb/s'], [192, '192 kb/s'], [256, '256 kb/s'], [320, '320 kb/s']])) : null] : null),
        el('div', { class: 'section', style: 'display:grid;gap:8px' },
          el('div', { class: 'hint' }, `${Exporter.summary(s)}. Duration ${fmtTC(est.frames, tlx.fps, 0)}.`),
          el('button', { class: 'btn primary', style: 'justify-content:center;padding:8px', onclick: addJob }, icon('plus'), 'Add to render queue'))].filter(Boolean));
      rangeNote.textContent = hasIO ? `In ${fmtTC(tlx.inF ?? 0, tlx.fps)}  Out ${fmtTC(tlx.outF ?? App.tlEnd(), tlx.fps)}` : 'Mark in (I) and out (O) on any timeline page to render a range';
    }
    function estimate() { const tlx = App.tl(), end = App.tlEnd(tlx); const a = s.range === 'inout' && tlx.inF != null ? tlx.inF : 0, b = s.range === 'inout' && tlx.outF != null ? tlx.outF : end; return { frames: Math.max(0, b - a) }; }
    async function addJob() {
      if (!App.tl().clips.length) return toast('The timeline is empty');
      // a project's first render location: picked from Renders in the BaseWorks work folder when BaseWorks installed this copy (main.js, app:workDir)
      if (!s.dir) { const from = await host.workDir('Renders'), [d] = await host.openDialog({ title: 'Render location', ...(from ? { defaultPath: from } : {}), properties: ['openDirectory', 'createDirectory'] }); if (!d) return; s.dir = d; }
      const name = (s.name || App.tl().name).replace(/[\\/:*?"<>|]/g, '_');
      const outFor = base => s.mode === 'individual' ? `${s.dir}\\${base}_<clip>.${Exporter.ext(s)}` : `${s.dir}\\${base}.${Exporter.ext(s)}`;
      // a job never writes over another job's file in the queue: the same name and format again becomes "Name (2)", "Name (3)"
      const taken = new Set(P.renderQueue.map(j => j.out.toLowerCase())); let out = outFor(name);
      for (let k = 2; taken.has(out.toLowerCase()); k++) out = outFor(`${name} (${k})`);
      P.renderQueue.push({ id: uid('job_'), timelineId: App.tl().id, timelineName: App.tl().name, settings: deepClone(s), out, status: 'queued', pct: 0, added: Date.now() });
      App.markDirty(); renderQueue(); renderSettings(); toast('Added to the render queue');
    }
    function renderQueue() {
      const q = P.renderQueue;
      renderAllBtn.disabled = page.running || !q.some(j => j.status === 'queued');
      if (!q.length) { queue.replaceChildren(el('div', { class: 'empty' }, 'No render jobs. Set up a render and add it to the queue.')); return; }
      queue.replaceChildren(...q.map((j, i) => {
        const state = j.status === 'done' ? 'Complete' : j.status === 'failed' ? 'Failed' : j.status === 'cancelled' ? 'Cancelled' : j.status === 'rendering' ? `${j.part ? j.part + '  ' : ''}${Math.floor(j.pct || 0)}%` : j.status === 'preparing' ? 'Preparing' : 'Queued';
        return el('div', { class: 'job ' + (j.status === 'done' ? 'done' : j.status === 'failed' ? 'failed' : ['rendering', 'preparing'].includes(j.status) ? 'running' : '') },
          el('div', { class: 'jt' }, el('span', null, `Job ${i + 1}  `, el('span', { style: 'color:var(--muted);font-weight:400' }, j.timelineName)), el('span', { class: 'mono', style: { color: j.status === 'done' ? 'var(--on)' : j.status === 'failed' ? 'var(--off)' : 'var(--accent)' } }, state)),
          el('div', { class: 'jp', title: j.out }, j.out), el('div', { class: 'jp' }, Exporter.summary(j.settings) + (j.status === 'rendering' && j.waiting != null ? `   no frames yet, ${hms(j.waiting)}` : '') + (j.eta != null && j.status === 'rendering' ? `   ${hms(j.eta)} left` : '') + (j.finished && j.started ? `   took ${hms((j.finished - j.started) / 1000)}` : '')),
          ['rendering', 'preparing'].includes(j.status) ? el('div', { class: 'bar' + (j.waiting != null || j.status === 'preparing' ? ' busy' : '') }, el('i', { style: { width: (j.pct || 0) + '%' } })) : null,
          j.error ? el('div', { class: 'err' }, j.error) : null,
          el('div', { class: 'acts' },
            j.status === 'done' ? el('button', { class: 'btn sm', onclick: () => host.reveal(j.lastOut || j.out) }, icon('reveal'), 'Reveal') : null,
            j.status === 'rendering' || j.status === 'preparing' ? el('button', { class: 'btn sm danger', onclick: () => { j.cancel = true; host.renderCancel(j.id); } }, 'Stop') : null,
            ['done', 'failed', 'cancelled'].includes(j.status) ? el('button', { class: 'btn sm', onclick: () => { j.status = 'queued'; j.pct = 0; j.error = null; j.eta = null; App.markDirty(); renderQueue(); } }, 'Requeue') : null,
            !['rendering', 'preparing'].includes(j.status) ? el('button', { class: 'btn sm danger', onclick: () => { P.renderQueue.splice(i, 1); App.markDirty(); renderQueue(); } }, 'Remove') : null));
      }));
    }
    async function renderAll() {
      if (page.running) return; page.running = true; Engine.pause(); renderQueue();
      for (const j of P.renderQueue.filter(j => j.status === 'queued')) {
        const tlx = P.timelines.find(t => t.id === j.timelineId); if (!tlx) { j.status = 'failed'; j.error = 'Timeline no longer exists'; continue; }
        j.status = 'preparing'; j.started = Date.now(); j.error = null; j.cancel = false; renderQueue();
        const tmp = await host.tempDir('render');
        // one render for a single clip; one per video clip for "individual clips"
        const parts = j.settings.mode === 'individual'
          ? Exporter.individualClips(tlx).map((c, i) => ({ tl: Exporter.soloTimeline(tlx, c), out: j.out.replace('<clip>', `${String(i + 1).padStart(3, '0')}_${App.clipName(c).replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_')}`) }))
          : [{ tl: tlx, out: j.out }];
        // one ffmpeg run; pct maps its progress onto the job bar
        const run = async (args, duration, part, pct) => {
          if (j.cancel) throw new Error('Cancelled');
          j.status = 'rendering'; j.part = part; j.waiting = 0; renderQueue();
          const done = new Promise(res => { const h = d => { if (d.id !== j.id) return; if (d.done) { App.off('render-progress', h); res(d); } else {
            // no frame written yet (d.pct null): the bar keeps its place and the job shows how long this run has worked on its first frame
            j.waiting = d.pct == null ? d.secs || 0 : null; if (d.pct != null) j.pct = pct ? pct(d.pct) : 0;
            const secs = (Date.now() - j.started) / 1000; j.eta = j.pct > 1 ? secs * (100 - j.pct) / j.pct : null; liveUpdate(j); } }; App.on('render-progress', h); });
          await host.renderStart(j.id, args, duration);
          const r = await done; if (!r.ok) throw new Error(j.cancel ? 'Cancelled' : r.error);
        };
        try {
          if (!parts.length) throw new Error('No video clips to render');
          const nested = await Exporter.nested(j.settings, tlx, tmp, (args, duration, name) => run(args, duration, `compound: ${name}`));
          for (let k = 0; k < parts.length; k++) {
            const st = { ...j.settings, nested, range: parts.length > 1 || j.settings.mode === 'individual' ? 'all' : j.settings.range };
            await Exporter.renderStereo(st, parts[k].tl, parts[k].out, tmp, (args, duration, label, pct) => run(args, duration, [parts.length > 1 ? `${k + 1}/${parts.length}` : null, label].filter(Boolean).join(' ') || null, p => (k + pct(p) / 100) / parts.length * 100));
            j.lastOut = parts[k].out;
          }
          if (!['failed', 'cancelled'].includes(j.status)) { j.status = 'done'; j.error = null; j.pct = 100; }
        } catch (e) { j.status = j.cancel ? 'cancelled' : 'failed'; j.error = e.message; }
        j.finished = Date.now(); await host.removeDir(tmp); App.markDirty(); renderQueue();
        if (j.status === 'done') toast(`Rendered ${(j.lastOut || j.out).split(/[\\/]/).pop()}`);
      }
      page.running = false; renderQueue();
    }
    let liveT = 0; function liveUpdate() { const now = performance.now(); if (now - liveT > 250) { liveT = now; renderQueue(); } }
    page.offs = [App.on('timeline', () => { renderSettings(); }), App.on('project', () => { renderSettings(); renderQueue(); })];
    page.unkeys = App.bindKeys(App.timelineKeys());
    page.parts = [prog, tl, picker];
    page.after = () => { Object.values(CODECS).forEach(c => c.nv && probeEncoder(c.nv)); renderSettings(); renderQueue(); };
    return root;
  },
  unmount() { this.offs.forEach(f => f()); this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); }
});
