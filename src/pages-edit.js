// Edit page (full editing) and Cut page (fast assembly), plus the clip inspector and effects library they share.
'use strict';

/* ---------- timeline picker (switch, create, rename, duplicate timelines) ---------- */
function timelinePicker() {
  const b = el('button', { class: 'btn sm outline', title: 'Timelines' });
  const upd = () => { b.replaceChildren(App.tl().name, el('span', { style: 'color:var(--dim)' }, '▾')); };
  b.addEventListener('click', e => {
    const r = b.getBoundingClientRect();
    contextMenu(r.left, r.bottom + 2, [
      ...(App.tlStack.length ? [{ label: `◂ Back to ${(App.project.timelines.find(t => t.id === App.tlStack[App.tlStack.length - 1]) || {}).name}`, on: () => App.openTimeline(App.tlStack[App.tlStack.length - 1], true) }, '-'] : []),
      ...App.project.timelines.filter(t => !t.compound).map(t => ({ label: (t.id === App.project.activeTimeline ? '● ' : '   ') + t.name, on: () => App.openTimeline(t.id) })),
      ...App.project.timelines.filter(t => t.compound).map(t => ({ label: (t.id === App.project.activeTimeline ? '● ' : '   ') + 'Cmp  ' + t.name, on: () => App.openTimeline(t.id) })),
      '-',
      { label: 'New timeline', on: async () => { const n = await prompt2('New timeline', 'Timeline name', `Timeline ${App.project.timelines.length + 1}`); if (!n) return; const t = newTimeline(n, App.project.fps); App.project.timelines.push(t); App.project.activeTimeline = t.id; App.markDirty(); App.updateTitle(); App.emit('timeline'); } },
      { label: 'Duplicate timeline', on: () => { const t = deepClone(App.tl()); t.id = uid('tl_'); t.name += ' copy'; for (const c of t.clips) { c.id = uid('c_'); if (c.type === 'graphics') c.compId = Graphics.cloneComp(c.compId); } App.project.timelines.push(t); App.project.activeTimeline = t.id; App.markDirty(); App.updateTitle(); App.emit('timeline'); } },
      { label: 'Rename timeline', on: async () => { const n = await prompt2('Rename timeline', 'Timeline name', App.tl().name); if (n) { App.tl().name = n; App.markDirty(); App.updateTitle(); App.emit('timeline'); } } },
      '-',
      { label: 'Export timeline as EDL...', on: () => Interchange.exportAs('edl') }, { label: 'Export timeline as Final Cut Pro XML...', on: () => Interchange.exportAs('fcpxml') },
      { label: 'Timeline transcription (text-based editing)...', on: () => STT.openTimeline() }, { label: 'Create subtitles from audio...', on: () => STT.subtitleDialog() },
      '-',
      { label: 'Export timeline as OpenTimelineIO...', on: () => Interchange.exportAs('otio') }, { label: 'Import timeline (EDL, FCPXML, OTIO)...', on: () => Interchange.importFile() },
      '-',
      { label: 'Delete timeline', danger: true, disabled: App.project.timelines.filter(t => !t.compound).length < 2 || App.project.timelines.some(t => t.clips.some(c => c.type === 'compound' && c.tlId === App.tl().id)), on: () => { const id = App.tl().id; App.project.timelines = App.project.timelines.filter(t => t.id !== id); App.project.activeTimeline = App.project.timelines[0].id; App.markDirty(); App.updateTitle(); App.emit('timeline'); } }
    ]);
  });
  const off = App.on('timeline', upd); upd(); b.destroy = off; return b;
}

/* ---------- inspector ---------- */
App.Inspector = () => {
  const box = el('div');
  let pushed = false; const pre = (label) => { if (!pushed) { App.undoStack.push({ label, s: snapshot() }); App.redoStack = []; pushed = true; } };
  const done = () => { pushed = false; App.markDirty(); App.emit('timeline'); };
  function render() {
    const clips = App.selectedClips();
    if (!clips.length) { box.replaceChildren(el('div', { class: 'empty' }, 'Select a clip to inspect it')); return; }
    const vc = clips.find(c => App.track(c.track).kind === 'video'), ac = clips.find(c => App.track(c.track).kind === 'audio'), sc = clips.find(c => App.track(c.track).kind === 'subtitle');
    const fps = App.fps(), parts = [];
    const head = vc || ac || sc;
    const name = el('input', { class: 'field', style: 'width:100%' }); name.value = App.clipName(head);
    name.addEventListener('change', () => { App.commit('rename', () => { for (const c of clips) c.name = name.value; }); });
    parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Clip', el('span', { class: 'grow' }), el('span', { class: 'mono', style: 'color:var(--dim);font-size:11px' }, `${clips.length} selected`)), name,
      el('dl', { class: 'kv', style: 'padding:6px 0 0' }, el('dt', null, 'Start'), el('dd', { class: 'mono' }, fmtTC(head.start, fps)), el('dt', null, 'Duration'), el('dd', { class: 'mono' }, fmtTC(head.dur, fps, 0)),
        head.type === 'media' ? [el('dt', null, 'Source in'), el('dd', { class: 'mono' }, fmtTC(head.in, fps, 0))] : null)));
    if (vc) {
      // values read at the playhead; a keyframed value is written as a key at the playhead
      const lf = () => clamp(App.playhead - vc.start, 0, vc.dur - 1);
      const vids = clips.filter(c => App.track(c.track).kind === 'video');
      const v = () => App.clipVideoAt(vc, lf());
      const setKey = (c, k, val, f) => { const ks = c.vkeys[k]; const i = ks.findIndex(q => q[0] === f); if (i >= 0) ks[i][1] = val; else { ks.push([f, val]); ks.sort((a, b) => a[0] - b[0]); } };
      const setV = (k, val, live) => {
        pre('transform');
        for (const c of vids) { if (App.KEYABLE.includes(k) && App.isKeyed(c, k)) setKey(c, k, val, clamp(App.playhead - c.start, 0, c.dur - 1)); else c.video = Object.assign(App.clipVideo(c), { [k]: val }); }
        Engine.request(); App.emit('timeline-visual'); if (!live) done();
      };
      const keyOpt = k => ({ has: () => !!(vc.vkeys && vc.vkeys[k] && vc.vkeys[k].some(q => q[0] === lf())), toggle: () => App.commit('keyframe', () => {
        for (const c of vids) { const f = clamp(App.playhead - c.start, 0, c.dur - 1), cur = App.propAt(c, k, f); c.vkeys = c.vkeys || {}; const ks = c.vkeys[k] = c.vkeys[k] || [];
          const i = ks.findIndex(q => q[0] === f); if (i >= 0) ks.splice(i, 1); else { ks.push([f, cur]); ks.sort((a, b) => a[0] - b[0]); }
          if (!ks.length) { delete c.vkeys[k]; App.propSet(c, k, cur); } }
      }), menu: e => { // right-click a lit diamond: how the value moves on to the next keyframe
        if (!(vc.vkeys && vc.vkeys[k] && vc.vkeys[k].some(q => q[0] === lf()))) return toast('Right-click a keyframe (a lit diamond) to set its easing');
        contextMenu(e.clientX, e.clientY, [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in and out'], ['hold', 'Hold']].map(([ez, label]) => ({ label: ((vc.vkeys[k].find(q => q[0] === lf())[2] || 'linear') === ez ? '● ' : '   ') + label, on: () => App.commit('easing', () => { for (const c of vids) { const q = (c.vkeys && c.vkeys[k] || []).find(q => q[0] === clamp(App.playhead - c.start, 0, c.dur - 1)); if (q) q[2] = ez; } }) })));
      } });
      const flip = el('div', { class: 'toggle' + (v().flipH ? ' on' : '') }, el('span', null, 'Flip horizontal'), el('span', { class: 'state' }, v().flipH ? 'On' : 'Off'));
      flip.addEventListener('click', () => { setV('flipH', !v().flipH, false); render(); });
      parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Transform', el('span', { class: 'grow' }), el('button', { class: 'btn sm', onclick: () => App.curveEditor(clips[0].id) }, 'Curves'), el('button', { class: 'btn sm', onclick: () => { App.commit('reset transform', () => { for (const c of clips) { if (c.video) Object.assign(c.video, { zoom: 1, x: 0, y: 0, rotation: 0, opacity: 100, flipH: false }); if (c.vkeys) for (const k of ['zoom', 'x', 'y', 'rotation', 'opacity']) delete c.vkeys[k]; } }); render(); } }, 'Reset')),
        App.numProp('Zoom', () => v().zoom, (x, l) => setV('zoom', x, l), { min: 0.05, max: 10, step: 0.01, def: 1, key: keyOpt('zoom') }),
        App.numProp('Position X', () => v().x, (x, l) => setV('x', x, l), { min: -8000, max: 8000, rmin: -App.project.width, rmax: App.project.width, step: 1, dec: 0, def: 0, key: keyOpt('x') }),
        App.numProp('Position Y', () => v().y, (x, l) => setV('y', x, l), { min: -8000, max: 8000, rmin: -App.project.height, rmax: App.project.height, step: 1, dec: 0, def: 0, key: keyOpt('y') }),
        App.numProp('Rotation', () => v().rotation, (x, l) => setV('rotation', x, l), { min: -360, max: 360, step: 0.1, dec: 1, def: 0, key: keyOpt('rotation') }),
        App.numProp('Opacity', () => v().opacity, (x, l) => setV('opacity', x, l), { min: 0, max: 100, step: 1, dec: 0, def: 100, key: keyOpt('opacity') }), flip,
        el('p', { class: 'hint', style: 'margin:6px 0 0' }, 'The diamond sets a keyframe at the playhead. Right-click a lit diamond to ease the move to the next keyframe.')),
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Video fades'),
          App.numProp('Fade in (fr)', () => v().fadeIn, (x, l) => setV('fadeIn', Math.round(Math.min(x, vc.dur)), l), { min: 0, max: 100000, rmax: Math.max(1, vc.dur), step: 1, dec: 0, def: 0 }),
          App.numProp('Fade out (fr)', () => v().fadeOut, (x, l) => setV('fadeOut', Math.round(Math.min(x, vc.dur)), l), { min: 0, max: 100000, rmax: Math.max(1, vc.dur), step: 1, dec: 0, def: 0 })));
      if (App.isStereo(vc)) { // stereo 3D: the distance between the eyes, and which eye is which
        const s3 = () => (vc.stereo3d = vc.stereo3d || { conv: 0, swap: false });
        parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Stereo 3D'),
          App.numProp('Convergence (px)', () => (vc.stereo3d && vc.stereo3d.conv) || 0, (x, l) => { pre('convergence'); s3().conv = x; Engine.request(); if (!l) done(); }, { min: -200, max: 200, step: 0.5, dec: 1, def: 0 }),
          el('div', { class: 'toggle' + (vc.stereo3d && vc.stereo3d.swap ? ' on' : ''), onclick: () => App.commit('swap eyes', () => { s3().swap = !s3().swap; }) }, el('span', null, 'Swap eyes'), el('span', { class: 'state' }, vc.stereo3d && vc.stereo3d.swap ? 'On' : 'Off')),
          el('div', { class: 'hint' }, `Right eye: ${(App.media(App.media(vc.mediaId).stereoR) || {}).name}. Positive convergence moves the picture behind the screen.`)));
      }
      const vm = vc.type === 'media' ? App.media(vc.mediaId) : null;
      if (vm && vm.kind === 'video') { // stabilization: analyse the clip's motion, then smooth it
        const stb = vc.stab, prog = el('span', { class: 'mono', style: 'font-size:11px;color:var(--dim)' }, stb && stb.path ? `${stb.path.length} frames analysed` : 'Not analysed');
        const analyse = async () => { if (App._stabBusy) return; App._stabBusy = true; const before = snapshot();
          try { vc.stab = { ...Stab.defaults(), ...(vc.stab || {}), on: true }; await Stab.analyze(vc, p => { prog.textContent = `Analysing ${p}%`; Engine.request(); });
            App.undoStack.push({ label: 'stabilize', s: before }); App.redoStack = []; App.markDirty(); toast('Stabilized ' + App.clipName(vc)); }
          catch (e) { toast('Stabilization failed: ' + e.message); } finally { App._stabBusy = false; App.emit('timeline'); Engine.request(); } };
        const sec = [el('div', { class: 'section-head' }, 'Stabilization'), el('div', { style: 'display:flex;align-items:center;gap:6px;margin:4px 0' },
          el('button', { class: 'btn sm outline', onclick: analyse }, 'Stabilize'), prog, el('span', { style: 'flex:1' }),
          stb ? el('button', { class: 'chip' + (stb.on !== false ? ' lit' : ''), onclick: () => App.commit('stabilization on/off', () => { stb.on = stb.on === false; }) }, stb.on !== false ? 'On' : 'Off') : '',
          stb ? iconBtn('trash', 'Remove stabilization', () => App.commit('remove stabilization', () => { delete vc.stab; })) : '')];
        if (stb && stb.path) {
          const modeSel = el('select', { class: 'field' }, Stab.MODES.map(([v, t]) => el('option', { value: v, selected: stb.mode === v }, t)));
          modeSel.addEventListener('change', () => App.commit('stabilization mode', () => { stb.mode = modeSel.value; }));
          const chip = (k, t) => el('button', { class: 'chip' + (stb[k] ? ' lit' : ''), onclick: () => App.commit('stabilization ' + t.toLowerCase(), () => { stb[k] = !stb[k]; }) }, t);
          sec.push(el('div', { style: 'display:flex;align-items:center;gap:6px;margin:4px 0' }, el('span', { class: 'hint', style: 'width:70px' }, 'Mode'), modeSel, chip('lock', 'Camera lock'), chip('zoom', 'Zoom')),
            ...[['Cropping ratio', 'crop', 0.5, 1, 0.9], ['Smooth', 'smooth', 0, 1, 0.25], ['Strength', 'strength', 0, 1, 1]].map(([label, k, min, max, def]) =>
              App.numProp(label, () => stb[k] ?? def, (x, l) => { pre('stabilization'); stb[k] = x; Engine.request(); if (!l) done(); }, { min, max, step: 0.01, dec: 2, def })));
        }
        parts.push(el('div', { class: 'section' }, sec));
      }
      if (vc.fx && vc.fx.length) { // the clip's effects, top to bottom in the order they run
        const sec = [el('div', { class: 'section-head' }, 'Effects')];
        vc.fx.forEach((e, i) => { const d = FX.LIST[e.type]; if (!d) return;
          const move = dd => App.commit('move effect', () => { const j = i + dd; if (j < 0 || j >= vc.fx.length) return; [vc.fx[i], vc.fx[j]] = [vc.fx[j], vc.fx[i]]; });
          sec.push(el('div', { style: 'display:flex;align-items:center;gap:6px;margin:6px 0 2px' }, el('span', { style: 'flex:1;font-weight:600' }, d.label),
            el('button', { class: 'chip' + (e.on !== false ? ' lit' : ''), onclick: () => { App.commit('effect on/off', () => { e.on = e.on === false; }); } }, e.on !== false ? 'On' : 'Off'),
            iconBtn('up', 'Earlier', () => move(-1)), iconBtn('down', 'Later', () => move(1)), iconBtn('trash', 'Remove effect', () => App.commit('remove effect', () => { vc.fx.splice(i, 1); }))),
            ...d.params.map(([k, label, min, max, def, step]) => App.numProp(label, () => e.p[k], (x, l) => { pre('effect'); e.p[k] = x; Engine.request(); App.emit('timeline-visual'); if (!l) done(); }, { min, max, step, dec: step >= 1 ? 0 : step >= 0.01 ? 2 : 4, def })));
        });
        parts.push(el('div', { class: 'section' }, sec));
      }
      const compSel = el('select', { class: 'field' }, App.COMPOSITES.map(k => el('option', { value: k, selected: (v().comp || 'normal') === k }, App.COMPOSITE_NAMES[k])));
      compSel.addEventListener('change', () => setV('comp', compSel.value, false));
      parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Composite'), el('div', { class: 'prop' }, el('span', null, 'Composite mode'), compSel, el('span'), el('span'))));
      parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Cropping'),
        ...[['Crop left', 0], ['Crop right', 1], ['Crop top', 2], ['Crop bottom', 3]].map(([lab, i]) => App.numProp(lab, () => (v().crop || [0, 0, 0, 0])[i] * 100, (x, l) => { pre('crop'); for (const c of vids) { const k = 'crop' + i; if (App.isKeyed(c, k)) setKey(c, k, x / 100, clamp(App.playhead - c.start, 0, c.dur - 1)); else App.propSet(c, k, x / 100); } Engine.request(); App.emit('timeline-visual'); if (!l) done(); }, { key: keyOpt('crop' + i), min: 0, max: 50, step: 0.5, dec: 1, def: 0 })),
        App.numProp('Softness', () => (v().cropSoft || 0) * 100, (x, l) => setV('cropSoft', x / 100, l), { min: 0, max: 30, step: 0.5, dec: 1, def: 0 })));
      if (vc.type === 'gen') { // generator settings
        const s = [el('div', { class: 'section-head' }, 'Generator: ' + App.GENERATORS[vc.gen])], upd = () => { Engine.request(); App.emit('timeline-visual'); };
        if (vc.gen === 'gradient') ['Top left', 'Top right', 'Bottom left', 'Bottom right'].forEach((lab, i) => { const inp = el('input', { type: 'color', value: vc.colors[i] }); inp.addEventListener('input', () => { pre('generator'); vc.colors[i] = inp.value; upd(); }); inp.addEventListener('change', done); s.push(el('div', { class: 'prop' }, el('span', null, lab), inp, el('span'), el('span'))); });
        if (vc.gen === 'window') { const sh = el('select', { class: 'field' }, [['circle', 'Circle'], ['rect', 'Square']].map(([v2, t]) => el('option', { value: v2, selected: vc.shape === v2 }, t))); sh.addEventListener('change', () => { pre('generator'); vc.shape = sh.value; upd(); done(); });
          s.push(el('div', { class: 'prop' }, el('span', null, 'Shape'), sh, el('span'), el('span')), App.numProp('Size', () => vc.size, (x, l) => { pre('generator'); vc.size = x; upd(); if (!l) done(); }, { min: 0.02, max: 2, step: 0.01, def: 0.5 }), App.numProp('Softness', () => vc.soft, (x, l) => { pre('generator'); vc.soft = x; upd(); if (!l) done(); }, { min: 0, max: 1, step: 0.01, def: 0.15 })); }
        parts.push(el('div', { class: 'section' }, s));
      }
      if (vc.type === 'solid') { const col = el('input', { type: 'color', value: vc.color || '#000000' }); col.addEventListener('input', () => { pre('color'); vc.color = col.value; Engine.request(); App.emit('timeline-visual'); }); col.addEventListener('change', done); parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Generator'), el('div', { class: 'prop' }, el('span', null, 'Color'), col, el('span'), el('span')))); }
      if (vc.type === 'graphics') {
        const comp = Graphics.comp(vc.compId), tn = comp && comp.nodes.find(n => n.type === 'Text');
        const s = [el('div', { class: 'section-head' }, 'Title')];
        if (tn) { s.push(...Graphics.textControls(comp, tn, () => clamp(App.playhead - vc.start, 0, vc.dur - 1), render));
          // animation presets (Text+ style), as keyframes over the clip's first and last frames
          const an = tn.anim || { in: 'none', out: 'none', len: Math.round(App.fps() / 2) }, names = [['none', 'None'], ['fade', 'Fade'], ['slideUp', 'Slide up'], ['slideLeft', 'Slide left'], ['zoom', 'Zoom'], ['typewriter', 'Typewriter']];
          const pick = k => { const sl = el('select', { class: 'field' }, names.map(([v, t]) => el('option', { value: v, selected: an[k] === v }, t))); sl.addEventListener('change', () => { App.commit('title animation', () => Graphics.animate(comp, tn, vc.dur, { ...an, [k]: sl.value })); Engine.request(); render(); }); return el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, k === 'in' ? 'In' : 'Out'), sl); };
          s.push(el('div', { class: 'section-head', style: 'margin:10px 0 4px' }, 'Animation'), pick('in'), pick('out'), App.numProp('Length (s)', () => an.len / App.fps(), (x, l) => { if (l) return; App.commit('title animation', () => Graphics.animate(comp, tn, vc.dur, { ...an, len: x * App.fps() })); Engine.request(); render(); }, { min: 0.1, max: 5, step: 0.1, dec: 1, def: 0.5 }));
          s.push(el('p', { class: 'hint' }, 'Presets set keyframes on the title; after trimming the clip, pick the preset again to refit them.')); }
        s.push(el('button', { class: 'btn outline sm', style: 'margin-top:6px', onclick: () => App.showPage('graphics') }, icon('graphics'), 'Open in graphics'));
        parts.push(el('div', { class: 'section' }, s));
      }
    }
    if (ac) {
      const a = () => App.clipAudio(ac), setA = (k, val, live) => { pre('audio'); for (const c of clips.filter(c => App.track(c.track).kind === 'audio')) c.audio = Object.assign(App.clipAudio(c), { [k]: val }); App.emit('timeline-visual'); if (!live) done(); };
      parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Audio'),
        App.numProp('Clip gain dB', () => a().gain, (x, l) => setA('gain', x, l), { min: -60, max: 24, step: 0.1, dec: 1, def: 0 }),
        App.numProp('Fade in (fr)', () => a().fadeIn, (x, l) => setA('fadeIn', Math.round(Math.min(x, ac.dur)), l), { min: 0, max: 100000, rmax: Math.max(1, ac.dur), step: 1, dec: 0, def: 0 }),
        App.numProp('Fade out (fr)', () => a().fadeOut, (x, l) => setA('fadeOut', Math.round(Math.min(x, ac.dur)), l), { min: 0, max: 100000, rmax: Math.max(1, ac.dur), step: 1, dec: 0, def: 0 })));
    }
    const mc = [vc, ac].find(c => c && c.type === 'media');
    if (mc) {
      const sp = el('input', { class: 'field num', type: 'number', min: 1, max: 10000, value: mc.speed || 100, style: 'width:90px' });
      sp.addEventListener('change', () => App.setClipSpeed([mc.id], Number(sp.value) || 100));
      const tog = (label, on, fn) => { const t = el('div', { class: 'toggle' + (on ? ' on' : '') }, el('span', null, label), el('span', { class: 'state' }, on ? 'On' : 'Off')); t.addEventListener('click', fn); return t; };
      const segs = App.retimeSegments(mc);
      const retimeRows = segs ? segs.map((s, k) => {
        const inp = el('input', { class: 'field num', type: 'number', min: 1, max: 10000, value: Math.round(s.sp * 100), style: 'width:80px' });
        inp.addEventListener('change', () => App.setSectionSpeed(mc, k, Number(inp.value) || 100));
        return el('div', { class: 'prop', style: 'grid-template-columns:96px auto auto 1fr' }, el('span', { class: 'mono' }, fmtTC(Math.round(s.t0), fps, 0)), inp, el('span', { class: 'hint' }, '%'),
          k ? el('button', { class: 'btn sm', title: 'Remove this speed point', onclick: () => App.removeSpeedPoint(mc, k) }, 'Remove') : el('span'));
      }) : [];
      parts.push(el('div', { class: 'section', style: 'display:grid;gap:4px' }, el('div', { class: 'section-head' }, 'Speed'),
        segs ? null : el('div', { class: 'prop', style: 'grid-template-columns:96px auto 1fr' }, el('span', null, 'Speed (%)'), sp, el('span', { class: 'hint' }, 'Ripples the track')),
        (() => { const rs = el('select', { class: 'field' }, App.RETIME_PROCS.map(([v, t]) => el('option', { value: v, selected: (mc.retimeProc || 'nearest') === v }, t)));
          rs.addEventListener('change', () => App.commit('retime process', () => { for (const id of App.linkedIds([mc.id])) { const x = App.clip(id); if (x) x.retimeProc = rs.value; } }));
          return el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Retime process'), rs); })(),
        segs ? null : tog('Reverse', !!mc.reverse, () => App.setClipSpeed([mc.id], mc.speed || 100, { reverse: !mc.reverse })),
        segs ? null : tog('Freeze frame', !!mc.freeze, () => App.commit('freeze', () => { for (const id of App.linkedIds([mc.id])) { const x = App.clip(id); if (x) x.freeze = !mc.freeze; } })),
        el('div', { class: 'section-head', style: 'margin:6px 0 2px' }, 'Retime', el('span', { class: 'grow' }), segs ? el('button', { class: 'btn sm', onclick: () => App.clearRetime(mc) }, 'Reset') : null),
        ...retimeRows,
        el('button', { class: 'btn outline sm', style: 'justify-self:start', onclick: () => { if (App.playhead <= mc.start || App.playhead >= mc.start + mc.dur - 1) return toast('Park the playhead inside the clip first'); App.addSpeedPoint(mc); } }, icon('plus'), 'Speed point at playhead'),
        el('p', { class: 'hint', style: 'margin:0' }, 'Speed points split the clip into sections, each with its own speed. Later clips move to make room.')));
    }
    if (sc) {
      const ta = el('textarea', { class: 'field', style: 'width:100%;min-height:80px' }); ta.value = sc.text || '';
      ta.addEventListener('input', () => { pre('subtitle text'); sc.text = ta.value; Engine.request(); App.emit('timeline-visual'); }); ta.addEventListener('change', done);
      parts.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Subtitle'), ta, el('p', { class: 'hint', style: 'margin:6px 0 0' }, 'Trim the clip on the subtitle track to set when it shows.')));
    }
    box.replaceChildren(...parts);
  }
  const offs = [App.on('selection', render), App.on('timeline', () => { if (!pushed) render(); }),
    App.on('playhead', () => { if (!pushed && App.selectedClips().some(c => c.vkeys && Object.keys(c.vkeys).length)) render(); })]; render();
  box.destroy = () => offs.forEach(f => f()); return box;
};

/* ---------- effects library ---------- */
function effectsLibrary(getTimelineEl) {
  const fps = () => App.fps();
  const nearestCut = (kind = 'video') => {
    const c = App.selectedClips().find(c => App.track(c.track).kind === kind) || App.tl().clips.find(c => App.track(c.track).kind === kind && App.playhead >= c.start && App.playhead < c.start + c.dur);
    if (!c) return null; const tl = App.tl();
    const prev = tl.clips.find(o => o.track === c.track && o.start + o.dur === c.start), next = tl.clips.find(o => o.track === c.track && o.start === c.start + c.dur);
    const dIn = Math.abs(App.playhead - c.start), dOut = Math.abs(App.playhead - (c.start + c.dur));
    if (prev && (!next || dIn <= dOut)) return { track: c.track, at: c.start }; if (next) return { track: c.track, at: c.start + c.dur }; return null;
  };
  const item = (ic, name, desc, fn) => el('div', { class: 'job', style: 'cursor:pointer;margin:6px 8px', onclick: fn }, el('div', { class: 'jt' }, el('span', { style: 'display:flex;gap:6px;align-items:center' }, icon(ic), name)), el('div', { class: 'jp', style: 'white-space:normal' }, desc));
  return el('div', null,
    el('div', { class: 'section-head', style: 'margin:0' }, 'Video transitions'),
    item('dissolve', 'Cross dissolve', 'Blends into the next clip at the cut nearest the playhead on the selected clip\'s track (1 s).', () => { const c = nearestCut(); if (!c) return toast('Select a clip that touches another clip'); App.addTransition(c.track, c.at, fps()); }),
    item('fade', 'Exposure flash', 'The picture flickers bright into the cut nearest the playhead, dips for a frame, then flashes overexposed and settles (about a quarter of a second).', () => { const c = nearestCut(); if (!c) return toast('Select a clip that touches another clip'); App.addTransition(c.track, c.at, fps(), 'flash'); }),
    ...[['fade', 'dipBlack', 'Dip to black', 'Fades out to black and back in at the cut.'], ['fade', 'dipWhite', 'Dip to white', 'Fades out to white and back in at the cut.'],
      ['insert', 'wipe', 'Wipe', 'The next clip is revealed from left to right.'], ['append', 'slide', 'Slide', 'The next clip slides in from the right over the current one.'], ['overwrite', 'push', 'Push', 'The next clip pushes the current one out to the left.'], ...App.MASK_TRANSITIONS.map(([k, label, desc]) => ['insert', k, label, desc])]
      .map(([ic, name, label, desc]) => item(ic, label, desc + ' Applies at the cut nearest the playhead (1 s).', () => { const c = nearestCut(); if (!c) return toast('Select a clip that touches another clip'); App.addTransition(c.track, c.at, fps(), name); })),
    item('fade', 'Fade in and out', 'Fades the selected clips in and out over half a second.', () => { if (!App.sel.clips.size) return toast('Select clips first'); App.commit('fade in and out', () => { for (const c of App.selectedClips()) { const k = App.track(c.track).kind; if (k === 'subtitle') continue; c[k === 'video' ? 'video' : 'audio'] = Object.assign(k === 'video' ? App.clipVideo(c) : App.clipAudio(c), { fadeIn: Math.min(c.dur, Math.round(fps() / 2)), fadeOut: Math.min(c.dur, Math.round(fps() / 2)) }); } }); }),
    el('div', { class: 'section-head', style: 'margin:0' }, 'Video effects'),
    ...FX.CATS.flatMap(([cat, ks]) => [el('div', { class: 'hint', style: 'margin:10px 8px 0' }, cat), ...ks.map(k => [k, FX.LIST[k]]).map(([k, d]) => item('color', d.label, d.key ? 'Makes the key colour transparent on the selected clips, so the track below shows through; set it up in the Inspector.' : 'Adds the effect to the selected video clips; set it up in the Inspector.', () => {
      const vids = App.selectedClips().filter(c => App.track(c.track).kind === 'video' && c.type !== 'sub' && !(d.key && c.type === 'adjust')); if (!vids.length) return toast(d.key ? 'Select video clips (not adjustment clips) first' : 'Select video clips first');
      App.commit('add effect', () => { for (const c of vids) c.fx = [...(c.fx || []), FX.newFx(k)]; }); App.emit('selection'); }))]),
    el('div', { class: 'section-head', style: 'margin:0' }, 'Audio transitions'),
    item('audio', 'Crossfade', 'Fades the outgoing audio out while the next fades in, at the audio cut nearest the playhead (1 s).', () => { const c = nearestCut('audio'); if (!c) return toast('Select an audio clip that touches another clip'); App.addTransition(c.track, c.at, fps(), 'crossfade'); }),
    el('div', { class: 'section-head', style: 'margin:0' }, 'Subtitles'),
    item('text', 'Subtitle', 'A 2 s subtitle at the playhead on the subtitle track.', () => App.addSubtitle()),
    item('import', 'Import SRT', 'Places every subtitle from a SubRip file on the subtitle track.', () => App.importSRT()),
    item('deliver', 'Export SRT', 'Saves the subtitle track as a SubRip file.', () => App.exportSRT()),
    el('div', { class: 'section-head', style: 'margin:0' }, 'Titles'),
    item('text', 'Text', 'A title at the playhead on the first free video track. Edit it here or on the Graphics page.', () => App.addTitle()),
    item('text', 'Bodycam overlay', 'A body camera\'s corner stamp (device ID, date and time) at the playhead. Change the text for the job on the Graphics page; pair it with the Bodycam effect.', () => App.addTitle(undefined, undefined, 'bodycam')),
    item('text', 'Lower third', 'Name and caption over a bar, ready to retype.', () => {
      App.addTitle(); const c = App.selectedClips()[0]; if (!c) return; const comp = Graphics.comp(c.compId);
      App.commit('lower third', () => {
        const t = comp.nodes.find(n => n.type === 'Text'); Object.assign(t.params, { text: 'Name Surname\nRole or location', size: 0.045, x: 0.08, y: 0.82, align: 'left', shadow: 0 });
        const out = comp.nodes.find(n => n.type === 'Output'); const bar = Graphics.newNode('Rectangle', 60, 40, 1); Object.assign(bar.params, { x: 0.25, y: 0.82, w: 0.42, h: 0.14, color: '#0b0d10', alpha: 0.75 });
        const mg = Graphics.newNode('Merge', 200, 120, 1); mg.inputs.bg = bar.id; mg.inputs.fg = t.id; out.inputs.in = mg.id; comp.nodes.push(bar, mg); Graphics.bump(comp.id);
      });
    }),
    el('div', { class: 'section-head', style: 'margin:0' }, 'Generators'),
    item('solid', 'Solid color', 'A 5 s color clip on the bottom video track at the playhead.', () => App.addSolid()),
    item('solid', 'Adjustment clip', 'A 5 s clip on a free video track above; grade it and the grade applies to everything under it.', () => App.addAdjustment()),
    ...Object.entries(App.GENERATORS).map(([k, label]) => item('solid', label, 'A 5 s generator clip on the bottom video track at the playhead.', () => App.addGenerator(k))));
}

/* ---------- toolbar shared by Edit and Cut ---------- */
function editToolbar(tlEl, srcViewer, compact) {
  const tools = [['select', 'Selection mode (A)'], ['trim', 'Trim edit mode, ripples (T)'], ['blade', 'Blade edit mode (B)']];
  const tb = el('div', { class: 'toolbar' });
  const placeFromSource = (mode) => {
    const m = srcViewer && srcViewer.api.media ? srcViewer.api.media : null;
    const ids = m ? [m.id] : [...App.sel.media];
    if (!ids.length) return toast('Choose a clip in the media pool first');
    App.commit(mode, () => App.placeMedia(ids, { mode, range: m ? srcViewer.api.range() : null }));
  };
  const render = () => tb.replaceChildren(
    ...tools.map(([t, title]) => iconBtn(t, title, () => { App.tool = t; App.emit('tool'); }, { lit: App.tool === t })),
    el('span', { class: 'sep' }),
    iconBtn('insert', 'Insert clip (F9)', () => placeFromSource('insert')), iconBtn('overwrite', 'Overwrite clip (F10)', () => placeFromSource('overwrite')),
    iconBtn('top', 'Place on top (F12)', () => placeFromSource('top')), iconBtn('append', 'Append at end (Shift+F12)', () => placeFromSource('append')),
    ...[['replace', 'Repl', 'Replace the clip under the playhead (F11)'], ['fit', 'Fit', 'Fit to fill the timeline in/out range (Shift+F11)'], ['ripple', 'Ripl', 'Ripple overwrite the clip under the playhead (Shift+F10)']].map(([m2, t, title]) => el('button', { class: 'btn sm outline', title, onclick: () => placeFromSource(m2) }, t)),
    el('span', { class: 'sep' }),
    iconBtn('cut', 'Split at playhead (Ctrl+B)', () => App.commit('split', () => App.splitAt(App.playhead, App.sel.clips.size ? App.linkedIds(App.sel.clips) : null))),
    iconBtn('trash', 'Ripple delete (Shift+Del)', () => { if (App.sel.clips.size) App.commit('ripple delete', () => App.deleteClips(new Set(App.sel.clips), true)); }),
    iconBtn('marker', 'Add marker (M)', () => App.addMarker()),
    iconBtn('snap', 'Snapping (N)', () => { App.snap = !App.snap; App.renderBottom(); render(); }, { lit: App.snap }),
    iconBtn('link', 'Linked selection', () => { App.linked = !App.linked; App.renderBottom(); render(); }, { lit: App.linked }),
    el('span', { class: 'grow' }),
    compact ? null : viewMenuButton(),
    compact ? null : el('button', { class: 'btn sm', title: 'Add tracks', onclick: e => { const r = e.currentTarget.getBoundingClientRect(); contextMenu(r.left, r.bottom, [{ label: 'Add video track', on: () => App.commit('add track', () => App.addTrack('video', true)) }, { label: 'Add audio track', on: () => App.commit('add track', () => App.addTrack('audio', true)) }]); } }, icon('plus'), 'Track'),
    iconBtn('zoomout', 'Zoom out (Ctrl+wheel)', () => tlEl().zoom(0.7)), iconBtn('zoomin', 'Zoom in (Ctrl+wheel)', () => tlEl().zoom(1.4)), iconBtn('fit', 'Zoom to fit (Shift+Z)', () => tlEl().fit()));
  const offs = [App.on('tool', render)]; render(); tb.destroy = () => offs.forEach(f => f());
  tb.placeFromSource = placeFromSource;
  return tb;
}

/* ---------- index panel: every edit and marker on the timeline, click to jump ---------- */
function indexPanel() {
  let tab = 'edits';
  const tabs = el('div', { class: 'tabs-seg' }), body = el('div', { style: 'overflow:auto;height:100%' });
  const box = el('div', { style: 'display:flex;flex-direction:column;height:100%' }, tabs, body);
  function render() {
    const fps = App.fps(), tl = App.tl();
    tabs.replaceChildren(...[['edits', 'Edits'], ['markers', 'Markers']].map(([k, t]) => el('button', { class: tab === k ? 'lit' : '', onclick: () => { tab = k; render(); } }, t)));
    if (tab === 'edits') {
      const clips = tl.clips.slice().sort((a, b) => a.start - b.start || a.track.localeCompare(b.track));
      body.replaceChildren(clips.length ? el('table', { class: 'list' }, el('thead', null, el('tr', null, ['#', 'Track', 'Clip', 'Start', 'Duration'].map(h => el('th', null, h)))),
        el('tbody', null, clips.map((c, i) => el('tr', { class: App.sel.clips.has(c.id) ? 'sel' : '', onclick: () => { Engine.pause(); App.sel.clips = App.linkedIds([c.id]); App.setPlayhead(c.start); App.emit('selection'); } },
          el('td', { class: 'mono' }, String(i + 1).padStart(3, '0')), el('td', { class: 'mono' }, c.track),
          el('td', null, c.label && App.CLIP_COLORS[c.label] ? el('span', { style: { display: 'inline-block', width: '8px', height: '8px', background: App.CLIP_COLORS[c.label], marginRight: '6px' } }) : null, App.clipName(c)),
          el('td', { class: 'mono' }, fmtTC(c.start, fps)), el('td', { class: 'mono' }, fmtTC(c.dur, fps, 0)))))) : el('div', { class: 'empty' }, 'No clips on this timeline'));
    } else {
      const ms = tl.markers.slice().sort((a, b) => a.f - b.f);
      body.replaceChildren(ms.length ? el('table', { class: 'list' }, el('thead', null, el('tr', null, ['', 'Timecode', 'Name', 'Notes'].map(h => el('th', null, h)))),
        el('tbody', null, ms.map(m => el('tr', { title: 'Click to go there, double-click to edit', onclick: () => { Engine.pause(); App.setPlayhead(m.f); }, ondblclick: () => App.editMarker(m) },
          el('td', null, el('span', { style: { display: 'inline-block', width: '9px', height: '9px', borderRadius: '50%', background: App.markerColor(m) } })),
          el('td', { class: 'mono' }, fmtTC(m.f, fps)), el('td', null, m.name || ''), el('td', { style: 'color:var(--dim)' }, m.notes || ''))))) : el('div', { class: 'empty' }, 'No markers. Press M to add one at the playhead.'));
    }
  }
  const offs = [App.on('timeline', render), App.on('selection', render)]; render();
  box.destroy = () => offs.forEach(f => f()); return box;
}
/* ---------- timeline view options ---------- */
function viewMenuButton() {
  return el('button', { class: 'btn sm', title: 'Timeline view options', onclick: e => {
    const r = e.currentTarget.getBoundingClientRect(), v = App.view, dot = on => on ? '● ' : '   ';
    contextMenu(r.left, r.bottom + 2, [
      ...['small', 'medium', 'large'].map(s => ({ label: `${dot(v.th === s)}Track height: ${s}`, on: () => App.setView('th', s) })), '-',
      { label: `${dot(v.film)}Video thumbnails`, on: () => App.setView('film', !v.film) },
      { label: `${dot(v.wave)}Audio waveforms`, on: () => App.setView('wave', !v.wave) }]);
  } }, icon('eye'), 'View');
}

/* ================= Edit page ================= */
App.registerPage('edit', {
  label: 'Edit', panelState: { effects: false, index: false },
  panels: [{ id: 'pool', label: 'Media pool', icon: 'media' }, { id: 'effects', label: 'Effects', icon: 'dissolve' }, { id: 'index', label: 'Index', icon: 'marker' }, { id: 'source', label: 'Source', icon: 'eye' }, { id: 'inspector', label: 'Inspector', icon: 'gear' }],
  mount() {
    const page = this;
    const pool = App.MediaPool({ pictureSearch: true, onOpen: (m, at) => { src.api.load(m, at); srcPane.setBadge(m.name); } });
    const poolPane = pane('Media pool', pool, { id: 'pool', actions: [el('button', { class: 'btn sm outline', onclick: App.importDialog }, icon('import'), 'Import')] });
    const fxPane = pane('Effects', effectsLibrary(() => tl), { id: 'effects' });
    const src = App.SourceViewer({ empty: 'Double-click a media pool clip to load it here' });
    const mcView = App.MulticamViewer(); page.srcMode = page.srcMode || 'source';
    const srcWrap = el('div', { style: 'height:100%' });
    const srcChips = [['source', 'Source'], ['multicam', 'Multicam']].map(([k, t]) => el('button', { class: 'chip', onclick: () => setSrcMode(k) }, t));
    function setSrcMode(k) { page.srcMode = k; srcChips.forEach((b, i) => b.classList.toggle('lit', ['source', 'multicam'][i] === k)); srcWrap.replaceChildren(k === 'multicam' ? mcView : src); if (k === 'multicam') mcView.api.sync(); }
    const srcPane = pane('Source', srcWrap, { id: 'source', badge: '', actions: srcChips });
    setSrcMode(page.srcMode);
    const picker = timelinePicker();
    const prog = App.ProgramViewer();
    const progPane = pane('Timeline', prog, { actions: [picker] });
    const insp = App.Inspector(); const inspPane = pane('Inspector', insp, { id: 'inspector' });
    const tl = App.Timeline();
    const toolbar = editToolbar(() => tl, src);
    const tlPane = pane('Timeline', el('div', { style: 'display:flex;flex-direction:column;height:100%' }, toolbar, el('div', { style: 'flex:1;min-height:0' }, tl)), { noHead: true });
    const index = indexPanel(); const indexPane = pane('Index', index, { id: 'index' });
    const left = el('div', { style: 'display:grid;gap:4px;min-height:0;grid-row:1 / span 2' }, poolPane, fxPane, indexPane);
    const root = el('div', { class: 'page' }, left, srcPane, progPane, inspPane, tlPane);
    page.applyPanels = () => {
      const P = page.panelState, p = P.pool !== false, fx = P.effects === true, ix = P.index === true, s = P.source !== false, i = P.inspector !== false;
      poolPane.hidden = !p; fxPane.hidden = !fx; indexPane.hidden = !ix; left.hidden = !p && !fx && !ix; srcPane.hidden = !s; inspPane.hidden = !i;
      left.style.gridTemplateRows = [p && 'minmax(0,1.2fr)', fx && 'minmax(0,1fr)', ix && 'minmax(0,1fr)'].filter(Boolean).join(' ') || 'minmax(0,1fr)';
      const cols = []; if (!left.hidden) cols.push('380px'); if (s) cols.push('minmax(0,1fr)'); cols.push('minmax(0,1fr)'); if (i) cols.push('330px');
      root.style.gridTemplateColumns = cols.join(' '); root.style.gridTemplateRows = 'minmax(0,1fr) minmax(0,1.1fr)';
      let c = 1; if (!left.hidden) { left.style.gridColumn = String(c++); }
      const viewStart = c; if (s) srcPane.style.gridColumn = String(c++); progPane.style.gridColumn = String(c++);
      if (i) { inspPane.style.gridColumn = String(c); inspPane.style.gridRow = '1 / span 2'; }
      tlPane.style.gridColumn = `${viewStart} / ${c}`; tlPane.style.gridRow = '2';
    };
    page.parts = [pool, src, prog, insp, tl, toolbar, picker, index, mcView];
    const mcKeys = App.bindKeys(k => { if (page.srcMode !== 'multicam') return false; const d = /^[1-9]$/.exec(k); if (d) { mcView.api.switchTo(Number(k) - 1); return true; } return false; });
    page.unkeys = () => { mcKeys(); unTl(); };
    const unTl = App.bindKeys(App.timelineKeys((k) => {
      if (k === 'f9') { toolbar.placeFromSource('insert'); return true; } if (k === 'f10') { toolbar.placeFromSource('overwrite'); return true; }
      if (k === 'f12') { toolbar.placeFromSource('top'); return true; } if (k === 'shift+f12') { toolbar.placeFromSource('append'); return true; }
      const special = { f11: 'replace', 'shift+f11': 'fit', 'shift+f10': 'ripple' }[k]; if (special) { toolbar.placeFromSource(special); return true; }
      if (k === 'shift+z') { tl.fit(); return true; } if (k === '=' || k === '+') { tl.zoom(1.4); return true; } if (k === '-') { tl.zoom(0.7); return true; }
      return false;
    }));
    return root;
  },
  unmount() { this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); }
});

/* ================= Cut page ================= */
App.registerPage('cut', {
  label: 'Cut', panelState: {},
  panels: [{ id: 'pool', label: 'Media pool', icon: 'media' }],
  mount() {
    const page = this;
    const pool = App.MediaPool({ bins: false, onOpen: m => { App.commit('append', () => App.placeMedia([m.id], { mode: 'append' })); } });
    pool.setThumbSize(150);
    const poolPane = pane('Media pool', pool, { id: 'pool', actions: [el('span', { class: 'hint' }, 'Double-click to append'), el('button', { class: 'btn sm outline', onclick: App.importDialog }, icon('import'), 'Import')] });
    const prog = App.ProgramViewer({ empty: 'Double-click clips in the media pool to build the edit.' });
    // the Cut viewer modes: one source clip, the whole bin as a tape, or the timeline
    const tape = App.TapeViewer(), srcClip = App.SourceViewer({ empty: 'Click a clip in the media pool to view it here' });
    const views = { clip: srcClip, tape, timeline: prog }; page.mode = page.mode || 'timeline';
    const viewWrap = el('div', { style: 'height:100%' });
    const modeChips = [['clip', 'Source clip'], ['tape', 'Source tape'], ['timeline', 'Timeline']].map(([k, t]) => el('button', { class: 'chip', onclick: () => setMode(k) }, t));
    function setMode(k) { page.mode = k; modeChips.forEach((b, i) => b.classList.toggle('lit', ['clip', 'tape', 'timeline'][i] === k)); viewWrap.replaceChildren(views[k]); if (k === 'timeline') prog.mount(); else Engine.pause(); if (k === 'tape') tape.api.refresh(); }
    const cutPicker = timelinePicker();
    const progPane = pane('Viewer', viewWrap, { actions: [...modeChips, el('button', { class: 'btn sm outline', title: 'Mark long shots and jump cuts', onclick: () => App.boringDetector() }, 'Boring detector'), el('button', { class: 'btn sm outline', title: 'Render the timeline now', onclick: () => App.quickExport() }, 'Quick export'), cutPicker] });
    const offSel = App.on('media-select', m => { if (page.mode === 'clip') srcClip.api.load(m); });
    const ids = () => [...App.sel.media];
    const act = (label, ic, title, mode) => el('button', { class: 'btn outline', title, onclick: () => place(mode) }, icon(ic), label);
    function place(mode) {
      if (mode === 'closeup' || mode === 'srcover') { // the source viewer's clip, else the pool selection
        const v = page.mode !== 'timeline' ? views[page.mode].api : null, m = v && v.media ? v.media : App.media([...App.sel.media][0]); if (!m) return toast('Choose a source clip first');
        const r = v && v.media ? v.range() : App.mediaRange(m); if (mode === 'srcover') return App.sourceOverwrite(m, r);
        return App.commit('close up', () => { for (const c of App.placeMedia([m.id], { mode: 'top', range: r })) if (App.track(c.track).kind === 'video') c.video = Object.assign(App.clipVideo(c), { zoom: 1.5 }); });
      }
      if (page.mode !== 'timeline') { const v = views[page.mode].api, m = v.media; if (!m) return toast('Nothing in the source viewer'); App.commit(mode, () => App.placeMedia([m.id], { mode, range: v.range() })); return; }
      if (!ids().length) return toast('Select clips in the media pool'); App.commit(mode, () => App.placeMedia(ids(), { mode }));
    }
    const bar = el('div', { class: 'toolbar', style: 'justify-content:center;gap:8px' },
      act('Smart insert', 'insert', 'Insert at the playhead and push later clips (F9)', 'insert'),
      act('Append', 'append', 'Add to the end of the timeline (Shift+F12)', 'append'),
      act('Place on top', 'top', 'Place over the current shot on a higher track (F12)', 'top'),
      act('Overwrite', 'overwrite', 'Overwrite at the playhead (F10)', 'overwrite'),
      act('Close up', 'top', 'Place a 150% close-up of the source over the current shot', 'closeup'),
      act('Source overwrite', 'overwrite', 'Place the source on the track above, lined up by timecode', 'srcover'),
      el('span', { class: 'sep' }),
      el('button', { class: 'btn outline', title: 'Split at playhead (Ctrl+B)', onclick: () => App.commit('split', () => App.splitAt(App.playhead)) }, icon('cut'), 'Split clip'),
      el('button', { class: 'btn outline', title: 'Ripple delete selected (Shift+Del)', onclick: () => { if (App.sel.clips.size) App.commit('ripple delete', () => App.deleteClips(new Set(App.sel.clips), true)); } }, icon('trash'), 'Ripple delete'),
      el('button', { class: 'btn outline', title: 'Add a title at the playhead', onclick: () => App.addTitle() }, icon('text'), 'Title'),
      el('button', { class: 'btn outline', title: 'Cross dissolve at the cut nearest the playhead', onclick: () => {
        const pts = []; const tl = App.tl(); for (const c of tl.clips) if (App.track(c.track).kind === 'video' && tl.clips.some(o => o.track === c.track && o.start === c.start + c.dur)) pts.push({ track: c.track, at: c.start + c.dur });
        if (!pts.length) return toast('No cuts to dissolve'); pts.sort((a, b) => Math.abs(a.at - App.playhead) - Math.abs(b.at - App.playhead)); App.addTransition(pts[0].track, pts[0].at, App.fps()); } }, icon('dissolve'), 'Dissolve'));
    const overview = App.Timeline({ mode: 'overview', headers: false, trackH: { video: 18, audio: 14 }, allowDrop: true });
    const detail = App.Timeline({ mode: 'detail', ppf: 8 });
    const tlPane = pane('Timeline', el('div', { style: 'display:grid;grid-template-rows:auto 82px minmax(0,1fr);height:100%' }, bar, overview, detail), { noHead: true });
    const root = el('div', { class: 'page', style: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.2fr)', gridTemplateRows: 'minmax(0,1fr) minmax(0,1fr)' } }, poolPane, progPane, tlPane);
    tlPane.style.gridColumn = '1 / span 2';
    page.applyPanels = () => { poolPane.hidden = page.panelState.pool === false; root.style.gridTemplateColumns = poolPane.hidden ? 'minmax(0,1fr)' : 'minmax(0,1fr) minmax(0,1.2fr)'; tlPane.style.gridColumn = poolPane.hidden ? '1' : '1 / span 2'; };
    page.parts = [pool, prog, overview, detail, tape, srcClip, cutPicker, { destroy: offSel }];
    const u1 = App.bindKeys(App.timelineKeys((k) => {
      const keyPlace = { f9: 'insert', f10: 'overwrite', f11: 'replace', 'shift+f11': 'fit', 'shift+f10': 'ripple', f12: 'top', 'shift+f12': 'append' }[k];
      if (keyPlace) { place(keyPlace); return true; }
      return false;
    }));
    // in a source mode, play and mark keys drive the source instead of the timeline (checked first)
    const u2 = App.bindKeys(k => {
      if (page.mode === 'timeline') return false; const v = views[page.mode].api;
      if (k === ' ') { v.toggle(); return true; } if (k === 'i') { v.markIn(); return true; } if (k === 'o') { v.markOut(); return true; }
      return false;
    });
    page.unkeys = () => { u1(); u2(); };
    page.after = () => setMode(page.mode);
    return root;
  },
  unmount() { this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); }
});
