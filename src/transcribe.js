// Audio transcription (speech to text): whisper.cpp inside ffmpeg turns a clip's speech into timed words (m.transcript).
// They drive the transcription window (search, select text, insert or append it), the timeline's text-based editing (delete words or
// silences, rippling), subtitles from audio, and transcript search in the media pool (App.searchText).
'use strict';
const STT = window.STT = {
  // (no speech-detector model: in ffmpeg's whisper filter it drops the pauses from the word times, which text editing needs)
  MODEL: (m => ({ file: m.files[0][0], label: m.label, mb: m.mb }))(BF.MODELS.find(x => x.key === 'whisper')), /* models.js; main.js fetches it from the catalogue's source */
  LANGS: [['auto', 'Auto detect'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['ja', 'Japanese'], ['zh', 'Chinese'], ['ko', 'Korean'], ['ru', 'Russian']],
  async installed() { const l = await host.modelsList(); return { model: l.some(x => x.name === STT.MODEL.file) }; },
  /* The speech model: installed with the app if ticked, otherwise offered here (the same "model not installed" prompt as the AI tools). */
  async ensureModel() { return (await STT.installed()).model || AI.ensure(['whisper'], 'transcribe'); },
  /* whisper's pieces (one per word or word part, times in seconds or milliseconds) -> words [{ s, e, w }] in seconds. */
  words(raw, duration) {
    const num = v => typeof v === 'string' ? Number(v) : v, pick = x => [num(x.start ?? x.t0 ?? x.from ?? (x.timestamps || {}).from), num(x.end ?? x.t1 ?? x.to ?? (x.timestamps || {}).to), String(x.text ?? x.word ?? '')];
    const segs = raw.map(pick).filter(([s, e, t]) => isFinite(s) && isFinite(e) && t.trim());
    const ms = segs.some(([, e]) => e > Math.max(60, duration * 3)), k = ms ? 0.001 : 1, out = [], spaced = segs.some(([, , t]) => /^\s/.test(t)); // spaced: token pieces, a space starts each word
    for (const [s, e, t] of segs) {
      const piece = t.replace(/\s+/g, ' ');
      if (spaced && out.length && !/^\s/.test(piece) && !/^[([{"'¿¡]/.test(piece.trim())) { const w = out[out.length - 1]; w.w += piece.trim(); w.e = Math.max(w.e, e * k); continue; } // a word part: join it to its word
      out.push({ s: +(s * k).toFixed(3), e: +(e * k).toFixed(3), w: piece.trim() });
    }
    for (let i = 0; i < out.length;) { // words given no length (several at one instant): share the time up to the next word
      let j = i; while (j + 1 < out.length && out[j + 1].s <= out[i].s + 0.001) j++;
      const end = Math.max(out[j].e, j + 1 < out.length ? out[j + 1].s : out[j].e + 0.25 * (j - i + 1)), span = (end - out[i].s) / (j - i + 1);
      if (j > i || out[i].e - out[i].s < 0.02) for (let q = i; q <= j; q++) { out[q].s = +(out[i].s + span * (q - i)).toFixed(3); out[q].e = +Math.max(out[q].e, out[q].s + span).toFixed(3); if (q < j) out[q].e = Math.min(out[q].e, +(out[i].s + span * (q - i + 1)).toFixed(3)); }
      i = j + 1;
    }
    return out;
  },
  /* Word times from the sound itself. Whisper's own word times drift (early by a second or more after a pause), but its words and their
     order are right. So: speech regions from the level envelope (dB every step seconds), words given to the region their Whisper times
     overlap, spread over it by syllables, and each boundary moved to the quietest moment nearby (the gap between two words). */
  align(words, env, step) {
    if (!words.length || !env.length) return words;
    const sorted = env.slice().sort((a, b) => a - b), floor = sorted[Math.floor(sorted.length * 0.1)], loud = sorted[Math.floor(sorted.length * 0.95)];
    if (loud - floor < 10) return words; // no clear speech above the background
    const thr = floor + 0.25 * (loud - floor), regs = []; let on = -1;
    env.forEach((v, i) => { if (v > thr && on < 0) on = i; if ((v <= thr || i === env.length - 1) && on >= 0) { regs.push([on * step, (v > thr ? i + 1 : i) * step]); on = -1; } });
    const R = []; for (const r of regs) { const L = R[R.length - 1]; if (L && r[0] - L[1] < 0.3) L[1] = r[1]; else R.push(r.slice()); } // short gaps are inside a phrase
    const P = R.filter(r => r[1] - r[0] >= 0.08); if (!P.length) return words;
    // each word to a region (in order): the one its Whisper span overlaps most, else the nearest
    const groups = P.map(() => []); let ri = 0;
    for (const w of words) {
      const s = w.s, e = Math.max(w.e, w.s + 0.05); let best = -1, bo = 0;
      for (let k = ri; k < P.length; k++) { const o = Math.min(e, P[k][1]) - Math.max(s, P[k][0]); if (o > bo) { bo = o; best = k; } if (P[k][0] > e + 2) break; }
      if (best < 0) { let bd = Infinity; for (let k = ri; k < P.length; k++) { const d = Math.max(P[k][0] - e, s - P[k][1], 0); if (d < bd) { bd = d; best = k; } } }
      ri = Math.max(ri, best); groups[ri].push(w);
    }
    const syl = w => { const t = w.w.toLowerCase().replace(/[^a-zÀ-ɏ]/g, ''); let n = (t.match(/[aeiouyàâäéèêëïîôöùûü]+/g) || []).length; if (n > 1 && /[^aeiouyl]e$/.test(t)) n--; // a final silent e
      return Math.max(1, n) + (/[.,;:?!]$/.test(w.w) ? 0.6 : 0) + 0.4; };
    // Whisper puts a phrase's first word back in the pause before it (and so in the previous phrase): move words across each phrase
    // boundary (up to two) so both phrases speak at the clip's usual rate, preferring boundaries at sentence ends
    const used = P.map((r, k) => groups[k].length ? r[1] - r[0] : 0), rate = words.reduce((x, w) => x + syl(w), 0) / Math.max(0.1, used.reduce((x, y) => x + y, 0));
    const cost = (g, k) => g.length ? Math.abs(g.reduce((x, w) => x + syl(w), 0) / (P[k][1] - P[k][0]) - rate) / rate : 0;
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k + 1 < P.length; k++) {
      let n = k + 1; while (n < P.length && !groups[n].length) n++; if (n >= P.length || !groups[k].length) continue;
      const all = [...groups[k], ...groups[n]], cut0 = groups[k].length; let best = cut0, bc = Infinity;
      for (let c = Math.max(1, cut0 - 2); c <= Math.min(all.length - 1, cut0 + 2); c++) { const c2 = cost(all.slice(0, c), k) + cost(all.slice(c), n) + (/[.?!]$/.test(all[c - 1].w) ? 0 : 0.35) + 0.05 * Math.abs(c - cut0); if (c2 < bc) { bc = c2; best = c; } }
      groups[k] = all.slice(0, best); groups[n] = all.slice(best);
    }
    const quiet = (t, r) => { const a = Math.max(0, Math.round((t - r) / step)), b = Math.min(env.length - 1, Math.round((t + r) / step)), c = Math.round(t / step), pen = i => env[i] + 100 * Math.abs(i - c) * step; let bi = Math.min(env.length - 1, c); for (let i = a; i <= b; i++) if (pen(i) < pen(bi)) bi = i; return bi * step; }; // the deepest dip nearby (100 dB per second of distance)
    groups.forEach((g, k) => {
      if (!g.length) return; let [a, b] = P[k];
      const ws0 = Math.min(...g.map(w => w.s)), we0 = Math.max(...g.map(w => w.e)); if (b - a > 2 * (we0 - ws0) + 1.5) { a = Math.max(a, ws0 - 0.3); b = Math.min(b, we0 + 0.3); } // a long region (music, noise): stay near Whisper's span
      // where each boundary goes: by syllables, by Whisper's times stretched over the phrase (when none is squeezed to nothing), or both averaged
      const mode = STT.alignMode || 'blend', squeezed = g.filter(w => w.e - w.s < 0.06 * syl(w)).length, trust = mode !== 'prop' && squeezed <= Math.floor(g.length * 0.15);
      const wt = g.map(syl), tot = wt.reduce((x, y) => x + y, 0), bound = [a], ws1 = g[0].s, we1 = g[g.length - 1].e; let acc = 0;
      for (let i = 0; i < g.length - 1; i++) { acc += wt[i]; const tp = a + (b - a) * acc / tot, tw = a + (b - a) * (((g[i].e + g[i + 1].s) / 2) - ws1) / Math.max(0.05, we1 - ws1);
        const t = !trust ? tp : mode === 'affine' ? tw : (tp + tw) / 2, r = Math.max(0.15, Math.min(0.25, 0.5 * (b - a) * wt[i] / tot)); bound.push(Math.max(bound[i] + 0.02, Math.min(b - 0.02, quiet(t, r)))); }
      bound.push(b);
      g.forEach((w, i) => { w.s = +bound[i].toFixed(3); w.e = +Math.max(bound[i] + 0.02, bound[i + 1]).toFixed(3); });
    });
    return words;
  },
  /* Transcribe media clips (their whole sound). */
  async transcribe(ids, opts = {}) {
    if (!await AI.allow('transcribe')) return false;
    const list = ids.map(App.media).filter(m => m && (m.kind === 'video' || m.kind === 'audio') && m.hasAudio !== false); if (!list.length) return toast('Choose clips with sound to transcribe');
    if (!await STT.ensureModel()) return false;
    const msg = el('div', { class: 'mono', style: 'min-width:320px' }, 'Starting...'), pp = popup('Transcribing', msg, []); let cur = null;
    STT._tp = ((f, sec) => { if (cur && f === cur.path) msg.textContent = `${cur.name}  ${Math.min(100, Math.round(sec / Math.max(1, cur.duration) * 100))}%`; });
    try {
      for (const m of list) {
        cur = m; msg.textContent = `${m.name}  0%`;
        const raw = await host.transcribe(m.path, { model: STT.MODEL.file, language: opts.language || 'auto', maxLen: 1, queue: 28 });
        const env = await host.envelope(m.path, 0, 0, 0.01).catch(() => []); // the sound's level every 10 ms, for word timing
        const tr = { words: STT.align(STT.words(raw, m.duration || 0), env, 0.01), lang: opts.language || 'auto', at: new Date().toISOString() };
        App.commit('transcribe', () => { m.transcript = tr; }); // an undo step, like other AI results (undo snapshots carry transcripts)
      }
      App.markDirty(); App.emit('media'); toast(`Transcribed ${list.length} clip${list.length > 1 ? 's' : ''}`); return true;
    } catch (e) { toast('Transcription failed: ' + e.message); return false; } finally { pp.close(); }
  },
  /* The timeline's spoken words in timeline frames: sound clips' transcripts through their in points and speeds (picture and sound of
     the same take give the same words; one copy is kept). */
  timelineWords(tl = App.tl()) {
    const fps = tl.fps, out = [];
    for (const c of tl.clips) {
      const t = tl.tracks.find(x => x.id === c.track); if (!t || t.kind !== 'audio' || t.mute || c.enabled === false || c.type !== 'media') continue;
      const m = App.media(c.mediaId), sp = App.clipSpeed(c); if (!m || !m.transcript || sp.retime || sp.reverse || sp.freeze) continue;
      const a = (c.in || 0) / fps, b = a + c.dur * sp.sp / fps;
      for (const w of m.transcript.words) if (w.s >= a - 0.02 && w.e <= b + 0.05) out.push({ f0: c.start + (w.s - a) * fps / sp.sp, f1: c.start + (Math.min(w.e, b) - a) * fps / sp.sp, w: w.w, clip: c.id });
    }
    out.sort((x, y) => x.f0 - y.f0);
    return out.filter((w, i) => !out.slice(Math.max(0, i - 3), i).some(o => o.w === w.w && Math.abs(o.f0 - w.f0) < 1));
  },
  /* Media of the timeline's sound clips that have no transcript yet. */
  untranscribed(tl = App.tl()) { return [...new Set(tl.clips.filter(c => c.type === 'media' && (tl.tracks.find(t => t.id === c.track) || {}).kind === 'audio').map(c => c.mediaId))].filter(id => { const m = App.media(id); return m && !m.transcript; }); },
  /* Speech pauses longer than minGap seconds, as timeline frame ranges with pad seconds of air kept each side. */
  silences(words, fps, minGap = 1, pad = 0.2) {
    const out = []; for (let i = 1; i < words.length; i++) { const a = words[i - 1].f1 + pad * fps, b = words[i].f0 - pad * fps; if ((words[i].f0 - words[i - 1].f1) / fps >= minGap && b - a >= 1) out.push([Math.round(a), Math.round(b)]); }
    return out;
  },
  /* Captions from timeline words: at most lines x chars, broken at pauses, sentence ends and length; gap frames between captions. */
  captions(words, fps, { chars = 42, lines = 2, gap = 2, minDur = 0.8, maxDur = 7 } = {}) {
    const caps = []; let cur = [];
    const flush = () => { if (!cur.length) return; caps.push({ s: Math.round(cur[0].f0), e: Math.round(cur[cur.length - 1].f1), words: cur.map(w => w.w) }); cur = []; };
    for (let i = 0; i < words.length; i++) {
      const w = words[i], text = [...cur.map(x => x.w), w.w].join(' ');
      if (cur.length && (text.length > chars * lines || (w.f0 - cur[cur.length - 1].f1) / fps > 0.6 || (w.f1 - cur[0].f0) / fps > maxDur)) flush();
      cur.push(w); if (/[.?!]$/.test(w.w) && cur.map(x => x.w).join(' ').length > chars * 0.5) flush();
    }
    flush();
    const wrap = ws => { const t = ws.join(' '); if (t.length <= chars || lines < 2) return t; let best = 0, bd = Infinity; for (let k = 1; k < ws.length; k++) { const a = ws.slice(0, k).join(' ').length, b = t.length - a - 1; if (a <= chars && b <= chars && Math.abs(a - b) < bd) { bd = Math.abs(a - b); best = k; } } return best ? `${ws.slice(0, best).join(' ')}\n${ws.slice(best).join(' ')}` : t; };
    return caps.map((c, i) => { const next = caps[i + 1], e = Math.max(c.e, c.s + Math.round(minDur * fps)); return { s: c.s, e: Math.max(c.s + 1, next ? Math.min(e, next.s - gap) : e), text: wrap(c.words) }; });
  },
  async subtitlesFromAudio(opts = {}) {
    const miss = STT.untranscribed(); if (miss.length && !await STT.transcribe(miss, opts)) return 0;
    const fps = App.fps(), caps = STT.captions(STT.timelineWords(), fps, opts); if (!caps.length) { toast('No speech found on the timeline\'s sound tracks'); return 0; }
    App.commit('subtitles from audio', () => { const t = App.ensureSubTrack(); for (const c of caps) { App.clearRange(t.id, c.s, c.e); App.tl().clips.push(App.makeClip({ type: 'sub', track: t.id, start: c.s, dur: c.e - c.s, text: c.text })); } });
    toast(`Created ${caps.length} subtitles`); return caps.length;
  },
  subtitleDialog() {
    const chars = el('input', { class: 'field num', type: 'number', min: 10, max: 80, value: 42 }), lines = el('select', { class: 'field' }, [['1', 'Single line'], ['2', 'Double line']].map(([v, t]) => el('option', { value: v, selected: v === '2' }, t)));
    const lang = el('select', { class: 'field' }, STT.LANGS.map(([v, t]) => el('option', { value: v }, t))), gap = el('input', { class: 'field num', type: 'number', min: 0, max: 10, value: 2 });
    const row = (l, c) => el('div', { class: 'prop', style: 'grid-template-columns:140px 1fr' }, el('span', null, l), c);
    popup('Create subtitles from audio', el('div', { style: 'display:grid;gap:6px;min-width:340px' }, row('Language', lang), row('Characters per line', chars), row('Lines', lines), row('Gap between (frames)', gap),
      el('div', { class: 'hint' }, 'Speech on the timeline\'s sound tracks becomes captions on the subtitle track. Clips not transcribed yet are transcribed first.')),
      [{ label: 'Cancel' }, { label: 'Create', cls: 'primary', on: () => STT.subtitlesFromAudio({ language: lang.value, chars: Number(chars.value) || 42, lines: Number(lines.value), gap: Number(gap.value) || 0 }) }]);
  },
  /* The transcription window: a media clip's words (select to insert or append that part), or the timeline's (select to delete,
     remove silences). Click a word to go there; search finds and selects text. */
  open(target) {
    const fps = App.fps(), isTl = target === 'timeline', m = isTl ? null : App.media(target);
    if (!isTl && (!m || !m.transcript)) return toast('Transcribe the clip first');
    const words = () => isTl ? STT.timelineWords() : m.transcript.words.map(w => ({ f0: w.s * fps, f1: w.e * fps, w: w.w, s: w.s, e: w.e }));
    let ws = words(), sel = null;
    const box = el('div', { style: 'max-height:56vh;overflow:auto;line-height:1.9;padding:4px 2px;user-select:text;font-size:13px;width:min(760px,100%)' });
    const info = el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px' });
    const search = el('input', { class: 'field', placeholder: 'Search the transcript', style: 'flex:1' });
    const render = () => {
      ws = words(); box.replaceChildren(); let para = null;
      ws.forEach((w, i) => {
        if (!para || (w.f0 - ws[i - 1].f1) / fps > 1.5) { para = el('p', { style: 'margin:0 0 6px' }, el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px;margin-right:8px;user-select:none' }, fmtTC(Math.round(w.f0), fps, 0))); box.append(para); }
        para.append(el('span', { 'data-i': i, style: 'cursor:text;border-radius:2px' }, w.w), ' ');
      });
      info.textContent = ws.length ? `${ws.length} words` : (isTl ? 'No transcribed speech on the sound tracks' : 'No speech found'); mark();
    };
    const mark = () => box.querySelectorAll('[data-i]').forEach(s => { const i = +s.dataset.i, on = sel && i >= sel[0] && i <= sel[1]; s.style.background = on ? 'rgba(217,137,43,0.35)' : ''; });
    const pickSel = () => { const g = getSelection(); if (!g || g.isCollapsed) return; const idx = n => { const e = (n && n.nodeType === 3 ? n.parentElement : n); const s = e && e.closest && e.closest('[data-i]'); return s ? +s.dataset.i : null; };
      let a = idx(g.anchorNode), b = idx(g.focusNode); if (a === null || b === null) return; if (a > b) [a, b] = [b, a]; sel = [a, b]; mark(); info.textContent = `${b - a + 1} words selected  ${fmtTC(Math.round(ws[a].f0), fps, 0)} - ${fmtTC(Math.round(ws[b].f1), fps, 0)}`; };
    box.addEventListener('mouseup', pickSel);
    box.addEventListener('click', e => { const s = e.target.closest('[data-i]'); if (!s || !getSelection().isCollapsed) return; const w = ws[+s.dataset.i]; sel = [+s.dataset.i, +s.dataset.i]; mark();
      if (isTl) App.setPlayhead(Math.round(w.f0)); info.textContent = `${w.w}  ${fmtTC(Math.round(w.f0), fps, 0)}`; });
    search.addEventListener('keydown', e => { if (e.key !== 'Enter') return; const q = search.value.trim().toLowerCase(); if (!q) return; const parts = q.split(/\s+/), start = sel ? sel[0] + 1 : 0;
      for (let k = 0; k < ws.length; k++) { const i = (start + k) % ws.length; if (parts.every((p, j) => ws[i + j] && ws[i + j].w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '').includes(p.replace(/[^\p{L}\p{N}']/gu, '')))) { sel = [i, i + parts.length - 1]; mark(); const s = box.querySelector(`[data-i="${i}"]`); if (s) s.scrollIntoView({ block: 'center' }); if (isTl) App.setPlayhead(Math.round(ws[i].f0)); return; } }
      toast('Not found'); });
    const need = () => { if (!sel) { toast('Select some words first'); return null; } return sel; };
    const place = mode => { const r = need(); if (!r) return; App.commit(mode, () => App.placeMedia([m.id], { mode, range: [Math.max(0, ws[r[0]].s - 0.1), ws[r[1]].e + 0.1] })); toast(mode === 'append' ? 'Appended to the timeline' : 'Inserted at the playhead'); };
    const minGap = el('input', { class: 'field num', type: 'number', min: 0.2, max: 10, step: 0.1, value: 1, style: 'width:60px', title: 'Shortest pause removed (seconds)' });
    const actions = isTl
      ? [el('button', { class: 'btn sm outline', title: 'Ripple delete the selected words from the timeline', onclick: () => { const r = need(); if (!r) return; App.rippleDeleteRanges([[Math.floor(ws[r[0]].f0), Math.ceil(ws[r[1]].f1)]]); sel = null; render(); } }, 'Delete'),
        el('span', { class: 'hint' }, 'Pauses over'), minGap, el('span', { class: 'hint' }, 's'),
        el('button', { class: 'btn sm outline', title: 'Ripple delete the pauses between words', onclick: () => { const r = STT.silences(ws, fps, Number(minGap.value) || 1); if (!r.length) return toast('No pauses that long'); App.rippleDeleteRanges(r); toast(`Removed ${r.length} pauses`); sel = null; render(); } }, 'Remove silences'),
        el('button', { class: 'btn sm outline', onclick: () => STT.subtitleDialog() }, 'Subtitles')]
      : [el('button', { class: 'btn sm outline', title: 'Insert the selected words at the playhead', onclick: () => place('insert') }, 'Insert'), el('button', { class: 'btn sm outline', title: 'Append the selected words to the timeline', onclick: () => place('append') }, 'Append')];
    render();
    popup(isTl ? 'Timeline transcription' : `Transcription  ${m.name}`, el('div', { style: 'display:grid;gap:8px' }, el('div', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, search, ...actions), box, info), [{ label: 'Close' }], { width: 'min(800px, calc(100vw - 32px))' }); // room for the 760 px transcript
  },
  /* Timeline transcription: transcribe what is missing, then open the timeline's words. */
  async openTimeline() { const miss = STT.untranscribed(); if (miss.length && !await STT.transcribe(miss)) return; STT.open('timeline'); }
};
/* Ripple delete frame ranges on every unlocked track (text-based editing, silence removal): later clips and markers close up. */
App.rippleDeleteRanges = ranges => {
  const rs = ranges.map(([a, b]) => [Math.max(0, Math.round(a)), Math.round(b)]).filter(([a, b]) => b > a).sort((x, y) => y[0] - x[0]); if (!rs.length) return;
  App.commit('ripple delete', () => {
    const tl = App.tl();
    for (const [a, b] of rs) {
      for (const t of tl.tracks) if (!App.trackLocked(t.id)) App.clearRange(t.id, a, b);
      for (const c of tl.clips) if (c.start >= b && !App.trackLocked(c.track)) c.start -= b - a;
      for (const mk of tl.markers || []) { if (mk.f >= b) mk.f -= b - a; else if (mk.f > a) mk.f = a; }
    }
    // a subtitle cut in two by a deletion is one caption again
    const subs = tl.clips.filter(c => c.type === 'sub').sort((x, y) => x.start - y.start);
    for (let i = 1; i < subs.length; i++) { const p = subs[i - 1], c = subs[i]; if (p.track === c.track && p.text === c.text && p.start + p.dur === c.start) { p.dur += c.dur; tl.clips.splice(tl.clips.indexOf(c), 1); subs.splice(i--, 1); } }
  });
};
host.onTranscribeProgress((...a) => STT._tp && STT._tp(...a));
