// Timeline interchange: CMX 3600 EDL, Final Cut Pro XML (1.10) and OpenTimelineIO, export and import.
// Timelines start at 01:00:00:00 as in the viewer. Titles, generators and adjustment clips have no file behind them; exports leave gaps there.
'use strict';
const IX = window.Interchange = {
  /* ---------- shared ---------- */
  mediaClips(tl, kind) { return tl.clips.filter(c => c.type === 'media' && c.enabled !== false && (tl.tracks.find(t => t.id === c.track) || {}).kind === kind).sort((a, b) => a.start - b.start); },
  fileUrl: p => 'file:///' + p.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A/, '$1:'),
  urlPath: u => { let p = decodeURIComponent(String(u).replace(/^file:\/\/(localhost)?/i, '')); if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1); return p.replace(/\//g, '\\'); },
  srcTc: (m, fps) => App.tcFrames(m && m.timecode, fps) || 0,
  // makes the media for imported paths available (imports files not yet in the pool), returns path -> media
  async mediaFor(paths) {
    const want = [...new Set(paths.filter(Boolean))], have = p => App.project.media.find(m => m.path && m.path.toLowerCase() === p.toLowerCase());
    const missing = []; for (const p of want) if (!have(p) && await host.exists(p)) missing.push(p);
    if (missing.length) await App.importPaths(missing);
    return new Map(want.map(p => [p, have(p)]).filter(([, m]) => m));
  },
  // a new timeline made of [{ track kind, track index, start, in, dur, media, name, speed }] and transitions
  build(name, fps, items, transitions = []) {
    const t = newTimeline(name, fps); App.project.timelines.push(t);
    const need = { video: Math.max(1, ...items.filter(i => i.kind === 'video').map(i => i.track + 1)), audio: Math.max(1, ...items.filter(i => i.kind === 'audio').map(i => i.track + 1)) };
    t.tracks = [...Array.from({ length: Math.max(2, need.video) }, (_, i) => ({ id: `V${i + 1}`, kind: 'video', name: `Video ${i + 1}`, enabled: true, locked: false })).reverse(),
      ...Array.from({ length: Math.max(2, need.audio) }, (_, i) => ({ id: `A${i + 1}`, kind: 'audio', name: `Audio ${i + 1}`, volume: 0, pan: 0, mute: false, solo: false, locked: false }))];
    for (const i of items) { if (!i.media || i.dur <= 0) continue; const c = App.makeClip({ mediaId: i.media.id, track: (i.kind === 'video' ? 'V' : 'A') + (i.track + 1), start: Math.round(i.start), in: Math.max(0, Math.round(i.in)), dur: Math.round(i.dur), link: i.link || null, name: i.name && i.name !== i.media.name ? i.name : '' }); if (i.speed && i.speed !== 100) c.speed = i.speed; t.clips.push(c); }
    t.transitions = transitions.map(x => ({ id: uid('tr_'), track: x.track, at: Math.round(x.at), dur: Math.max(1, Math.round(x.dur)), type: 'dissolve' }));
    return t;
  },
  async saveText(text, def, ext, label) { const p = await host.saveDialog({ title: `Export ${label}`, defaultPath: def + '.' + ext, filters: [{ name: label, extensions: [ext] }] }); if (!p) return null; await host.writeText(p, text); toast(`Exported ${p.split(/[\\/]/).pop()}`); return p; },

  /* ---------- CMX 3600 EDL (one video track, with linked sound as AA/V) ---------- */
  toEDL(tl, trackId = 'V1') {
    const fps = tl.fps, R = Math.round(fps), tc = f => fmtTC(f, R, 0), lines = [`TITLE: ${tl.name}`, `FCM: NON-DROP FRAME`, ''];
    const clips = tl.clips.filter(c => c.track === trackId && c.type === 'media' && c.enabled !== false).sort((a, b) => a.start - b.start), trs = (tl.transitions || []).filter(x => x.track === trackId);
    let ev = 0; const rec0 = 3600 * R;
    clips.forEach((c, i) => {
      const m = App.media(c.mediaId), base = IX.srcTc(m, R), sp = App.clipSpeed(c).sp, chan = tl.clips.some(a => a.link && a.link === c.link && a !== c && (tl.tracks.find(t => t.id === a.track) || {}).kind === 'audio') ? 'AA/V' : 'V';
      const tr = trs.find(x => x.at === c.start && i > 0), reel = 'AX'.padEnd(8);
      const srcIn = base + (c.in || 0), srcOut = srcIn + Math.round(c.dur * sp), recIn = rec0 + c.start, recOut = recIn + c.dur;
      ev++; const num = String(ev).padStart(3, '0');
      if (tr) { // a dissolve: the outgoing shot held at the transition start, then the incoming shot dissolving over the transition length
        const half = Math.round(tr.dur / 2), p = clips[i - 1], pm = App.media(p.mediaId), pOut = IX.srcTc(pm, R) + (p.in || 0) + (c.start - half - p.start);
        lines.push(`${num}  ${reel} ${chan.padEnd(5)} C        ${tc(pOut)} ${tc(pOut)} ${tc(recIn - half)} ${tc(recIn - half)}`);
        lines.push(`${num}  ${reel} ${chan.padEnd(5)} D    ${String(tr.dur).padStart(3, '0')} ${tc(srcIn - half)} ${tc(srcOut)} ${tc(recIn - half)} ${tc(recOut)}`);
      } else lines.push(`${num}  ${reel} ${chan.padEnd(5)} C        ${tc(srcIn)} ${tc(srcOut)} ${tc(recIn)} ${tc(recOut)}`);
      if (sp !== 1) lines.push(`M2   ${'AX'.padEnd(8)}${(R * sp * (c.reverse ? -1 : 1)).toFixed(1).padStart(6)}       ${tc(srcIn)}`);
      lines.push(`* FROM CLIP NAME: ${App.clipName(c)}`, `* SOURCE FILE: ${m ? m.path : ''}`, '');
    });
    return lines.join('\r\n');
  },
  async fromEDL(text, name) {
    const fps = App.fps(), R = Math.round(fps), ev = [];
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.trim(), mE = /^(\d{3,6})\s+(\S+)\s+(\S+)\s+(C|D|W\d+)\s*(\d+)?\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)\s+(\d\d:\d\d:\d\d[:;]\d\d)/.exec(l);
      if (mE) { ev.push({ n: mE[1], chan: mE[3], kind: mE[4], tdur: Number(mE[5] || 0), s: App.tcFrames(mE[6], R), e: App.tcFrames(mE[7], R), r: App.tcFrames(mE[8], R), ro: App.tcFrames(mE[9], R) }); continue; }
      const last = ev[ev.length - 1]; if (!last) continue;
      let k; if ((k = /^\*\s*FROM CLIP NAME:\s*(.+)$/i.exec(l))) last.name = k[1].trim(); else if ((k = /^\*\s*SOURCE FILE:\s*(.+)$/i.exec(l))) last.file = k[1].trim();
      else if ((k = /^M2\s+\S+\s+(-?[\d.]+)/.exec(l))) last.speed = Number(k[1]) / R * 100;
    }
    const groups = new Map(); for (const e of ev) { if (!groups.has(e.n)) groups.set(e.n, []); groups.get(e.n).push(e); }
    const byFile = await IX.mediaFor([...groups.values()].map(g => (g.find(x => x.file) || {}).file)), rec0 = Math.min(...ev.map(e => e.r)), base = rec0 >= 3600 * R ? 3600 * R : 0;
    const items = [], transitions = [], missing = new Set();
    for (const g of groups.values()) {
      const e = g[g.length - 1], info = g.find(x => x.file || x.name) || e, m = (info.file && byFile.get(info.file)) || App.project.media.find(x => x.name === info.name);
      if (!m) { missing.add(info.name || info.file || e.n); continue; }
      const mt = IX.srcTc(m, R), sp = info.speed || g.find(x => x.speed) && g.find(x => x.speed).speed || 100, isD = e.kind === 'D', half = isD ? Math.round(e.tdur / 2) : 0;
      const start = e.r - base + half, inF = e.s - mt + half, dur = e.ro - e.r - half, link = /A/.test(e.chan) && /V/.test(e.chan) ? uid('l_') : null;
      if (/V/.test(e.chan)) items.push({ kind: 'video', track: 0, start, in: inF, dur, media: m, name: info.name, speed: Math.abs(sp), link });
      if (/A/.test(e.chan) && m.hasAudio) items.push({ kind: 'audio', track: 0, start, in: inF, dur, media: m, name: info.name, speed: Math.abs(sp), link });
      if (isD) transitions.push({ track: 'V1', at: start, dur: e.tdur });
    }
    return { tl: IX.build(name, fps, items, transitions), missing: [...missing] };
  },

  /* ---------- Final Cut Pro XML 1.10: V1 is the primary storyline, other tracks connect by lane ---------- */
  toFCPXML(tl) {
    const fps = tl.fps, R = Math.round(fps), t = f => `${Math.round(f)}/${R}s`, x = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const assets = new Map(), res = [`    <format id="r1" name="FFVideoFormat${App.project.height}p${R}" frameDuration="1/${R}s" width="${App.project.width}" height="${App.project.height}"/>`];
    const assetOf = m => { if (!assets.has(m.id)) { const id = `r${assets.size + 2}`; assets.set(m.id, id);
      res.push(`    <asset id="${id}" name="${x(m.name)}" start="0s" duration="${t(Math.round((m.duration || 5) * R))}" hasVideo="${m.hasVideo ? 1 : 0}" hasAudio="${m.hasAudio ? 1 : 0}" format="r1"${m.hasAudio ? ' audioSources="1" audioChannels="2" audioRate="48000"' : ''}>\n      <media-rep kind="original-media" src="${x(IX.fileUrl(m.path))}"/>\n    </asset>`); } return assets.get(m.id); };
    const T0 = 3600 * R, v1 = tl.clips.filter(c => c.track === 'V1' && c.type === 'media' && c.enabled !== false).sort((a, b) => a.start - b.start);
    const others = tl.clips.filter(c => c.type === 'media' && c.enabled !== false && c.track !== 'V1' && !(c.link && v1.some(v => v.link === c.link && v.start === c.start && v.dur === c.dur)));
    const kindOf = c => (tl.tracks.find(q => q.id === c.track) || {}).kind, hasLinkedAudio = c => tl.clips.some(a => a !== c && a.link && a.link === c.link && kindOf(a) === 'audio' && a.start === c.start && a.dur === c.dur);
    const srcEn = (c, m) => kindOf(c) === 'audio' ? (m.hasVideo ? ' srcEnable="audio"' : '') : m.hasAudio && (c.track !== 'V1' || !hasLinkedAudio(c)) ? ' srcEnable="video"' : '';
    const lane = c => { const tr = tl.tracks.find(q => q.id === c.track); return tr.kind === 'video' ? Number(c.track.slice(1)) - 1 : -Number(c.track.slice(1)); };
    const end = App.tlEnd(tl), spine = []; let pos = 0;
    // primary storyline: V1 clips with gaps between; every other clip hangs off whichever spine item covers its start
    const items = []; for (const c of v1) { if (c.start > pos) items.push({ gap: true, start: pos, dur: c.start - pos }); items.push({ c, start: c.start, dur: c.dur }); pos = c.start + c.dur; } if (end > pos) items.push({ gap: true, start: pos, dur: end - pos });
    const trs = (tl.transitions || []).filter(q => q.track === 'V1');
    for (const it of items) {
      const tr = !it.gap && trs.find(q => q.at === it.start); if (tr) spine.push(`          <transition name="Cross Dissolve" offset="${t(T0 + tr.at - Math.round(tr.dur / 2))}" duration="${t(tr.dur)}"/>`);
      const kids = others.filter(o => o.start >= it.start && o.start < it.start + it.dur), localStart = it.gap ? T0 + it.start : (it.c.in || 0);
      const kidXml = kids.map(o => { const m = App.media(o.mediaId); return `            <asset-clip ref="${assetOf(m)}" lane="${lane(o)}" offset="${t(localStart + (o.start - it.start))}" name="${x(App.clipName(o))}" start="${t(o.in || 0)}" duration="${t(o.dur)}"${srcEn(o, m)}${kindOf(o) === 'audio' ? ' audioRole="dialogue"' : ''}/>`; }).join('\n');
      if (it.gap) spine.push(`          <gap name="Gap" offset="${t(T0 + it.start)}" start="${t(T0 + it.start)}" duration="${t(it.dur)}"${kidXml ? `>\n${kidXml}\n          </gap>` : '/>'}`);
      else { const m = App.media(it.c.mediaId), sp = App.clipSpeed(it.c).sp;
        spine.push(`          <asset-clip ref="${assetOf(m)}" offset="${t(T0 + it.start)}" name="${x(App.clipName(it.c))}" start="${t(it.c.in || 0)}" duration="${t(it.dur)}"${srcEn(it.c, m)} tcFormat="NDF">${sp !== 1 ? `\n            <timeMap><timept time="${t(it.c.in || 0)}" value="${t(it.c.in || 0)}" interp="linear"/><timept time="${t((it.c.in || 0) + it.dur)}" value="${t((it.c.in || 0) + it.dur * sp)}" interp="linear"/></timeMap>` : ''}${kidXml ? '\n' + kidXml : ''}\n          </asset-clip>`); }
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10">\n  <resources>\n${res.join('\n')}\n  </resources>\n  <library>\n    <event name="ClipWorks">\n      <project name="${x(tl.name)}">\n        <sequence format="r1" duration="${t(end)}" tcStart="${t(T0)}" tcFormat="NDF" audioLayout="stereo" audioRate="48k">\n          <spine>\n${spine.join('\n')}\n          </spine>\n        </sequence>\n      </project>\n    </event>\n  </library>\n</fcpxml>\n`;
  },
  async fromFCPXML(text, name) {
    const doc = new DOMParser().parseFromString(text, 'application/xml'); if (doc.querySelector('parsererror')) throw new Error('This is not readable XML');
    const sec = s => { if (!s) return 0; const k = /^(-?\d+)(?:\/(\d+))?s$/.exec(s.trim()); return k ? Number(k[1]) / Number(k[2] || 1) : 0; };
    const fps = App.fps(), fmt = doc.querySelector('resources format'), fd = fmt && sec(fmt.getAttribute('frameDuration')); const F = s => Math.round(sec(s) * fps);
    const assets = new Map([...doc.querySelectorAll('resources asset')].map(a => { const rep = a.querySelector('media-rep'); return [a.getAttribute('id'), { path: IX.urlPath((rep && rep.getAttribute('src')) || a.getAttribute('src') || ''), name: a.getAttribute('name') }]; }));
    const byPath = await IX.mediaFor([...assets.values()].map(a => a.path));
    const seq = doc.querySelector('sequence'), T0 = F(seq && seq.getAttribute('tcStart') || '0s'), items = [], transitions = [], missing = new Set();
    const add = (elm, timelineStart, lane) => {
      const a = assets.get(elm.getAttribute('ref')); if (!a) return; const m = byPath.get(a.path); if (!m) { missing.add(a.name || a.path); return; }
      const se = elm.getAttribute('srcEnable') || 'all', dur = F(elm.getAttribute('duration')), inF = F(elm.getAttribute('start') || '0s'), kind = lane < 0 || se === 'audio' || elm.getAttribute('audioRole') || !m.hasVideo ? 'audio' : 'video';
      const tm = [...elm.querySelectorAll(':scope > timeMap > timept')], sp = tm.length > 1 ? Math.round((sec(tm[tm.length - 1].getAttribute('value')) - sec(tm[0].getAttribute('value'))) / (sec(tm[tm.length - 1].getAttribute('time')) - sec(tm[0].getAttribute('time'))) * 100) : 100;
      const link = kind === 'video' && m.hasAudio && lane === 0 && se !== 'video' ? uid('l_') : null;
      items.push({ kind, track: kind === 'video' ? Math.max(0, lane) : Math.max(0, -lane - 1), start: timelineStart, in: inF, dur, media: m, name: elm.getAttribute('name'), speed: sp, link });
      if (kind === 'video' && m.hasAudio && lane === 0 && se !== 'video') items.push({ kind: 'audio', track: 0, start: timelineStart, in: inF, dur, media: m, name: elm.getAttribute('name'), speed: sp, link });
    };
    const spine = seq && seq.querySelector('spine'); if (!spine) throw new Error('No storyline in this file');
    for (const elm of spine.children) {
      const tag = elm.tagName, off = F(elm.getAttribute('offset')) - T0, localStart = F(elm.getAttribute('start') || (tag === 'gap' ? elm.getAttribute('offset') : '0s'));
      if (tag === 'transition') { transitions.push({ track: 'V1', at: off + Math.round(F(elm.getAttribute('duration')) / 2), dur: F(elm.getAttribute('duration')) }); continue; }
      if (tag === 'asset-clip') add(elm, off, 0);
      for (const kid of elm.querySelectorAll(':scope > asset-clip')) add(kid, off + (F(kid.getAttribute('offset')) - localStart), Number(kid.getAttribute('lane') || 0));
    }
    return { tl: IX.build(name, fps, items, transitions), missing: [...missing] };
  },

  /* ---------- OpenTimelineIO (.otio JSON) ---------- */
  toOTIO(tl) {
    const R = Math.round(tl.fps), rt = v => ({ OTIO_SCHEMA: 'RationalTime.1', rate: R, value: v }), range = (s, d) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: rt(s), duration: rt(d) });
    const track = (t, kind) => {
      const clips = tl.clips.filter(c => c.track === t.id && c.enabled !== false).sort((a, b) => a.start - b.start), trs = (tl.transitions || []).filter(x => x.track === t.id), kids = []; let pos = 0;
      for (const c of clips) {
        if (c.start > pos) kids.push({ OTIO_SCHEMA: 'Gap.1', name: '', source_range: range(0, c.start - pos) });
        const tr = trs.find(x => x.at === c.start); if (tr && kids.length) kids.push({ OTIO_SCHEMA: 'Transition.1', name: 'Cross Dissolve', transition_type: 'SMPTE_Dissolve', in_offset: rt(Math.round(tr.dur / 2)), out_offset: rt(tr.dur - Math.round(tr.dur / 2)) });
        const m = c.type === 'media' ? App.media(c.mediaId) : null;
        kids.push(m ? { OTIO_SCHEMA: 'Clip.1', name: App.clipName(c), source_range: range(c.in || 0, c.dur), media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: IX.fileUrl(m.path), available_range: range(0, Math.round((m.duration || 5) * R)) },
          effects: App.clipSpeed(c).sp !== 1 ? [{ OTIO_SCHEMA: 'LinearTimeWarp.1', name: 'speed', effect_name: 'LinearTimeWarp', time_scalar: App.clipSpeed(c).sp * (c.reverse ? -1 : 1) }] : [], metadata: { clipworks: { link: c.link || null } } }
          : { OTIO_SCHEMA: 'Gap.1', name: App.clipName(c), source_range: range(0, c.dur) });
        pos = c.start + c.dur;
      }
      return { OTIO_SCHEMA: 'Track.1', name: t.name, kind, children: kids };
    };
    const vts = tl.tracks.filter(t => t.kind === 'video').slice().reverse(), ats = tl.tracks.filter(t => t.kind === 'audio');
    return JSON.stringify({ OTIO_SCHEMA: 'Timeline.1', name: tl.name, global_start_time: rt(3600 * R), tracks: { OTIO_SCHEMA: 'Stack.1', name: 'tracks', children: [...vts.map(t => track(t, 'Video')), ...ats.map(t => track(t, 'Audio'))] } }, null, 2);
  },
  async fromOTIO(text, name) {
    const o = JSON.parse(text); if (!/^Timeline\./.test(o.OTIO_SCHEMA || '')) throw new Error('Not an OpenTimelineIO timeline');
    const fps = App.fps(), F = r => r ? Math.round(r.value / (r.rate || fps) * fps) : 0, tracks = (o.tracks && o.tracks.children) || [];
    const refOf = c => c.media_reference || (c.media_references && c.media_references[c.active_media_reference_key || 'DEFAULT_MEDIA']) || null;
    const urls = tracks.flatMap(t => (t.children || []).filter(c => /^Clip\./.test(c.OTIO_SCHEMA)).map(c => { const r = refOf(c); return r && r.target_url ? IX.urlPath(r.target_url) : null; }));
    const byPath = await IX.mediaFor(urls), items = [], transitions = [], missing = new Set(), counts = { video: 0, audio: 0 };
    for (const t of tracks) {
      const kind = t.kind === 'Audio' ? 'audio' : 'video', ti = counts[kind]++; let pos = 0;
      for (const c of t.children || []) {
        const sch = c.OTIO_SCHEMA || '';
        if (/^Transition\./.test(sch)) { const a = F(c.in_offset), b = F(c.out_offset); if (kind === 'video') transitions.push({ track: `V${ti + 1}`, at: pos, dur: a + b }); continue; }
        const sr = c.source_range || {}, dur = F(sr.duration);
        if (/^Clip\./.test(sch)) { const r = refOf(c), p = r && r.target_url ? IX.urlPath(r.target_url) : null, m = p && byPath.get(p); const av = r && r.available_range ? F(r.available_range.start_time) : 0;
          const warp = (c.effects || []).find(e => /LinearTimeWarp/.test(e.OTIO_SCHEMA || '')), meta = (c.metadata && (c.metadata.clipworks || c.metadata.cutworks || c.metadata.bifrost)) || {}, link = meta.link; /* cutworks, bifrost: .otio files written before the renames */
          if (m) items.push({ kind, track: ti, start: pos, in: F(sr.start_time) - av, dur, media: m, name: c.name, speed: warp ? Math.round(Math.abs(warp.time_scalar) * 100) : 100, link }); else missing.add(c.name || p); }
        pos += dur;
      }
    }
    return { tl: IX.build(name, fps, items, transitions), missing: [...missing] };
  },

  /* ---------- menu actions ---------- */
  async exportAs(kind) {
    const tl = App.tl(), base = tl.name.replace(/[\\/:*?"<>|]/g, '_');
    if (kind === 'edl') return IX.saveText(IX.toEDL(tl), base, 'edl', 'EDL');
    if (kind === 'fcpxml') return IX.saveText(IX.toFCPXML(tl), base, 'fcpxml', 'Final Cut Pro XML');
    return IX.saveText(IX.toOTIO(tl), base, 'otio', 'OpenTimelineIO');
  },
  async importFile(path) {
    if (!path) [path] = await host.openDialog({ title: 'Import timeline', properties: ['openFile'], filters: [{ name: 'Timelines', extensions: ['edl', 'fcpxml', 'xml', 'otio'] }] }); if (!path) return null;
    const text = await host.readText(path), name = path.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''), ext = path.split('.').pop().toLowerCase();
    let r; const before = snapshot(); // the import is one undo step
    try { r = ext === 'edl' ? await IX.fromEDL(text, name) : ext === 'otio' ? await IX.fromOTIO(text, name) : await IX.fromFCPXML(text, name); }
    catch (e) { toast(`Couldn't import ${name}: ${e.message}`); return null; }
    App.undoStack.push({ label: 'import timeline', s: before }); App.redoStack = []; App.markDirty();
    App.openTimeline(r.tl.id); toast(`Imported ${name}: ${r.tl.clips.length} clips${r.missing.length ? `, ${r.missing.length} not found (${r.missing.slice(0, 3).join(', ')})` : ''}`);
    return r;
  }
};
