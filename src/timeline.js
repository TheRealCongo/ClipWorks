// Timeline: edit operations on the model, and the canvas timeline component used by Cut, Edit, Audio and Deliver.
'use strict';

/* ================= edit operations ================= */
App.makeClip = o => Object.assign({ id: uid('c_'), type: 'media', mediaId: null, track: 'V1', start: 0, in: 0, dur: 30, link: null, enabled: true, name: '' }, o);
App.clipName = c => c.type === 'compound' ? (App.project.timelines.find(t => t.id === c.tlId) || c).name || 'Compound Clip' : c.type === 'sub' ? (c.text || '').replace(/\n/g, ' ') : c.name || (c.type === 'media' ? (App.media(c.mediaId) || {}).name || 'Missing' : c.type === 'graphics' ? 'Title' : 'Solid');
App.linkedIds = (ids) => {
  const out = new Set(ids); if (!App.linked) return out;
  const links = new Set([...out].map(id => (App.clip(id) || {}).link).filter(Boolean));
  for (const c of App.tl().clips) if (c.link && links.has(c.link)) out.add(c.id);
  return out;
};
App.trackLocked = id => { const t = App.track(id); return !t || t.locked; };
/* Dissolves sit on a cut between two clips. Record which clips form each cut before an edit, then move each dissolve
   with its cut afterwards (or drop it when the two clips no longer touch). */
App.transitionPairs = () => { const tl = App.tl(); return (tl.transitions || []).map(tr => ({ tr, a: tl.clips.find(c => c.track === tr.track && c.start + c.dur === tr.at), b: tl.clips.find(c => c.track === tr.track && c.start === tr.at) })); };
App.relinkTransitions = pairs => {
  const tl = App.tl();
  tl.transitions = pairs.filter(p => p.a && p.b && tl.clips.includes(p.a) && tl.clips.includes(p.b) && p.a.track === p.b.track && p.a.start + p.a.dur === p.b.start)
    .map(p => Object.assign(p.tr, { at: p.b.start, track: p.b.track }));
};
/* Remove everything on a track in [a, b), trimming or splitting clips that overlap the range. */
App.clearRange = (trackId, a, b, exclude = new Set()) => {
  const tl = App.tl(); const add = [];
  tl.clips = tl.clips.filter(c => {
    if (c.track !== trackId || exclude.has(c.id)) return true;
    const ce = c.start + c.dur; if (ce <= a || c.start >= b) return true;
    if (c.start >= a && ce <= b) return false;
    if (c.start < a && ce > b) { const right = App.makeClip({ ...deepClone(c), id: uid('c_'), start: b, in: (c.in || 0) + (b - c.start) * App.clipSpeed(c).sp, dur: ce - b }); right.link = c.link ? c.link + '_r' + b : null; add.push(right); c.dur = a - c.start; return true; }
    if (c.start < a) { c.dur = a - c.start; return true; }
    const cut = b - c.start; c.in = (c.in || 0) + cut * App.clipSpeed(c).sp; c.start = b; c.dur -= cut; return true; // source frames move at the clip's speed
  });
  tl.clips.push(...add);
};
/* Split every clip crossing frame f (on unlocked tracks, optionally only the given ids). */
App.splitAt = (f, onlyIds = null) => {
  const tl = App.tl(); const add = []; const relink = new Map();
  for (const c of tl.clips) {
    if (f <= c.start || f >= c.start + c.dur || App.trackLocked(c.track)) continue;
    if (onlyIds && !onlyIds.has(c.id)) continue;
    const right = App.makeClip({ ...deepClone(c), id: uid('c_'), start: f, in: c.in + (f - c.start), dur: c.start + c.dur - f });
    if (c.link) { if (!relink.has(c.link)) relink.set(c.link, uid('l_')); right.link = relink.get(c.link); }
    if (c.type === 'graphics' && c.compId) { right.compId = Graphics.cloneComp(c.compId, f - c.start); }
    const v = App.clipVideo(c); if (v.fadeOut) { right.video = { ...v }; c.video = { ...v, fadeOut: 0 }; right.video.fadeIn = 0; }
    c.dur = f - c.start; add.push(right);
  }
  tl.clips.push(...add); return add.length;
};
App.rippleGap = (f, d, trackIds) => {
  const tl = App.tl(); const ids = new Set(trackIds.filter(id => !App.trackLocked(id)));
  for (const c of tl.clips) if (ids.has(c.track) && c.start < f && c.start + c.dur > f) { /* split crossing clips first */ }
  const save = App.linked; App.linked = false;
  const crossing = new Set(tl.clips.filter(c => ids.has(c.track) && c.start < f && c.start + c.dur > f).map(c => c.id));
  if (crossing.size) App.splitAt(f, crossing);
  App.linked = save;
  for (const c of tl.clips) if (ids.has(c.track) && c.start >= f) c.start += d;
  for (const m of tl.markers) if (m.f >= f) m.f += d;
  for (const t of (tl.transitions || [])) if (ids.has(t.track) && t.at >= f) t.at += d;
};
App.deleteClips = (ids, ripple = false) => {
  const tl = App.tl(); ids = App.linkedIds(ids); const pairs = App.transitionPairs();
  const gone = tl.clips.filter(c => ids.has(c.id) && !App.trackLocked(c.track));
  tl.clips = tl.clips.filter(c => !gone.includes(c));
  if (ripple) {
    // close each removed span on every unlocked track, latest first so shifts don't stack wrongly
    const spans = []; for (const c of gone) if (!spans.some(s => s.a === c.start && s.b === c.start + c.dur)) spans.push({ a: c.start, b: c.start + c.dur });
    spans.sort((x, y) => y.a - x.a);
    for (const s of spans) {
      const d = s.b - s.a;
      const blocked = tl.clips.some(c => !App.trackLocked(c.track) && c.start < s.b && c.start + c.dur > s.a);
      if (blocked) continue;
      for (const c of tl.clips) if (!App.trackLocked(c.track) && c.start >= s.b) c.start -= d;
      for (const m of tl.markers) if (m.f >= s.b) m.f -= d;
    }
  }
  App.relinkTransitions(pairs);
  for (const id of ids) App.sel.clips.delete(id);
};
App.audioTrackFor = (vTrackId) => {
  const v = App.videoTracks(), a = App.audioTracks(); const i = v.slice().reverse().findIndex(t => t.id === vTrackId);
  return (a[Math.max(0, i)] || a[0] || {}).id;
};
App.videoTrackFor = (aTrackId) => { const v = App.videoTracks().slice().reverse(), a = App.audioTracks(); const i = a.findIndex(t => t.id === aTrackId); return (v[Math.max(0, i)] || v[0] || {}).id; };
/* Put media into the timeline. mode: overwrite | insert | top | append. range: [inSec, outSec] for single source edits. */
App.placeMedia = (mediaIds, opts = {}) => {
  const fps = App.fps(); let f = opts.frame ?? App.playhead; const mode = opts.mode || 'overwrite';
  let vt = opts.track && App.track(opts.track) && App.track(opts.track).kind === 'video' ? opts.track : (App.videoTracks().slice(-1)[0] || {}).id;
  let at = opts.track && App.track(opts.track) && App.track(opts.track).kind === 'audio' ? opts.track : App.audioTrackFor(vt);
  if (opts.track && App.track(opts.track).kind === 'audio') vt = App.videoTrackFor(opts.track);
  if (mode === 'append') f = App.tlEnd();
  const made = [];
  for (const id of mediaIds) {
    const m = App.media(id); if (!m) continue;
    if (m.kind === 'multicam') { const made2 = App.placeMulticam(m, { mode, frame: f }); made.push(...made2); f = App.playhead; continue; }
    if (mode === 'replace' || mode === 'ripple' || mode === 'fit') { made.push(...App.placeSpecial(m, opts.range && mediaIds.length === 1 ? opts.range : App.mediaRange(m), mode, vt, at)); break; }
    if (m.kind === 'compound') { const inner = App.project.timelines.find(t => t.id === m.tlId); if (!inner || App.nests(inner, App.tl().id)) { toast('A compound clip cannot be placed inside itself'); continue; } m.duration = App.tlEnd(inner) / fps; } // a compound clip can't contain itself
    const src = m.kind === 'compound' ? { type: 'compound', tlId: m.tlId, name: m.name } : { mediaId: m.id };
    const r = opts.range && mediaIds.length === 1 ? opts.range : App.mediaRange(m);
    const inF = Math.round(r[0] * fps), dur = Math.max(1, Math.round((r[1] - r[0]) * fps));
    const sa = m.syncAudio && App.media(m.syncAudio.mediaId); // separately recorded sound, synced to this clip
    const link = m.hasVideo && (m.hasAudio || sa) ? uid('l_') : null;
    let vTrack = vt, aTrack = at;
    if (mode === 'top' && m.hasVideo) {
      const free = tid => !App.tl().clips.some(c => c.track === tid && c.start < f + dur && c.start + c.dur > f);
      const above = App.videoTracks(); // top first
      const idx = above.findIndex(t => t.id === vt); let target = null;
      for (let i = idx - 1; i >= 0; i--) if (free(above[i].id)) { target = above[i].id; break; }
      vTrack = target || App.addTrack('video', true).id;
    }
    if (mode === 'insert') App.rippleGap(f, dur, App.tl().tracks.map(t => t.id));
    if (m.hasVideo && vTrack && !App.trackLocked(vTrack)) {
      if (mode !== 'top') App.clearRange(vTrack, f, f + dur);
      const c = App.makeClip({ ...src, track: vTrack, start: f, in: inF, dur, link }); App.tl().clips.push(c); made.push(c);
    }
    if ((m.hasAudio || sa) && aTrack && !App.trackLocked(aTrack) && mode !== 'top') {
      App.clearRange(aTrack, f, f + dur);
      const c = App.makeClip({ ...(sa ? { mediaId: sa.id } : src), track: aTrack, start: f, in: sa ? Math.max(0, inF - Math.round(m.syncAudio.offset * fps)) : inF, dur, link }); App.tl().clips.push(c); made.push(c);
    }
    f += dur;
  }
  App.sel.clips = new Set(made.map(c => c.id));
  if (opts.movePlayhead !== false) App.setPlayhead(f);
  return made;
};
App.addTrack = (kind, silent) => {
  const tl = App.tl(); const same = tl.tracks.filter(t => t.kind === kind); const n = same.length + 1; const p = kind === 'video' ? 'V' : 'A';
  let idn = n; while (tl.tracks.some(t => t.id === p + idn)) idn++;
  const t = kind === 'video' ? { id: 'V' + idn, kind, name: `Video ${idn}`, enabled: true, locked: false } : { id: 'A' + idn, kind, name: `Audio ${idn}`, volume: 0, pan: 0, mute: false, solo: false, locked: false };
  if (kind === 'video') tl.tracks.splice(0, 0, t); else tl.tracks.push(t);
  if (!silent) App.emit('timeline');
  return t;
};
/* The track an AI app names for media m (agent tools): an unlocked one of a kind m has (picture or sound), or a missing V<n> / A<n> it has,
   added with any of that kind below it as Add track adds them (make: add them; without, only check). Anything else is an error that names
   the tracks, so a clip is never put on another track than the one named, or silently left out. */
App.namedTrack = (name, m, make) => {
  const tl = App.tl(), k = /^\s*([va])(\d{1,2})\s*$/i.exec(String(name)), P = k && k[1].toUpperCase(), want = k ? +k[2] : 0, id = k ? P + want : String(name), t = App.track(id);
  const kind = t ? t.kind : P === 'V' ? 'video' : 'audio', fits = kind === 'video' ? !!m.hasVideo : kind === 'audio' && !!(m.hasAudio || m.syncAudio);
  const ids = new Set(tl.tracks.filter(x => x.kind === kind).map(x => x.id)); let adds = 0, got = 0; // Add track numbers a track one past the kind's count, skipping numbers in use
  if (!t && fits && want) while (got < want) { let i = ids.size + 1; while (ids.has(P + i)) i++; ids.add(P + i); adds++; got = i; }
  if (!fits || (t && t.locked) || (!t && (!want || got !== want))) {
    const why = !t && !want ? 'there is no such track' : !fits ? (kind === 'subtitle' ? 'it is the subtitle track' : `${m.name || 'it'} has no ${kind === 'video' ? 'picture' : 'sound'}`) : t ? 'it is locked' : `Add track would make ${P}${got} next`;
    throw new Error(`Can't place on track "${name}": ${why}. The timeline's tracks are ${tl.tracks.filter(x => x.kind !== 'subtitle').map(x => x.id).join(', ')}; name one of those, or V<n> (pictures and video) or A<n> (sound) to add that track.`);
  }
  if (make) for (let i = 0; i < adds; i++) App.addTrack(kind, true);
  return id;
};
App.deleteTrack = id => { const tl = App.tl(); const t = App.track(id); if (!t || tl.tracks.filter(x => x.kind === t.kind).length <= 1) return toast('A timeline needs at least one track of each kind'); App.commit('delete track', () => { tl.tracks = tl.tracks.filter(x => x.id !== id); tl.clips = tl.clips.filter(c => c.track !== id); }); };
App.editPoints = () => { const s = new Set([0]); for (const c of App.tl().clips) { s.add(c.start); s.add(c.start + c.dur); } return [...s].sort((a, b) => a - b); };
App.jumpEdit = dir => { const pts = App.editPoints(); const f = App.playhead; const t = dir > 0 ? pts.find(p => p > f) : pts.slice().reverse().find(p => p < f); if (t != null) App.setPlayhead(t); };
App.addMarker = (f = App.playhead) => { let mk = App.tl().markers.find(m => m.f === f); if (mk) return mk; App.commit('add marker', () => { const tl = App.tl(); mk = { id: uid('mk_'), f, color: 'Blue', name: `Marker ${tl.markers.length + 1}`, notes: '', dur: 1 }; tl.markers.push(mk); }); return mk; };
App.markerColor = m => App.MARKER_COLORS[m.color] || m.color || '#3a8ee6';
/* Marker editor: name, notes, color and duration. */
App.editMarker = (mk) => {
  const fps = App.fps(); let color = App.MARKER_COLORS[mk.color] ? mk.color : 'Blue';
  const name = el('input', { class: 'field', value: mk.name || '', style: 'width:100%' });
  const notes = el('textarea', { class: 'field', style: 'width:100%' }); notes.value = mk.notes || '';
  const dur = el('input', { class: 'field num', type: 'number', min: 1, value: mk.dur || 1, style: 'width:100px' });
  const sw = el('div', { class: 'swatches' }, Object.entries(App.MARKER_COLORS).map(([k, v]) => el('button', { title: k, class: k === color ? 'sel' : '', style: { background: v }, onclick: e => { color = k; [...sw.children].forEach(b => b.classList.remove('sel')); e.currentTarget.classList.add('sel'); } })));
  const row = (l, c) => el('label', { style: 'display:grid;gap:4px;color:var(--dim);font-size:12px' }, l, c);
  popup(`Marker  ${fmtTC(mk.f, fps)}`, el('div', { style: 'display:grid;gap:10px' }, row('Name', name), row('Notes', notes), row('Duration (frames)', dur), row('Color', sw)), [
    { label: 'Delete', cls: 'danger', on: () => App.commit('delete marker', () => { App.tl().markers = App.tl().markers.filter(m => m.id !== mk.id); }) },
    { label: 'Cancel' },
    { label: 'Save', cls: 'primary', on: () => App.commit('edit marker', () => { const m = App.tl().markers.find(x => x.id === mk.id); if (!m) return; Object.assign(m, { name: name.value, notes: notes.value, color, dur: Math.max(1, Math.round(Number(dur.value) || 1)) }); }) }]);
};
App.jumpMarker = dir => { const ms = App.tl().markers.map(m => m.f).sort((a, b) => a - b); const t = dir > 0 ? ms.find(f => f > App.playhead) : ms.reverse().find(f => f < App.playhead); if (t != null) App.setPlayhead(t); };
App.TRANSITIONS = { dissolve: 'Cross dissolve', dipBlack: 'Dip to black', dipWhite: 'Dip to white', wipe: 'Wipe', slide: 'Slide', push: 'Push', crossfade: 'Crossfade', flash: 'Exposure flash' };
/* Mask transitions reveal the incoming clip through a growing shape, in frame space (types 1..8 in the viewer's shader). */
App.MASK_TRANSITIONS = [['wipeR', 'Wipe right to left', 'The next clip is revealed from right to left.'], ['wipeD', 'Wipe top to bottom', 'The next clip is revealed from the top down.'], ['wipeU', 'Wipe bottom to top', 'The next clip is revealed from the bottom up.'],
  ['barnV', 'Barn door vertical', 'The next clip opens out from a vertical line in the middle.'], ['barnH', 'Barn door horizontal', 'The next clip opens out from a horizontal line in the middle.'],
  ['iris', 'Iris', 'The next clip grows from a circle in the centre.'], ['clock', 'Clock wipe', 'The next clip sweeps in clockwise from twelve o\'clock.'], ['blinds', 'Venetian blind', 'The next clip appears through ten opening slats.']];
App.MASK_TYPE = Object.fromEntries(App.MASK_TRANSITIONS.map(([k], i) => [k, i + 1]));
App.MASK_FX = {"wipeR":"gte(X,W*(1-ld(0)))","wipeD":"lte(Y,H*ld(0))","wipeU":"gte(Y,H*(1-ld(0)))","barnV":"lte(abs(X-W/2),W/2*ld(0))","barnH":"lte(abs(Y-H/2),H/2*ld(0))","iris":"lte(hypot(X-W/2,Y-H/2),ld(0)*hypot(W,H)/2)","clock":"lte(st(1,atan2(X-W/2,-(Y-H/2))+if(lt(atan2(X-W/2,-(Y-H/2)),0),2*PI,0)),2*PI*ld(0))","blinds":"lte(mod(Y,H/10),H/10*ld(0))"};
for (const [k, label] of App.MASK_TRANSITIONS) App.TRANSITIONS[k] = label;
/* Composite modes, in the order the viewer's shader numbers them. */
App.COMPOSITES = ['normal', 'add', 'subtract', 'multiply', 'screen', 'overlay', 'hardlight', 'softlight', 'lighten', 'darken', 'difference', 'exclusion', 'dodge', 'burn'];
App.COMPOSITE_NAMES = { normal: 'Normal', add: 'Add', subtract: 'Subtract', multiply: 'Multiply', screen: 'Screen', overlay: 'Overlay', hardlight: 'Hard light', softlight: 'Soft light', lighten: 'Lighten', darken: 'Darken', difference: 'Difference', exclusion: 'Exclusion', dodge: 'Color dodge', burn: 'Color burn' };
App.transitionSpec = name => ({ dipBlack: { type: 'dip', color: '#000000' }, dipWhite: { type: 'dip', color: '#ffffff' } }[name] || { type: name === 'crossfade' ? 'dissolve' : name });
App.transitionName = tr => tr.type === 'dip' ? (tr.color === '#ffffff' ? 'Dip to white' : 'Dip to black') : App.TRANSITIONS[tr.type] || 'Cross dissolve';
App.addTransition = (trackId, at, dur, name = 'dissolve') => App.commit('add transition', () => {
  const tl = App.tl(), fps = App.fps(), spec = App.transitionSpec(name);
  if (spec.type === 'flash') dur = Math.max(2, Math.round(fps * 16 / 60)); // its measured curve: 8 frames each side of the cut at 60 fps
  const half = Math.round(dur / 2);
  const A = tl.clips.find(c => c.track === trackId && c.start + c.dur === at), B = tl.clips.find(c => c.track === trackId && c.start === at);
  if (!A || !B) return toast('A transition needs two clips that touch');
  const tailAvail = Math.max(0, App.srcFrames(A) - (A.in + A.dur));
  const headAvail = App.hasHead(B) ? B.in : Infinity; // stills extend freely
  const needsOverlap = spec.type !== 'dip' && spec.type !== 'flash'; // a dip fades out and back in, a flash changes brightness either side: no extra source
  const t = needsOverlap ? Math.max(0, half - tailAvail) : 0, h = needsOverlap ? Math.max(0, half - headAvail) : 0;
  if (t || h) {
    // Not enough unused source past the cut: trim both sides to create handles, then close the gap on the tracks involved.
    if (t >= A.dur - 1 || h >= B.dur - 1) return toast('These clips are too short for that dissolve');
    const group = c => tl.clips.filter(o => o === c || (c.link && o.link === c.link && o.start === c.start && o.dur === c.dur));
    const ga = group(A), gb = group(B), tracks = new Set([...ga, ...gb].map(c => c.track));
    for (const a of ga) a.dur -= t;
    for (const b of gb) { b.in += h; b.dur -= h; b.start += h; }
    for (const c of tl.clips) if (tracks.has(c.track) && !ga.includes(c) && c.start >= at) c.start -= t + h;
    for (const tr of (tl.transitions || [])) if (tracks.has(tr.track) && tr.at > at) tr.at -= t + h;
    at -= t; toast(`Clips trimmed by ${t + h} frames to make room for the dissolve`);
  }
  tl.transitions = (tl.transitions || []).filter(x => !(x.track === trackId && x.at === at));
  tl.transitions.push({ id: uid('tr_'), track: trackId, at, dur, ...spec });
});
App.cutAtFor = (c, side) => side === 'in' ? c.start : c.start + c.dur;
/* Nudge the selected clips by `dir` frames (-1 or 1), bound to the , and . keys on every timeline page. */
App.nudgeSelected = (dir) => {
  const clips = App.selectedClips().filter(c => !App.trackLocked(c.track));
  if (!clips.length) return;
  if (Math.min(...clips.map(c => c.start)) + dir < 0) return toast('Already at the start of the timeline'); // keep the group's spacing
  App.commit('nudge', () => {
    const pairs = App.transitionPairs(), ids = new Set(clips.map(c => c.id));
    for (const c of clips) c.start += dir;
    for (const c of clips) App.clearRange(c.track, c.start, c.start + c.dur, ids); // overwrite what they now cover, as a drag does
    App.relinkTransitions(pairs);
  });
};
/* Pair two video media as one stereo 3D clip: the first is the left eye, the second its right eye. */
App.makeStereo = ids => {
  const [L, R] = ids.map(App.media); if (!L || !R || L.kind !== 'video' || R.kind !== 'video') return toast('Choose two video clips: the left eye first, then the right eye');
  if (L.width !== R.width || L.height !== R.height || Math.abs((L.fps || 0) - (R.fps || 0)) > 0.01) toast('The eyes differ in size or frame rate; they are paired anyway');
  App.commit('stereo 3D clip', () => { L.stereoR = R.id; }); App.emit('media'); toast(`${L.name} is now a stereo 3D clip`); // the pool shows 3D
};
App.selectedClips = () => [...App.sel.clips].map(App.clip).filter(Boolean);
App.addTitle = (f = App.playhead, track, kind = 'title') => {
  const fps = App.fps(); const vts = App.videoTracks();
  App.commit('add title', () => {
    const tid = track || (vts.find(t => !App.tl().clips.some(c => c.track === t.id && c.start < f + fps * 5 && c.start + c.dur > f)) || App.addTrack('video', true)).id;
    App.clearRange(tid, f, f + fps * 5);
    const compId = Graphics.newComp(kind); const c = App.makeClip({ type: 'graphics', compId, track: tid, start: f, dur: fps * 5, name: kind === 'bodycam' ? 'Bodycam overlay' : 'Text' });
    App.tl().clips.push(c); App.sel.clips = new Set([c.id]);
  });
};
/* Replace (F11): the source's in point lands on the playhead and takes the old clip's place and length.
   Ripple overwrite (Shift+F10): the source range takes the old clip's place and later clips move.
   Fit to fill (Shift+F11): the source range is sped up or slowed down to fill the timeline in/out range. */
App.placeSpecial = (m, r, mode, vt, at) => {
  const tl = App.tl(), fps = App.fps(), f = App.playhead, inF = Math.round(r[0] * fps), srcLen = Math.max(1, Math.round((r[1] - r[0]) * fps)), frames = App.mediaFrames(m, fps), out = [];
  if (mode === 'fit') {
    if (tl.inF == null || tl.outF == null || tl.outF <= tl.inF) { toast('Fit to fill needs timeline in and out points (I and O)'); return out; }
    const a = tl.inF, dur = tl.outF - tl.inF, sp = Math.round(srcLen / dur * 10000) / 100, link = m.hasVideo && m.hasAudio ? uid('l_') : null;
    for (const [t, ok] of [[vt, m.hasVideo], [at, m.hasAudio]]) { if (!t || !ok || App.trackLocked(t)) continue; App.clearRange(t, a, a + dur); const c = App.makeClip({ mediaId: m.id, track: t, start: a, in: inF, dur, link, speed: sp }); tl.clips.push(c); out.push(c); }
    return out;
  }
  const cu = tl.clips.find(c => c.track === vt && f >= c.start && f < c.start + c.dur) || tl.clips.find(c => c.track === at && f >= c.start && f < c.start + c.dur);
  if (!cu) { toast('No clip under the playhead to replace'); return out; }
  const group = [...App.linkedIds([cu.id])].map(App.clip).filter(x => x && x.start === cu.start && x.dur === cu.dur);
  const nin = mode === 'replace' ? Math.max(0, inF - (f - cu.start)) : inF, dur = Math.max(1, Math.min(mode === 'replace' ? cu.dur : srcLen, frames - nin)), delta = dur - cu.dur, end = cu.start + cu.dur;
  const pairs = App.transitionPairs(); tl.clips = tl.clips.filter(x => !group.includes(x));
  if (mode === 'ripple' && delta) for (const o of tl.clips) if (o.start >= end) o.start += delta;
  const link = group.length > 1 ? uid('l_') : null;
  for (const g of group) { if (App.track(g.track).kind === 'video' ? !m.hasVideo : !m.hasAudio) continue; const c = App.makeClip({ mediaId: m.id, track: g.track, start: cu.start, in: nin, dur, link }); tl.clips.push(c); out.push(c); }
  App.relinkTransitions(pairs); return out;
};
/* Generators: pictures drawn here, shown and rendered the same way. */
App.GENERATORS = { bars: 'SMPTE Color Bars', gray: 'Grey Scale', gradient: 'Four Color Gradient', window: 'Window' };
App.addGenerator = (gen, f = App.playhead) => {
  const fps = App.fps(), tid = (App.videoTracks().slice(-1)[0]).id;
  App.commit('add generator', () => { App.clearRange(tid, f, f + fps * 5); const c = App.makeClip({ type: 'gen', gen, colors: ['#d23c3c', '#3cb44b', '#3c64d2', '#e6c832'], shape: 'circle', size: 0.5, soft: 0.15, track: tid, start: f, dur: fps * 5, name: App.GENERATORS[gen] }); App.tl().clips.push(c); App.sel.clips = new Set([c.id]); });
};
/* Adjustment clip: its grade applies to everything below it while it lasts. */
App.addAdjustment = (f = App.playhead) => {
  const fps = App.fps(), free = t => !App.tl().clips.some(c => c.track === t.id && c.start < f + fps * 5 && c.start + c.dur > f);
  App.commit('add adjustment clip', () => { const t = App.videoTracks().find(free) || App.addTrack('video', true); const c = App.makeClip({ type: 'adjust', track: t.id, start: f, dur: fps * 5, name: 'Adjustment Clip' }); App.tl().clips.push(c); App.sel.clips = new Set([c.id]); });
};
/* Normalize audio levels: clip gain set so each clip's loudest sample reaches the target. */
/* Clean up audio: noise reduction (afftdn), hum removal (notches at the mains frequency and 3 harmonics), de-esser, dialogue leveler
   (dynaudnorm, short frames towards -18 dBFS). Each source is processed once into a FLAC kept with the app's data; the clips then use it, so the preview and renders
   hear the same thing. Returns the new media. */
App.CLEAN = { noise: 12, floor: -50, hum: 0, deess: 0, level: 0, below: -38 };
App.cleanFilters = o => [...(o.hum ? [1, 2, 3, 4].map(k => `bandreject=f=${o.hum * k}:t=q:w=20`) : []), ...(o.noise ? [`afftdn=nr=${o.noise}:nf=${o.floor}:tn=1`] : []),
  ...(o.deess ? [`deesser=i=${o.deess}`] : []), ...(o.level ? [`dynaudnorm=f=100:g=9:p=0.9:m=${Math.pow(10, o.level / 20).toFixed(4)}:r=0.12:t=${Math.pow(10, o.below / 20).toFixed(5)}`] : []) /* level: max boost in dB; quieter frames (pauses) are not lifted */].join(',');
App.cleanAudio = async (ids, opts) => {
  const o = Object.assign({}, App.CLEAN, opts), af = App.cleanFilters(o); if (!af) throw new Error('Nothing to do: switch on at least one clean-up');
  const clips = ids.map(id => App.clip(id)).filter(c => c && c.type === 'media' && (App.track(c.track) || {}).kind === 'audio'); if (!clips.length) throw new Error('Select audio clips');
  const dir = await host.dataDir('processed'), made = new Map();
  for (const mid of [...new Set(clips.map(c => c.mediaId))]) { const m = App.media(mid); if (!m || !m.hasAudio) continue;
    const tag = Array.from(af).reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36), out = `${dir}\\${m.name.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_')}_clean_${tag}.flac`;
    await host.processAudio(m.path, af, out); const [nm] = await App.importPaths([out]); if (nm) made.set(mid, nm); }
  App.commit('clean up audio', () => { for (const c of clips) { const nm = made.get(c.mediaId); if (nm) c.mediaId = nm.id; } });
  return [...made.values()];
};
App.cleanAudioDialog = ids => {
  const o = Object.assign({}, App.CLEAN, { noise: 12, level: 0 }), on = { noise: true, hum: false, deess: false, level: false };
  const row = (k, label, extra) => { const t = el('div', { class: 'toggle' + (on[k] ? ' on' : '') }, el('span', null, label), el('span', { class: 'state' }, on[k] ? 'On' : 'Off'));
    t.addEventListener('click', () => { on[k] = !on[k]; t.classList.toggle('on', on[k]); t.lastChild.textContent = on[k] ? 'On' : 'Off'; }); return [t, ...extra]; };
  const num = (k, label, opt) => App.numProp(label, () => o[k], v => { o[k] = v; }, opt), hz = el('select', { class: 'field' }, [['60', '60 Hz (Americas)'], ['50', '50 Hz (Europe, Asia, Africa)']].map(([v, t]) => el('option', { value: v }, t)));
  const msg = el('div', { class: 'hint' }, 'Makes a cleaned copy of each clip\'s audio (kept with the app\'s data) and switches the clips to it. Undo switches them back.');
  popup('Clean up audio', el('div', { style: 'display:grid;gap:6px;width:420px' },
    ...row('noise', 'Noise reduction', [num('noise', 'Amount dB', { min: 3, max: 40, step: 0.5, dec: 1, def: 12 }), num('floor', 'Noise floor dB', { min: -80, max: -20, step: 1, dec: 0, def: -50 })]),
    ...row('hum', 'Hum removal', [el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Mains'), hz)]),
    ...row('deess', 'De-esser', [num('deess', 'Intensity', { min: 0, max: 1, step: 0.01, dec: 2, def: 0.5 })]),
    ...row('level', 'Dialogue leveler', [num('level', 'Max boost dB', { min: 3, max: 30, step: 0.5, dec: 1, def: 24 }), num('below', 'Ignore below dB', { min: -60, max: -20, step: 1, dec: 0, def: -38 })]), msg),
    [{ label: 'Cancel' }, { label: 'Process', cls: 'primary', keep: true, on: async () => {
      const opts = { noise: on.noise ? o.noise : 0, floor: o.floor, hum: on.hum ? Number(hz.value) : 0, deess: on.deess ? (o.deess || 0.5) : 0, level: on.level ? (o.level || 24) : 0, below: o.below };
      msg.textContent = 'Processing...'; try { const made = await App.cleanAudio(ids, opts); msg.textContent = `Done: ${made.map(m => m.name).join(', ')}`; toast('Audio cleaned up'); }
      catch (e) { msg.textContent = 'Stopped: ' + e.message; } } }]);
};
App.normalizeAudio = async (ids, target = -1) => {
  const clips = [...ids].map(App.clip).filter(c => c && c.type === 'media' && App.track(c.track).kind === 'audio'); if (!clips.length) return toast('Select audio clips first');
  const fps = App.fps(), res = [];
  for (const c of clips) { const m = App.media(c.mediaId); if (!m) continue; try { const peak = await host.audioPeak(m.path, (c.in || 0) / fps, c.dur / fps); if (peak != null) res.push([c, target - peak]); } catch (e) { console.warn(e); } }
  App.commit('normalize audio', () => { for (const [c, g] of res) { const keys = c.akeys && c.akeys.gain; if (keys && keys.length) { const mx = Math.max(...keys.map(k => k[1])); keys.forEach(k => k[1] += g - mx); } else c.audio = Object.assign(App.clipAudio(c), { gain: Math.round(g * 10) / 10 }); } });
  toast(`Normalized ${res.length} clip${res.length === 1 ? '' : 's'} to ${target} dBFS peak`);
};
App.addSolid = (f = App.playhead) => {
  const fps = App.fps(); const tid = (App.videoTracks().slice(-1)[0]).id;
  App.commit('add solid', () => { App.clearRange(tid, f, f + fps * 5); const c = App.makeClip({ type: 'solid', color: '#1d2a3a', track: tid, start: f, dur: fps * 5, name: 'Solid Color' }); App.tl().clips.push(c); App.sel.clips = new Set([c.id]); });
};

/* ---------- speed change (Change Clip Speed, ripple on) ---------- */
App.setClipSpeed = (ids, speed, opts = {}) => App.commit('change speed', () => {
  const tl = App.tl(), pairs = App.transitionPairs();
  const clips = [...App.linkedIds(ids)].map(App.clip).filter(c => c && c.type === 'media' && !App.trackLocked(c.track)).sort((a, b) => b.start - a.start);
  for (const c of clips) {
    const old = c.speed || 100, srcLen = c.dur * old / 100, end = c.start + c.dur;
    c.speed = clamp(speed, 1, 10000); if (opts.reverse !== undefined) c.reverse = opts.reverse;
    const nd = Math.max(1, Math.round(srcLen * 100 / c.speed)), delta = nd - c.dur; c.dur = nd;
    if (delta) for (const o of tl.clips) if (o !== c && o.track === c.track && o.start >= end) o.start += delta; // ripple what follows on that track
  }
  App.relinkTransitions(pairs);
});
App.speedDialog = (ids) => {
  const c = App.clip(ids[0]); if (!c) return;
  const pct = el('input', { class: 'field num', type: 'number', min: 1, max: 10000, value: c.speed || 100, style: 'width:120px' });
  const rev = el('input', { type: 'checkbox' }); rev.checked = !!c.reverse;
  popup('Change clip speed', el('div', { style: 'display:grid;gap:10px' },
    el('label', { class: 'row', style: 'grid-template-columns:140px auto' }, 'Speed (%)', pct),
    el('label', { class: 'row', style: 'grid-template-columns:140px auto' }, 'Reverse speed', rev),
    el('p', { class: 'hint', style: 'margin:0' }, 'The clip keeps the same source range, so its length changes and later clips on the track move to match.')),
    [{ label: 'Cancel' }, { label: 'Apply', cls: 'primary', on: () => App.setClipSpeed(ids, Number(pct.value) || 100, { reverse: rev.checked }) }]);
};

/* ---------- compound clips: selected clips move into their own timeline, replaced by one clip that plays it ---------- */
App.tlStack = []; // timelines you stepped into compound clips from, for going back out
App.nests = (tl, id, d = 0) => !!tl && (tl.id === id || d < 8 && tl.clips.some(c => c.type === 'compound' && App.nests(App.project.timelines.find(t => t.id === c.tlId), id, d + 1)));
App.openTimeline = (id, back) => { const t = App.project.timelines.find(x => x.id === id); if (!t || t.id === App.tl().id) return; Engine.pause(); if (back) App.tlStack.pop(); else if (t.compound) App.tlStack.push(App.tl().id); else App.tlStack = []; App.project.activeTimeline = id; App.sel.clips.clear(); App.markDirty(); App.updateTitle(); App.emit('timeline'); App.setPlayhead(0, { force: true }); toast(t.compound ? `Inside compound clip "${t.name}". Use the timeline menu to go back.` : `Timeline: ${t.name}`); };
App.createCompound = (ids, name) => {
  const tl = App.tl(), clips = [...App.linkedIds(ids)].map(App.clip).filter(c => c && !App.trackLocked(c.track) && App.track(c.track).kind !== 'subtitle');
  if (!clips.length) return toast('Select clips to put in a compound clip');
  const a = Math.min(...clips.map(c => c.start)), b = Math.max(...clips.map(c => c.start + c.dur)), fps = tl.fps;
  name = name || `Compound Clip ${App.project.timelines.filter(t => t.compound).length + 1}`;
  let made = null;
  App.commit('compound clip', () => {
    const inner = newTimeline(name, fps); inner.compound = true;
    inner.tracks = deepClone(tl.tracks.filter(t => t.kind !== 'subtitle')).map(t => ({ ...t, locked: false, mute: false, solo: false }));
    const ids2 = new Set(clips.map(c => c.id));
    inner.clips = clips.map(c => ({ ...deepClone(c), start: c.start - a }));
    inner.transitions = (tl.transitions || []).filter(t => t.at > a && t.at < b && clips.some(c => c.track === t.track)).map(t => ({ ...t, at: t.at - a }));
    tl.transitions = (tl.transitions || []).filter(t => !inner.transitions.some(x => x.id === t.id));
    tl.clips = tl.clips.filter(c => !ids2.has(c.id));
    App.project.timelines.push(inner);
    const vTrack = App.videoTracks().find(t => clips.some(c => c.track === t.id)), aTrack = App.audioTracks().find(t => clips.some(c => c.track === t.id)), link = vTrack && aTrack ? uid('l_') : null, out = [];
    for (const t of [vTrack, aTrack].filter(Boolean)) { App.clearRange(t.id, a, b); const c = App.makeClip({ type: 'compound', tlId: inner.id, track: t.id, start: a, in: 0, dur: b - a, link, name }); tl.clips.push(c); out.push(c); }
    App.project.media.push({ id: uid('m_'), binId: App.sel.bin && !App.sel.bin.startsWith('sb_') ? App.sel.bin : 'bin_master', kind: 'compound', tlId: inner.id, name, duration: (b - a) / fps, width: App.project.width, height: App.project.height, hasVideo: !!vTrack, hasAudio: !!aTrack, path: '', added: Date.now() });
    App.sel.clips = new Set(out.map(c => c.id)); made = out;
  });
  App.emit('media'); toast(`${name} created`); return made;
};
App.decompose = (c) => {
  const tl = App.tl(), inner = App.project.timelines.find(t => t.id === c.tlId); if (!inner) return;
  App.commit('decompose', () => {
    const group = [...App.linkedIds([c.id])].map(App.clip).filter(x => x && x.type === 'compound' && x.tlId === c.tlId);
    tl.clips = tl.clips.filter(x => !group.includes(x));
    const off = c.start - (c.in || 0), lo = c.start, hi = c.start + c.dur, links = new Map();
    for (const n of inner.clips) {
      let s = n.start + off, e = s + n.dur; if (e <= lo || s >= hi) continue;
      const x = { ...deepClone(n), id: uid('c_') }; if (s < lo) { x.in = (x.in || 0) + (lo - s); s = lo; } if (e > hi) e = hi; x.start = s; x.dur = e - s;
      if (x.link) { if (!links.has(x.link)) links.set(x.link, uid('l_')); x.link = links.get(x.link); }
      if (!App.track(x.track)) x.track = App.addTrack(inner.tracks.find(t2 => t2.id === x.track).kind, true).id;
      App.clearRange(x.track, x.start, x.start + x.dur); tl.clips.push(x);
    }
    tl.transitions = [...(tl.transitions || []), ...(inner.transitions || []).filter(t => t.at + off > lo && t.at + off < hi && App.track(t.track)).map(t => ({ ...t, id: uid('tr_'), at: t.at + off }))];
  });
};

/* ---------- multicam: a pool item of synced angles; on the timeline each cut is a normal clip of one angle ---------- */
// angle k's source time = multicam time - angles[k].offset (seconds). Offsets come from in-points or audio sync.
App.syncByAudio = (peaksA, peaksB, maxLagSec = 60) => {
  // coarse search on a 10/s envelope, then refine at 100/s around the best lag; returns seconds to add to B's time to land on A
  const env = (p, k) => { const n = Math.floor(p.length / k), o = new Float32Array(n); for (let i = 0; i < n; i++) { let m = 0; for (let j = 0; j < k; j++) m = Math.max(m, p[i * k + j]); o[i] = m; } const mean = o.reduce((s, v) => s + v, 0) / (n || 1); for (let i = 0; i < n; i++) o[i] -= mean; return o; };
  const corr = (a, b, lag) => { let s = 0, n = 0; for (let i = Math.max(0, lag); i < a.length && i - lag < b.length; i++) { s += a[i] * b[i - lag]; n++; } return n > 50 ? s / n : -Infinity; };
  const a10 = env(peaksA, 10), b10 = env(peaksB, 10), L = Math.min(maxLagSec * 10, Math.max(a10.length, b10.length));
  let best = 0, bv = -Infinity; for (let lag = -L; lag <= L; lag++) { const v = corr(a10, b10, lag); if (v > bv) { bv = v; best = lag; } }
  const a1 = env(peaksA, 1), b1 = env(peaksB, 1); let fine = best * 10, fv = -Infinity;
  for (let lag = best * 10 - 12; lag <= best * 10 + 12; lag++) { const v = corr(a1, b1, lag); if (v > fv) { fv = v; fine = lag; } }
  return fine / 100;
};
// how well two sound envelopes line up at a lag (seconds to add to B's time to land on A); 1 = identical shape
App.syncScore = (pa, pb, lagSec) => {
  const env = p => { const n = Math.floor(p.length / 10), o = new Float32Array(n); for (let i = 0; i < n; i++) { let m = 0; for (let j = 0; j < 10; j++) m = Math.max(m, p[i * 10 + j]); o[i] = m; } const mean = o.reduce((s, v) => s + v, 0) / (n || 1); for (let i = 0; i < n; i++) o[i] -= mean; return o; };
  const a = env(pa), b = env(pb), lag = Math.round(lagSec * 10); let s = 0, sa = 0, sb = 0;
  for (let i = Math.max(0, lag); i < a.length && i - lag < b.length; i++) { s += a[i] * b[i - lag]; sa += a[i] * a[i]; sb += b[i - lag] * b[i - lag]; } return sa && sb ? s / Math.sqrt(sa * sb) : 0;
};
/* Auto sync audio: each selected video clip gets the selected audio recording whose waveform lines up best; placing the clip then uses that sound. */
App.autoSyncAudio = async ids => {
  const ms = ids.map(App.media).filter(Boolean), vids = ms.filter(m => m.kind === 'video' && m.hasAudio), auds = ms.filter(m => m.kind === 'audio');
  if (!vids.length || !auds.length) return toast('Select video clips (with camera sound) and the separate audio recordings to sync');
  const pk = m => (App.mediaRuntime[m.id] || {}).peaks; if ([...vids, ...auds].some(m => !pk(m))) return toast('Waiting for audio waveforms; try again in a moment');
  const res = vids.map(v => auds.map(a => { const off = App.syncByAudio(pk(v), pk(a)); return { v, a, off, sc: App.syncScore(pk(v), pk(a), off) }; }).sort((x, y) => y.sc - x.sc)[0]);
  App.commit('auto sync audio', () => { for (const r of res) r.v.syncAudio = { mediaId: r.a.id, offset: Math.round(r.off * 1000) / 1000 }; });
  App.emit('media'); toast(`Synced ${res.length} clip${res.length === 1 ? '' : 's'}: ${res.map(r => r.v.name + ' + ' + r.a.name).join(', ')}`); return res;
};
/* Source overwrite (Cut page): the source goes on the track above the shot under the playhead, lined up by matching timecode. */
App.tcFrames = (tc, fps) => { const p = String(tc || '').split(/[:;.]/).map(Number); return p.length === 4 && p.every(n => !isNaN(n)) ? Math.round(((p[0] * 60 + p[1]) * 60 + p[2]) * fps + p[3] * fps / Math.round(fps)) : null; };
App.sourceOverwrite = async (m, r) => {
  const tl = App.tl(), fps = App.fps(), f = App.playhead, vts = App.videoTracks();
  const tcOf = async x => { if (x.timecode === undefined) { try { x.timecode = (await host.probe(x.path)).timecode || ''; } catch (e) { x.timecode = ''; } } return App.tcFrames(x.timecode, fps); };
  const ts = await tcOf(m); if (ts === null) return toast('Source overwrite lines clips up by timecode, and this source has none');
  const under = tl.clips.filter(c => App.track(c.track).kind === 'video' && c.type === 'media' && f >= c.start && f < c.start + c.dur).sort((a, b) => vts.findIndex(t => t.id === a.track) - vts.findIndex(t => t.id === b.track))[0];
  if (!under) return toast('Park the playhead on a shot to line up with'); const tu = await tcOf(App.media(under.mediaId)); if (tu === null) return toast('The shot under the playhead has no timecode');
  const inF = Math.round(r[0] * fps), dur = Math.max(1, Math.round((r[1] - r[0]) * fps)), start = under.start - (under.in || 0) - tu + ts + inF;
  if (start < 0) return toast('That source starts before the timeline');
  let made = null;
  App.commit('source overwrite', () => { const idx = vts.findIndex(t => t.id === under.track); let target = null; for (let i = idx - 1; i >= 0; i--) if (!tl.clips.some(c => c.track === vts[i].id && c.start < start + dur && c.start + c.dur > start)) { target = vts[i].id; break; }
    made = App.makeClip({ mediaId: m.id, track: target || App.addTrack('video', true).id, start, in: inF, dur }); tl.clips.push(made); App.sel.clips = new Set([made.id]); });
  return made;
};
/* Boring detector (Cut page): marks shots longer than one limit and jump cuts shorter than another. */
App.boringDetector = async (long, short) => {
  if (long === undefined) { const b = await prompt2('Boring detector', 'Mark shots longer than (seconds)', '10'); if (b === null) return; const j = await prompt2('Boring detector', 'Mark jump cuts shorter than (seconds)', '0.5'); if (j === null) return; long = Number(b); short = Number(j); }
  const fps = App.fps(), tl = App.tl(); let nb = 0, nj = 0;
  App.commit('boring detector', () => { tl.markers = tl.markers.filter(m => !m.auto);
    for (const c of tl.clips.filter(c => App.track(c.track).kind === 'video' && c.type !== 'adjust')) { if (c.dur > long * fps) { tl.markers.push({ id: uid('mk_'), f: c.start, dur: c.dur, color: 'Red', name: 'Boring', auto: true }); nb++; } else if (c.dur < short * fps) { tl.markers.push({ id: uid('mk_'), f: c.start, dur: c.dur, color: 'Yellow', name: 'Jump cut', auto: true }); nj++; } } });
  toast(`${nb} boring shot${nb === 1 ? '' : 's'}, ${nj} jump cut${nj === 1 ? '' : 's'} marked`); return { boring: nb, jump: nj };
};
App.createMulticam = async (ids, method = 'in') => {
  const ms = ids.map(App.media).filter(m => m && (m.kind === 'video' || m.kind === 'audio')); if (ms.length < 2) return toast('Select two or more clips for a multicam clip');
  let offs = ms.map(() => 0);
  if (method === 'audio') {
    const peaks = ms.map(m => (App.mediaRuntime[m.id] || {}).peaks); if (peaks.some(p => !p)) return toast('Waiting for audio waveforms; try again in a moment');
    offs = peaks.map((p, k) => k === 0 ? 0 : App.syncByAudio(peaks[0], p));
  }
  const min = Math.min(...offs); offs = offs.map(o => o - min); // angle start times on the multicam clock
  const dur = Math.max(...ms.map((m, k) => offs[k] + m.duration));
  const v = ms.find(m => m.hasVideo) || ms[0];
  const mc = { id: uid('m_'), binId: App.sel.bin && !App.sel.bin.startsWith('sb_') ? App.sel.bin : 'bin_master', kind: 'multicam', name: `Multicam ${App.project.media.filter(x => x.kind === 'multicam').length + 1}`,
    angles: ms.map((m, k) => ({ mediaId: m.id, offset: offs[k], name: `Angle ${k + 1}` })), duration: dur, width: v.width, height: v.height, fps: v.fps, hasVideo: ms.some(m => m.hasVideo), hasAudio: ms.some(m => m.hasAudio), thumb: v.thumb, path: '', added: Date.now() };
  App.project.media.push(mc); App.markDirty(); App.emit('media');
  toast(`Multicam clip with ${ms.length} angles${method === 'audio' ? ' synced by audio' : ''}`); return mc;
};
App.mcSourceIn = (mc, k, mcFrame, fps) => Math.round(mcFrame - mc.angles[k].offset * fps); // angle k's source frame at a multicam frame
/* Place a multicam pool item: angle 1 for picture and sound; the clips remember the multicam so angles can be switched. */
App.placeMulticam = (mc, opts = {}) => {
  const fps = App.fps(), f = opts.mode === 'append' ? App.tlEnd() : (opts.frame ?? App.playhead), vt = (App.videoTracks().slice(-1)[0] || {}).id, at = App.audioTrackFor(vt);
  const k = mc.angles.findIndex(a => (App.media(a.mediaId) || {}).hasVideo); const ang = Math.max(0, k), am = App.media(mc.angles[ang].mediaId);
  const startMc = Math.round(mc.angles[ang].offset * fps), dur = Math.round(am.duration * fps), link = uid('l_'), made = [];
  if (opts.mode === 'insert') App.rippleGap(f, dur, App.tl().tracks.map(t => t.id));
  for (const [track, kind] of [[vt, 'video'], [at, 'audio']]) {
    if (!track || App.trackLocked(track) || (kind === 'video' ? !am.hasVideo : !am.hasAudio)) continue;
    App.clearRange(track, f, f + dur);
    const c = App.makeClip({ mediaId: am.id, track, start: f, in: App.mcSourceIn(mc, ang, startMc, fps), dur, link, mc: { id: mc.id, angle: ang } }); App.tl().clips.push(c); made.push(c);
  }
  App.sel.clips = new Set(made.map(c => c.id)); App.setPlayhead(f + dur); return made;
};
/* The clips a cut at frame f reaches: multicam clips under f, on the picture tracks, the sound tracks or both, and not locked. */
App.mcTargets = (f, which = 'video') => App.tl().clips.filter(c => c.mc && f >= c.start && f < c.start + c.dur && (which === 'both' || App.track(c.track).kind === which) && !App.trackLocked(c.track));
/* Cut to another angle at frame f (picture, sound or both), as clicking an angle in the multicam viewer does. */
App.mcSwitch = (angle, f = App.playhead, which = 'video') => {
  const fps = App.fps(), tl = App.tl();
  const targets = App.mcTargets(f, which);
  if (!targets.length) return toast('No multicam clip under the playhead');
  App.commit('switch angle', () => {
    for (const c0 of targets) {
      const mc = App.media(c0.mc.id); if (!mc || !mc.angles[angle]) continue;
      if (c0.mc.angle === angle) continue;
      const am = App.media(mc.angles[angle].mediaId); if (!am || (App.track(c0.track).kind === 'video' ? !am.hasVideo : !am.hasAudio)) continue;
      let c = c0;
      if (f > c0.start) { const save = App.linked; App.linked = false; App.splitAt(f, new Set([c0.id])); App.linked = save; c = tl.clips.find(x => x.track === c0.track && x.start === f); }
      if (!c) continue;
      const mcFrame = c.in + Math.round(mc.angles[c.mc.angle].offset * fps); // where this clip sits on the multicam clock
      const nin = App.mcSourceIn(mc, angle, mcFrame, fps);
      if (nin < 0 || nin + c.dur > App.mediaFrames(am, fps)) { toast(`Angle ${angle + 1} has no footage there`); continue; }
      c.mediaId = am.id; c.in = nin; c.mc = { id: mc.id, angle }; c.link = null;
    }
  });
};

/* ---------- retime speed points: sections of the source, each at its own speed ---------- */
App.retimeGroup = c => [...App.linkedIds([c.id])].map(App.clip).filter(x => x && x.type === 'media' && x.start === c.start && x.dur === c.dur);
App.retimeApply = (c, fn) => App.commit('retime', () => {
  const tl = App.tl(), pairs = App.transitionPairs(), group = App.retimeGroup(c), end = c.start + c.dur;
  for (const g of group) if (!g.retime || !g.retime.length) { g.retimeSrc = Math.round(g.dur * (g.speed || 100) / 100); g.retime = [{ src: 0, speed: g.speed || 100 }]; g.speed = 100; g.reverse = false; g.freeze = false; }
  for (const g of group) fn(g);
  const nd = App.retimeDur(c), delta = nd - c.dur;
  for (const g of group) g.dur = nd;
  if (delta) for (const o of tl.clips) if (!group.includes(o) && group.some(g => g.track === o.track) && o.start >= end) o.start += delta; // ripple the clip's tracks
  App.relinkTransitions(pairs);
});
App.addSpeedPoint = (c, local = App.playhead - c.start) => App.retimeApply(c, g => {
  const src = Math.round(App.retimeSrcAt(g, clamp(local, 1, g.dur - 1))); if (g.retime.some(p => Math.abs(p.src - src) < 1)) return;
  const seg = App.retimeSegments(g).find(s => src >= s.a && src < s.a + s.L) || { sp: 1 };
  g.retime.push({ src, speed: Math.round(seg.sp * 100) }); g.retime.sort((a, b) => a.src - b.src);
});
App.setSectionSpeed = (c, k, speed) => App.retimeApply(c, g => { if (g.retime[k]) g.retime[k].speed = clamp(speed, 1, 10000); });
App.removeSpeedPoint = (c, k) => App.retimeApply(c, g => { if (k > 0 && g.retime[k]) g.retime.splice(k, 1); });
App.clearRetime = c => App.commit('reset retime', () => {
  const tl = App.tl(), pairs = App.transitionPairs(), group = App.retimeGroup(c), end = c.start + c.dur, nd = Math.max(1, Math.round(c.retimeSrc || c.dur)), delta = nd - c.dur;
  for (const g of group) { delete g.retime; delete g.retimeSrc; g.speed = 100; g.dur = nd; }
  if (delta) for (const o of tl.clips) if (!group.includes(o) && group.some(g => g.track === o.track) && o.start >= end) o.start += delta;
  App.relinkTransitions(pairs);
});

/* ---------- subtitles: a subtitle track holds text clips; SRT in and out ---------- */
App.ensureSubTrack = () => { const tl = App.tl(); let t = tl.tracks.find(x => x.kind === 'subtitle'); if (!t) { t = { id: 'ST1', kind: 'subtitle', name: 'Subtitle 1', enabled: true, locked: false }; tl.tracks.unshift(t); } return t; };
App.addSubtitle = (f = App.playhead, text = 'Subtitle text') => App.commit('add subtitle', () => {
  const t = App.ensureSubTrack(), dur = App.fps() * 2; App.clearRange(t.id, f, f + dur);
  const c = App.makeClip({ type: 'sub', track: t.id, start: f, dur, text }); App.tl().clips.push(c); App.sel.clips = new Set([c.id]);
});
App.parseSRT = (txt, fps) => {
  const out = [], toF = s => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? Math.round(((+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000) * fps) : null; };
  for (const block of txt.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter(l => l.trim() !== ''); const ti = lines.findIndex(l => l.includes('-->')); if (ti < 0) continue;
    const [a, b] = lines[ti].split('-->').map(toF); const text = lines.slice(ti + 1).join('\n').replace(/<[^>]+>/g, '');
    if (a !== null && b !== null && b > a && text) out.push({ s: a, e: b, text });
  }
  return out;
};
App.toSRT = (subs, fps, offset = 0) => {
  const t = f => { let ms = Math.max(0, Math.round((f - offset) / fps * 1000)); const h = Math.floor(ms / 3600000); ms -= h * 3600000; const m = Math.floor(ms / 60000); ms -= m * 60000; const s = Math.floor(ms / 1000); ms -= s * 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`; };
  return subs.map((c, i) => `${i + 1}\n${t(c.start)} --> ${t(c.start + c.dur)}\n${c.text}\n`).join('\n');
};
App.timelineSubs = (tl = App.tl()) => { const ids = new Set(tl.tracks.filter(t => t.kind === 'subtitle' && t.enabled !== false).map(t => t.id)); return tl.clips.filter(c => c.type === 'sub' && ids.has(c.track) && c.enabled !== false).sort((a, b) => a.start - b.start); };
App.importSRT = async (path) => {
  if (!path) [path] = await host.openDialog({ title: 'Import subtitles', properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
  if (!path) return 0;
  const subs = App.parseSRT(await host.readText(path), App.fps()); if (!subs.length) { toast('No subtitles found in that file'); return 0; }
  App.commit('import subtitles', () => { const t = App.ensureSubTrack(); for (const s of subs) { App.clearRange(t.id, s.s, s.e); App.tl().clips.push(App.makeClip({ type: 'sub', track: t.id, start: s.s, dur: s.e - s.s, text: s.text })); } });
  toast(`Imported ${subs.length} subtitles`); return subs.length;
};
App.exportSRT = async (path) => {
  if (!path) path = await host.saveDialog({ title: 'Export subtitles', defaultPath: `${App.tl().name}.srt`, filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
  if (!path) return; await host.writeText(path, App.toSRT(App.timelineSubs(), App.fps())); toast('Subtitles exported');
};
App.SUB_STYLE = { size: 0.045, color: '#ffffff', box: 'rgba(0,0,0,0.6)', y: 0.9 };
/* A caption's lines on a w x h frame: its own line breaks, and a line too wide wrapped at spaces (a word too wide on its own at any
   character) to fit inside a 5% margin each side, box included. Measured in Arial, the font renders burn in, so the viewer breaks lines
   where the render does. */
App.subLines = (text, w, h) => {
  const size = Math.round(h * App.SUB_STYLE.size), max = w * 0.9 - 2 * Math.round(size / 3), x = App._subM || (App._subM = document.createElement('canvas').getContext('2d')), out = [];
  x.font = `${size}px Arial`; const fits = s => x.measureText(s).width <= max;
  for (const ln of String(text || '').split(/\r?\n/)) {
    let cur = '';
    for (const wd of ln.split(' ')) {
      if (fits(cur ? `${cur} ${wd}` : wd)) { cur = cur ? `${cur} ${wd}` : wd; continue; }
      if (cur) out.push(cur); cur = wd;
      for (let ch = [...cur]; ch.length > 1 && !fits(cur); ch = [...cur]) { let k = ch.length - 1; while (k > 1 && !fits(ch.slice(0, k).join(''))) k--; out.push(ch.slice(0, k).join('')); cur = ch.slice(k).join(''); }
    }
    out.push(cur);
  }
  return out;
};
/* Draw the active subtitle into a full-frame canvas (preview, and PNG frames are not needed for export: drawtext burns them). */
App.subtitleCanvas = (f, w, h) => {
  const subs = App.timelineSubs().filter(c => f >= c.start && f < c.start + c.dur); if (!subs.length) return null;
  const cv = App._subCv || (App._subCv = document.createElement('canvas')); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const x = cv.getContext('2d'); x.clearRect(0, 0, w, h);
  const size = Math.round(h * App.SUB_STYLE.size); x.font = `600 ${size}px "Roboto Condensed", Arial`; x.textAlign = 'center'; x.textBaseline = 'middle';
  const lines = subs.flatMap(c => App.subLines(c.text, w, h)), lh = size * 1.3; let y = h * App.SUB_STYLE.y - (lines.length - 1) * lh;
  for (const ln of lines) { const tw = x.measureText(ln).width; x.fillStyle = App.SUB_STYLE.box; x.fillRect(w / 2 - tw / 2 - size * 0.4, y - lh / 2, tw + size * 0.8, lh); x.fillStyle = App.SUB_STYLE.color; x.fillText(ln, w / 2, y); y += lh; }
  return cv;
};

/* ================= timeline component ================= */
const filmCache = new Map();
function filmImg(path) { let i = filmCache.get(path); if (!i) { i = new Image(); i.onload = () => App.emit('timeline-visual'); i.src = fileUrl(path); filmCache.set(path, i); } return i.complete && i.naturalWidth ? i : null; }

App.Timeline = (opts = {}) => {
  const kinds = opts.kinds || ['subtitle', 'video', 'audio'];
  const RULER = opts.ruler === false ? 0 : 26;
  const TH = kind => (opts.trackH && (opts.trackH[kind] || (kind === 'subtitle' ? 12 : 0))) || App.viewTH(kind); // fixed heights for compact views, else the user's view option
  const st = { ppf: opts.ppf || 4, scrollF: 0, scrollY: 0, drag: null, hover: null, ghost: null, snapLine: null, marquee: null, fitted: false };
  const heads = el('div', { class: 'tl-heads' }), corner = el('div', { class: 'tl-corner', style: { height: RULER + 'px' } });
  const canvas = el('canvas'), wrap = el('div', { class: 'tl-canvas-wrap', tabindex: 0 }, canvas);
  const root = el('div', { class: 'tl', style: opts.headers === false ? { '--hdr': '0px' } : null }, heads, wrap);
  if (opts.headers !== false) heads.append(corner); else heads.style.borderRight = '0'; // keep the 0px column occupied so the canvas lands in column 2
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;

  const rows = () => { const out = []; let y = RULER; for (const t of App.tl().tracks.filter(t => kinds.includes(t.kind))) { const h = TH(t.kind); out.push({ t, y: y - st.scrollY, h }); y += h; } return out; };
  const contentH = () => rows().reduce((s, r) => s + r.h, RULER);
  const x2f = x => st.scrollF + x / st.ppf, f2x = f => (f - st.scrollF) * st.ppf;
  const fps = () => App.fps();
  const fit = () => { const end = Math.max(App.tlEnd(), fps() * 20); st.ppf = Math.max(0.02, (W - 30) / (end * 1.05)); st.scrollF = 0; };
  root.fit = () => { fit(); draw(); };
  root.geom = () => ({ ppf: st.ppf, scrollF: st.scrollF, ruler: RULER, rows: rows().map(r => ({ id: r.t.id, kind: r.t.kind, y: r.y, h: r.h })) }); // read-only: where frames and tracks are drawn (the QA harness aims its clicks with it)
  root.zoom = (k, aroundX = W / 2) => { const f = x2f(aroundX); st.ppf = clamp(st.ppf * k, 0.01, 60); st.scrollF = Math.max(0, f - aroundX / st.ppf); draw(); };

  /* ---------- headers ---------- */
  function renderHeads() {
    if (opts.headers === false) return;
    corner.textContent = fmtTC(App.playhead, fps());
    const keep = [corner];
    for (const r of rows()) {
      const t = r.t, tb = (cls, label, on, title, fn) => el('button', { class: `tb ${cls}${on ? ' on' : ''}`, title, onclick: e => { e.stopPropagation(); fn(); } }, typeof label === 'string' ? label : label);
      const btns = t.kind !== 'audio'
        ? [tb('', icon('lock'), t.locked, 'Lock track', () => { t.locked = !t.locked; App.markDirty(); App.emit('timeline'); }), tb('', icon('eye'), t.enabled !== false, 'Enable track', () => { t.enabled = t.enabled === false; App.markDirty(); App.emit('timeline'); })]
        : [tb('', icon('lock'), t.locked, 'Lock track', () => { t.locked = !t.locked; App.markDirty(); App.emit('timeline'); }), tb('s', 'S', t.solo, 'Solo', () => { t.solo = !t.solo; App.markDirty(); App.emit('timeline'); }), tb('m', 'M', t.mute, 'Mute', () => { t.mute = !t.mute; App.markDirty(); App.emit('timeline'); })];
      const h = el('div', { class: `th ${t.kind}`, style: { top: r.y + 'px', height: r.h + 'px' }, oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
          { label: 'Add video track', on: () => App.commit('add track', () => App.addTrack('video', true)) }, { label: 'Add audio track', on: () => App.commit('add track', () => App.addTrack('audio', true)) },
          { label: 'Rename track', on: async () => { const n = await prompt2('Rename track', 'Track name', t.name); if (n) { t.name = n; App.markDirty(); App.emit('timeline'); } } },
          '-', { label: 'Delete track', danger: true, on: () => App.deleteTrack(t.id) }]); } },
        el('span', { class: 'tid' + (t.kind === 'video' && t.enabled === false ? ' off' : '') }, t.id),
        el('div', { class: 'tname' }, el('span', { title: t.name }, t.name), ...btns));
      keep.push(h);
    }
    heads.replaceChildren(...keep);
  }

  /* ---------- drawing ---------- */
  function resize() {
    const r = wrap.getBoundingClientRect(); dpr = devicePixelRatio || 1; W = Math.max(10, r.width); H = Math.max(10, r.height);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (!st.fitted && W > 50) { st.fitted = true; if (opts.mode === 'overview' || App.tl().clips.length) fit(); }
    draw();
  }
  function tickStep() {
    const f = fps(), cands = [1, 2, 5, 10, f / 2, f, 2 * f, 5 * f, 10 * f, 15 * f, 30 * f, 60 * f, 120 * f, 300 * f, 600 * f, 1800 * f, 3600 * f];
    return cands.find(c => c * st.ppf >= 90) || cands[cands.length - 1];
  }
  let rafPending = false;
  function draw() {
    if (rafPending) return; rafPending = true;
    requestAnimationFrame(() => { rafPending = false; paint(); });
  }
  function paint() {
    if (!root.isConnected || !App.project) return;
    if (opts.mode === 'overview') fit();
    if (opts.mode === 'detail' && App.playhead) { const px = f2x(App.playhead); if (px < W * 0.2 || px > W * 0.8) st.scrollF = Math.max(0, App.playhead - (W * 0.5) / st.ppf); }
    const tl = App.tl(); const A = Theme.css(1); const acc = a => Theme.css(a);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0d1014'; ctx.fillRect(0, 0, W, H);
    const rs = rows();
    rs.forEach((r, i) => { ctx.fillStyle = i % 2 ? '#10141a' : '#0e1217'; ctx.fillRect(0, r.y, W, r.h); ctx.fillStyle = 'rgba(255,255,255,0.04)'; ctx.fillRect(0, r.y + r.h - 1, W, 1); });
    const firstAudio = rs.find(r => r.t.kind === 'audio'); if (firstAudio && rs[0].t.kind === 'video') { ctx.fillStyle = '#252c34'; ctx.fillRect(0, firstAudio.y - 1, W, 2); }
    // in/out shading
    if (tl.inF != null || tl.outF != null) { const a = f2x(tl.inF ?? 0), b = f2x(tl.outF ?? App.tlEnd()); ctx.fillStyle = 'rgba(255,255,255,0.035)'; ctx.fillRect(a, RULER, b - a, H); }
    // clips
    const plan = App.renderPlan(tl, 'video');
    for (const r of rs) for (const c of tl.clips.filter(c => c.track === r.t.id)) drawClip(c, r, plan);
    // transitions
    for (const tr of (tl.transitions || [])) { const r = rs.find(x => x.t.id === tr.track); if (!r) continue; const x = f2x(tr.at), w = Math.max(8, tr.dur * st.ppf); ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(x - w / 2, r.y + 4, w, r.h - 8); ctx.strokeStyle = acc(0.9); ctx.lineWidth = 1; ctx.strokeRect(x - w / 2 + 0.5, r.y + 4.5, w - 1, r.h - 9); ctx.beginPath(); ctx.moveTo(x - w / 2, r.y + 4); ctx.lineTo(x + w / 2, r.y + r.h - 4); ctx.moveTo(x - w / 2, r.y + r.h - 4); ctx.lineTo(x + w / 2, r.y + 4); ctx.stroke();
      if ((tr.type || 'dissolve') !== 'dissolve' && w > 24) { ctx.fillStyle = '#fff'; ctx.font = '700 9px "Schibsted Grotesk", "Segoe UI"'; ctx.textBaseline = 'top'; { const nm = App.transitionName(tr); ctx.fillText(ctx.measureText(nm).width < w - 6 ? nm : nm.split(' ')[0], x - w / 2 + 3, r.y + 6); } } }
    // drop ghost
    if (st.ghost) { const r = rs.find(x => x.t.id === st.ghost.track); if (r) { ctx.fillStyle = acc(0.25); ctx.strokeStyle = A; ctx.fillRect(f2x(st.ghost.f), r.y + 2, st.ghost.dur * st.ppf, r.h - 4); ctx.strokeRect(f2x(st.ghost.f) + 0.5, r.y + 2.5, st.ghost.dur * st.ppf - 1, r.h - 5); } }
    // ruler
    if (RULER) {
      ctx.fillStyle = '#12161b'; ctx.fillRect(0, 0, W, RULER); ctx.fillStyle = '#252c34'; ctx.fillRect(0, RULER - 1, W, 1);
      if (tl.inF != null || tl.outF != null) { const a = f2x(tl.inF ?? 0), b = f2x(tl.outF ?? App.tlEnd()); ctx.fillStyle = acc(0.25); ctx.fillRect(a, RULER - 7, b - a, 6); }
      const step = tickStep(), sub = step / 5; ctx.font = '10px "Spline Sans Mono", Consolas, Consolas, monospace'; ctx.textBaseline = 'top';
      for (let f = Math.floor(st.scrollF / sub) * sub; f2x(f) < W; f += sub) {
        const x = Math.round(f2x(f)) + 0.5; const major = Math.abs(f / step - Math.round(f / step)) < 1e-6;
        ctx.fillStyle = major ? '#6c7884' : '#353e48'; ctx.fillRect(x, major ? RULER - 12 : RULER - 6, 1, major ? 11 : 5);
        if (major && opts.mode !== 'overview') { ctx.fillStyle = '#a3afba'; ctx.fillText(fmtTC(f, fps()), x + 3, 3); }
      }
      for (const m of tl.markers) {
        const x = f2x(m.f), col = App.markerColor(m); ctx.fillStyle = col;
        if (m.dur > 1) { ctx.globalAlpha = 0.45; ctx.fillRect(x, RULER - 5, m.dur * st.ppf, 3); ctx.globalAlpha = 1; }
        ctx.beginPath(); ctx.moveTo(x, RULER - 2); ctx.lineTo(x - 5, RULER - 9); ctx.lineTo(x, RULER - 16); ctx.lineTo(x + 5, RULER - 9); ctx.fill();
        if (m.name && opts.mode !== 'overview' && st.ppf > 0.8) { ctx.font = '600 10px "Schibsted Grotesk", "Segoe UI"'; ctx.fillText(m.name, x + 7, RULER - 22 < 0 ? 2 : RULER - 22); }
      }
    }
    // snap line, blade line, marquee
    if (st.snapLine != null) { ctx.fillStyle = '#ffffff'; ctx.fillRect(Math.round(f2x(st.snapLine)), RULER, 1, H); }
    if (App.tool === 'blade' && st.hover && st.hover.frame != null && st.hover.y > RULER) { ctx.fillStyle = '#ff5a4a'; ctx.fillRect(Math.round(f2x(st.hover.frame)), RULER, 1, H); }
    if (st.marquee) { const m = st.marquee; ctx.strokeStyle = A; ctx.fillStyle = acc(0.12); ctx.fillRect(m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0); ctx.strokeRect(m.x0 + 0.5, m.y0 + 0.5, m.x1 - m.x0, m.y1 - m.y0); }
    // playhead
    const px = Math.round(f2x(App.playhead)) + 0.5;
    ctx.fillStyle = A; ctx.fillRect(px - 0.5, 0, 1.5, H);
    if (RULER) { ctx.beginPath(); ctx.moveTo(px - 6, 0); ctx.lineTo(px + 6, 0); ctx.lineTo(px + 6, 8); ctx.lineTo(px, 14); ctx.lineTo(px - 6, 8); ctx.closePath(); ctx.fill(); }
    if (opts.headers !== false) corner.textContent = fmtTC(App.playhead, fps());
  }
  function drawClip(c, r, plan) {
    const x = f2x(c.start), w = c.dur * st.ppf; if (x > W || x + w < 0) return;
    const y = r.y + 2, h = r.h - 4, sel = App.sel.clips.has(c.id), m = c.type === 'media' ? App.media(c.mediaId) : null;
    const off = App.isOffline(m);
    const base = off ? '#6a1c1c' : c.label && App.CLIP_COLORS[c.label] ? App.CLIP_COLORS[c.label] : c.type === 'compound' ? (r.t.kind === 'audio' ? '#2c5e57' : '#3b4f86') : c.type === 'adjust' ? '#5c4a86' : c.type === 'gen' ? '#4b5560' : c.type === 'sub' ? '#6b5a1e' : c.type === 'graphics' ? '#5e3f80' : c.type === 'solid' ? '#4b5560' : r.t.kind === 'audio' ? '#1f5e3f' : '#29507a';
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = base; ctx.fillRect(x, y, w, h);
    if (off && h > 20) { ctx.fillStyle = '#ff8a80'; ctx.font = '700 11px "Schibsted Grotesk", "Segoe UI"'; ctx.fillText('Media offline', Math.max(x, 0) + 6, y + h - 14); }
    if (r.t.kind === 'video' && m && m.filmstrip && h > 26 && opts.mode !== 'overview' && App.view.film && !off) {
      const img = filmImg(m.filmstrip); if (img) {
        const tiles = 12, tw = img.naturalWidth / tiles, th = img.naturalHeight, dh = h - 16, dw = dh * tw / th, tileDur = m.duration * fps() / tiles;
        for (let xx = Math.max(x, 0) - ((Math.max(x, 0) - x) % dw); xx < Math.min(x + w, W); xx += dw) {
          const srcF = c.in + (xx - x) / st.ppf, ti = clamp(Math.floor(srcF / tileDur), 0, tiles - 1);
          ctx.drawImage(img, ti * tw, 0, tw, th, xx, y + 14, dw, dh);
        }
        ctx.fillStyle = 'rgba(10,14,20,0.25)'; ctx.fillRect(x, y + 14, w, h - 14);
      }
    }
    if (r.t.kind === 'video' && m && m.kind === 'image' && m.thumb && h > 26 && opts.mode !== 'overview') { const img = filmImg(m.thumb); if (img) { const dh = h - 16, dw = dh * img.naturalWidth / img.naturalHeight; for (let xx = x; xx < x + w; xx += dw) ctx.drawImage(img, xx, y + 14, dw, dh); } }
    if (r.t.kind === 'audio' && m && App.view.wave && !off) {
      const pk = (App.mediaRuntime[m.id] || {}).peaks;
      if (pk) {
        const mid = y + h / 2 + 5, amp = (h - 16) / 2, gain = dbToGain(App.clipAudio(c).gain);
        ctx.fillStyle = 'rgba(160,240,190,0.75)';
        const x0 = Math.max(x, 0), x1 = Math.min(x + w, W);
        for (let xx = x0; xx < x1; xx += 1) {
          const sf = c.in + (xx - x) / st.ppf, sf2 = sf + 1 / st.ppf; const a = Math.floor(sf / fps() * 100), b = Math.max(a + 1, Math.floor(sf2 / fps() * 100));
          let mx = 0; for (let k = a; k < b && k < pk.length; k++) if (pk[k] > mx) mx = pk[k];
          const v = Math.min(1, mx / 255 * gain) * amp; ctx.fillRect(xx, mid - v, 1, v * 2 || 1);
        }
      }
    }
    if (c.type === 'graphics') { ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.font = '700 20px "Schibsted Grotesk", "Segoe UI"'; ctx.fillText('T', x + 6, y + h - 8); }
    if (c.type === 'compound' && h > 24) { // stacked-frames mark, plus a dark band past the end of its timeline
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(x + 6.5, y + 19.5, 14, 9); ctx.strokeRect(x + 9.5, y + 16.5, 14, 9);
      const end = App.srcFrames(c) - (c.in || 0); if (end < c.dur) { ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(x + end * st.ppf, y + 13, (c.dur - end) * st.ppf, h - 13); }
    }
    if (c.type === 'solid') { ctx.fillStyle = c.color || '#000'; ctx.fillRect(x + 4, y + 16, Math.min(24, w - 8), h - 20); }
    // retime: section boundaries and speeds along the bottom of the clip; constant speed shows as a badge
    const segs = c.type === 'media' ? App.retimeSegments(c) : null;
    if (segs && h > 24 && opts.mode !== 'overview') {
      ctx.font = '700 9px "Spline Sans Mono", Consolas'; ctx.textBaseline = 'bottom';
      for (const s of segs) { const sx = x + s.t0 * st.ppf, sw = s.tl * st.ppf; ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(sx, y + h - 11, sw, 11); ctx.fillStyle = Theme.css(1); ctx.fillRect(sx, y + h - 11, 1.5, 11); if (sw > 30) { ctx.fillStyle = '#fff'; ctx.fillText(`${Math.round(s.sp * 100)}%`, sx + 4, y + h - 1); } }
    } else if (c.type === 'media' && ((c.speed || 100) !== 100 || c.reverse || c.freeze) && h > 24 && w > 40) {
      ctx.font = '700 9px "Spline Sans Mono", Consolas'; ctx.textBaseline = 'bottom'; const t = c.freeze ? 'Freeze' : `${c.reverse ? '-' : ''}${c.speed || 100}%`; const tw = ctx.measureText(t).width + 8;
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(x + w - tw - 2, y + h - 12, tw, 11); ctx.fillStyle = Theme.css(1); ctx.fillText(t, x + w - tw + 2, y + h - 2);
    }
    if (r.t.kind === 'audio' && c.type === 'media' && h > 22 && opts.mode !== 'overview') {
      const ks = c.akeys && c.akeys.gain, yy = lf => volY(c, r, lf); ctx.strokeStyle = 'rgba(255,230,120,0.85)'; ctx.lineWidth = 1.2; ctx.beginPath();
      if (ks && ks.length) { ctx.moveTo(x, yy(0)); for (const k of ks) ctx.lineTo(f2x(c.start + k[0]), yy(k[0])); ctx.lineTo(x + w, yy(c.dur)); ctx.stroke(); ctx.fillStyle = 'rgba(255,230,120,1)'; for (const k of ks) { const kx = f2x(c.start + k[0]), ky = yy(k[0]); ctx.beginPath(); ctx.moveTo(kx, ky - 4); ctx.lineTo(kx + 4, ky); ctx.lineTo(kx, ky + 4); ctx.lineTo(kx - 4, ky); ctx.fill(); } }
      else { const gy = yy(0); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke(); }
    }
    // fades
    const v = r.t.kind === 'video' ? App.clipVideo(c) : App.clipAudio(c);
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    if (v.fadeIn > 0) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + v.fadeIn * st.ppf, y); ctx.lineTo(x, y + h); ctx.fill(); }
    if (v.fadeOut > 0) { ctx.beginPath(); ctx.moveTo(x + w, y); ctx.lineTo(x + w - v.fadeOut * st.ppf, y); ctx.lineTo(x + w, y + h); ctx.fill(); }
    // label bar
    ctx.fillStyle = c.label && App.CLIP_COLORS[c.label] ? App.CLIP_COLORS[c.label] : 'rgba(0,0,0,0.35)'; ctx.fillRect(x, y, w, 13); // clip color shows on the name bar
    ctx.fillStyle = c.enabled === false ? '#6c7884' : '#e6edf2'; ctx.font = '600 11px "Schibsted Grotesk", "Segoe UI", Arial'; ctx.textBaseline = 'top';
    ctx.fillText((c.link ? '' : '') + App.clipName(c) + (c.grade && !Grade.isNeutral(c.grade) ? '  ◆' : '') + (FX.active(c).length ? '  FX' : ''), Math.max(x, 0) + 4, y + 1);
    if (c.enabled === false) { ctx.fillStyle = 'rgba(8,10,12,0.55)'; ctx.fillRect(x, y, w, h); }
    ctx.restore();
    // outline + fade handles
    ctx.lineWidth = sel ? 2 : 1; ctx.strokeStyle = sel ? Theme.css(1) : 'rgba(0,0,0,0.6)'; ctx.strokeRect(x + (sel ? 1 : 0.5), y + (sel ? 1 : 0.5), w - (sel ? 2 : 1), h - (sel ? 2 : 1));
    if (sel && w > 24 && opts.mode !== 'overview') { ctx.fillStyle = '#e6edf2'; const fi = x + v.fadeIn * st.ppf, fo = x + w - v.fadeOut * st.ppf; ctx.fillRect(fi - 3, y, 6, 6); ctx.fillRect(fo - 3, y, 6, 6); }
  }

  /* ---------- hit testing ---------- */
  // y of a clip's volume line: 0 dB a little below the top, -40 dB near the bottom
  const volY = (c, r, lf) => { const top = r.y + 16, span = Math.max(4, r.h - 22); return top + span * clamp((12 - App.clipGainAt(c, lf)) / 52, 0, 1); };
  function hit(mx, my) {
    const f = x2f(mx); if (my < RULER) return { type: 'ruler', frame: f };
    const r = rows().find(r => my >= r.y && my < r.y + r.h); if (!r) return { type: 'empty', frame: f };
    const tl = App.tl();
    // a dissolve is grabbed in the upper part of the track; below that the clip edges under it stay trimmable
    if (my < r.y + r.h * 0.55) for (const tr of (tl.transitions || [])) { if (tr.track !== r.t.id) continue; const x = f2x(tr.at), w = Math.max(8, tr.dur * st.ppf); if (mx >= x - w / 2 && mx <= x + w / 2) return { type: 'trans', trans: tr, track: r.t, frame: f, row: r }; }
    const c = tl.clips.find(c => c.track === r.t.id && f >= c.start && f < c.start + c.dur) || tl.clips.find(c => c.track === r.t.id && Math.abs(f2x(c.start) - mx) < 5 || c.track === r.t.id && Math.abs(f2x(c.start + c.dur) - mx) < 5);
    if (!c) return { type: 'empty', track: r.t, frame: f, row: r };
    const x = f2x(c.start), w = c.dur * st.ppf, v = r.t.kind === 'video' ? App.clipVideo(c) : App.clipAudio(c);
    if (App.sel.clips.has(c.id) && my < r.y + 10 && w > 24) {
      if (Math.abs(mx - (x + v.fadeIn * st.ppf)) < 6) return { type: 'fade-in', clip: c, track: r.t, frame: f, row: r };
      if (Math.abs(mx - (x + w - v.fadeOut * st.ppf)) < 6) return { type: 'fade-out', clip: c, track: r.t, frame: f, row: r };
    }
    const edge = Math.min(6, w / 4);
    if (App.tool !== 'blade') { if (mx - x < edge) return { type: 'edge-l', clip: c, track: r.t, frame: f, row: r }; if (x + w - mx < edge) return { type: 'edge-r', clip: c, track: r.t, frame: f, row: r }; }
    if (r.t.kind === 'audio' && c.type === 'media' && r.h > 22 && opts.mode !== 'overview' && Math.abs(my - volY(c, r, f - c.start)) <= 3) return { type: 'vol', clip: c, track: r.t, frame: f, row: r };
    return { type: 'clip', clip: c, track: r.t, frame: f, row: r };
  }
  function snapPoints(exclude) {
    const tl = App.tl(); const pts = [App.playhead]; for (const c of tl.clips) if (!exclude.has(c.id)) pts.push(c.start, c.start + c.dur);
    for (const m of tl.markers) pts.push(m.f); if (tl.inF != null) pts.push(tl.inF); if (tl.outF != null) pts.push(tl.outF); return pts;
  }
  function snap(f, exclude, extraEdges = [0]) {
    if (!App.snap) return { f: Math.round(f), line: null };
    const pts = snapPoints(exclude); let best = null, bd = 9 / st.ppf;
    for (const off of extraEdges) for (const p of pts) { const d = Math.abs(f + off - p); if (d < bd) { bd = d; best = { f: p - off, line: p }; } }
    return best ? { f: Math.round(best.f), line: best.line } : { f: Math.round(f), line: null };
  }

  /* ---------- mouse ---------- */
  const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('mousemove', e => {
    if (st.drag) return; const [mx, my] = pos(e); const h = hit(mx, my); st.hover = { ...h, y: my };
    const onCut = (h.type === 'edge-l' || h.type === 'edge-r') && App.tool === 'trim' && Math.abs(mx - f2x(h.type === 'edge-r' ? h.clip.start + h.clip.dur : h.clip.start)) <= 3;
    canvas.style.cursor = h.type === 'ruler' ? 'text' : App.tool === 'blade' && h.clip ? 'crosshair' : onCut ? 'col-resize' : (h.type === 'edge-l' || h.type === 'edge-r') ? 'ew-resize' : h.type.startsWith('fade') ? 'col-resize'
      : App.tool === 'trim' && h.type === 'clip' ? (my < h.row.y + h.row.h / 2 ? 'grab' : 'move') : 'default';
    if (App.tool === 'blade') draw();
  });
  canvas.addEventListener('mouseleave', () => { st.hover = null; if (App.tool === 'blade') draw(); });
  canvas.addEventListener('mousedown', e => {
    App.lastPanel = 'timeline'; // for Delete
    wrap.focus(); const [mx, my] = pos(e); const h = hit(mx, my);
    if (e.button === 2) return;
    if (opts.interactive === false || h.type === 'ruler' || opts.mode === 'overview') { Engine.pause(); const seek = ev => { const [x] = pos(ev); App.setPlayhead(clamp(x2f(x), 0, Math.max(App.tlEnd(), x2f(W)))); }; seek(e); return track(seek, () => {}); }
    if (h.type === 'trans') { App.sel.clips.clear(); st.selTrans = h.trans; draw(); return; }
    st.selTrans = null;
    if (App.tool === 'blade' && h.clip) {
      let f = Math.round(h.frame); if (Math.abs(f2x(App.playhead) - mx) < 8) f = App.playhead;
      App.commit('blade', () => App.splitAt(f, App.linkedIds([h.clip.id]))); return;
    }
    if (h.type === 'vol') {
      const c = h.clip, before = snapshot(), keys = c.akeys && c.akeys.gain, lf0 = Math.round(clamp(h.frame - c.start, 0, c.dur - 1)), y0 = my, perDb = Math.max(4, h.row.h - 22) / 52;
      if (e.altKey) { App.commit('volume keyframe', () => { c.akeys = c.akeys || {}; const ks = c.akeys.gain = c.akeys.gain || []; if (!ks.some(q => q[0] === lf0)) { ks.push([lf0, App.clipGainAt(c, lf0)]); ks.sort((a, b) => a[0] - b[0]); } }); return; }
      const ki = keys ? keys.findIndex(q => Math.abs(f2x(c.start + q[0]) - mx) < 6) : -1, g0 = keys ? keys.map(q => q[1]) : App.clipAudio(c).gain;
      return track(ev => { const [x, y] = pos(ev), d = -(y - y0) / perDb;
        if (keys && ki >= 0) { keys[ki][1] = Math.round(clamp(g0[ki] + d, -60, 24) * 10) / 10; const lo = ki > 0 ? keys[ki - 1][0] + 1 : 0, hi = ki < keys.length - 1 ? keys[ki + 1][0] - 1 : c.dur - 1; keys[ki][0] = Math.round(clamp(x2f(x) - c.start, lo, hi)); }
        else if (keys) keys.forEach((q, i) => { q[1] = Math.round(clamp(g0[i] + d, -60, 24) * 10) / 10; });
        else c.audio = Object.assign(App.clipAudio(c), { gain: Math.round(clamp(g0 + d, -60, 24) * 10) / 10 });
        draw(); App.emit('timeline-visual'); }, () => { App.undoStack.push({ label: 'volume', s: before }); App.redoStack = []; App.markDirty(); App.emit('timeline'); });
    }
    if (!h.clip) {
      if (!e.ctrlKey && !e.shiftKey) App.sel.clips.clear();
      st.marquee = { x0: mx, y0: my, x1: mx, y1: my }; App.emit('selection');
      return track(ev => { const [x, y] = pos(ev); st.marquee.x1 = x; st.marquee.y1 = y; const m = st.marquee, fa = x2f(Math.min(m.x0, m.x1)), fb = x2f(Math.max(m.x0, m.x1)), ya = Math.min(m.y0, m.y1), yb = Math.max(m.y0, m.y1);
        const ids = new Set(); for (const r of rows()) if (r.y + r.h > ya && r.y < yb) for (const c of App.tl().clips) if (c.track === r.t.id && c.start < fb && c.start + c.dur > fa) ids.add(c.id);
        App.sel.clips = App.linkedIds(ids); draw(); }, () => { const m = st.marquee; st.marquee = null; if (Math.abs(m.x1 - m.x0) < 3 && Math.abs(m.y1 - m.y0) < 3) { Engine.pause(); App.setPlayhead(x2f(mx)); } App.emit('selection'); draw(); });
    }
    const c = h.clip;
    if (e.ctrlKey) { App.sel.clips.has(c.id) ? App.sel.clips.delete(c.id) : App.linkedIds([c.id]).forEach(id => App.sel.clips.add(id)); App.emit('selection'); draw(); return; }
    if (!App.sel.clips.has(c.id)) { App.sel.clips = App.linkedIds([c.id]); App.emit('selection'); }
    if (App.trackLocked(c.track)) { draw(); return; }
    const x0 = mx, y0 = my;
    if (h.type === 'fade-in' || h.type === 'fade-out') {
      const key = h.type === 'fade-in' ? 'fadeIn' : 'fadeOut', isV = h.track.kind === 'video';
      App.undoStack.push({ label: 'fade', s: snapshot() }); App.redoStack = [];
      return track(ev => { const [x] = pos(ev); const fr = Math.round(clamp(h.type === 'fade-in' ? x2f(x) - c.start : c.start + c.dur - x2f(x), 0, c.dur)); for (const id of App.linkedIds([c.id])) { const cc = App.clip(id); if (!cc) continue; const tk = App.track(cc.track).kind; const o = tk === 'video' ? 'video' : 'audio'; cc[o] = Object.assign(tk === 'video' ? App.clipVideo(cc) : App.clipAudio(cc), { [key]: Math.min(fr, cc.dur) }); } draw(); App.emit('timeline-visual'); Engine.request(); }, () => { App.markDirty(); App.emit('timeline'); });
    }
    /* Trim mode extras: roll on the cut itself, slip in the clip's upper half, slide in its lower half. */
    if (App.tool === 'trim' && (h.type === 'edge-l' || h.type === 'edge-r' || h.type === 'clip')) {
      const tl = App.tl(), before = snapshot(), pairs = App.transitionPairs();
      const groupOf = cc => [...App.linkedIds([cc.id])].map(App.clip).filter(x => x && x.start === cc.start && x.dur === cc.dur);
      const neighbor = (cc, side) => tl.clips.find(o => o.track === cc.track && o !== cc && (side < 0 ? o.start + o.dur === cc.start : o.start === cc.start + cc.dur));
      const sp = cc => App.clipSpeed(cc).sp;
      const tailRoom = cc => (App.srcFrames(cc) - cc.in) / sp(cc) - cc.dur; // frames it can grow at its end
      const isStill = cc => !App.hasHead(cc);
      const headRoom = cc => isStill(cc) ? Infinity : cc.in / sp(cc);                                                                 // frames it can grow at its start
      const finish = label => () => { st.snapLine = null; App.relinkTransitions(pairs); App.undoStack.push({ label, s: before }); App.redoStack = []; App.markDirty(); App.emit('timeline'); };
      const cutX = h.type === 'edge-r' ? f2x(c.start + c.dur) : h.type === 'edge-l' ? f2x(c.start) : null;
      const rollPair = cutX !== null && Math.abs(mx - cutX) <= 3 ? (h.type === 'edge-r' ? [c, neighbor(c, 1)] : [neighbor(c, -1), c]) : null;
      if (rollPair && rollPair[0] && rollPair[1]) {
        const pairsAB = groupOf(rollPair[0]).map(a => [a, neighbor(a, 1)]).filter(p => p[1]).map(([a, b]) => ({ a, b, a0: { ...a }, b0: { ...b } }));
        let lo = -Infinity, hi = Infinity;
        for (const p of pairsAB) { lo = Math.max(lo, -(p.a0.dur - 1), -headRoom(p.b0)); hi = Math.min(hi, p.b0.dur - 1, tailRoom(p.a0)); }
        return track(ev => {
          const [x] = pos(ev); const d = Math.round(clamp((x - x0) / st.ppf, lo, hi));
          for (const p of pairsAB) { p.a.dur = p.a0.dur + d; p.b.start = p.b0.start + d; p.b.in = isStill(p.b0) ? p.b0.in : p.b0.in + d * sp(p.b0); p.b.dur = p.b0.dur - d; }
          draw(); Engine.request();
        }, finish('roll'));
      }
      if (h.type === 'clip') {
        const G = groupOf(c).map(g => ({ g, g0: { ...g }, P: neighbor(g, -1), N: neighbor(g, 1) })).map(o => ({ ...o, P0: o.P && { ...o.P }, N0: o.N && { ...o.N } }));
        if (my < h.row.y + h.row.h / 2) { // slip: same place on the timeline, different part of the source
          let lo = -Infinity, hi = Infinity; for (const o of G) { if (!App.hasHead(o.g)) continue; hi = Math.min(hi, headRoom(o.g0)); lo = Math.max(lo, -tailRoom(o.g0)); }
          return track(ev => { const [x] = pos(ev); const d = Math.round(clamp((x - x0) / st.ppf, lo, hi)); for (const o of G) if (o.g.type === 'media') o.g.in = o.g0.in - d * sp(o.g0); draw(); App.emit('timeline-visual'); Engine.syncPaused(); Engine.request(); }, finish('slip'));
        }
        // slide: move between neighbours, which trim to keep the gap closed
        let lo = -Infinity, hi = Infinity;
        for (const o of G) {
          const prevEnd = Math.max(0, ...tl.clips.filter(x => x.track === o.g.track && x !== o.g && x.start + x.dur <= o.g0.start).map(x => x.start + x.dur));
          const nextStart = Math.min(Infinity, ...tl.clips.filter(x => x.track === o.g.track && x !== o.g && x.start >= o.g0.start + o.g0.dur).map(x => x.start));
          if (o.P) { lo = Math.max(lo, -(o.P0.dur - 1)); hi = Math.min(hi, tailRoom(o.P0)); } else lo = Math.max(lo, prevEnd - o.g0.start);
          if (o.N) { hi = Math.min(hi, o.N0.dur - 1); lo = Math.max(lo, -headRoom(o.N0)); } else hi = Math.min(hi, nextStart - (o.g0.start + o.g0.dur));
        }
        return track(ev => {
          const [x] = pos(ev); const d = Math.round(clamp((x - x0) / st.ppf, lo, hi));
          for (const o of G) { o.g.start = o.g0.start + d; if (o.P) o.P.dur = o.P0.dur + d; if (o.N) { o.N.start = o.N0.start + d; o.N.in = isStill(o.N0) ? o.N0.in : o.N0.in + d * sp(o.N0); o.N.dur = o.N0.dur - d; } }
          draw(); Engine.request();
        }, finish('slide'));
      }
    }
    if (h.type === 'edge-l' || h.type === 'edge-r') {
      const ripple = App.tool === 'trim', side = h.type === 'edge-l' ? 'l' : 'r';
      const group = [...App.linkedIds([c.id])].map(App.clip).filter(cc => cc && cc.start === c.start && cc.dur === c.dur);
      const orig = group.map(cc => ({ cc, start: cc.start, in: cc.in, dur: cc.dur }));
      const tl = App.tl(); const before = snapshot(); const pairs = App.transitionPairs();
      const followers = ripple ? tl.clips.filter(o => group.every(g => g.id !== o.id) && group.some(g => g.track === o.track) && o.start >= c.start + (side === 'r' ? c.dur : 0) - 0).map(o => ({ o, start: o.start })) : [];
      const maxF = App.srcFrames(c);
      const neighbors = tl.clips.filter(o => group.every(g => g.id !== o.id) && group.some(g => g.track === o.track));
      return track(ev => {
        const [x] = pos(ev); let d = Math.round((x - x0) / st.ppf);
        // measure from the edge as it was when the drag began; the clip itself changes on every move
        const oc = orig.find(o => o.cc === c) || orig[0], edge0 = side === 'l' ? oc.start : oc.start + oc.dur;
        const ex = new Set(group.map(g => g.id)); const sn = snap(edge0 + d, ex); st.snapLine = sn.line; d = sn.f - edge0;
        for (const o of orig) {
          let dd = d;
          if (side === 'l') {
            dd = clamp(dd, -o.in, o.dur - 1);
            if (!ripple) { const prevEnd = Math.max(0, ...neighbors.filter(n => n.track === o.cc.track && n.start + n.dur <= o.start).map(n => n.start + n.dur)); dd = Math.max(dd, prevEnd - o.start); }
            if (ripple) { o.cc.in = o.in + dd; o.cc.dur = o.dur - dd; o.cc.start = o.start; } else { o.cc.start = o.start + dd; o.cc.in = o.in + dd; o.cc.dur = o.dur - dd; }
          } else {
            dd = clamp(dd, 1 - o.dur, maxF - o.in - o.dur);
            if (!ripple) { const nextStart = Math.min(Infinity, ...neighbors.filter(n => n.track === o.cc.track && n.start >= o.start + o.dur).map(n => n.start)); dd = Math.min(dd, nextStart - o.start - o.dur); }
            o.cc.dur = o.dur + dd;
          }
          if (ripple) { const shift = side === 'l' ? -dd : dd; for (const fl of followers) if (fl.o.track === o.cc.track) fl.o.start = fl.start + shift; }
        }
        draw(); Engine.request();
      }, () => { st.snapLine = null; App.relinkTransitions(pairs); App.undoStack.push({ label: 'trim', s: before }); App.redoStack = []; App.markDirty(); App.emit('timeline'); });
    }
    // move
    const tl = App.tl(); const moving = [...App.sel.clips].map(App.clip).filter(cc => cc && !App.trackLocked(cc.track));
    const orig = moving.map(cc => ({ cc, start: cc.start, track: cc.track }));
    const ex = new Set(moving.map(m => m.id)); const before = snapshot(); const pairs = App.transitionPairs(); let moved = false;
    const edges = [0]; const minS = Math.min(...orig.map(o => o.start)); for (const o of orig) { edges.push(o.start - c.start, o.start + o.cc.dur - c.start); }
    const rowList = rows();
    return track(ev => {
      const [x, y] = pos(ev); if (!moved && Math.abs(x - x0) < 3 && Math.abs(y - y0) < 3) return; moved = true;
      let d = Math.round((x - x0) / st.ppf); const sn = snap(orig.find(o => o.cc === c).start + d, ex, edges); st.snapLine = sn.line; d = sn.f - orig.find(o => o.cc === c).start;
      d = Math.max(d, -minS);
      const rFrom = rowList.findIndex(r => r.t.id === c.track || r.t.id === orig.find(o => o.cc === c).track), rTo = rowList.findIndex(r => y >= r.y && y < r.y + r.h);
      let dt = rTo >= 0 && rFrom >= 0 ? rTo - rFrom : 0;
      for (const o of orig) {
        o.cc.start = o.start + d;
        const ri = rowList.findIndex(r => r.t.id === o.track); const nr = rowList[ri + dt];
        o.cc.track = (dt && nr && nr.t.kind === rowList[ri].t.kind && (!App.linked || !o.cc.link || moving.filter(m => m.link === o.cc.link).every(m => App.track(m.track).kind === rowList[ri].t.kind))) ? nr.t.id : o.track;
        if (dt && nr && nr.t.kind !== rowList[ri].t.kind) o.cc.track = o.track;
      }
      draw(); Engine.request();
    }, () => {
      st.snapLine = null;
      if (!moved) { if (!e.shiftKey) { /* click selects; also park playhead when clicking */ } draw(); return; }
      // overwrite whatever the moved clips now cover
      for (const o of orig) App.clearRange(o.cc.track, o.cc.start, o.cc.start + o.cc.dur, ex);
      App.relinkTransitions(pairs);
      App.undoStack.push({ label: 'move', s: before }); App.redoStack = []; App.markDirty(); App.emit('timeline');
    });
  });
  function track(move, up) {
    const mv = ev => move(ev); const u = ev => { removeEventListener('mousemove', mv); removeEventListener('mouseup', u); up(ev); };
    addEventListener('mousemove', mv); addEventListener('mouseup', u);
  }
  const markerAt = mx => App.tl().markers.find(m => Math.abs(f2x(m.f) - mx) <= 6);
  canvas.addEventListener('dblclick', e => { const [mx, my] = pos(e); if (my < RULER) { const mk = markerAt(mx); if (mk) App.editMarker(mk); return; } const h = hit(mx, my); if (h.clip && h.clip.type === 'compound') App.openTimeline(h.clip.tlId); });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault(); const [mx, my] = pos(e); const h = hit(mx, my);
    if (h.type === 'vol' && h.clip.akeys && h.clip.akeys.gain) { const c = h.clip, ks = c.akeys.gain, ki = ks.findIndex(q => Math.abs(f2x(c.start + q[0]) - mx) < 6);
      return contextMenu(e.clientX, e.clientY, [{ label: 'Delete volume keyframe', disabled: ki < 0, on: () => App.commit('delete volume keyframe', () => { ks.splice(ki, 1); if (!ks.length) { c.audio = Object.assign(App.clipAudio(c), { gain: App.clipGainAt(c, 0) }); delete c.akeys.gain; } }) },
        { label: 'Delete all volume keyframes', danger: true, on: () => App.commit('delete volume keyframes', () => { const g = App.clipGainAt(c, 0); delete c.akeys.gain; c.audio = Object.assign(App.clipAudio(c), { gain: g }); }) }]); }
    if (my < RULER) { const mk = markerAt(mx); return contextMenu(e.clientX, e.clientY, mk ? [
      { label: 'Edit marker', on: () => App.editMarker(mk) }, { label: 'Go to marker', on: () => App.setPlayhead(mk.f) },
      '-', { label: 'Delete marker', danger: true, on: () => App.commit('delete marker', () => { App.tl().markers = App.tl().markers.filter(m => m.id !== mk.id); }) },
      { label: 'Delete all markers', danger: true, on: () => App.commit('delete markers', () => { App.tl().markers = []; }) }] : [
      { label: 'Add marker here', on: () => App.addMarker(Math.round(h.frame)) }]); }
    if (h.type === 'trans') {
      const isAudio = h.track.kind === 'audio', cur = App.transitionName(h.trans);
      const setType = name => App.commit('transition type', () => { const s = App.transitionSpec(name); h.trans.type = s.type; h.trans.color = s.color; });
      return contextMenu(e.clientX, e.clientY, [
        ...(isAudio ? [] : ['dissolve', 'dipBlack', 'dipWhite', 'flash', 'wipe', 'slide', 'push', ...App.MASK_TRANSITIONS.map(t => t[0])].map(n => ({ label: (App.TRANSITIONS[n] === cur ? '● ' : '   ') + App.TRANSITIONS[n], on: () => setType(n) }))), isAudio ? null : '-',
        { label: 'Duration 0.5 s', on: () => App.commit('transition', () => { h.trans.dur = Math.round(fps() / 2); }) }, { label: 'Duration 1 s', on: () => App.commit('transition', () => { h.trans.dur = fps(); }) }, { label: 'Duration 2 s', on: () => App.commit('transition', () => { h.trans.dur = fps() * 2; }) },
        '-', { label: `Delete ${isAudio ? 'crossfade' : cur.toLowerCase()}`, danger: true, on: () => App.commit('delete transition', () => { App.tl().transitions = App.tl().transitions.filter(t => t !== h.trans); }) }].filter(Boolean));
    }
    if (!h.clip) return contextMenu(e.clientX, e.clientY, [
      { label: 'Add marker here', on: () => App.addMarker(Math.round(h.frame)) }, { label: 'Add title here', on: () => App.addTitle(Math.round(h.frame)) }, { label: 'Add solid color here', on: () => App.addSolid(Math.round(h.frame)) },
      { label: 'Add subtitle here', on: () => App.addSubtitle(Math.round(h.frame)) },
      { label: 'Create subtitles from audio...', on: () => STT.subtitleDialog() }, { label: 'Timeline transcription (text-based editing)...', on: () => STT.openTimeline() },
      '-', { label: 'Import subtitles (SRT)...', on: () => App.importSRT() }, { label: 'Export subtitles (SRT)...', disabled: !App.tl().clips.some(c => c.type === 'sub'), on: () => App.exportSRT() },
      '-', { label: 'Add video track', on: () => App.commit('add track', () => App.addTrack('video', true)) }, { label: 'Add audio track', on: () => App.commit('add track', () => App.addTrack('audio', true)) }]);
    const c = h.clip; if (!App.sel.clips.has(c.id)) { App.sel.clips = App.linkedIds([c.id]); App.emit('selection'); draw(); }
    const ids = new Set(App.sel.clips);
    const tl = App.tl(); const prev = tl.clips.find(o => o.track === c.track && o.start + o.dur === c.start), next = tl.clips.find(o => o.track === c.track && o.start === c.start + c.dur);
    contextMenu(e.clientX, e.clientY, [
      { label: 'Split at playhead', key: 'Ctrl+B', on: () => App.commit('split', () => App.splitAt(App.playhead, App.linkedIds(ids))) },
      { label: 'Clip color...', on: async () => { const k = await App.pickColor('Clip color', App.CLIP_COLORS, c.label); if (k !== null) App.commit('clip color', () => { for (const id of ids) { const x = App.clip(id); if (x) x.label = k; } }); } },
      { label: 'Scene cut detection (split clip)', disabled: c.type !== 'media' || (App.media(c.mediaId) || {}).kind !== 'video', on: () => App.sceneSplitClip(c) },
      { label: c.enabled === false ? 'Enable clip' : 'Disable clip', key: 'D', on: () => App.commit('enable', () => { const on = c.enabled === false; for (const id of ids) { const x = App.clip(id); if (x) x.enabled = on; } }) },
      { label: 'New compound clip...', on: async () => { const n = await prompt2('New compound clip', 'Name', `Compound Clip ${App.project.timelines.filter(t => t.compound).length + 1}`); if (n) App.createCompound([...ids], n); } },
      ...(c.type === 'compound' ? [{ label: 'Open in timeline', on: () => App.openTimeline(c.tlId) }, { label: 'Decompose in place', on: () => App.decompose(c) }] : []),
      { label: c.link ? 'Unlink clips' : 'Link clips', on: () => App.commit('link', () => { if (c.link) { for (const id of ids) { const x = App.clip(id); if (x) x.link = null; } } else { const l = uid('l_'); for (const id of ids) { const x = App.clip(id); if (x) x.link = l; } } }) },
      '-',
      { label: h.track.kind === 'audio' ? 'Add crossfade at start' : 'Add cross dissolve at start', disabled: !prev || h.track.kind === 'subtitle', on: () => App.addTransition(c.track, c.start, fps(), h.track.kind === 'audio' ? 'crossfade' : 'dissolve') },
      { label: h.track.kind === 'audio' ? 'Add crossfade at end' : 'Add cross dissolve at end', disabled: !next || h.track.kind === 'subtitle', on: () => App.addTransition(c.track, c.start + c.dur, fps(), h.track.kind === 'audio' ? 'crossfade' : 'dissolve') },
      { label: 'Change clip speed...', disabled: c.type !== 'media', on: () => App.speedDialog([...ids]) },
      { label: 'Keyframe curve editor...', disabled: !['video', 'audio'].includes(h.track.kind), on: () => App.curveEditor(c.id) },
      { label: 'Smart Reframe (follow faces)', disabled: h.track.kind !== 'video' || c.type !== 'media', on: async () => { const ids = App.sel.clips.has(c.id) ? [...App.sel.clips] : [c.id]; toast('Smart Reframe: looking for faces...'); try { const r = await AI.smartReframe(ids); if (r) toast(r.some(x => x.faces) ? `Reframed: faces in ${r.map(x => x.faces + '%').join(', ')} of the frames` : 'No faces found; nothing changed'); } catch (e) { AI.fail(e, 'Smart Reframe'); } } },
      { label: 'Super Scale...', disabled: h.track.kind !== 'video' || c.type !== 'media', on: async () => { if (!await AI.allow('scale')) return; const ids = App.sel.clips.has(c.id) ? [...App.sel.clips] : [c.id];
        const go = async k => { const msg = el('div', { class: 'mono', style: 'min-width:300px' }, 'Scaling every frame...'); let pp = null;
          try { const r = await AI.superScale(ids, k, p => { if (!pp) pp = popup('Super scale', msg, []); msg.textContent = `Scaling every frame ${k}x... ${p}%`; }); if (r) toast(r.length ? `Super Scale ${k}x: ${r.map(x => x.size.join('x')).join(', ')}` : 'Select video clips'); }
          catch (e) { AI.fail(e, 'Super Scale'); } finally { if (pp) pp.close(); } };
        popup('Super scale', el('div', { class: 'hint', style: 'max-width:420px' }, 'Makes the clip\'s picture larger with a neural upscaler and switches the clip to the result, kept with the app\'s data. It takes a while (seconds per frame for HD); Ctrl+Z switches back.'),
          [{ label: 'Cancel' }, ...[2, 3, 4].map(k => ({ label: `${k}x`, cls: k === 2 ? 'primary' : '', on: () => go(k) }))]); } },
      { label: 'Music Remixer (split into stems)', disabled: h.track.kind !== 'audio' || c.type !== 'media', on: async () => { const ids = App.sel.clips.has(c.id) ? [...App.sel.clips] : [c.id], msg = el('div', { class: 'mono', style: 'min-width:300px' }, 'Separating drums, bass, other and vocals...'); let pp = null;
        try { const r = await AI.remix(ids, p => { if (!pp) pp = popup('Music remixer', msg, []); msg.textContent = `Separating drums, bass, other and vocals... ${p}%`; }); if (r) toast(r.length ? `Stems on ${r.length * 4} new tracks; the original ${r.length > 1 ? 'clips are' : 'clip is'} switched off` : 'Select audio clips'); }
        catch (e) { AI.fail(e, 'Music Remixer'); } finally { if (pp) pp.close(); } } },
      { label: 'Clean up audio...', disabled: h.track.kind !== 'audio' || c.type !== 'media', on: () => App.cleanAudioDialog(App.sel.clips.has(c.id) ? [...App.sel.clips] : [c.id]) },
      { label: 'Normalize audio levels...', disabled: h.track.kind !== 'audio' || c.type !== 'media', on: async () => { const t = await prompt2('Normalize audio levels', 'Target peak (dBFS)', '-1'); if (t !== null && !isNaN(Number(t))) App.normalizeAudio(ids, Number(t)); } },
      { label: 'Freeze frame', disabled: c.type !== 'media', on: () => App.commit('freeze', () => { for (const id of ids) { const x = App.clip(id); if (x && x.type === 'media') x.freeze = !x.freeze; } }) },
      { label: 'Fade in 1 s', on: () => App.commit('fade', () => { for (const id of ids) { const x = App.clip(id); if (!x) continue; const k = App.track(x.track).kind; x[k === 'video' ? 'video' : 'audio'] = Object.assign(k === 'video' ? App.clipVideo(x) : App.clipAudio(x), { fadeIn: Math.min(x.dur, fps()) }); } }) },
      { label: 'Fade out 1 s', on: () => App.commit('fade', () => { for (const id of ids) { const x = App.clip(id); if (!x) continue; const k = App.track(x.track).kind; x[k === 'video' ? 'video' : 'audio'] = Object.assign(k === 'video' ? App.clipVideo(x) : App.clipAudio(x), { fadeOut: Math.min(x.dur, fps()) }); } }) },
      '-',
      { label: 'Delete', key: 'Del', danger: true, on: () => App.commit('delete', () => App.deleteClips(ids, false)) },
      { label: 'Ripple delete', key: 'Shift+Del', danger: true, on: () => App.commit('ripple delete', () => App.deleteClips(ids, true)) }]);
  });
  wrap.addEventListener('wheel', e => {
    e.preventDefault(); const [mx] = pos(e);
    if (e.ctrlKey) return root.zoom(e.deltaY < 0 ? 1.25 : 0.8, mx);
    if (e.altKey) { st.scrollY = clamp(st.scrollY + e.deltaY, 0, Math.max(0, contentH() - H + 20)); renderHeads(); return draw(); }
    st.scrollF = Math.max(0, st.scrollF + (e.deltaY + e.deltaX) / st.ppf * 0.8); draw();
  }, { passive: false });

  /* ---------- drag and drop from media pool / explorer ---------- */
  wrap.addEventListener('dragover', e => {
    if (opts.allowDrop === false) return;
    const isMedia = e.dataTransfer.types.includes('application/x-bf-media'), isFile = e.dataTransfer.types.includes('Files');
    if (!isMedia && !isFile) return; e.preventDefault();
    const [mx, my] = pos(e); const r = rows().find(r => my >= r.y && my < r.y + r.h) || rows().find(r => r.t.kind === 'video');
    const s = snap(x2f(mx), new Set()); st.snapLine = s.line;
    st.ghost = { track: r.t.id, f: Math.max(0, s.f), dur: fps() * 5 }; draw();
  });
  wrap.addEventListener('dragleave', () => { st.ghost = null; st.snapLine = null; draw(); });
  wrap.addEventListener('drop', async e => {
    if (opts.allowDrop === false) return; e.preventDefault();
    const g = st.ghost; st.ghost = null; st.snapLine = null; if (!g) return draw();
    let ids = (e.dataTransfer.getData('application/x-bf-media') || '').split(',').filter(Boolean);
    if (!ids.length && e.dataTransfer.files.length) { const added = await App.importPaths([...e.dataTransfer.files].map(f => host.pathForFile(f)).filter(Boolean)); ids = added.map(m => m.id); }
    if (!ids.length) return draw();
    App.commit('place clips', () => App.placeMedia(ids, { frame: g.f, track: g.track, mode: e.altKey ? 'insert' : 'overwrite' }));
  });

  const ro = new ResizeObserver(resize); ro.observe(wrap);
  const offs = [App.on('timeline', () => { renderHeads(); draw(); }), App.on('timeline-visual', draw), App.on('selection', draw), App.on('playhead', () => { draw(); }), App.on('theme', draw), App.on('project', () => { st.fitted = false; renderHeads(); resize(); })];
  renderHeads();
  root.destroy = () => { ro.disconnect(); offs.forEach(f => f()); };
  root.state = st; root.redraw = draw; root.focus = () => wrap.focus();
  root.selectedTransition = () => st.selTrans;
  return root;
};

/* ================= shared timeline keyboard ================= */
App.timelineKeys = (extra) => (k, e) => {
  const fps = App.fps(); const tl = App.tl();
  switch (k) {
    case ' ': Engine.toggle(); return true;
    case 'j': Engine.shuttle(-1); return true;
    case 'k': Engine.pause(); return true;
    case 'l': Engine.shuttle(1); return true;
    case 'arrowleft': Engine.pause(); App.setPlayhead(App.playhead - 1); return true;
    case 'arrowright': Engine.pause(); App.setPlayhead(App.playhead + 1); return true;
    case 'shift+arrowleft': Engine.pause(); App.setPlayhead(App.playhead - fps); return true;
    case 'shift+arrowright': Engine.pause(); App.setPlayhead(App.playhead + fps); return true;
    case 'arrowup': App.jumpEdit(-1); return true;
    case 'arrowdown': App.jumpEdit(1); return true;
    case 'home': App.setPlayhead(0); return true;
    case 'end': App.setPlayhead(Math.max(0, App.tlEnd() - 1)); return true;
    case 'i': App.commit('mark in', () => { tl.inF = App.playhead; if (tl.outF != null && tl.outF <= tl.inF) tl.outF = null; }); return true;
    case 'o': App.commit('mark out', () => { tl.outF = App.playhead + 1; if (tl.inF != null && tl.inF >= tl.outF) tl.inF = null; }); return true;
    case 'alt+x': App.commit('clear in/out', () => { tl.inF = null; tl.outF = null; }); return true;
    case 'm': App.addMarker(); return true;
    case 'shift+m': { const mk = App.addMarker(); if (mk) App.editMarker(mk); return true; }
    case 'shift+arrowup': App.jumpMarker(-1); return true;
    case 'shift+arrowdown': App.jumpMarker(1); return true;
    case 'a': App.tool = 'select'; App.emit('tool'); return true;
    case 't': App.tool = 'trim'; App.emit('tool'); return true;
    case 'b': App.tool = 'blade'; App.emit('tool'); return true;
    case 'n': App.snap = !App.snap; App.renderBottom(); toast(App.snap ? 'Snapping on' : 'Snapping off'); return true;
    case 'ctrl+shift+l': App.linked = !App.linked; App.renderBottom(); toast(App.linked ? 'Linked selection on' : 'Linked selection off'); return true;
    case 'ctrl+b': case 'ctrl+\\': App.commit('split', () => { const n = App.splitAt(App.playhead, App.sel.clips.size ? App.linkedIds(App.sel.clips) : null); if (!n) toast('No clip under the playhead'); }); return true;
    case 'delete': case 'backspace': // the panel clicked last decides: a pool clip leaves the pool (and the timeline), else the timeline clip goes
      if (App.lastPanel === 'pool' && App.sel.media.size && [...document.querySelectorAll('.pool')].some(p => p.offsetParent && p.querySelector('.grid'))) { App.removeMedia([...App.sel.media]); return true; }
      if (App.sel.clips.size) App.commit('delete', () => App.deleteClips(new Set(App.sel.clips), false)); return true;
    case 'shift+delete': case 'shift+backspace': if (App.sel.clips.size) App.commit('ripple delete', () => App.deleteClips(new Set(App.sel.clips), true)); return true;
    case 'd': if (App.sel.clips.size) App.commit('enable', () => { const on = App.selectedClips().some(c => c.enabled === false); for (const c of App.selectedClips()) c.enabled = on; }); return true;
    case 'ctrl+a': App.sel.clips = new Set(tl.clips.map(c => c.id)); App.emit('selection'); return true;
    case 'escape': App.sel.clips.clear(); App.emit('selection'); return true;
    case ',': App.nudgeSelected(-1); return true;
    case '.': App.nudgeSelected(1); return true;
    case 'ctrl+c': App.clipboard = App.selectedClips().map(deepClone); if (App.clipboard.length) toast(`Copied ${App.clipboard.length} clip${App.clipboard.length > 1 ? 's' : ''}`); return true;
    case 'ctrl+v': if (App.clipboard && App.clipboard.length) App.commit('paste', () => {
      const min = Math.min(...App.clipboard.map(c => c.start)), links = new Map(), made = [];
      for (const src of App.clipboard) { const c = deepClone(src); c.id = uid('c_'); c.start = c.start - min + App.playhead; if (c.link) { if (!links.has(c.link)) links.set(c.link, uid('l_')); c.link = links.get(c.link); } if (c.type === 'graphics') c.compId = Graphics.cloneComp(c.compId, 0); if (!App.track(c.track)) continue; App.clearRange(c.track, c.start, c.start + c.dur); App.tl().clips.push(c); made.push(c); }
      App.sel.clips = new Set(made.map(c => c.id)); App.setPlayhead(App.playhead + Math.max(...made.map(c => c.start + c.dur)) - App.playhead);
    }); return true;
  }
  return extra ? extra(k, e) : false;
};
