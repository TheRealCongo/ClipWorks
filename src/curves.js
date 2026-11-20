// Keyframe curve editor (Edit page): a clip's keyframed properties as curves over the clip. Drag keys (Shift: value only), double-click
// to add a key, right-click a key for its interpolation (linear, ease in/out, hold, bezier) or to delete it; a bezier key shows two
// handles shaping the segment to the next key. The curve drawn is App.keyValue itself, so it is exactly what the viewer and renders do.
'use strict';
App.CURVE_PROPS = [['zoom', 'Zoom', 'v'], ['x', 'Position X', 'v'], ['y', 'Position Y', 'v'], ['rotation', 'Rotation', 'v'], ['opacity', 'Opacity', 'v'],
  ['crop0', 'Crop left', 'v', 100], ['crop1', 'Crop right', 'v', 100], ['crop2', 'Crop top', 'v', 100], ['crop3', 'Crop bottom', 'v', 100], ['gain', 'Volume (dB)', 'a']];
App.curveEditor = clipId => {
  if (App._curves) App._curves.close();
  const st = { id: clipId, prop: null, sel: -1 }, clip = () => App.clip(st.id);
  const c0 = clip(); if (!c0) return toast('Select a clip first');
  const isAudio = (App.track(c0.track) || {}).kind === 'audio', props = App.CURVE_PROPS.filter(p => p[2] === (isAudio ? 'a' : 'v'));
  const keysOf = (c, k) => k === 'gain' ? (c.akeys && c.akeys.gain) : (c.vkeys && c.vkeys[k]);
  const ensure = (c, k) => { if (k === 'gain') { c.akeys = c.akeys || {}; return (c.akeys.gain = c.akeys.gain || []); } c.vkeys = c.vkeys || {}; return (c.vkeys[k] = c.vkeys[k] || []); };
  const valAt = (c, k, f) => k === 'gain' ? App.clipGainAt(c, f) : App.propAt(c, k, f);
  const scale = k => (props.find(p => p[0] === k) || [])[3] || 1; // crop is stored 0..1 and shown 0..100
  st.prop = (props.find(p => keysOf(c0, p[0]) && keysOf(c0, p[0]).length) || props[0])[0];
  const cv = el('canvas', { width: 760, height: 250, style: 'width:760px;height:250px;display:block;background:#07090b;cursor:crosshair' });
  const chips = el('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;padding:6px 8px' });
  const fFrame = el('input', { class: 'field num', type: 'number', style: 'width:80px' }), fVal = el('input', { class: 'field num', type: 'number', step: 0.1, style: 'width:90px' });
  const fEase = el('select', { class: 'field' }, [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in-out'], ['hold', 'Hold'], ['bezier', 'Bezier']].map(([v, t]) => el('option', { value: v }, t)));
  const info = el('span', { class: 'hint', style: 'flex:1' });
  const foot = el('div', { style: 'display:flex;gap:6px;align-items:center;padding:6px 8px;border-top:1px solid var(--rule)' }, info, el('span', { class: 'hint' }, 'Frame'), fFrame, el('span', { class: 'hint' }, 'Value'), fVal, fEase);
  const head = el('div', { class: 'pane-head', style: 'cursor:move' }, el('span', { class: 'title' }, 'Keyframe curves'), el('span', { class: 'badge' }, App.clipName(c0)), el('span', { class: 'grow' }), el('button', { class: 'btn sm', onclick: () => close() }, 'Close'));
  const box = el('div', { class: 'popup', style: 'position:fixed;left:calc(50% - 390px);bottom:70px;width:780px;z-index:60;box-shadow:0 10px 40px rgba(0,0,0,0.6)' }, head, chips, cv, foot);
  document.body.append(box);
  head.addEventListener('mousedown', e => { if (e.target.closest('button')) return; const r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = ev => { box.style.left = `${ev.clientX - dx}px`; box.style.top = `${ev.clientY - dy}px`; box.style.bottom = 'auto'; }, up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
  const L = 54, R = 12, T = 12, B = 22;
  let view = null; // frame/value <-> pixel mapping for the current draw
  const changed = () => { Engine.request(); App.emit('timeline-visual'); App.markDirty(); };
  const begin = label => { const before = snapshot(); return () => { App.undoStack.push({ label, s: before }); App.redoStack = []; changed(); }; };
  function draw() {
    const c = clip(); if (!c) return close();
    chips.replaceChildren(...props.map(([k, t]) => { const n = (keysOf(c, k) || []).length; return el('button', { class: 'chip' + (k === st.prop ? ' lit' : ''), onclick: () => { st.prop = k; st.sel = -1; draw(); } }, n ? `${t} (${n})` : t); }));
    const k = st.prop, ks = keysOf(c, k) || [], sc = scale(k), x = cv.getContext('2d'), W = cv.width, H = cv.height, D = Math.max(1, c.dur - 1);
    const vals = [...ks.map(q => q[1]), valAt(c, k, 0), valAt(c, k, D)]; for (let i = 0; i + 1 < ks.length; i++) if (ks[i][2] && ks[i][2].b) for (let s = 0; s <= 8; s++) vals.push(App.keyValue([ks[i], ks[i + 1]], ks[i][0] + (ks[i + 1][0] - ks[i][0]) * s / 8));
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 1e-6) { lo -= 1 / sc; hi += 1 / sc; } const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    view = { fx: f => L + f / D * (W - L - R), vy: v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B), xf: px => (px - L) / (W - L - R) * D, yv: py => lo + (1 - (py - T) / (H - T - B)) * (hi - lo), D };
    x.fillStyle = '#07090b'; x.fillRect(0, 0, W, H); x.font = '10px "Spline Sans Mono", Consolas, monospace'; x.strokeStyle = '#1b222a'; x.fillStyle = '#6c7884';
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4, y = view.vy(v); x.beginPath(); x.moveTo(L, y); x.lineTo(W - R, y); x.stroke(); x.fillText((v * sc).toFixed(Math.abs(hi - lo) * sc < 10 ? 2 : 0), 4, y + 3); }
    for (let i = 0; i <= 8; i++) { const f = Math.round(D * i / 8), px = view.fx(f); x.beginPath(); x.moveTo(px, T); x.lineTo(px, H - B); x.stroke(); x.fillText(String(f), px - 6, H - 6); }
    x.strokeStyle = Theme.css(1); x.lineWidth = 2; x.beginPath(); for (let px = L; px <= W - R; px++) { const v = valAt(c, k, view.xf(px)), y = view.vy(v); px === L ? x.moveTo(px, y) : x.lineTo(px, y); } x.stroke(); x.lineWidth = 1;
    const sk = ks[st.sel];
    if (sk && sk[2] && sk[2].b && ks[st.sel + 1]) { const [p1, p2] = handles(ks, st.sel); x.strokeStyle = '#a3afba'; x.fillStyle = '#e6edf2'; for (const [hx, hy, ax, ay] of [[...p1, sk[0], sk[1]], [...p2, ks[st.sel + 1][0], ks[st.sel + 1][1]]]) { x.beginPath(); x.moveTo(view.fx(ax), view.vy(ay)); x.lineTo(view.fx(hx), view.vy(hy)); x.stroke(); x.beginPath(); x.arc(view.fx(hx), view.vy(hy), 4, 0, Math.PI * 2); x.fill(); } }
    ks.forEach((q, i) => { x.save(); x.translate(view.fx(q[0]), view.vy(q[1])); x.rotate(Math.PI / 4); x.fillStyle = i === st.sel ? Theme.css(1) : '#d0d6dc'; x.fillRect(-5, -5, 10, 10); x.restore(); });
    const ph = App.playhead - c.start; if (ph >= 0 && ph <= D) { x.fillStyle = '#e04040'; x.fillRect(view.fx(ph) - 1, T, 2, H - T - B); }
    info.textContent = ks.length ? `${ks.length} keys. Double-click to add, right-click a key for its curve.` : 'No keys yet: double-click the curve to add one.';
    const on = !!sk; for (const i of [fFrame, fVal, fEase]) i.disabled = !on;
    if (sk) { fFrame.value = sk[0]; fVal.value = +(sk[1] * sc).toFixed(3); fEase.value = sk[2] && sk[2].b ? 'bezier' : (sk[2] || 'linear'); }
  }
  // a bezier key's two handles, in (frame, value) of the segment to the next key
  const handles = (ks, i) => { const [f1, v1, ez] = ks[i], [f2, v2] = ks[i + 1], b = ez.b; return [[f1 + b[0] * (f2 - f1), v1 + b[1] * (v2 - v1)], [f1 + b[2] * (f2 - f1), v1 + b[3] * (v2 - v1)]]; };
  const hit = (mx, my) => { const c = clip(), ks = keysOf(c, st.prop) || [], sk = ks[st.sel];
    if (sk && sk[2] && sk[2].b && ks[st.sel + 1]) { const hs = handles(ks, st.sel); for (let h = 0; h < 2; h++) if (Math.hypot(view.fx(hs[h][0]) - mx, view.vy(hs[h][1]) - my) < 7) return { handle: h }; }
    for (let i = 0; i < ks.length; i++) if (Math.abs(view.fx(ks[i][0]) - mx) < 7 && Math.abs(view.vy(ks[i][1]) - my) < 7) return { key: i }; return null; };
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.addEventListener('mousedown', e => {
    if (e.button !== 0) return; const [mx, my] = pos(e), h = hit(mx, my), c = clip(); if (!c) return;
    if (!h) { App.setPlayhead(c.start + Math.round(clamp(view.xf(mx), 0, view.D))); st.sel = -1; draw(); return; }
    const ks = keysOf(c, st.prop), end = begin(h.handle !== undefined ? 'curve handle' : 'move keyframe'); let moved = false;
    if (h.key !== undefined) st.sel = h.key; draw();
    const mv = ev => { const [x2, y2] = pos(ev); moved = true;
      if (h.handle !== undefined) { const i = st.sel, [f1, v1] = ks[i], [f2, v2] = ks[i + 1], b = ks[i][2].b, u = clamp((view.xf(x2) - f1) / Math.max(1, f2 - f1), 0, 1), w = Math.abs(v2 - v1) < 1e-9 ? 0 : (view.yv(y2) - v1) / (v2 - v1);
        if (h.handle === 0) { b[0] = +u.toFixed(4); b[1] = +clamp(w, -2, 3).toFixed(4); } else { b[2] = +u.toFixed(4); b[3] = +clamp(w, -2, 3).toFixed(4); } }
      else { const i = st.sel, q = ks[i]; if (!ev.shiftKey) q[0] = Math.round(clamp(view.xf(x2), i > 0 ? ks[i - 1][0] + 1 : 0, i + 1 < ks.length ? ks[i + 1][0] - 1 : view.D)); q[1] = view.yv(y2); }
      Engine.request(); draw(); };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (moved) end(); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  cv.addEventListener('dblclick', e => { const [mx] = pos(e), c = clip(); if (!c) return; const f = Math.round(clamp(view.xf(mx), 0, view.D)), k = st.prop, v = valAt(c, k, f);
    App.commit('add keyframe', () => { const ks = ensure(c, k); if (!ks.some(q => q[0] === f)) { ks.push([f, v]); ks.sort((a, b) => a[0] - b[0]); } st.sel = ks.findIndex(q => q[0] === f); }); changed(); draw(); });
  cv.addEventListener('contextmenu', e => { e.preventDefault(); const [mx, my] = pos(e), h = hit(mx, my); if (!h || h.key === undefined) return; const c = clip(), ks = keysOf(c, st.prop), i = h.key; st.sel = i; draw();
    const setEase = ez => () => { App.commit('keyframe curve', () => { if (ez === 'bezier') ks[i][2] = { b: [0.33, 0, 0.67, 1] }; else if (ez === 'linear') ks[i].length = 2; else ks[i][2] = ez; }); changed(); draw(); };
    contextMenu(e.clientX, e.clientY, [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in-out'], ['hold', 'Hold'], ['bezier', 'Bezier (handles)']].map(([v, t]) => ({ label: t, on: setEase(v) }))
      .concat(['-', { label: 'Delete keyframe', danger: true, on: () => { App.commit('delete keyframe', () => { const cur = valAt(c, st.prop, ks[i][0]); ks.splice(i, 1); if (!ks.length) { if (st.prop === 'gain') { delete c.akeys.gain; c.audio = Object.assign(App.clipAudio(c), { gain: cur }); } else { delete c.vkeys[st.prop]; App.propSet(c, st.prop, cur); } } }); st.sel = -1; changed(); draw(); } }])); });
  const edit = fn => () => { const c = clip(), ks = keysOf(c, st.prop); if (!ks || !ks[st.sel]) return; App.commit('keyframe', () => fn(ks, ks[st.sel])); ks.sort((a, b) => a[0] - b[0]); changed(); draw(); };
  fFrame.addEventListener('change', edit((ks, q) => { const f = Math.round(Number(fFrame.value)); if (!ks.some(o => o !== q && o[0] === f)) q[0] = clamp(f, 0, view.D); }));
  fVal.addEventListener('change', edit((ks, q) => { q[1] = Number(fVal.value) / scale(st.prop); }));
  fEase.addEventListener('change', edit((ks, q) => { const v = fEase.value; if (v === 'bezier') q[2] = { b: [0.33, 0, 0.67, 1] }; else if (v === 'linear') q.length = 2; else q[2] = v; }));
  const offs = [App.on('playhead', draw), App.on('timeline', draw), App.on('timeline-visual', () => { if (!box.contains(document.activeElement)) draw(); })];
  function close() { offs.forEach(f => f()); box.remove(); App._curves = null; }
  App._curves = { close };
  draw();
};
