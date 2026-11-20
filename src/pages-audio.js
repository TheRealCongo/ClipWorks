// Audio page: audio timeline, mixer (fader, pan, mute, solo per track and master), meters and a loudness readout.
'use strict';
/* Voiceover: the timeline plays from the playhead while the microphone records; the take (FLAC) lands on the chosen track there. */
App.recorder = null;
App.toggleRecord = async trackId => {
  if (App.recorder) { App.recorder.stop(); return; }
  const track = App.track(trackId); if (!track || track.kind !== 'audio') return toast('Pick an audio track to record on');
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); } catch (e) { return toast('No microphone available: ' + e.message); }
  const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 256000 }), chunks = [], start = App.playhead;
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    stream.getTracks().forEach(t => t.stop()); Engine.pause(); App.recorder = null; App.emit('transport');
    try { const dir = await host.dataDir('recordings'), tmp = await host.tempDir('rec'), base = `${dir}\\voice_${new Date().toISOString().replace(/[:.]/g, '-')}`;
      await host.writeBinary(`${tmp}\\take.webm`, new Uint8Array(await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer()));
      await host.processAudio(`${tmp}\\take.webm`, 'anull', base + '.flac'); host.removeDir(tmp); // a FLAC with a proper length (recorder WebM files have none)
      const [m] = await App.importPaths([base + '.flac']); if (!m) throw new Error('the take could not be read');
      App.commit('record voice', () => App.placeMedia([m.id], { mode: 'overwrite', frame: start, track: trackId })); App.setPlayhead(start); toast(`Recorded ${m.duration.toFixed(1)} s on ${track.name}`);
    } catch (e) { toast('Recording not kept: ' + e.message); } };
  App.recorder = rec; rec.start(250); Engine.play(); App.emit('transport');
};
/* Sound library: a folder of sounds (remembered on this computer), searched by name; click to hear, + to place at the playhead. */
App.soundLibrary = async () => {
  if (App._lib) return App._lib.close(); let dir = ''; try { dir = localStorage.getItem('bf.soundLibrary') || ''; } catch (e) {}
  let files = [], audio = null; const q = el('input', { class: 'field', placeholder: 'Search sounds (words in any order)', style: 'flex:1' }), listEl = el('div', { style: 'overflow:auto;flex:1;min-height:0' }), info = el('div', { class: 'hint' });
  const trackSel = el('select', { class: 'field' }), fillTracks = () => trackSel.replaceChildren(...App.audioTracks().map(t => el('option', { value: t.id }, t.name)));
  const load = async () => { info.textContent = dir ? 'Reading the folder...' : 'Choose a folder of sounds.'; files = dir ? await host.listAudio(dir) : []; info.textContent = dir ? `${files.length} sounds in ${dir}` : 'Choose a folder of sounds.'; show(); };
  const show = () => { const words = q.value.toLowerCase().split(/\s+/).filter(Boolean), hits = files.filter(f => words.every(w => (f.dir + ' ' + f.name).toLowerCase().includes(w))).slice(0, 300);
    listEl.replaceChildren(...hits.map(f => el('div', { style: 'display:flex;gap:6px;align-items:center;padding:3px 6px;border-bottom:1px solid var(--rule-soft)' },
      iconBtn('play', 'Listen', () => { if (audio) audio.pause(); audio = new Audio(fileUrl(f.path)); audio.play(); }), el('span', { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', title: f.path }, f.name), el('span', { class: 'hint', style: 'max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, f.dir),
      iconBtn('plus', 'Place at the playhead', async () => { const m = await App.poolItem(f.path); /* one already in the media pool is placed again */ if (m) { App.commit('add sound', () => App.placeMedia([m.id], { mode: 'overwrite', frame: App.playhead, track: trackSel.value })); toast('Added ' + f.name); } })))); };
  q.addEventListener('input', show);
  const pick = el('button', { class: 'btn sm', onclick: async () => { const [d] = await host.openDialog({ title: 'Sound library folder', properties: ['openDirectory'] }) || []; if (!d) return; dir = d; try { localStorage.setItem('bf.soundLibrary', d); } catch (e) {} load(); } }, icon('folder'), 'Folder...');
  const box = el('div', { class: 'popup', style: 'position:fixed;right:20px;bottom:70px;width:440px;height:420px;z-index:60;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,0.6)' },
    el('div', { class: 'pane-head' }, el('span', { class: 'title' }, 'Sound library'), el('span', { class: 'grow' }), el('button', { class: 'btn sm', onclick: () => close() }, 'Close')),
    el('div', { style: 'display:flex;gap:6px;padding:6px 8px' }, pick, q), el('div', { style: 'display:flex;gap:6px;align-items:center;padding:0 8px 6px' }, el('span', { class: 'hint' }, 'Place on'), trackSel, info), listEl);
  function close() { if (audio) audio.pause(); box.remove(); App._lib = null; }
  App._lib = { close }; document.body.append(box); fillTracks(); load();
};
App.registerPage('audio', {
  label: 'Audio', panelState: {},
  panels: [{ id: 'meters', label: 'Meters', icon: 'audio' }, { id: 'mixer', label: 'Mixer', icon: 'mic' }, { id: 'inspector', label: 'Inspector', icon: 'gear' }],
  mount() {
    const page = this; const st = { peakHold: {}, integ: { sum: 0, n: 0 } };
    const atracks = () => App.audioTracks();
    /* meter bridge */
    const bridge = el('div', { style: 'display:flex;gap:10px;height:100%;padding:8px 10px;align-items:stretch;overflow-x:auto' });
    const loud = el('div', { class: 'loud' });
    const metersPane = pane('Meters', el('div', { style: 'display:grid;grid-template-columns:minmax(0,1fr) 260px;height:100%' }, bridge, el('div', { style: 'border-left:1px solid var(--rule-soft)' }, loud)), { id: 'meters', actions: [el('button', { class: 'btn sm outline', onclick: () => { st.integ = { sum: 0, n: 0 }; st.maxPeak = -Infinity; } }, 'Reset loudness')] });
    const meterEls = {};
    function buildBridge() {
      const mk = (id, label) => { const l = el('div', { class: 'lvl' }), r = el('div', { class: 'lvl' }), pl = el('div', { class: 'pk' }), pr = el('div', { class: 'pk' });
        meterEls[id] = { l, r, pl, pr };
        return el('div', { style: 'display:flex;flex-direction:column;align-items:center;gap:4px;min-width:34px' }, el('div', { style: 'display:flex;gap:2px;flex:1;min-height:0' }, el('div', { class: 'meter', style: 'width:10px' }, l, pl), el('div', { class: 'meter', style: 'width:10px' }, r, pr)), el('span', { class: 'mono', style: 'font-size:10px;color:var(--muted)' }, label)); };
      const scale = el('div', { style: 'display:flex;flex-direction:column;justify-content:space-between;font:10px var(--font-mono);color:var(--dim);padding-bottom:16px;text-align:right' }, ...['0', '-6', '-12', '-24', '-40', '-60'].map(t => el('span', null, t)));
      bridge.replaceChildren(scale, ...atracks().map(t => mk(t.id, t.id)), ...(App.tl().buses || []).map(b => mk('sub:' + b.id, b.name)), el('span', { style: 'width:1px;background:var(--rule)' }), mk('master', 'Bus 1'));
    }
    /* audio timeline */
    const tl = App.Timeline({ kinds: ['audio'], trackH: { audio: 84 } });
    const tools = el('div', { class: 'toolbar' }), recTrack = el('select', { class: 'field', title: 'Track to record on' });
    const fillRec = () => { const v = recTrack.value; recTrack.replaceChildren(...atracks().map(t => el('option', { value: t.id, selected: t.id === v }, t.name))); };
    const renderTools = () => tools.replaceChildren(
      el('span', { class: 'tc mono', style: 'font-size:18px;min-width:130px' }, fmtTC(App.playhead, App.fps())),
      iconBtn('start', 'Go to start', () => App.setPlayhead(0)), iconBtn('stop', 'Stop', () => Engine.pause()), iconBtn(Engine.playing ? 'pause' : 'play', 'Play/Pause (Space)', () => Engine.toggle()),
      iconBtn('loop', 'Loop', () => { Engine.loop = !Engine.loop; renderTools(); }, { lit: Engine.loop }),
      el('span', { class: 'sep' }),
      iconBtn('select', 'Selection (A)', () => { App.tool = 'select'; App.emit('tool'); }, { lit: App.tool === 'select' }), iconBtn('blade', 'Razor (B)', () => { App.tool = 'blade'; App.emit('tool'); }, { lit: App.tool === 'blade' }),
      iconBtn('cut', 'Split at playhead (Ctrl+B)', () => App.commit('split', () => App.splitAt(App.playhead, App.sel.clips.size ? App.linkedIds(App.sel.clips) : null))),
      el('span', { class: 'grow' }), timelinePickerEl,
      recTrack, el('button', { class: 'btn sm' + (App.recorder ? ' danger' : ''), title: 'Record a voiceover from the microphone onto the chosen track while the timeline plays (press again to stop)', onclick: () => App.toggleRecord(recTrack.value) }, icon('mic'), App.recorder ? 'Stop' : 'Rec'),
      el('button', { class: 'btn sm', onclick: () => App.soundLibrary() }, icon('folder'), 'Sounds'),
      el('button', { class: 'btn sm', title: 'Text to speech: generate a voice line from typed words', onclick: () => AI.speechDialog() }, 'Speech'),
      el('button', { class: 'btn sm', onclick: () => App.commit('add track', () => App.addTrack('audio', true)) }, icon('plus'), 'Audio track'),
      iconBtn('zoomout', 'Zoom out', () => tl.zoom(0.7)), iconBtn('zoomin', 'Zoom in', () => tl.zoom(1.4)), iconBtn('fit', 'Zoom to fit', () => tl.fit()));
    const timelinePickerEl = timelinePicker();
    const tlPane = pane('Audio timeline', el('div', { style: 'display:flex;flex-direction:column;height:100%' }, tools, el('div', { style: 'flex:1;min-height:0' }, tl)), { noHead: true });
    /* mixer */
    const mixer = el('div', { class: 'mixer' });
    const mixerPane = pane('Mixer', mixer, { id: 'mixer', actions: [el('button', { class: 'btn sm', title: 'A submix bus: route tracks to it, give it FX and a fader', onclick: () => { App.commit('add bus', () => { const tl = App.tl(); tl.buses = tl.buses || []; let n = 1; while (tl.buses.some(b => b.id === 'S' + n)) n++; tl.buses.push({ id: 'S' + n, name: `Sub ${n}`, volume: 0 }); }); Engine.applyMix(); buildBridge(); buildMixer(); } }, icon('plus'), 'Sub bus')] });
    let pushed = false; const pre = () => { if (!pushed) { App.undoStack.push({ label: 'mix', s: snapshot() }); App.redoStack = []; pushed = true; } };
    const fin = () => { pushed = false; App.markDirty(); };
    function strip(id, name, get, set, opts = {}) {
      const db = el('span', { class: 'db' });
      const fader = el('input', { type: 'range', class: 'vfader', min: -60, max: 12, step: 0.1, title: 'Level (double-click for 0 dB)' });
      fader.value = get().volume || 0; db.textContent = `${Number(fader.value).toFixed(1)} dB`;
      fader.addEventListener('input', () => { pre(); set({ volume: Number(fader.value) }); db.textContent = `${Number(fader.value).toFixed(1)} dB`; Engine.applyMix(); });
      fader.addEventListener('change', fin); fader.addEventListener('dblclick', () => { pre(); set({ volume: 0 }); fader.value = 0; db.textContent = '0.0 dB'; Engine.applyMix(); fin(); });
      const l = el('div', { class: 'lvl' }), r = el('div', { class: 'lvl' }), pl = el('div', { class: 'pk' }), pr = el('div', { class: 'pk' });
      meterEls['strip_' + id] = { l, r, pl, pr };
      const kids = [el('div', { class: 'sname', title: name }, name), (() => { const b = el('button', { class: 'chip' + (AFX.active(get().fx) ? ' lit' : ''), title: 'EQ, dynamics, echo and reverb', style: 'margin:2px 0', onclick: () => AFX.panel(get(), name, () => { Engine.applyMix(); b.classList.toggle('lit', AFX.active(get().fx)); }) }, 'FX'); return b; })()];
      if (!opts.master && !opts.sub) { // tracks; a submix bus has no pan, mute, solo or output (paragraph 8-5)
        const pan = el('input', { type: 'range', class: 'pan', min: -100, max: 100, step: 1, title: 'Pan (double-click to centre)' }); pan.value = get().pan || 0;
        const pv = el('span', { class: 'mono', style: 'font-size:10px;color:var(--dim)' }); const pTxt = () => { const v = Number(pan.value); pv.textContent = v === 0 ? 'C' : v < 0 ? `L${-v}` : `R${v}`; }; pTxt();
        pan.addEventListener('input', () => { pre(); set({ pan: Number(pan.value) }); pTxt(); Engine.applyMix(); }); pan.addEventListener('change', fin);
        pan.addEventListener('dblclick', () => { pre(); set({ pan: 0 }); pan.value = 0; pTxt(); Engine.applyMix(); fin(); });
        const t = get();
        const m = el('button', { class: 'm' + (t.mute ? ' on' : ''), title: 'Mute', onclick: () => { pre(); set({ mute: !get().mute }); fin(); m.classList.toggle('on', get().mute); Engine.applyMix(); App.emit('timeline'); } }, 'M');
        const s = el('button', { class: 's' + (t.solo ? ' on' : ''), title: 'Solo', onclick: () => { pre(); set({ solo: !get().solo }); fin(); s.classList.toggle('on', get().solo); Engine.applyMix(); App.emit('timeline'); } }, 'S');
        const buses = App.tl().buses || [], out = el('select', { class: 'field', title: 'Output: the main bus or a submix bus', style: 'width:100%;font-size:10px;padding:1px' }, [['', 'Main'], ...buses.map(b => [b.id, b.name])].map(([v, n]) => el('option', { value: v, selected: (t.bus || '') === v }, n)));
        out.addEventListener('change', () => { pre(); set({ bus: out.value || undefined }); fin(); Engine.applyMix(); });
        kids.push(el('span', { class: 'mono', style: 'font-size:10px;color:var(--dim)' }, 'Pan'), pan, pv, el('div', { class: 'btns' }, m, s), out);
      } else if (opts.sub) kids.push(el('button', { class: 'btn sm', title: 'Remove this submix bus (its tracks go to the main bus)', style: 'margin:14px 0 4px', onclick: () => { App.commit('remove bus', () => { const tl = App.tl(); tl.buses = tl.buses.filter(b => b.id !== opts.sub); for (const t of tl.tracks) if (t.bus === opts.sub) delete t.bus; }); Engine.applyMix(); buildBridge(); buildMixer(); } }, 'Remove'));
      else kids.push(el('span', { class: 'mono', style: 'font-size:10px;color:var(--dim);padding:22px 0 6px' }, 'Main out'));
      kids.push(el('div', { class: 'fader-area' }, fader, el('div', { class: 'meter' }, l, pl), el('div', { class: 'meter' }, r, pr)), db);
      return el('div', { class: 'strip' + (opts.master ? ' master' : '') + (opts.sub ? ' master' : '') }, kids);
    }
    function buildMixer() {
      const tlx = App.tl(); tlx.master = tlx.master || { volume: 0 };
      mixer.replaceChildren(...atracks().map(t => strip(t.id, t.name, () => t, o => Object.assign(t, o))), ...(tlx.buses || []).map(b => strip('sub:' + b.id, b.name, () => b, o => Object.assign(b, o), { sub: b.id })), strip('master', 'Bus 1', () => tlx.master, o => Object.assign(tlx.master, o), { master: true }));
    }
    /* inspector for selected audio clip */
    const insp = App.Inspector(); const inspPane = pane('Inspector', insp, { id: 'inspector' });
    /* layout */
    const root = el('div', { class: 'page', style: { gridTemplateColumns: 'minmax(0,1fr) auto 300px', gridTemplateRows: '170px minmax(0,1fr)' } }, metersPane, tlPane, mixerPane, inspPane);
    metersPane.style.gridColumn = '1 / span 3';
    page.applyPanels = () => {
      const P = page.panelState, me = P.meters !== false, mx = P.mixer !== false, i = P.inspector !== false;
      metersPane.hidden = !me; mixerPane.hidden = !mx; inspPane.hidden = !i;
      root.style.gridTemplateColumns = `minmax(0,1fr)${mx ? ' auto' : ''}${i ? ' 300px' : ''}`; root.style.gridTemplateRows = me ? '170px minmax(0,1fr)' : 'minmax(0,1fr)';
      metersPane.style.gridColumn = `1 / span ${1 + mx + i}`;
    };
    /* metering loop */
    const toPct = v => { const d = gainToDb(v); return clamp((d + 60) / 60, 0, 1) * 100; };
    let raf = 0;
    const meterTick = () => {
      const lv = Engine.levels(), now = performance.now();
      const setM = (key, pair) => { const m = meterEls[key]; if (!m) return; const hold = st.peakHold[key] || (st.peakHold[key] = [{ v: 0, t: 0 }, { v: 0, t: 0 }]);
        [[m.l, m.pl, 0], [m.r, m.pr, 1]].forEach(([bar, pk, i]) => { const v = pair[i] || 0; bar.style.height = toPct(v) + '%'; if (v >= hold[i].v || now - hold[i].t > 1500) { hold[i] = { v, t: now }; } pk.style.bottom = toPct(hold[i].v) + '%'; pk.style.display = hold[i].v > 0.001 ? '' : 'none'; }); };
      for (const t of atracks()) { const p = lv.tracks[t.id] || [0, 0]; setM(t.id, p); setM('strip_' + t.id, p); }
      for (const b of App.tl().buses || []) { const p = lv.tracks['sub:' + b.id] || [0, 0]; setM('sub:' + b.id, p); setM('strip_sub:' + b.id, p); }
      setM('master', lv.master); setM('strip_master', lv.master);
      const pk = Math.max(lv.master[0], lv.master[1]);
      if (Engine.playing && pk > 0) { const ms = pk * pk; st.integ.sum += ms; st.integ.n++; st.maxPeak = Math.max(st.maxPeak ?? -Infinity, gainToDb(pk)); }
      const mom = gainToDb(pk), integ = st.integ.n ? 10 * Math.log10(st.integ.sum / st.integ.n) - 3 : null;
      loud.replaceChildren(el('span', null, 'Peak now'), el('span', { class: 'v' }, Engine.playing ? `${mom.toFixed(1)}` : '--'), el('span', null, 'Peak max'), el('span', { class: 'v' }, st.maxPeak > -60 ? st.maxPeak.toFixed(1) : '--'),
        el('span', null, 'Integrated (approx LUFS)'), el('span', { class: 'v' }, integ != null ? integ.toFixed(1) : '--'), el('span', { style: 'grid-column:1/-1;font-size:11px;color:var(--dim)' }, 'Target for online delivery is about -14 LUFS. This readout is an RMS estimate, not a certified meter.'));
      raf = requestAnimationFrame(meterTick);
    };
    page.offs = [App.on('timeline', () => { if (!pushed) { buildBridge(); buildMixer(); fillRec(); } }), App.on('transport', renderTools), App.on('tool', renderTools), App.on('playhead', () => { const tc = tools.querySelector('.tc'); if (tc) tc.textContent = fmtTC(App.playhead, App.fps()); })];
    page.unkeys = App.bindKeys(App.timelineKeys());
    page.parts = [tl, insp, timelinePickerEl];
    page.after = () => { buildBridge(); buildMixer(); fillRec(); renderTools(); raf = requestAnimationFrame(meterTick); };
    page.stop = () => cancelAnimationFrame(raf);
    return root;
  },
  unmount() { this.stop(); this.offs.forEach(f => f()); this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); }
});
