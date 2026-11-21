// Core: project model, undo, events, DOM helpers, theme, shared media pool, popups.
'use strict';
const App = window.App = {
  project: null, projectPath: null, dirty: false,
  page: 'edit', pages: {}, sel: { clips: new Set(), media: new Set(), bin: null }, playhead: 0,
  tool: 'select', snap: true, linked: true, undoStack: [], redoStack: [], listeners: {}, mediaRuntime: {}
};

/* ---------------- helpers ---------------- */
const uid = (p = '') => p + Math.random().toString(36).slice(2, 9);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const dbToGain = db => db <= -60 ? 0 : Math.pow(10, db / 20);
const gainToDb = g => g <= 0.001 ? -60 : 20 * Math.log10(g);
const fileUrl = p => 'bfmedia://file/?p=' + encodeURIComponent(p); // served by main.js (long paths, range requests, CORS)
const deepClone = o => JSON.parse(JSON.stringify(o));
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const $ = (s, r = document) => r.querySelector(s);
function fmtTC(frames, fps, offset = 3600) {
  fps = Math.round(fps) || 30; const f = Math.round(frames) + offset * fps; const neg = f < 0; let a = Math.abs(f);
  const ff = a % fps; a = (a - ff) / fps; const s = a % 60; a = (a - s) / 60; const m = a % 60; const h = (a - m) / 60;
  const p = n => String(n).padStart(2, '0');
  return (neg ? '-' : '') + `${p(h)}:${p(m)}:${p(s)}:${p(ff)}`;
}
function fmtDur(sec) { sec = Math.max(0, sec || 0); const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return `${m}:${String(s).padStart(2, '0')}`; }
function fmtBytes(n) { if (!n) return '0 B'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return `${n.toFixed(i ? 1 : 0)} ${u[i]}`; }
function parseTC(str, fps) {
  const parts = String(str).trim().split(/[:;.]/).map(Number);
  if (parts.some(isNaN)) return null;
  while (parts.length < 4) parts.unshift(0);
  const [h, m, s, f] = parts; return ((h * 3600 + m * 60 + s) - 3600) * Math.round(fps) + f;
}

/* Inline SVG glyphs (original, drawn for this app). */
const ICON_PATHS = {
  media: '<rect x="3" y="5" width="18" height="14" rx="1"/><path d="M3 9h18M8 5v4M13 5v4M18 5v4"/>',
  photo: '<rect x="3" y="6" width="18" height="13" rx="1"/><circle cx="12" cy="12.5" r="3.5"/><path d="M8 6l1.5-2h5L16 6"/>',
  cut: '<circle cx="6" cy="17" r="2.5"/><circle cx="18" cy="17" r="2.5"/><path d="M7.8 15.2L18 4M16.2 15.2L6 4"/>',
  edit: '<path d="M3 6h10M3 12h18M3 18h7"/><rect x="14" y="4" width="7" height="4"/><rect x="11" y="16" width="10" height="4"/>',
  graphics: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="12" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8.3 7l7.4 4M8.3 17l7.4-4"/>',
  color: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="8" r="2"/><circle cx="8.5" cy="14" r="2"/><circle cx="15.5" cy="14" r="2"/>',
  audio: '<path d="M4 15v-6M8 18V6M12 14v-4M16 20V4M20 15v-6"/>',
  deliver: '<path d="M12 3l7 7h-4v8H9v-8H5z"/><path d="M4 21h16"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>', pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/>',
  stop: '<rect x="6" y="6" width="12" height="12" fill="currentColor"/>', start: '<path d="M5 4v16M19 4L8 12l11 8z" fill="currentColor"/>',
  end: '<path d="M19 4v16M5 4l11 8-11 8z" fill="currentColor"/>', back: '<path d="M14 5l-8 7 8 7z" fill="currentColor"/><path d="M18 5v14"/>',
  fwd: '<path d="M10 5l8 7-8 7z" fill="currentColor"/><path d="M6 5v14"/>', loop: '<path d="M4 12a7 7 0 0 1 12-5l2 2M20 12a7 7 0 0 1-12 5l-2-2"/><path d="M18 4v5h-5M6 20v-5h5"/>',
  select: '<path d="M6 3l12 9-6 1 3 7-2.5 1-3-7L6 18z"/>', blade: '<path d="M12 3v18"/><path d="M8 7l4-4 4 4"/><path d="M5 21h14"/>',
  trim: '<path d="M9 4v16M15 4v16M4 8l5 4-5 4M20 8l-5 4 5 4"/>', snap: '<path d="M6 4v8a6 6 0 0 0 12 0V4"/><path d="M6 8h4M14 8h4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.6 0l3-3a4 4 0 0 0-5.6-5.6L11.5 7"/><path d="M14 10a4 4 0 0 0-5.6 0l-3 3a4 4 0 0 0 5.6 5.6l1.5-1.5"/>',
  marker: '<path d="M6 3h12v12l-6 6-6-6z"/>', zoomin: '<circle cx="10" cy="10" r="6"/><path d="M15 15l5 5M7 10h6M10 7v6"/>', zoomout: '<circle cx="10" cy="10" r="6"/><path d="M15 15l5 5M7 10h6"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="1"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', folder: '<path d="M3 6h7l2 2h9v11H3z"/>',
  import: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/>', save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',
  open: '<path d="M3 7h7l2 2h9v10H3z"/><path d="M3 12h18"/>', new: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M12 11v6M9 14h6"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-3"/>', redo: '<path d="M15 7l5 5-5 5"/><path d="M20 12H9a5 5 0 0 0 0 10h3"/>',
  key: '<path d="M12 3l9 9-9 9-9-9z"/>', keyon: '<path d="M12 3l9 9-9 9-9-9z" fill="currentColor"/>', reset: '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v5h5"/>',
  grab: '<rect x="4" y="5" width="16" height="12" rx="1"/><circle cx="12" cy="11" r="3"/><path d="M9 20h6"/>', render: '<circle cx="12" cy="12" r="8"/><path d="M10 8l6 4-6 4z" fill="currentColor"/>',
  insert: '<path d="M4 6h6v12H4zM14 6h6v12h-6z"/><path d="M12 3v18"/>', overwrite: '<path d="M4 6h16v12H4z"/><path d="M9 9h6v6H9z" fill="currentColor"/>',
  append: '<path d="M3 6h10v12H3z"/><path d="M16 12h6M19 9v6"/>', top: '<path d="M5 13h14v6H5z"/><path d="M8 5h8v5H8z" fill="currentColor"/>',
  text: '<path d="M5 5h14M12 5v15M9 20h6"/>', solid: '<rect x="4" y="4" width="16" height="16" fill="currentColor"/>', fade: '<path d="M3 20L21 4v16z"/>',
  dissolve: '<path d="M3 20L12 4l9 16"/><path d="M3 4l9 16 9-16"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V4H4v12h4"/>',
  scope: '<path d="M3 20h18M5 16l4-6 4 3 6-9"/>', mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>',
  reveal: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v6H4V6h6"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>', star: '<path d="M12 3l2.8 6 6.2.6-4.7 4.2 1.4 6.2L12 17l-5.7 3 1.4-6.2L3 9.6 9.2 9z"/>'
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.innerHTML = ICON_PATHS[name] || ''; return s;
}
function iconBtn(name, title, onclick, extra = {}) { return el('button', { class: 'iconbtn' + (extra.lit ? ' lit' : ''), title, 'aria-label': title, onclick, 'data-icon': name, ...extra.attrs }, icon(name)); }
/* Change a button's icon only when it is a different icon. Replacing the icon under the pointer between press and release (as a
   per-frame refresh during playback did) makes the browser drop the click: the press and the release land on different elements. */
function setIcon(btn, name) { if (btn.dataset.icon !== name) { btn.dataset.icon = name; btn.replaceChildren(icon(name)); } }

/* ---------------- events ---------------- */
App.on = (evt, fn) => { (App.listeners[evt] = App.listeners[evt] || []).push(fn); return () => App.off(evt, fn); };
App.off = (evt, fn) => { App.listeners[evt] = (App.listeners[evt] || []).filter(f => f !== fn); };
App.emit = (evt, data) => { for (const fn of (App.listeners[evt] || []).slice()) { try { fn(data); } catch (e) { console.error(evt, e); } } };

/* ---------------- project model ---------------- */
// A project file is JSON with this format id, saved as .clipworks. Projects saved under the earlier names (.cutworks and .bfproj files with the
// old ids) still open (legacy types, read only), and are saved as .clipworks with the new id from then on.
const PROJECT_FORMAT = 'clipworks-project', PROJECT_FORMATS_OLD = ['bifrost-studio-project', 'cutworks-project'];
const PROJECT_FILTERS = [{ name: 'ClipWorks project', extensions: ['clipworks', 'cutworks', 'bfproj'] }];
function newTimeline(name, fps) {
  return {
    id: uid('tl_'), name, fps,
    tracks: [{ id: 'V2', kind: 'video', name: 'Video 2', enabled: true, locked: false }, { id: 'V1', kind: 'video', name: 'Video 1', enabled: true, locked: false },
      { id: 'A1', kind: 'audio', name: 'Audio 1', volume: 0, pan: 0, mute: false, solo: false, locked: false }, { id: 'A2', kind: 'audio', name: 'Audio 2', volume: 0, pan: 0, mute: false, solo: false, locked: false }],
    clips: [], markers: [], inF: null, outF: null, master: { volume: 0 }
  };
}
function newProject(name = 'Untitled Project') {
  const tl = newTimeline('Timeline 1', 30);
  return {
    format: PROJECT_FORMAT, version: 1, name, fps: 30, width: 1920, height: 1080, sampleRate: 48000,
    bins: [{ id: 'bin_master', name: 'Master' }], media: [], timelines: [tl], activeTimeline: tl.id,
    comps: {}, stills: [], renderQueue: [], deliver: null, created: new Date().toISOString()
  };
}
App.tl = () => App.project.timelines.find(t => t.id === App.project.activeTimeline) || App.project.timelines[0];
App.media = id => App.project.media.find(m => m.id === id);
App.clip = id => App.tl().clips.find(c => c.id === id);
App.track = id => App.tl().tracks.find(t => t.id === id);
App.fps = () => App.tl().fps || App.project.fps;
App.tlEnd = (tl = App.tl()) => tl.clips.reduce((m, c) => Math.max(m, c.start + c.dur), 0);
App.videoTracks = () => App.tl().tracks.filter(t => t.kind === 'video');
App.audioTracks = () => App.tl().tracks.filter(t => t.kind === 'audio');

/* ---------------- undo ---------------- */
// Transcripts are large and only ever replaced whole (a new transcription) or deleted (Clear transcription), so snapshots refer to
// them by key instead of copying every word.
const TRANSCRIPTS = new Map(), transcriptKeys = new WeakMap(); let transcriptCount = 0;
const transcriptKey = t => { if (!t) return null; let k = transcriptKeys.get(t); if (!k) { k = 't' + (++transcriptCount); transcriptKeys.set(t, k); TRANSCRIPTS.set(k, t); } return k; };
function snapshot() { return JSON.stringify({ timelines: App.project.timelines, comps: App.project.comps, media: App.project.media.map(m => m.kind === 'compound' ? { ...m } : ({ id: m.id, grade: m.grade, rating: m.rating, flag: m.flag, label: m.label, meta: m.meta, notes: m.notes || '', photo: m.photo, binId: m.binId, name: m.name, syncAudio: m.syncAudio || null, stereoR: m.stereoR || null, transcript: transcriptKey(m.transcript), people: m.people || null, keywords: m.keywords || null })), bins: App.project.bins, smartBins: App.project.smartBins, groups: App.project.groups || [], faces: App.project.faces || [] }); }
function restore(s) {
  const o = JSON.parse(s);
  App.project.timelines = o.timelines; App.project.comps = o.comps; App.project.bins = o.bins; App.project.smartBins = o.smartBins || []; App.project.groups = o.groups || []; App.project.faces = o.faces || [];
  const keep = new Set(o.media.map(r => r.id)); App.project.media = App.project.media.filter(m => m.kind !== 'compound' || keep.has(m.id)); // compound pool items come and go with their timelines
  for (const r of o.media) {
    const m = App.media(r.id);
    if (m) { const { transcript, ...rest } = r; Object.assign(m, rest); if (!m.stereoR) delete m.stereoR; if (transcript) m.transcript = TRANSCRIPTS.get(transcript) || m.transcript; else delete m.transcript; }
    else if (r.kind === 'compound') App.project.media.push(r);
  }
  for (const id of [...App.sel.clips]) if (!App.clip(id)) App.sel.clips.delete(id);
  if (App.sel.bin && App.sel.bin !== 'bin_master' && !App.project.bins.some(b => b.id === App.sel.bin) && !App.project.smartBins.some(b => b.id === App.sel.bin)) App.sel.bin = 'bin_master'; // the shown bin was undone
}
App.commit = (label, fn) => {
  App.undoStack.push({ label, s: snapshot() }); if (App.undoStack.length > 150) App.undoStack.shift();
  App.redoStack = [];
  try { fn(); } finally { App.markDirty(); App.emit('timeline'); }
};
// A step that removed clips from the pool keeps them (step.removed: [index, media]), since snapshots hold only part of each clip:
// undo puts them back where they were, redo takes them out again.
const putBackRemoved = st => { if (st.removed) for (const [i, m] of st.removed) if (!App.media(m.id)) App.project.media.splice(Math.min(i, App.project.media.length), 0, m); };
const takeOutRemoved = st => { if (st.removed) { const gone = new Set(st.removed.map(([, m]) => m.id)); App.project.media = App.project.media.filter(m => !gone.has(m.id)); } };
const afterUndoRedo = () => { App.markDirty(); App.emit('timeline'); App.emit('grade'); App.emit('comp'); App.emit('media'); }; // the pool shows tags, bins and pairs too
App.undo = () => { const u = App.undoStack.pop(); if (!u) return toast('Nothing to undo'); App.redoStack.push({ label: u.label, s: snapshot(), removed: u.removed }); restore(u.s); putBackRemoved(u); afterUndoRedo(); toast(`Undo ${u.label}`); };
App.redo = () => { const r = App.redoStack.pop(); if (!r) return toast('Nothing to redo'); App.undoStack.push({ label: r.label, s: snapshot(), removed: r.removed }); restore(r.s); takeOutRemoved(r); afterUndoRedo(); toast(`Redo ${r.label}`); };
App.markDirty = () => { if (!App.dirty) { App.dirty = true; updateTitle(); } };
function updateTitle() {
  const p = App.project; if (!p) return;
  $('#ro-project').textContent = p.name + (App.dirty ? ' *' : '');
  $('#ro-timeline').textContent = App.tl().name;
  $('#ro-format').textContent = `${p.width} ${p.height} ${App.fps()}`;
  const t = `${p.name}${App.dirty ? ' *' : ''} - ClipWorks - Video editor`; if (t !== updateTitle.last) { updateTitle.last = t; host.setTitle(t); } // runs on every timeline change
}
App.updateTitle = updateTitle; App.on('timeline', updateTitle); // the top bar follows timeline switches, including undo

/* ---------------- playhead ---------------- */
App.setPlayhead = (f, opts = {}) => {
  f = Math.max(0, Math.round(f));
  if (f === App.playhead && !opts.force) return;
  App.playhead = f; $('#ro-tc').textContent = fmtTC(f, App.fps());
  App.emit('playhead', opts);
};

/* ---------------- media import ---------------- */
const MEDIA_EXT = /\.(mp4|mov|m4v|mkv|webm|avi|mxf|mts|m2ts|ts|wmv|flv|mpg|mpeg|3gp|wav|mp3|aac|m4a|flac|ogg|opus|aif|aiff|wma|png|jpe?g|bmp|tiff?|webp|gif|exr|dng|cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|rwl|pef|srw|x3f|3fr|iiq|erf|mef|mos|kdc|dcr|raw)$/i;
App.isMedia = p => MEDIA_EXT.test(p);
App.importPaths = async (paths, binId) => {
  binId = binId || (App.sel.bin && !App.sel.bin.startsWith('sb_') ? App.sel.bin : 'bin_master'); // a smart bin only lists clips; new ones go in a real bin
  const added = [];
  for (const p of paths) {
    if (!App.isMedia(p)) continue;
    if (App.project.media.some(m => m.path === p && m.binId === binId)) continue;
    try {
      const info = await host.probe(p);
      if (info.kind === 'unknown') { toast(`${info.name} has no audio or video`); continue; }
      const m = { id: uid('m_'), binId, ...info, rating: 0, flag: false, grade: null, proxy: null, thumb: null, filmstrip: null, added: Date.now() };
      App.project.media.push(m); added.push(m);
      App.prepareMedia(m);
    } catch (e) { toast(`Couldn't read ${p.split(/[\\/]/).pop()}: ${e.message}`); }
  }
  if (added.length) { App.markDirty(); App.emit('media'); toast(`Imported ${added.length} item${added.length > 1 ? 's' : ''}`); }
  return added;
};
/* A file to place, as its media pool item: the one already in the pool (the same path, any slashes or case; not a subclip of it), else
   imported now (null if it can't be read). importPaths adds nothing for a file already in the bin, so placing by path goes through this. */
App.poolItem = async p => { const key = s => String(s).replace(/\//g, '\\').toLowerCase(); return App.project.media.find(x => x.path && !x.sub && key(x.path) === key(p)) || (await App.importPaths([p]))[0] || null; };
App.prepareMedia = async (m) => {
  const rt = App.mediaRuntime[m.id] = App.mediaRuntime[m.id] || { status: '' };
  if (m.kind === 'multicam' || m.kind === 'compound') return; // virtual items: their angles or timelines carry the media
  if (!(await host.exists(m.path))) { rt.offline = true; rt.status = 'Offline'; App.emit('media'); App.emit('timeline-visual'); Engine.request(); return; }
  rt.offline = false;
  try {
    if (m.raw && !(m.proxy && await host.exists(m.proxy))) { rt.status = 'Decoding'; App.emit('media'); m.proxy = await host.rawDecode(m.path); rt.status = ''; App.emit('media'); App.emit('playhead', { force: true }); } // camera RAW decodes through Windows
    if (!m.raw && m.kind === 'image' && /\.(tiff?|exr)$/i.test(m.path) && !(m.proxy && await host.exists(m.proxy))) { m.proxy = await host.stillProxy(m.path); App.emit('playhead', { force: true }); }
    if (m.kind === 'video' && !('colorPrimaries' in m)) { const p = await host.probe(m.path); for (const k of ['colorSpace', 'colorRange', 'colorPrimaries', 'colorTransfer']) m[k] = p[k] || ''; App.markDirty(); } // older projects: full colour tags decide how the preview decodes
    // untagged SD and the like: Chromium would read another matrix than the render, so the viewer plays a copy with the tags written in
    if (m.kind === 'video' && m.previewable && /^(h264|av1|vp9)$/.test(m.vcodec || '') && /^bt(709|601)$/.test(App.yuvMatrix(m)) && App.browserMatrix(m) !== App.yuvMatrix(m) && !(m.tagged && await host.exists(m.tagged))) {
      try { m.tagged = await host.tagCopy(m.path, App.yuvMatrix(m), m.colorRange === 'pc', m.vcodec); App.markDirty(); App.emit('playhead', { force: true }); } catch (e) { m.tagged = null; console.warn('tag copy', m.name, e.message); } }
    if (m.hasVideo && !m.thumb) { m.thumb = await host.thumb(m.raw ? m.proxy : m.path, m.kind === 'image' ? 0 : m.sub ? m.sub[0] + Math.min(0.5, (m.sub[1] - m.sub[0]) / 3) : Math.min(1, m.duration / 3)); App.emit('media'); }
    if (m.kind === 'video' && !m.filmstrip) { m.filmstrip = await host.filmstrip(m.path, m.duration, 12, 54); App.emit('timeline-visual'); }
    if (m.hasAudio && !rt.peaks) { rt.peaks = await host.waveform(m.path); App.emit('timeline-visual'); }
    if (m.kind === 'video' && !m.previewable && !(m.proxy && /px2_/.test(m.proxy) && await host.exists(m.proxy))) {
      rt.status = 'Proxy'; App.emit('media');
      m.proxy = await host.proxy(m.path, App.yuvMatrix(m)); rt.status = ''; App.markDirty(); App.emit('media'); App.emit('playhead', { force: true });
    }
  } catch (e) { rt.status = 'Error'; console.warn('prepare', m.name, e); App.emit('media'); }
};
App.previewPath = m => m.proxy && ((m.kind === 'video' && !m.previewable) || m.kind === 'image') ? m.proxy : m.tagged || m.path; /* tagged: the copy with colour tags (prepareMedia) */

/* ---------------- project io ---------------- */
App.loadProject = (p, path = null) => {
  App.project = p; App.projectPath = path; App.dirty = false; App.undoStack = []; App.redoStack = [];
  App.sel.clips.clear(); App.sel.media.clear(); App.sel.bin = p.bins[0].id; App.playhead = 0; App.mediaRuntime = {};
  for (const m of p.media) if (m.binId && !p.bins.some(b => b.id === m.binId)) m.binId = 'bin_master'; // clips imported into a smart bin by older versions
  for (const m of p.media) App.prepareMedia(m);
  updateTitle(); App.emit('project'); App.emit('media'); App.emit('timeline'); App.setPlayhead(0, { force: true });
};
// Projects in the BaseWorks work folder when BaseWorks installed this copy (main.js, app:workDir), else null: the project dialogs start there
const projectsDir = () => host.workDir('Projects');
App.save = async (as = false) => {
  let path = App.projectPath;
  if (!path || as) {
    const dir = await projectsDir(), file = (App.project.name || 'Project') + '.clipworks';
    path = await host.saveDialog({ title: 'Save project', defaultPath: dir ? `${dir}\\${file}` : file, filters: [{ name: 'ClipWorks project', extensions: ['clipworks'] }] });
    if (!path) return false;
    App.project.name = path.split(/[\\/]/).pop().replace(/\.(clipworks|cutworks|bfproj)$/i, '');
  }
  App.project.saved = new Date().toISOString();
  await host.writeText(path, JSON.stringify(App.project, null, 1));
  App.projectPath = path; App.dirty = false; updateTitle(); App.addRecent(path); toast('Project saved'); return true;
};
/* Project archive: the project plus every media file and LUT it uses, copied into one folder; it opens from wherever that folder goes. */
App.exportArchive = async (dir) => {
  const from = dir ? null : await projectsDir();
  dir = dir || (await host.openDialog({ title: 'Choose where to put the project archive', ...(from ? { defaultPath: from } : {}), properties: ['openDirectory', 'createDirectory'] }))[0]; if (!dir) return null;
  const name = (App.project.name || 'Project').replace(/[\\/:*?"<>|]/g, '_'), root = `${dir}\\${name}.clipworks-archive`, p = deepClone(App.project), used = new Map(), taken = new Set();
  const place = (src, sub) => { if (used.has(src)) return used.get(src); const base = src.split(/[\\/]/).pop(); let n = base, k = 1; while (taken.has(`${sub}/${n}`)) n = base.replace(/(\.[^.]+)?$/, `_${k++}$1`); taken.add(`${sub}/${n}`); used.set(src, `${sub}/${n}`); return used.get(src); };
  for (const m of p.media) if (m.path) m.relPath = place(m.path, 'media');
  const grades = [...p.timelines.flatMap(t => [t.grade, ...t.clips.map(c => c.grade)]), ...(p.groups || []).flatMap(g => [g.pre, g.post]), ...p.media.map(m => m.grade)].filter(Boolean);
  for (const g of grades) for (const n of Grade.allNodes(g)) if (n.lut && n.lut.path) n.lut.relPath = place(n.lut.path, 'luts');
  let k = 0; for (const [src, rel] of used) { toast(`Archiving ${++k} of ${used.size}`); await host.copyFile(src, `${root}\\${rel.replace(/\//g, '\\')}`); }
  for (const m of p.media) { if (m.relPath) m.path = `${root}\\${m.relPath.replace(/\//g, '\\')}`; delete m.proxy; delete m.thumb; delete m.filmstrip; } // the caches rebuild on the other machine
  for (const g of grades) for (const n of Grade.allNodes(g)) if (n.lut && n.lut.relPath) n.lut.path = `${root}\\${n.lut.relPath.replace(/\//g, '\\')}`;
  const file = `${root}\\${name}.clipworks`; await host.writeText(file, JSON.stringify(p, null, 1)); toast(`Archived ${used.size} files to ${name}.clipworks-archive`); return file;
};
// an archive that was moved: media and LUTs are found beside the project file by their archive-relative paths
App.relinkArchive = async (p, file) => {
  const dir = file.replace(/[\\/][^\\/]+$/, ''), fix = async o => { if (o && o.relPath && !(await host.exists(o.path))) { const cand = dir + '\\' + o.relPath.replace(/\//g, '\\'); if (await host.exists(cand)) o.path = cand; } };
  for (const m of p.media) await fix(m);
  for (const g of [...p.timelines.flatMap(t => [t.grade, ...t.clips.map(c => c.grade)]), ...(p.groups || []).flatMap(x => [x.pre, x.post])].filter(Boolean)) for (const n of Grade.allNodes(g)) await fix(n.lut);
};
App.open = async () => {
  if (!(await App.confirmDiscard())) return;
  const from = await projectsDir(), [path] = await host.openDialog({ title: 'Open project', ...(from ? { defaultPath: from } : {}), properties: ['openFile'], filters: PROJECT_FILTERS });
  if (path) await App.openPath(path);
};
App.openPath = async (path) => {
  try {
    const p = JSON.parse(await host.readText(path));
    if (p.format !== PROJECT_FORMAT && !PROJECT_FORMATS_OLD.includes(p.format)) throw new Error('Not a ClipWorks project');
    p.format = PROJECT_FORMAT; // an older project is saved with the new id
    await App.relinkArchive(p, path);
    App.loadProject(p, path); App.addRecent(path); toast(`Opened ${p.name}`); return true;
  } catch (e) { toast(`Couldn't open project: ${e.message}`); return false; }
};

/* ---------------- project manager (recent projects) ---------------- */
App.recent = () => { try { return JSON.parse(localStorage.getItem('bf.recent')) || []; } catch (e) { return []; } };
App.addRecent = (path) => {
  const P = App.project, list = App.recent().filter(r => r.path.toLowerCase() !== path.toLowerCase());
  list.unshift({ path, name: P.name, saved: Date.now(), timelines: P.timelines.length, media: P.media.length, format: `${P.width} x ${P.height} ${App.fps()}` });
  try { localStorage.setItem('bf.recent', JSON.stringify(list.slice(0, 24))); } catch (e) {}
};
/* AI agents: while the app is open, any MCP client (the open standard Claude Code, Codex, Claude Desktop, Cursor, Gemini CLI and
   VS Code speak) works on the project through ClipWorks' local server, which needs its key (main.js, mcp-agent.js). BaseWorks
   connects AI apps to all the Works apps at once (its AI apps page): this shows the ones it connected ClipWorks to, as it last saw
   them (install.json, read each time the panel opens), and Connect in BaseWorks opens that page. Any other app takes a snippet.
   In Settings, and from the Project Manager. */
App.agentPanel = () => {
  const suite = el('div', { style: 'display:grid;gap:6px' }), msg = el('div', { class: 'hint', style: 'white-space:pre-wrap;user-select:text' });
  const code = el('pre', { class: 'mono', style: 'white-space:pre-wrap;word-break:break-all;background:var(--well, #07090b);padding:8px;margin:0;max-height:160px;overflow:auto;font-size:11px;user-select:text' });
  const kind = el('select', { class: 'field' }, [['json', 'JSON (most AI apps)'], ['toml', 'TOML (Codex)'], ['http', 'URL and key (HTTP)']].map(([k, n]) => el('option', { value: k }, n)));
  let snips = {}; const show = () => { code.textContent = snips[kind.value] || ''; }; kind.addEventListener('change', show);
  const names = n => n.length < 2 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`; // A, B and C
  const openSuite = async () => { const r = await host.openSuite(); if (!r.ok) toast(`Couldn't open BaseWorks: ${r.message}`); };
  async function render() {
    const s = await host.agentStatus(); snips = s.snippets; show(); msg.textContent = s.note;
    suite.replaceChildren(...(s.suitePath ? [
      el('div', { class: 'hint' }, 'AI apps reach ClipWorks through BaseWorks, which connects them to all your Works apps at once.'),
      el('div', { class: 'prop', style: 'grid-template-columns:minmax(0,1fr) auto;gap:6px' },
        el('div', null, el('div', { style: 'color:var(--fg)' }, s.connected.length ? `Connected to ${names(s.connected)}.` : 'Not connected to an AI app yet.'),
          el('div', { class: 'hint', style: 'font-size:11px' }, 'As BaseWorks last saw it.')),
        el('button', { class: 'btn sm outline', onclick: openSuite }, 'Connect in BaseWorks'))]
      : [el('div', { class: 'hint' }, s.managed ? 'Update BaseWorks to connect AI apps from its AI apps page.' : 'Install ClipWorks through BaseWorks to connect AI apps in one click, or copy the setup below into your AI app.')]));
  }
  render();
  return el('div', { style: 'display:grid;gap:8px' },
    el('div', { class: 'hint' }, 'AI agents can work on the open project over MCP, an open standard: read clips, transcripts, frames and sound levels; cut, grade, mix, subtitle and render. Every change can be undone. The AI app opens ClipWorks when it needs it.'),
    suite, msg,
    el('div', { class: 'prop', style: 'grid-template-columns:110px minmax(0,1fr) auto;gap:6px' }, el('span', null, 'Other apps'), kind, el('button', { class: 'btn sm outline', onclick: async () => { await host.copy(code.textContent); toast('Copied'); } }, 'Copy')),
    code);
};
App.connectAgent = () => popup('Connect an AI agent', App.agentPanel(), [{ label: 'Close' }], { width: 'min(520px, calc(100vw - 32px))' });
App.projectManager = () => {
  const grid = el('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;max-height:60vh;overflow:auto' });
  const pm = popup('Project manager', grid, [
    { label: 'Connect AI agent...', on: () => App.connectAgent() },
    { label: 'Export archive...', on: () => App.exportArchive() },
    { label: 'Open...', on: () => App.open() },
    { label: 'New project', cls: 'primary', on: () => App.newProject() }], { width: 'min(860px, calc(100vw - 32px))' });
  async function render() {
    const list = App.recent();
    if (!list.length) { grid.replaceChildren(el('div', { class: 'empty', style: 'grid-column:1/-1' }, 'No recent projects. Save a project and it appears here.')); return; }
    const exists = await Promise.all(list.map(r => host.exists(r.path)));
    grid.replaceChildren(...list.map((r, i) => el('div', { class: 'job' + (exists[i] ? '' : ' failed'), style: 'cursor:pointer;margin:0', title: r.path,
      onclick: async () => { if (!exists[i]) return toast('That project file has moved or been deleted'); if (!(await App.confirmDiscard())) return; pm.close(); await App.openPath(r.path); },
      oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ label: 'Reveal in Explorer', disabled: !exists[i], on: () => host.reveal(r.path) }, { label: 'Remove from list', danger: true, on: () => { try { localStorage.setItem('bf.recent', JSON.stringify(App.recent().filter(x => x.path !== r.path))); } catch (er) {} render(); } }]); } },
      el('div', { class: 'jt' }, el('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, r.name), App.projectPath && App.projectPath.toLowerCase() === r.path.toLowerCase() ? el('span', { class: 'mono', style: 'color:var(--accent)' }, 'Open') : null),
      el('div', { class: 'jp' }, r.path), el('div', { class: 'jp' }, exists[i] ? `${r.format || ''}   ${r.timelines || 1} timeline${(r.timelines || 1) > 1 ? 's' : ''}   ${r.media || 0} clips` : 'File missing'),
      el('div', { class: 'jp mono' }, new Date(r.saved).toLocaleString()))));
  }
  render();
};

/* ---------------- keyboard customization ---------------- */
// Every shortcut, by its default combo. A user binding maps a new combo onto the default, so handlers keep one name per action.
App.ACTIONS = [
  ['Playback', [[' ', 'Play / pause'], ['j', 'Shuttle reverse'], ['k', 'Stop'], ['l', 'Shuttle forward'], ['arrowleft', 'Previous frame'], ['arrowright', 'Next frame'], ['shift+arrowleft', 'Back one second'], ['shift+arrowright', 'Forward one second'], ['home', 'Go to start'], ['end', 'Go to end'], ['arrowup', 'Previous edit'], ['arrowdown', 'Next edit']]],
  ['Marking', [['i', 'Mark in'], ['o', 'Mark out'], ['alt+x', 'Clear in and out'], ['m', 'Add marker'], ['shift+m', 'Add and edit marker'], ['shift+arrowup', 'Previous marker'], ['shift+arrowdown', 'Next marker']]],
  ['Editing', [['a', 'Selection mode'], ['t', 'Trim edit mode'], ['b', 'Blade edit mode'], ['n', 'Snapping'], ['ctrl+shift+l', 'Linked selection'], ['ctrl+b', 'Split at playhead'], ['delete', 'Delete'], ['shift+delete', 'Ripple delete'], ['d', 'Enable or disable clip'], ['ctrl+c', 'Copy'], ['ctrl+v', 'Paste'], ['ctrl+a', 'Select all'], [',', 'Nudge left one frame'], ['.', 'Nudge right one frame'], ['f9', 'Insert'], ['f10', 'Overwrite'], ['f11', 'Replace'], ['shift+f11', 'Fit to fill'], ['shift+f10', 'Ripple overwrite'], ['f12', 'Place on top'], ['shift+f12', 'Append to end'], ['p', 'Cinema viewer'], ['shift+z', 'Zoom to fit'], ['=', 'Zoom in'], ['-', 'Zoom out']]],
  ['Color', [['alt+s', 'Add serial node'], ['ctrl+alt+g', 'Grab still'], ['ctrl+d', 'Disable current node'], ['=', 'Apply grade from previous clip', 'color:=']]],
  ['Project', [['ctrl+s', 'Save project'], ['ctrl+shift+s', 'Save project as'], ['ctrl+o', 'Open project'], ['ctrl+n', 'New project'], ['ctrl+i', 'Import media'], ['ctrl+z', 'Undo'], ['ctrl+shift+z', 'Redo']]],
  ['Pages', App_pageActions()]
];
function App_pageActions() { return ['Media', 'Photo', 'Cut', 'Edit', 'Graphics', 'Color', 'Audio', 'Deliver'].map((p, i) => [`shift+${i + 1}`, `${p[0]}${p.slice(1).toLowerCase()} page`]); }
App.userKeys = () => { try { return JSON.parse(localStorage.getItem('bf.keys')) || {}; } catch (e) { return {}; } };
// Actions that work on one page only and share their default key with another action are stored under their own id (an entry's
// third item), so each can be rebound alone; on its page that key means the page's action.
App.SCOPED_KEYS = { 'color:=': { page: 'color', key: '=' } };
const keyOfAction = id => (App.SCOPED_KEYS[id] || {}).key ?? id;
const keyScope = id => (App.SCOPED_KEYS[id] || {}).page || 'all';
App.translateKey = k => {
  const u = App.userKeys(), pg = App.page, sc = App.SCOPED_KEYS;
  const pageOwns = d => Object.values(sc).some(s => s.page === pg && s.key === d); // here that default key belongs to the page's action
  for (const [id, combo] of Object.entries(u)) if (combo === k && (sc[id] ? sc[id].page === pg : !pageOwns(id))) return keyOfAction(id); // a user combo stands for its action's default
  for (const [id, s] of Object.entries(sc)) if (s.page === pg && s.key === k) return u[id] !== undefined ? null : k;
  return u[k] !== undefined ? null : k;                                       // a default that was moved elsewhere no longer fires
};
App.keyLabel = k => !k ? 'None' : k === ' ' ? 'Space' : k.split('+').map(p => p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)).join('+').replace('Arrow', '');
App.comboFromEvent = e => (e.ctrlKey ? 'ctrl+' : '') + (e.shiftKey ? 'shift+' : '') + (e.altKey ? 'alt+' : '') + (e.code.startsWith('Digit') ? e.code.slice(5) : e.key.toLowerCase());
App.keyboardSettings = () => {
  const body = el('div', { style: 'display:grid;gap:6px;max-height:62vh;overflow:auto;padding-right:6px' });
  let capturing = null;
  const save = u => { try { localStorage.setItem('bf.keys', JSON.stringify(u)); } catch (e) {} render(); };
  function render() {
    const u = App.userKeys();
    body.replaceChildren(...App.ACTIONS.flatMap(([group, acts]) => [el('div', { class: 'section-head', style: 'margin:6px 0 2px' }, group),
      ...acts.map(([def, label, sid]) => {
        const id = sid || def, cur = u[id] !== undefined ? u[id] : def, changed = u[id] !== undefined;
        const b = el('button', { class: 'btn sm outline mono', style: { minWidth: '150px', justifyContent: 'center', color: changed ? 'var(--accent)' : '' } }, capturing === id ? 'Press keys...' : App.keyLabel(cur));
        b.addEventListener('click', () => { capturing = id; render(); });
        return el('div', { class: 'prop', style: 'grid-template-columns:minmax(0,1fr) auto auto' }, el('span', { style: 'color:var(--fg)' }, label), b,
          changed ? el('button', { class: 'btn sm', title: 'Back to default', onclick: () => { const x = App.userKeys(); delete x[id]; save(x); } }, 'Reset') : el('span', { style: 'width:52px' }));
      })]));
  }
  const cap = e => {
    if (!capturing) return; if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'Escape') { capturing = null; return render(); }
    const combo = e.key === 'Backspace' && !e.ctrlKey && !e.shiftKey ? '' : App.comboFromEvent(e);
    const u = App.userKeys(), id = capturing, def = keyOfAction(id); capturing = null;
    // one combo, one action (among actions that work in the same place): clear whichever action held it before
    for (const [d, c] of Object.entries(u)) if (c === combo && d !== id && combo && keyScope(d) === keyScope(id)) { u[d] = ''; toast(`${App.keyLabel(combo)} moved from another action`); }
    if (combo && combo !== def) for (const [, acts] of App.ACTIONS) for (const [d2, , s2] of acts) { const id2 = s2 || d2; if (d2 === combo && id2 !== id && !Object.prototype.hasOwnProperty.call(u, id2) && keyScope(id2) === keyScope(id)) { u[id2] = ''; toast(`${App.keyLabel(combo)} moved from another action`); } }
    if (combo === def) delete u[id]; else u[id] = combo;
    save(u);
  };
  addEventListener('keydown', cap, true);
  popup('Keyboard customization', el('div', { style: 'display:grid;gap:8px' }, el('p', { class: 'hint', style: 'margin:0' }, 'Click a shortcut, then press the new keys. Backspace clears it, Escape cancels.'), body),
    [{ label: 'Reset all', cls: 'danger', keep: true, on: () => { try { localStorage.removeItem('bf.keys'); } catch (e) {} render(); } }, { label: 'Done', cls: 'primary', on: () => removeEventListener('keydown', cap, true) }],
    { width: 'min(620px, calc(100vw - 32px))', onClose: () => removeEventListener('keydown', cap, true) });
  render();
};
App.newProject = async () => { if (!(await App.confirmDiscard())) return; App.loadProject(newProject()); };
App.confirmDiscard = () => new Promise(res => {
  if (!App.dirty) return res(true);
  popup('Unsaved changes', el('p', { style: 'margin:0;color:var(--muted)' }, `Save changes to ${App.project.name} first?`), [
    { label: 'Cancel', on: () => res(false) },
    { label: "Don't save", cls: 'danger', on: () => res(true) },
    { label: 'Save', cls: 'primary', on: async () => res(await App.save()) }
  ]);
});

/* ---------------- popups, menus, toast ---------------- */
function popup(title, body, actions = [{ label: 'Close' }], opts = {}) {
  const scrim = el('div', { class: 'popup-scrim' });
  const close = () => scrim.remove();
  const box = el('div', { class: 'popup' + (opts.cls ? ' ' + opts.cls : ''), style: opts.width ? { width: opts.width } : null },
    el('div', { class: 'pane-head' }, el('span', { class: 'title' }, title), el('span', { class: 'grow' }), el('button', { class: 'btn sm', onclick: () => { close(); opts.onClose && opts.onClose(); } }, 'Close')),
    el('div', { class: 'body' }, body),
    actions.length ? el('div', { class: 'acts' }, actions.map(a => el('button', { class: 'btn ' + (a.cls || 'outline'), onclick: async () => { if (a.keep) { a.on && a.on(close); return; } close(); a.on && a.on(); } }, a.label))) : null);
  scrim.append(box); scrim.addEventListener('mousedown', e => { if (e.target === scrim && !opts.modal) { close(); opts.onClose && opts.onClose(); } }); // modal: a click outside doesn't close it
  $('#popups').append(scrim);
  const first = box.querySelector('input,select,textarea'); if (first) setTimeout(() => first.focus(), 30);
  return { close, box };
}
function prompt2(title, label, value) {
  return new Promise(res => {
    const inp = el('input', { class: 'field', value: value || '', style: 'width:100%' });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { p.close(); res(inp.value.trim() || null); } if (e.key === 'Escape') { p.close(); res(null); } });
    const p = popup(title, el('label', { style: 'display:grid;gap:5px;color:var(--dim);font-size:12px' }, label, inp),
      [{ label: 'Cancel', on: () => res(null) }, { label: 'OK', cls: 'primary', on: () => res(inp.value.trim() || null) }]);
  });
}
let menuEl = null;
function contextMenu(x, y, items) {
  closeMenu();
  menuEl = el('div', { class: 'menu' }, items.map(it => it === '-' ? el('div', { class: 'sep' }) :
    el('button', { class: it.danger ? 'danger' : '', disabled: it.disabled, onclick: () => { closeMenu(); it.on(); } }, el('span', null, it.label), it.key ? el('span', { class: 'k' }, it.key) : null)));
  document.body.append(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = Math.min(x, innerWidth - r.width - 6) + 'px'; menuEl.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
}
function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
addEventListener('mousedown', e => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
let toastT = 0;
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms); }

/* ---------------- the welcome tour and what's new ----------------
   Which one shows is decided in boot.js by src/opening.js from the version the user last saw (bf.lastSeenVersion): none
   recorded, the welcome tour; an older one, What's new. Closing either records this version, so neither shows twice, and the
   version someone was welcomed on never shows its changelog later. Both texts ship beside main.js (WELCOME.md, CHANGELOG.md). */
App.seenVersion = () => { try { return localStorage.getItem('bf.lastSeenVersion'); } catch (e) { return null; } };
App.markSeen = version => { try { localStorage.setItem('bf.lastSeenVersion', version); } catch (e) {} };
// The tour: WELCOME.md's sections as the pages of one card. Skip tour, Esc or Close skip it; Get started on the last page ends it.
// Resolves once it is closed, so the system check waits its turn (boot.js).
App.welcomeTour = (steps, version) => new Promise(resolve => {
  if (!steps.length) { App.markSeen(version); return resolve(); }
  let i = 0, done = false;
  const count = el('div', { class: 'mono', style: 'font-size:11px;color:var(--accent)' }), head = el('div', { style: 'font-weight:700;font-size:17px;color:var(--fg)' });
  const text = el('div', { style: 'display:grid;gap:6px;color:var(--muted);font-size:13px;line-height:1.45' });
  const finish = () => { if (done) return; done = true; removeEventListener('keydown', esc, true); App.markSeen(version); resolve(); };
  const esc = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.close(); finish(); } };
  const p = popup('Welcome to ClipWorks', el('div', { style: 'display:grid;gap:8px;align-content:start;min-height:132px' }, count, head, text), [
    { label: 'Skip tour', on: finish },
    { label: 'Back', keep: true, on: () => { if (i > 0) { i--; show(); } } },
    { label: 'Next', cls: 'primary', keep: true, on: close => { if (i < steps.length - 1) { i++; show(); } else { close(); finish(); } } }],
    { width: 'min(500px, calc(100vw - 32px))', modal: true, onClose: finish });
  const [skip, back, next] = p.box.querySelectorAll('.acts button'); skip.style.marginRight = 'auto';
  function show() {
    count.textContent = `${i + 1} of ${steps.length}`; head.textContent = steps[i].heading; text.replaceChildren(...steps[i].lines.map(l => el('p', { style: 'margin:0' }, l)));
    back.style.display = i ? '' : 'none'; next.textContent = i === steps.length - 1 ? 'Get started' : 'Next';
  }
  show(); addEventListener('keydown', esc, true);
});
// What's new: the changelog's notes since the version the user last saw (an empty list just records the version).
App.whatsNew = (notes, version) => {
  if (!notes.length) return App.markSeen(version);
  const mark = () => App.markSeen(version);
  popup(`What's new in ClipWorks ${version}`, el('ul', { style: 'margin:0;padding-left:18px;display:grid;gap:6px;max-width:440px;color:var(--muted)' }, notes.map(n => el('li', null, n))),
    [{ label: 'Got it', cls: 'primary', on: mark }], { onClose: mark });
};

/* ---------------- theme (Light, Dark or High contrast, plus one live app colour; both saved per user) ----------------
   data-theme on <html> picks the neutral tokens in styles.css. The accent is the app colour: 'theme' is ClipWorks' own #7C4DFF,
   the other swatches and the hue slider are other choices. --app and --accent point at the same colour; --on-app and
   --on-accent are dark or white text, whichever contrasts more with it. */
const APP_COLOR = [124, 77, 255]; // #7C4DFF
const Theme = {
  presets: ['theme', 32, 0, 120, 190, 225, 280],
  modes: [['light', 'Light'], ['dark', 'Dark'], ['contrast', 'High contrast']],
  hsvToRgb(h, s, v) { const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)].map(x => Math.round(x * 255)); },
  rgbOf(hue) { return hue === 'theme' ? APP_COLOR : hue === 'white' ? [220, 226, 232] : hue === 'black' ? [120, 128, 138] : this.hsvToRgb(hue, 0.8, 0.85); },
  lum([r, g, b]) { const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); },
  // text on a colour: #14171B or white, whichever has more contrast
  onColor(rgb) { const L = this.lum(rgb), dark = this.lum([20, 23, 27]); return (L + 0.05) / (dark + 0.05) > 1.05 / (L + 0.05) ? '#14171B' : '#FFFFFF'; },
  apply(hue) {
    const rgb = this.rgbOf(hue), [r, g, b] = rgb, s = document.documentElement.style, col = hue === 'theme' ? '#7C4DFF' : `rgb(${r},${g},${b})`, on = this.onColor(rgb);
    s.setProperty('--app', col); s.setProperty('--accent', col); s.setProperty('--accent-rgb', `${r}, ${g}, ${b}`); s.setProperty('--on-app', on); s.setProperty('--on-accent', on);
    const lift = [r, g, b].map(c => Math.round(c + (255 - c) * 0.45)); s.setProperty('--lift', `rgb(${lift})`);
    this.hue = hue; try { localStorage.setItem('bf.accent', JSON.stringify(hue)); } catch (e) {}
    App.emit('theme');
  },
  setMode(m) { if (!this.modes.some(x => x[0] === m)) m = 'light'; this.mode = m; document.documentElement.dataset.theme = m; try { localStorage.setItem('bf.theme', m); } catch (e) {} App.emit('theme'); },
  load() {
    let m = 'light', h = 'theme';
    try { m = localStorage.getItem('bf.theme') || m; } catch (e) {}
    m = { console: 'dark', midnight: 'dark', 'od-green': 'dark', paper: 'light' }[m] || m; // theme ids saved by older builds
    try { const v = JSON.parse(localStorage.getItem('bf.accent')); if (v !== null && v !== undefined) h = v; } catch (e) {}
    // older builds saved 'bf.accentHue' on every start, so 32 (their orange default) says nothing; any other value was picked by hand
    try { if (localStorage.getItem('bf.accent') === null) { const o = JSON.parse(localStorage.getItem('bf.accentHue')); if (o !== null && o !== undefined && o !== 32) h = o; } } catch (e) {}
    if (!this.modes.some(x => x[0] === m)) m = 'light';
    this.mode = m; document.documentElement.dataset.theme = m; this.apply(h);
  },
  rgb() { return getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').split(',').map(Number); },
  css(a = 1) { return `rgba(${this.rgb().join(',')},${a})`; }
};
App.Theme = Theme;
function openSettings() {
  const slider = el('input', { type: 'range', min: 0, max: 359, value: typeof Theme.hue === 'number' ? Theme.hue : 32, style: 'width:100%' });
  const sw = el('div', { class: 'swatches' }, [...Theme.presets, 'white', 'black'].map(h => {
    const rgb = Theme.rgbOf(h);
    return el('button', { class: Theme.hue === h ? 'sel' : '', style: { background: `rgb(${rgb})` }, title: h === 'theme' ? 'ClipWorks violet' : String(h), onclick: e => { Theme.apply(h); if (typeof h === 'number') slider.value = h; [...sw.children].forEach(c => c.classList.remove('sel')); e.currentTarget.classList.add('sel'); } });
  }));
  slider.addEventListener('input', () => { Theme.apply(Number(slider.value)); [...sw.children].forEach(c => c.classList.remove('sel')); });
  const modeBtns = el('div', { class: 'tabs-seg', style: 'border:1px solid var(--rule);border-radius:5px;overflow:hidden' }, Theme.modes.map(([id, label]) =>
    el('button', { class: Theme.mode === id ? 'lit' : '', onclick: () => { Theme.setMode(id); [...modeBtns.children].forEach((c, i) => c.classList.toggle('lit', Theme.modes[i][0] === id)); } }, label)));
  const p = App.project;
  const fpsSel = el('select', { class: 'field' }, [23.976, 24, 25, 29.97, 30, 50, 59.94, 60].map(f => el('option', { value: f, selected: Math.abs(App.fps() - f) < 0.01 }, String(f))));
  const resSel = el('select', { class: 'field' }, [[1920, 1080], [3840, 2160], [2560, 1440], [1280, 720], [1080, 1920], [1080, 1080]].map(([w, h]) => el('option', { value: `${w}x${h}`, selected: p.width === w && p.height === h }, `${w} x ${h}`)));
  const hasClips = App.tl().clips.length > 0;
  const outSel = el('select', { class: 'field' }, Object.entries(Grade.OUTPUTS).map(([k, o]) => el('option', { value: k, selected: (p.outputSpace || 'rec709') === k }, o.label)));
  const sysBox = el('div', null, 'Checking...'); AI.systemCheck().then(hw => sysBox.replaceChildren(AI.report(hw))).catch(() => sysBox.replaceChildren('The system check could not run.'));
  const csSel = el('select', { class: 'field' }, Object.entries(Grade.CM.MODES).map(([k, t]) => el('option', { value: k, selected: (p.colorScience || 'display') === k }, t)));
  popup('Settings', el('div', { style: 'display:grid;gap:12px' },
    el('div', { class: 'section-head', style: 'margin:0' }, 'Appearance'), el('div', { class: 'hint' }, 'Theme'), modeBtns,
    el('div', { class: 'hint' }, 'App colour'), sw, el('label', { style: 'display:grid;gap:4px;color:var(--muted)' }, 'Hue', slider),
    el('div', { class: 'section-head', style: 'margin:0' }, 'Project format'),
    el('label', { class: 'row', style: 'grid-template-columns:110px 1fr' }, 'Resolution', resSel),
    el('label', { class: 'row', style: 'grid-template-columns:110px 1fr' }, 'Timeline fps', fpsSel),
    hasClips ? el('p', { class: 'hint', style: 'margin:0' }, 'Frame rate is locked once the timeline has clips.') : null,
    el('div', { class: 'section-head', style: 'margin:0' }, 'Color management'),
    el('label', { class: 'row', style: 'grid-template-columns:110px 1fr' }, 'Color science', csSel),
    el('p', { class: 'hint', style: 'margin:0' }, 'Managed and ACES modes grade in a wide log working space; camera footage comes in through its input space, Rec.709 footage through the inverse of the output transform.'),
    el('label', { class: 'row', style: 'grid-template-columns:110px 1fr' }, 'Output space', outSel),
    el('p', { class: 'hint', style: 'margin:0' }, 'Set each clip\'s input space from the media pool (right-click > Input color space).'),
    el('div', { class: 'section-head', style: 'margin:0;display:flex;align-items:center;justify-content:space-between' }, 'System check', el('button', { class: 'btn sm outline', onclick: async () => sysBox.replaceChildren(AI.report(await AI.systemCheck(true))) }, 'Check again')), sysBox,
    el('div', { class: 'section-head', style: 'margin:0' }, 'AI agents'), App.agentPanel() // takes effect at once, not with Apply
  ), [{ label: 'Apply', cls: 'primary', on: () => {
    const [w, h] = resSel.value.split('x').map(Number); p.width = w; p.height = h; p.outputSpace = outSel.value; p.colorScience = csSel.value; App.emit('grade');
    if (!hasClips) { const f = Number(fpsSel.value); p.fps = f; App.tl().fps = f; }
    App.markDirty(); updateTitle(); App.emit('project'); App.emit('playhead', { force: true });
  } }]);
  if (hasClips) fpsSel.disabled = true;
}
App.openSettings = openSettings;

/* ---------------- palettes, color picker, view options ---------------- */
App.CLIP_COLORS = { Orange: '#e07a2e', Apricot: '#e6a065', Yellow: '#d6b938', Lime: '#9cc43a', Olive: '#76863a', Green: '#3a9e58', Teal: '#2f9e96', Navy: '#2c4680', Blue: '#3a74d0', Purple: '#7448b4', Violet: '#9c58cc', Pink: '#d4588f', Tan: '#b0905f', Beige: '#c4b392', Brown: '#87573a', Chocolate: '#5c3a28' };
App.MARKER_COLORS = { Blue: '#3a8ee6', Cyan: '#2cc4d8', Green: '#3fbf5a', Yellow: '#e2c63a', Red: '#e0463c', Pink: '#e86aa6', Purple: '#8a5ad8', Fuchsia: '#d040c8', Rose: '#e88a9a', Lavender: '#b4a0e8', Sky: '#8ac8f0', Mint: '#8ae0b8', Lemon: '#f0e88a', Sand: '#d8c09a', Cocoa: '#8a6a50', Cream: '#f0e6d0' };
/* Swatch picker; resolves with a palette key, '' for none, or null when cancelled. */
App.pickColor = (title, palette, current) => new Promise(res => {
  let done = false; const finish = v => { if (!done) { done = true; res(v); } };
  const p = popup(title, el('div', { class: 'swatches', style: 'gap:8px' },
    el('button', { title: 'None', class: !current ? 'sel' : '', style: { background: 'repeating-linear-gradient(45deg,#2a323b 0 4px,#12161b 4px 8px)' }, onclick: () => { p.close(); finish(''); } }),
    Object.entries(palette).map(([k, v]) => el('button', { title: k, class: current === k ? 'sel' : '', style: { background: v }, onclick: () => { p.close(); finish(k); } }))), [], { width: '380px', onClose: () => finish(null) });
});
App.view = Object.assign({ th: 'medium', film: true, wave: true }, (() => { try { return JSON.parse(localStorage.getItem('bf.view')) || {}; } catch (e) { return {}; } })());
App.setView = (k, v) => { App.view[k] = v; try { localStorage.setItem('bf.view', JSON.stringify(App.view)); } catch (e) {} App.emit('timeline'); };
App.viewTH = kind => kind === 'subtitle' ? 30 : ({ small: { video: 38, audio: 32 }, medium: { video: 56, audio: 46 }, large: { video: 84, audio: 64 } }[App.view.th] || { video: 56, audio: 46 })[kind];

/* ---------------- smart bins, search, relink ---------------- */
App.searchText = m => [m.name, m.path, m.vcodec, m.acodec, m.notes, m.label, ...(m.meta ? Object.values(m.meta) : []), ...(m.keywords || []), ...(m.people || []), m.transcript ? m.transcript.words.map(w => w.w).join(' ') : ''].join(' ').toLowerCase(); // transcripts and tags are searchable
App.smartMatch = (m, r) => (!r.kind || r.kind === 'any' || m.kind === r.kind) && (m.rating || 0) >= (r.minRating || 0) &&
  (!r.text || App.searchText(m).includes(r.text.toLowerCase())) && (!r.flag || (r.flag === 'any' ? !!m.flag : m.flag === r.flag)) && (!r.label || m.label === r.label) && (!r.person || (m.people || []).includes(r.person)); /* people bins match the tag itself */
App.editSmartBin = async (sb) => {
  const P = App.project; P.smartBins = P.smartBins || [];
  const r = Object.assign({ kind: 'any', minRating: 0, text: '', flag: '', label: '' }, sb ? sb.rule : {});
  const name = el('input', { class: 'field', value: sb ? sb.name : `Smart Bin ${P.smartBins.length + 1}` });
  const sel = (key, opts) => { const s = el('select', { class: 'field' }, opts.map(([v, t]) => el('option', { value: v, selected: String(r[key]) === String(v) }, t))); s.addEventListener('change', () => r[key] = key === 'minRating' ? Number(s.value) : s.value); return s; };
  const text = el('input', { class: 'field', value: r.text, placeholder: 'interview, A-cam, scene 4' }); text.addEventListener('input', () => r.text = text.value);
  const row = (l, c) => el('label', { class: 'row', style: 'grid-template-columns:120px 1fr' }, l, c);
  popup(sb ? 'Edit smart bin' : 'New smart bin', el('div', { style: 'display:grid;gap:6px' },
    row('Name', name), row('Media type', sel('kind', [['any', 'Any'], ['video', 'Video'], ['audio', 'Audio'], ['image', 'Still image']])),
    row('Rating at least', sel('minRating', [[0, 'Any'], [1, '1 star'], [2, '2 stars'], [3, '3 stars'], [4, '4 stars'], [5, '5 stars']])),
    row('Name or metadata contains', text),
    row('Flag', sel('flag', [['', 'Any or none'], ['any', 'Any flag'], ...Object.keys(App.MARKER_COLORS).map(k => [k, k])])),
    row('Clip color', sel('label', [['', 'Any'], ...Object.keys(App.CLIP_COLORS).map(k => [k, k])]))),
    [...(sb ? [{ label: 'Delete', cls: 'danger', on: () => { App.commit('delete smart bin', () => { P.smartBins = P.smartBins.filter(x => x.id !== sb.id); }); if (App.sel.bin === sb.id) App.sel.bin = 'bin_master'; App.emit('media'); } }] : []),
     { label: 'Cancel' }, { label: 'Save', cls: 'primary', on: () => { const id = sb ? sb.id : uid('sb_'); App.commit(sb ? 'edit smart bin' : 'new smart bin', () => { const o = P.smartBins.find(x => x.id === id) || { id }; o.name = name.value.trim() || 'Smart Bin'; o.rule = { ...r }; if (!P.smartBins.includes(o)) P.smartBins.push(o); }); App.sel.bin = id; App.emit('media'); } }]);
};
App.relink = async (ids, folder) => {
  const list = ids.map(App.media).filter(Boolean); if (!list.length) return;
  const [dir] = folder ? [folder] : await host.openDialog({ title: 'Choose a folder to search for the media', properties: ['openDirectory'] }); if (!dir) return;
  toast('Searching for media...');
  const base = p => p.split(/[\\/]/).pop();
  const found = await host.findFiles(dir, list.map(m => base(m.path)));
  let n = 0;
  for (const m of list) {
    const p = found[base(m.path).toLowerCase()]; if (!p) continue;
    m.path = p; m.thumb = null; m.filmstrip = null; m.proxy = null; App.mediaRuntime[m.id] = { status: '' };
    try { Object.assign(m, await host.probe(p), { id: m.id, name: m.name, binId: m.binId }); } catch (e) {}
    App.prepareMedia(m); n++;
  }
  App.markDirty(); App.emit('media'); App.emit('timeline'); toast(`Relinked ${n} of ${list.length}`);
};
App.isOffline = m => !!(m && (App.mediaRuntime[m.id] || {}).offline);
/* Input colour space per clip (camera log, HDR or sRGB) is converted to the Rec.709 timeline at the start of the grade. */
App.inputSpaceDialog = (ids) => {
  const list = ids.map(App.media).filter(m => m && m.kind !== 'audio'); if (!list.length) return;
  const sel = el('select', { class: 'field', style: 'width:100%' }, Object.entries(Grade.SPACES).map(([k, s]) => el('option', { value: k, selected: (list[0].inputSpace || 'rec709') === k }, s.label)));
  popup('Input color space', el('div', { style: 'display:grid;gap:8px' }, el('label', { style: 'display:grid;gap:4px;color:var(--dim);font-size:12px' }, `${list.length} clip${list.length > 1 ? 's' : ''}`, sel),
    el('p', { class: 'hint', style: 'margin:0' }, 'Log and HDR footage is converted to Rec.709 with a filmic roll-off before your grade, in the viewer and in renders.')),
    [{ label: 'Cancel' }, { label: 'Apply', cls: 'primary', on: () => { for (const m of list) m.inputSpace = sel.value; App.markDirty(); App.emit('media'); App.emit('grade'); } }]);
};

/* ---------------- subclips and scene cut detection ---------------- */
App.mediaRange = m => m.sub ? m.sub.slice() : [0, m.kind === 'image' ? 5 : m.duration]; // seconds of source a pool item stands for
App.makeSubclip = (m, range, name) => {
  const [a, b] = range; if (!(b > a)) return null;
  const s = { ...deepClone(m), id: uid('m_'), name: name || `${m.name} (sub)`, sub: [a, b], thumb: null, added: Date.now() };
  delete s.versions; App.project.media.push(s); App.prepareMedia(s); return s;
};
App.detectScenes = async (m, start, dur) => { toast('Detecting scene cuts...', 8000); return host.scenes(m.path, 0.35, start, dur); };
App.sceneSubclips = async (m) => {
  const [a, b] = App.mediaRange(m); const cuts = (await App.detectScenes(m, a, b - a)).map(t => t + a);
  const bounds = [a, ...cuts, b]; const made = [];
  for (let i = 0; i < bounds.length - 1; i++) if (bounds[i + 1] - bounds[i] > 0.2) made.push(App.makeSubclip(m, [bounds[i], bounds[i + 1]], `${m.name.replace(/\.[^.]+$/, '')} shot ${String(i + 1).padStart(2, '0')}`));
  App.markDirty(); App.emit('media'); toast(`Found ${cuts.length} cut${cuts.length === 1 ? '' : 's'}: ${made.length} subclips added`); return made;
};
App.sceneSplitClip = async (c) => {
  const m = App.media(c.mediaId); if (!m || m.kind !== 'video') return;
  const fps = App.fps(), cuts = await App.detectScenes(m, c.in / fps, c.dur / fps);
  const frames = cuts.map(t => c.start + Math.round(t * fps)).filter(f => f > c.start && f < c.start + c.dur);
  const tracks = new Set([...App.linkedIds([c.id])].map(id => App.clip(id).track));
  App.commit('scene split', () => { for (const f of frames) App.splitAt(f, new Set(App.tl().clips.filter(x => tracks.has(x.track) && x.mediaId === c.mediaId && f > x.start && f < x.start + x.dur).map(x => x.id))); });
  toast(`Split at ${frames.length} scene cut${frames.length === 1 ? '' : 's'}`); return frames.length;
};

/* ---------------- shared media pool component ---------------- */
function MediaPool(opts = {}) {
  const root = el('div', { class: 'pool' + (opts.bins === false ? ' nobins' : '') });
  const binsEl = el('div', { class: 'bins' });
  const gridEl = el('div', { class: 'grid', tabindex: 0, style: 'height:auto;flex:1 1 auto;min-height:0' });
  let query = '';
  const search = el('input', { class: 'field', placeholder: 'Search clips and metadata', style: 'width:100%;height:24px' });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); renderGrid(); });
  if (opts.bins !== false) root.append(binsEl);
  root.append(el('div', { style: 'display:flex;flex-direction:column;min-height:0;overflow:hidden' }, el('div', { style: 'padding:6px 10px 0;display:flex;gap:6px' }, search,
    opts.pictureSearch ? el('button', { class: 'btn sm outline', style: 'height:24px;white-space:nowrap', title: 'Search what is in the pictures for the words typed (AI)', onclick: () => AI.searchDialog(search.value, opts.onOpen) }, 'In pictures') : null), gridEl));
  const filter = opts.filter || (() => true);
  function renderBins() {
    binsEl.replaceChildren(...App.project.bins.map(b => {
      const n = App.project.media.filter(m => m.binId === b.id).length;
      const d = el('div', { class: 'bin' + (App.sel.bin === b.id ? ' sel' : ''), onclick: () => { if (App.sel.bin === b.id) return; App.sel.bin = b.id; App.emit('media'); }, // (a redraw on the second click would swallow the double-click)
        ondblclick: () => renameBin(b),
        oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
          { label: 'New bin', on: newBin },
          { label: 'Rename bin', disabled: b.id === 'bin_master', on: () => renameBin(b) },
          { label: 'Delete bin', danger: true, disabled: b.id === 'bin_master', on: () => { App.commit('delete bin', () => { for (const m of App.project.media) if (m.binId === b.id) m.binId = 'bin_master'; App.project.bins = App.project.bins.filter(x => x.id !== b.id); App.sel.bin = 'bin_master'; }); App.emit('media'); } }]); } },
        `${b.name}  `, el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px' }, String(n)));
      d.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('application/x-bf-media')) { e.preventDefault(); d.classList.add('drop'); } });
      d.addEventListener('dragleave', () => d.classList.remove('drop'));
      d.addEventListener('drop', e => { d.classList.remove('drop'); const ids = (e.dataTransfer.getData('application/x-bf-media') || '').split(','); App.commit('move to bin', () => { for (const id of ids) { const m = App.media(id); if (m) m.binId = b.id; } }); App.emit('media'); });
      return d;
    }), el('div', { class: 'bin', style: 'color:var(--dim)', onclick: newBin }, '+ New bin'),
    el('div', { class: 'section-head', style: 'margin:10px 0 2px;font-size:11px' }, 'Smart bins'),
    ...(App.project.smartBins || []).map(sb => el('div', { class: 'bin' + (App.sel.bin === sb.id ? ' sel' : ''), title: 'Double-click to edit the rules', onclick: () => { if (App.sel.bin === sb.id) return; App.sel.bin = sb.id; App.emit('media'); }, ondblclick: () => App.editSmartBin(sb),
      oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ label: 'Edit smart bin', on: () => App.editSmartBin(sb) }]); } },
      `${sb.name}  `, el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px' }, String(App.project.media.filter(m => App.smartMatch(m, sb.rule)).length)))),
    el('div', { class: 'bin', style: 'color:var(--dim)', onclick: () => App.editSmartBin(null) }, '+ New smart bin'));
  }
  // bin changes are undo steps (paragraph 1-15), so undoing something older never quietly takes them back
  async function newBin() { const n = await prompt2('New bin', 'Bin name', `Bin ${App.project.bins.length}`); if (n) { const b = { id: uid('bin_'), name: n }; App.commit('new bin', () => { App.project.bins.push(b); }); App.sel.bin = b.id; App.emit('media'); } }
  async function renameBin(b) { if (b.id === 'bin_master') return; const n = await prompt2('Rename bin', 'Bin name', b.name); if (!n) return; App.commit('rename bin', () => { const x = App.project.bins.find(y => y.id === b.id); if (x) x.name = n; }); App.emit('media'); }
  // selection shown in place: replacing the items under the pointer would swallow a double-click
  const syncSel = () => { for (const it of gridEl.children) if (it.dataset.id) it.classList.toggle('sel', App.sel.media.has(it.dataset.id)); };
  function renderGrid() {
    const bin = opts.bins === false ? null : (App.sel.bin || 'bin_master');
    const smart = bin && bin.startsWith('sb_') ? (App.project.smartBins || []).find(s => s.id === bin) : null;
    const items = App.project.media.filter(m => (smart ? App.smartMatch(m, smart.rule) : (!bin || m.binId === bin)) && filter(m) && (!query || App.searchText(m).includes(query)));
    if (!items.length) { gridEl.replaceChildren(el('div', { class: 'empty', style: 'grid-column:1/-1' }, opts.empty || 'Import media or drag files here')); return; }
    gridEl.replaceChildren(...items.map(m => {
      const rt = App.mediaRuntime[m.id] || {};
      const it = el('div', { class: 'item' + (App.sel.media.has(m.id) ? ' sel' : '') + (m.kind === 'audio' ? ' audio' : ''), draggable: 'true', title: m.path, 'data-id': m.id },
        el('div', { class: 'thumb', style: m.thumb ? { backgroundImage: `url("${fileUrl(m.thumb)}")` } : null },
          el('span', { class: 'kind' }, ({ image: 'IMG', audio: 'AUD', multicam: `MC ${(m.angles || []).length}`, compound: 'CMP' }[m.kind] || 'VID') + (m.syncAudio ? '+A' : '') + (m.stereoR ? ' 3D' : '')),
          m.kind !== 'image' ? el('span', { class: 'dur' }, fmtDur(m.sub ? m.sub[1] - m.sub[0] : m.duration)) : null,
          rt.status ? el('span', { class: 'status' }, rt.status) : null,
          m.rating ? el('span', { class: 'status', style: 'left:auto;right:3px;top:3px' }, '★'.repeat(m.rating)) : null,
          m.flag && App.MARKER_COLORS[m.flag] ? el('span', { title: `${m.flag} flag`, style: { position: 'absolute', right: '3px', bottom: '16px', width: '10px', height: '10px', background: App.MARKER_COLORS[m.flag], clipPath: 'polygon(0 0,100% 25%,0 50%)' } }) : null,
          m.label && App.CLIP_COLORS[m.label] ? el('span', { style: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '3px', background: App.CLIP_COLORS[m.label] } }) : null),
        el('div', { class: 'name' }, m.name));
      it.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        if (e.ctrlKey) { App.sel.media.has(m.id) ? App.sel.media.delete(m.id) : App.sel.media.add(m.id); }
        else if (!App.sel.media.has(m.id)) { App.sel.media.clear(); App.sel.media.add(m.id); }
        App.emit('media-select', m); syncSel();
      });
      it.addEventListener('dblclick', () => opts.onOpen && opts.onOpen(m));
      it.addEventListener('dragstart', e => { const ids = App.sel.media.has(m.id) ? [...App.sel.media] : [m.id]; e.dataTransfer.setData('application/x-bf-media', ids.join(',')); e.dataTransfer.effectAllowed = 'copyMove'; });
      it.addEventListener('contextmenu', e => { e.preventDefault(); if (!App.sel.media.has(m.id)) { App.sel.media.clear(); App.sel.media.add(m.id); syncSel(); } contextMenu(e.clientX, e.clientY, [
        ...(opts.menu ? opts.menu(m) : []),
        { label: 'Clip color...', on: async () => { const k = await App.pickColor('Clip color', App.CLIP_COLORS, m.label); if (k === null) return; App.commit('clip color', () => { for (const id of App.sel.media) { const x = App.media(id); if (x) x.label = k; } }); App.emit('media'); } },
        { label: 'Flag...', on: async () => { const k = await App.pickColor('Flag', App.MARKER_COLORS, m.flag); if (k === null) return; App.commit('flag', () => { for (const id of App.sel.media) { const x = App.media(id); if (x) x.flag = k; } }); App.emit('media'); } },
        { label: 'Relink selected clips...', on: () => App.relink([...App.sel.media]) },
        { label: 'Find people (facial recognition)', disabled: m.kind !== 'video', on: () => AI.peopleDialog([...App.sel.media].filter(id => (App.media(id) || {}).kind === 'video')) },
        { label: 'Scene cut detection (make subclips)', disabled: m.kind !== 'video', on: () => App.sceneSubclips(m) },
        { label: 'Create multicam clip (sync by in point)', disabled: App.sel.media.size < 2, on: () => App.createMulticam([...App.sel.media], 'in') },
        { label: 'Create multicam clip (sync by audio)', disabled: App.sel.media.size < 2, on: () => App.createMulticam([...App.sel.media], 'audio') },
        { label: 'Transcribe audio', disabled: !(m.kind === 'video' || m.kind === 'audio'), on: () => STT.transcribe([...App.sel.media]) },
        { label: 'Open transcription', disabled: !m.transcript, on: () => STT.open(m.id) },
        { label: 'Clear transcription', disabled: !m.transcript, on: () => { App.commit('clear transcription', () => { for (const id of App.sel.media) { const x = App.media(id); if (x) delete x.transcript; } }); App.emit('media'); } },
        { label: 'Create stereo 3D clip (first selected = left eye)', disabled: App.sel.media.size !== 2, on: () => App.makeStereo([...App.sel.media]) },
        { label: 'Split stereo 3D clip', disabled: !m.stereoR, on: () => { App.commit('split stereo 3D clip', () => { delete m.stereoR; }); App.emit('media'); } }, // the pool redraws its 3D badge
        { label: 'Auto sync audio based on waveform', disabled: App.sel.media.size < 2, on: () => App.autoSyncAudio([...App.sel.media]) },
        { label: 'Unsync audio', disabled: !m.syncAudio, on: () => { App.commit('unsync audio', () => { m.syncAudio = null; }); App.emit('media'); } },
        { label: 'Open compound clip timeline', disabled: m.kind !== 'compound', on: () => App.openTimeline(m.tlId) },
        { label: `Input color space: ${(Grade.SPACES[m.inputSpace || 'rec709'] || {}).label}...`, disabled: m.kind === 'audio', on: () => App.inputSpaceDialog([...App.sel.media]) },
        { label: 'Reveal in Explorer', on: () => host.reveal(m.path) },
        { label: 'Rename clip', on: async () => { const n = await prompt2('Rename clip', 'Clip name', m.name); if (n) { App.commit('rename clip', () => { m.name = n; }); App.emit('media'); } } },
        { label: m.proxy ? 'Rebuild proxy' : 'Generate proxy', disabled: m.kind !== 'video', on: async () => { const rt2 = App.mediaRuntime[m.id] = App.mediaRuntime[m.id] || {}; rt2.status = 'Proxy'; App.emit('media'); try { m.proxy = await host.proxy(m.path, App.yuvMatrix(m)); m.previewable = false; toast('Proxy ready'); } catch (er) { toast('Proxy failed'); } rt2.status = ''; App.markDirty(); App.emit('media'); } },
        '-',
        { label: 'Remove from media pool', danger: true, on: () => App.removeMedia([...App.sel.media]) }]); });
      return it;
    }));
  }
  // external file drop
  root.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-bf-files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  root.addEventListener('drop', async e => {
    const internal = e.dataTransfer.getData('application/x-bf-files');
    if (internal) { e.preventDefault(); await App.importPaths(JSON.parse(internal)); return; }
    if (!e.dataTransfer.files.length) return; e.preventDefault(); const paths = [...e.dataTransfer.files].map(f => host.pathForFile(f)).filter(Boolean); await App.importPaths(paths);
  });
  gridEl.addEventListener('mousedown', e => { if (e.target === gridEl) { App.sel.media.clear(); renderGrid(); } });
  root.addEventListener('mousedown', () => { App.lastPanel = 'pool'; }, true); // Delete then acts on the pool (timeline.js)
  const render = () => { renderBins(); renderGrid(); };
  const offs = [App.on('media', render), App.on('project', render)];
  render();
  root.destroy = () => offs.forEach(f => f());
  root.setThumbSize = px => gridEl.style.setProperty('--thumb', px + 'px');
  return root;
}
App.MediaPool = MediaPool;
App.removeMedia = ids => {
  const used = App.project.timelines.some(t => t.clips.some(c => ids.includes(c.mediaId)));
  const go = () => {
    const removed = App.project.media.map((m, i) => [i, m]).filter(([, m]) => ids.includes(m.id));
    App.commit('remove media', () => { App.project.media = App.project.media.filter(m => !ids.includes(m.id)); for (const t of App.project.timelines) t.clips = t.clips.filter(c => !ids.includes(c.mediaId)); App.sel.media.clear(); App.emit('media'); });
    App.undoStack[App.undoStack.length - 1].removed = removed; // so undo can put the clips themselves back
  };
  if (used) popup('Remove media', el('p', { style: 'margin:0;color:var(--muted)' }, 'Some of these clips are used in a timeline. Removing them also removes those timeline clips.'), [{ label: 'Cancel' }, { label: 'Remove', cls: 'danger', on: go }]);
  else go();
};
App.importDialog = async () => {
  const paths = await host.openDialog({ title: 'Import media', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mxf', 'mts', 'm2ts', 'wmv', 'mpg', 'wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'aif', 'aiff', 'png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff', 'webp', 'gif', 'exr'] }, { name: 'Camera RAW', extensions: ['dng','cr2','cr3','crw','nef','nrw','arw','srf','sr2','raf','orf','rw2','rwl','pef','srw','x3f','3fr','iiq','erf','mef','mos','kdc','dcr','raw'] }, { name: 'All files', extensions: ['*'] }] });
  if (paths.length) await App.importPaths(paths);
};

/* ---------------- pane helper ---------------- */
function pane(title, body, opts = {}) {
  const head = el('div', { class: 'pane-head' + (opts.plain ? ' plain' : '') }, opts.icon ? icon(opts.icon) : null, el('span', { class: 'title' }, title),
    opts.badge ? el('span', { class: 'badge' }, opts.badge) : null, el('span', { class: 'grow' }), ...(opts.actions || []));
  const p = el('div', { class: 'pane ' + (opts.cls || ''), style: opts.style, 'data-pane': opts.id || null }, opts.noHead ? null : head, el('div', { class: 'pane-body' + (opts.pad ? ' pad' : '') }, body));
  p.head = head; p.setBadge = t => { let b = head.querySelector('.badge'); if (!b) { b = el('span', { class: 'badge' }); head.insertBefore(b, head.children[2] || null); } b.textContent = t; b.hidden = !t; };
  return p;
}
App.pane = pane;

/* Numeric property row with optional keyframe button; drag on the label scrubs the value. */
function numProp(label, get, set, o = {}) {
  const min = o.min ?? -Infinity, max = o.max ?? Infinity, step = o.step ?? 1, dec = o.dec ?? 2;
  const range = el('input', { type: 'range', min: o.rmin ?? min, max: o.rmax ?? max, step: o.rstep ?? step });
  const num = el('input', { class: 'field num', style: 'height:22px;font-size:11px;padding:0 4px' });
  const lab = el('span', { style: 'cursor:ew-resize', title: 'Drag to adjust, double-click to reset' }, label);
  const key = o.key ? el('button', { class: 'key', title: 'Keyframe' }, icon('key')) : el('span');
  const sync = () => { const v = get(); range.value = v; num.value = Number(v).toFixed(dec); if (o.key) { const on = o.key.has(); key.classList.toggle('on', on); setIcon(key, on ? 'keyon' : 'key'); } };
  const commit = (v, live) => { v = clamp(Number(v), min, max); if (isNaN(v)) return sync(); set(v, live); sync(); };
  range.addEventListener('input', () => commit(range.value, true));
  range.addEventListener('change', () => commit(range.value, false));
  num.addEventListener('change', () => commit(num.value, false));
  num.addEventListener('keydown', e => { if (e.key === 'Enter') num.blur(); });
  lab.addEventListener('dblclick', () => { if (o.def !== undefined) commit(o.def, false); });
  lab.addEventListener('mousedown', e => {
    const x0 = e.clientX, v0 = Number(get()), sens = o.sens ?? step;
    const mv = ev => commit(v0 + Math.round((ev.clientX - x0) / 2) * sens, true);
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); set(Number(get()), false); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  if (o.key) key.addEventListener('click', () => { o.key.toggle(); sync(); });
  if (o.key && o.key.menu) key.addEventListener('contextmenu', e => { e.preventDefault(); o.key.menu(e); });
  sync();
  const row = el('div', { class: 'prop' }, lab, range, num, key); row.sync = sync; return row;
}
App.numProp = numProp;

/* ---------------- keyboard ---------------- */
App.keymap = [];
App.bindKeys = (fn) => { App.keymap.push(fn); return () => { App.keymap = App.keymap.filter(f => f !== fn); }; };
addEventListener('keydown', e => {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'k') { // Ctrl K: the command list (a second press closes it)
    e.preventDefault(); if (App.cmdOpen) { const p = document.querySelector('.popup.palette'); if (p) p.querySelector('.pane-head button').click(); } else if (!document.querySelector('.popup-scrim')) App.openCommands(); return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' && !['range', 'checkbox', 'radio', 'button'].includes(e.target.type) || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
  if (document.querySelector('.popup-scrim')) return; // dialogs own the keyboard
  const k = App.translateKey(App.comboFromEvent(e));
  if (k === null) return;
  App.runKey(k, e);
});
// What a shortcut (by its default combo) does: the global ones here, then the current page's handlers
App.runKey = (k, e) => {
  if (k === 'ctrl+s') { e.preventDefault(); App.save(); return; }
  if (k === 'ctrl+shift+s') { e.preventDefault(); App.save(true); return; }
  if (k === 'ctrl+o') { e.preventDefault(); App.open(); return; }
  if (k === 'ctrl+n') { e.preventDefault(); App.newProject(); return; }
  if (k === 'ctrl+i') { e.preventDefault(); App.importDialog(); return; }
  if (k === 'ctrl+z') { e.preventDefault(); App.undo(); return; }
  if (k === 'ctrl+shift+z' || k === 'ctrl+y') { e.preventDefault(); App.redo(); return; }
  if (k === 'p' || k === 'ctrl+f') { if (App.toggleCinema()) { e.preventDefault(); return; } }
  if (k === 'escape' && document.querySelector('.viewer.cinema')) { App.toggleCinema(); e.preventDefault(); return; }
  const dig = /^shift\+([1-8])$/.exec(k);
  if (dig) { e.preventDefault(); App.showPage(App.pageOrder[Number(dig[1]) - 1]); return; }
  for (let i = App.keymap.length - 1; i >= 0; i--) { if (App.keymap[i](k, e) === true) { e.preventDefault(); return; } }
};

/* Cinema viewer (P or Ctrl+F): the page's program viewer fills the window; P or Escape returns. */
App.toggleCinema = () => { const v = Engine.canvas && Engine.canvas.closest('.viewer'); if (!v) return false; v.classList.toggle('cinema'); requestAnimationFrame(() => Engine.request()); return true; };

/* ---------------- page shell ---------------- */
App.pageOrder = ['media', 'photo', 'cut', 'edit', 'graphics', 'color', 'audio', 'deliver'];
App.registerPage = (id, def) => { App.pages[id] = def; };
App.showPage = (id) => {
  if (!App.pages[id]) return;
  App.lastPanel = null; // a click on another page never decides what Delete removes here
  const prev = App.pages[App.page];
  if (prev && prev.el) { prev.unmount && prev.unmount(); prev.el.remove(); prev.el = null; }
  App.page = id; closeMenu();
  const def = App.pages[id];
  def.el = def.mount(); $('#page-root').append(def.el);
  def.after && def.after();
  renderPageTabs(); renderPanelTabs(); renderBottom();
  App.emit('page', id);
  try { localStorage.setItem('bf.page', id); } catch (e) {}
};
function renderPageTabs() {
  $('#page-tabs').replaceChildren(...App.pageOrder.map((id, i) => el('button', { class: 'tab' + (App.page === id ? ' lit' : ''), title: `${App.pages[id].label} (Shift+${i + 1})`, onclick: () => App.showPage(id) }, App.pages[id].label)));
}
// Panels: one toggle per pane of the current page, on the right of the toolbar
function renderPanelTabs() {
  const def = App.pages[App.page]; const panels = def.panels || [];
  $('#panel-tabs').replaceChildren(...panels.map(p => el('button', { class: 'pt' + (def.panelState[p.id] !== false ? ' lit' : ''), 'aria-pressed': def.panelState[p.id] !== false, onclick: () => { def.panelState[p.id] = def.panelState[p.id] === false; def.applyPanels && def.applyPanels(); renderPanelTabs(); } }, p.label)));
  def.applyPanels && def.applyPanels();
}
App.renderPanelTabs = renderPanelTabs;
// Toolbar, left group: the project and file actions. Status bar: the editing toggles, the saved state and the version.
function renderBottom() {
  $('#tb-file').replaceChildren(
    el('button', { class: 'btn', title: 'New project (Ctrl+N)', onclick: App.newProject }, icon('new'), el('span', { class: 'lbl' }, 'New')),
    el('button', { class: 'btn', title: 'Open project (Ctrl+O)', onclick: App.open }, icon('open'), el('span', { class: 'lbl' }, 'Open')),
    el('button', { class: 'btn', title: 'Save project (Ctrl+S)', onclick: () => App.save() }, icon('save'), el('span', { class: 'lbl' }, 'Save')),
    el('span', { style: 'width:1px;height:20px;background:var(--rule);margin:0 4px' }),
    el('button', { class: 'btn', title: 'Import media (Ctrl+I)', onclick: App.importDialog }, icon('import'), el('span', { class: 'lbl' }, 'Import')),
    iconBtn('undo', 'Undo (Ctrl+Z)', App.undo), iconBtn('redo', 'Redo (Ctrl+Shift+Z)', App.redo));
  const chip = (label, on, fn, title) => el('button', { class: 'chip' + (on ? ' lit' : ''), 'aria-pressed': !!on, title, onclick: () => { fn(); renderBottom(); } }, label);
  $('#statusbar').replaceChildren(
    chip('Snap', App.snap, () => { App.snap = !App.snap; App.emit('timeline-visual'); }, 'Snapping (N)'),
    chip('Link', App.linked, () => { App.linked = !App.linked; }, 'Linked selection (Ctrl+Shift+L)'),
    el('span', { id: 'st-saved' }, el('i', { class: 'dot' + (App.dirty ? ' unsaved' : '') }), App.dirty ? 'Unsaved changes' : 'Saved'),
    el('span', { class: 'grow' }),
    el('span', { class: 'mono', id: 'st-version' }, App.version || ''));
}
App.renderBottom = renderBottom;

/* ---------------- the spine: switcher and utilities ---------------- */
// the six Works apps with their catalog codes and colours (WORKS-IDENTITY.md); ids are the ones main.js (works:open-app) takes
App.WORKS = [['baseworks', 'BaseWorks', 'Ba', '#F5B400'], ['clipworks', 'ClipWorks', 'Cl', '#7C4DFF'], ['roadworks', 'RoadWorks', 'Ro', '#0FA3A0'],
  ['voxworks', 'VoxWorks', 'Vo', '#FF6A13'], ['capworks', 'CapWorks', 'Ca', '#1F7FFF'], ['leafworks', 'LeafWorks', 'Le', '#23A55A']];
function renderSpine() {
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const sw = $('#switcher');
  sw.replaceChildren(...App.WORKS.map(([id, name, code, col]) => el('button', {
    type: 'button', 'data-app': id, title: name, 'aria-label': name, 'aria-current': id === 'clipworks' ? 'true' : null,
    style: { background: col, color: Theme.onColor(rgb(col)) }, onclick: () => App.openWorksApp(id)
  }, code)));
  $('#utils').replaceChildren(
    iconBtn('help', 'Help', e => App.helpMenu(e.currentTarget)),
    iconBtn('folder', 'Project manager', App.projectManager),
    iconBtn('key', 'Keyboard customization', App.keyboardSettings),
    iconBtn('gear', 'Settings', openSettings));
  // which apps can be opened from here (main.js works:apps): the ones that can't are dimmed
  host.worksApps().then(m => { for (const b of sw.children) b.classList.toggle('na', b.dataset.app !== 'clipworks' && !(m && m[b.dataset.app])); }).catch(() => {});
}
App.openWorksApp = async id => {
  if (id === 'clipworks') return;
  const r = await host.worksOpen(id);
  if (r && r.message) toast(r.message);
};
App.helpMenu = btn => {
  const r = btn.getBoundingClientRect();
  contextMenu(r.right + 6, r.top, [{ label: 'Welcome tour', on: App.showWelcome }, { label: 'What\'s new', on: App.showWhatsNew }]);
};
App.showWelcome = async () => { const c = await host.changelog(); App.welcomeTour(Opening.steps(c.welcome), c.version); };
App.showWhatsNew = async () => { const c = await host.changelog(), notes = Opening.notes(c.text, '', c.version); if (notes.length) App.whatsNew(notes, c.version); else toast('Nothing new to show'); };

/* ---------------- Ctrl K: the command list ---------------- */
// Everything here is a command ClipWorks already has: pages, the current page's panels, project and file actions, render, settings,
// the tour, its keyboard shortcuts, and opening another Works app.
App.commands = () => {
  const out = [], add = (label, hint, run) => out.push({ label, hint, run });
  const def = App.pages[App.page], keyOf = c => App.keyLabel(App.userKeys()[c] ?? c);
  App.pageOrder.forEach((id, i) => add(`Go to ${App.pages[id].label}`, `Shift+${i + 1}`, () => App.showPage(id)));
  for (const p of (def.panels || [])) add(`${def.panelState[p.id] !== false ? 'Hide' : 'Show'} ${p.label}`, 'Panels', () => { def.panelState[p.id] = def.panelState[p.id] === false; def.applyPanels && def.applyPanels(); renderPanelTabs(); });
  add('New project', 'Ctrl+N', () => App.newProject()); add('Open project', 'Ctrl+O', () => App.open()); add('Save project', 'Ctrl+S', () => App.save()); add('Save project as', 'Ctrl+Shift+S', () => App.save(true));
  add('Import media', 'Ctrl+I', () => App.importDialog()); add('Undo', 'Ctrl+Z', () => App.undo()); add('Redo', 'Ctrl+Shift+Z', () => App.redo());
  add('Project manager', '', () => App.projectManager()); add('Export archive', '', () => App.exportArchive()); add('Connect an AI agent', '', () => App.connectAgent());
  add('Quick export', 'Render', () => App.quickExport()); add('Settings', '', openSettings); add('Keyboard customization', '', () => App.keyboardSettings());
  add('Welcome tour', 'Help', App.showWelcome); add('What\'s new', 'Help', App.showWhatsNew);
  const done = new Set(['Save project', 'Save project as', 'Open project', 'New project', 'Import media', 'Undo', 'Redo']);
  for (const [group, acts] of App.ACTIONS) if (group !== 'Pages') for (const [key, label] of acts) if (!done.has(label)) add(label, keyOf(key), () => App.runKey(key, { key, code: '', target: document.body, preventDefault() {}, stopPropagation() {} }));
  for (const [id, name] of App.WORKS) if (id !== 'clipworks') add(`Open ${name}`, 'Works app', () => App.openWorksApp(id));
  return out;
};
App.openCommands = () => {
  if (App.cmdOpen) return;
  const list = el('div', { class: 'plist' }), input = el('input', { placeholder: 'Type to filter commands', autocomplete: 'off', spellcheck: 'false' });
  const all = App.commands(); let shown = [], hi = 0;
  const draw = () => {
    const q = input.value.trim().toLowerCase(); shown = all.filter(c => c.label.toLowerCase().includes(q)); hi = Math.min(hi, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((c, i) => el('button', { type: 'button', class: i === hi ? 'hi' : '', onclick: () => run(c) }, el('span', null, c.label), c.hint ? el('small', null, c.hint) : null)) : [el('div', { class: 'none' }, 'No command matches.')]));
    const h = list.querySelector('.hi'); if (h) h.scrollIntoView({ block: 'nearest' });
  };
  const run = c => { p.close(); setTimeout(() => c.run(), 0); };
  input.addEventListener('input', () => { hi = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); hi = Math.min(hi + 1, shown.length - 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(hi - 1, 0); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[hi]) run(shown[hi]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.close(); }
  });
  const p = popup('ClipWorks commands', el('div', { class: 'pal', style: 'margin:-14px -16px' }, input, list), [], { cls: 'palette', onClose: () => { App.cmdOpen = false; } });
  App.cmdOpen = true; const close0 = p.close; p.close = () => { App.cmdOpen = false; close0(); };
  draw(); input.focus();
};
