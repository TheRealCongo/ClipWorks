// Color page: per-clip grades built from serial nodes (wheels, adjustments, curves, LUT), a stills gallery and scopes.
'use strict';
App.registerPage('color', {
  label: 'Color', panelState: {},
  panels: [{ id: 'gallery', label: 'Gallery', icon: 'grab' }, { id: 'nodes', label: 'Nodes', icon: 'graphics' }, { id: 'clips', label: 'Clips', icon: 'media' }, { id: 'scopes', label: 'Scopes', icon: 'scope' }],
  mount() {
    const page = this; const st = page.st = page.st || { node: null, curveCh: 'y', scope: 'parade', lutDir: null };
    const fps = () => App.fps();
    const chipBtn = (label, on, onclick, title) => el('button', { class: 'chip' + (on ? ' lit' : ''), title, onclick }, label);
    const target = () => {
      const sel = App.selectedClips().find(c => App.track(c.track).kind === 'video' && c.type !== 'graphics'); if (sel) return sel;
      const f = App.playhead, vts = App.videoTracks();
      return App.tl().clips.filter(c => App.track(c.track).kind === 'video' && c.type !== 'graphics' && f >= c.start && f < c.start + c.dur).sort((a, b) => vts.findIndex(t => t.id === a.track) - vts.findIndex(t => t.id === b.track))[0] || null;
    };
    let clip = null;
    // the node graph being edited: the clip's own, its group's pre- or post-clip grade, or the timeline grade
    const grade = () => {
      if (st.graph === 'timeline') { const tl = App.tl(); if (!tl.grade) tl.grade = Grade.newGrade(); return tl.grade; }
      if (!clip) return null;
      if (st.graph === 'pre' || st.graph === 'post') { const gp = App.groupOf(clip); if (!gp) return null; if (!gp[st.graph]) gp[st.graph] = Grade.newGrade(); return gp[st.graph]; }
      if (!clip.grade) clip.grade = Grade.newGrade(); return clip.grade;
    };
    // the node being edited; groups (parallel/layer mixers) hold nodes but aren't edited themselves
    const node = () => {
      const g = grade(); if (!g) return null; const all = Grade.allNodes(g).filter(n => !Grade.isGroup(n));
      let n = all.find(x => x.id === st.node); if (!n) { n = all[all.length - 1]; st.node = n && n.id; } if (!n) return null;
      if (!n.hdr) n.hdr = Grade.newHdr(); if (!n.hcurves) n.hcurves = Grade.newHueCurves(); if (!n.warp) n.warp = Grade.newWarp(); if (!n.log) n.log = Grade.newLog(); if (!n.mixer) n.mixer = Grade.newMixer(); // projects from before these tools
      return n;
    };
    const parentOf = id => { const walk = (arr, grp) => { for (let i = 0; i < arr.length; i++) { if (arr[i].id === id) return { arr, i, grp }; if (Grade.isGroup(arr[i])) { const r = walk(arr[i].nodes, arr[i]); if (r) return r; } } return null; }; return walk(grade().nodes, null); };
    let pushed = false; const pre = () => { if (!pushed) { App.undoStack.push({ label: 'grade', s: snapshot() }); App.redoStack = []; pushed = true; } };
    // shared nodes: one correction kept identical wherever it is used
    const allGrades = () => [...App.project.timelines.flatMap(t => [t.grade, ...t.clips.map(c => c.grade)]), ...(App.project.groups || []).flatMap(gp => [gp.pre, gp.post])].filter(Boolean);
    function syncShared() { const n = node(); if (!n || !n.shareId) return; for (const g of allGrades()) for (const x of Grade.allNodes(g)) if (x !== n && x.shareId === n.shareId) { const keep = { id: x.id, enabled: x.enabled }; for (const k of Object.keys(x)) delete x[k]; Object.assign(x, deepClone(n), keep); } }
    const sharedList = () => { const seen = new Map(); for (const g of allGrades()) for (const x of Grade.allNodes(g)) if (x.shareId && !seen.has(x.shareId)) seen.set(x.shareId, x); return [...seen.values()]; };
    /* colour keyframes: keyed nodes show their settings at the playhead; an edit lands on the key there (made there if between keys) */
    const keysOn = () => (st.graph || 'clip') === 'clip' && !!clip, clipF = () => clip ? clamp(App.playhead - clip.start, 0, Math.max(0, clip.dur - 1)) : 0;
    function loadKeys() {
      if (!keysOn() || !clip.grade) return; const F = clipF();
      for (const n of Grade.allNodes(clip.grade)) if (!Grade.isGroup(n) && n.keys && n.keys.length) { const s = Grade.stateAt(n, F); for (const k of Object.keys(Grade.nodeState(n))) if (!(k in s)) delete n[k]; Object.assign(n, JSON.parse(JSON.stringify(s))); }
    }
    function storeKey(n) {
      if (!keysOn() || !n || !n.keys || !n.keys.length) return; const F = clipF(); let k = n.keys.find(x => x.f === F);
      if (!k) { const prev = [...n.keys].reverse().find(x => x.f < F) || n.keys[0]; k = { f: F, dyn: prev.dyn, ease: prev.ease || 'linear' }; n.keys.push(k); n.keys.sort((a, b) => a.f - b.f); }
      k.s = Grade.nodeState(n);
    }
    const changed = (live) => { storeKey(node()); App.emit('grade'); if (!live) { syncShared(); pushed = false; App.markDirty(); App.emit('timeline-visual'); renderNodes(); renderClips(); } };

    /* ----- gallery ----- */
    const gal = el('div', { class: 'gallery' });
    // still wipe: the selected still against the live frame (Ctrl+W); drag the line in the viewer
    st.wipe = st.wipe || { on: false, mode: 'h', pos: 0.5, inv: false };
    const wipeSel = el('select', { class: 'field', style: 'height:22px', title: 'Wipe style' }, [['h', 'Horizontal'], ['v', 'Vertical'], ['mix', 'Mix']].map(([v, t]) => el('option', { value: v }, t)));
    wipeSel.value = st.wipe.mode; wipeSel.addEventListener('change', () => { st.wipe.mode = wipeSel.value; applyWipe(); });
    const wipeBtn = el('button', { class: 'chip', title: 'Wipe the selected still against the frame (Ctrl+W)', onclick: () => toggleWipe() }, 'Wipe');
    const wipeInv = el('button', { class: 'chip', title: 'Swap the sides', onclick: () => { st.wipe.inv = !st.wipe.inv; applyWipe(); } }, 'Invert');
    const stillSel = () => { const s = App.project.stills; return s.find(x => x.id === st.still) || s[s.length - 1] || null; };
    function applyWipe() {
      const x = st.wipe.on ? stillSel() : null; wipeBtn.classList.toggle('lit', !!x); wipeInv.classList.toggle('lit', !!st.wipe.inv);
      if (!x) Engine.wipe = null;
      else { const src = x.full || x.img; let img = Engine.wipe && Engine.wipe.src === src ? Engine.wipe.img : null; if (!img) { img = new Image(); img.onload = () => Engine.request(); img.src = src; }
        Engine.wipe = { src, img, mode: st.wipe.mode, pos: st.wipe.pos, inv: st.wipe.inv }; }
      Engine.request(); drawOverlay();
    }
    function toggleWipe() { if (!App.project.stills.length) return toast('Grab a still first'); st.wipe.on = !st.wipe.on; applyWipe(); }
    const galPane = pane('Gallery', gal, { id: 'gallery', actions: [wipeBtn, wipeSel, wipeInv, el('button', { class: 'btn sm outline', title: 'Grab still (Ctrl+Alt+G)', onclick: () => grabStill() }, icon('grab'), 'Grab still')] });
    function grabStill() {
      if (!clip) return toast('No clip to grab'); const { canvas } = Engine.grab(320, Math.round(320 * App.project.height / App.project.width));
      const full = Engine.grab(Engine.canvas.width, Engine.canvas.height).canvas.toDataURL('image/jpeg', 0.92); // frame size, for wipes
      App.project.stills.push({ id: uid('s_'), img: canvas.toDataURL('image/jpeg', 0.8), full, grade: deepClone(grade()), tc: fmtTC(App.playhead, fps()), clip: App.clipName(clip) });
      App.markDirty(); renderGallery(); toast('Still grabbed');
    }
    function renderGallery() {
      const s = App.project.stills;
      if (!s.length) { gal.replaceChildren(el('div', { class: 'empty', style: 'grid-column:1/-1' }, 'No stills yet. Grab one to save a grade.')); return; }
      const cur = stillSel();
      gal.replaceChildren(...s.map((x, i) => el('div', { class: 'still', style: x === cur ? 'outline:2px solid var(--accent);outline-offset:-2px' : '', title: 'Click to choose it for wipes; double-click to apply this grade to the current clip', onclick: () => { if (st.still !== x.id) { st.still = x.id; renderGallery(); } if (st.wipe.on) applyWipe(); }, ondblclick: () => { if (!clip) return; pre(); clip.grade = deepClone(x.grade); st.node = null; changed(false); renderAll(); toast('Grade applied'); },
        oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ label: 'Apply grade to current clip', on: () => { if (!clip) return; pre(); clip.grade = deepClone(x.grade); st.node = null; changed(false); renderAll(); } }, { label: 'Apply grade to all clips on timeline', on: () => App.commit('apply grade', () => { for (const c of App.tl().clips) if (App.track(c.track).kind === 'video' && c.type === 'media') c.grade = deepClone(x.grade); }) }, '-', { label: 'Delete still', danger: true, on: () => { App.project.stills.splice(i, 1); App.markDirty(); renderGallery(); } }]); } },
        el('img', { src: x.img }), el('div', { class: 'n' }, el('span', null, `1.${i + 1}`), el('span', null, x.tc)))));
    }

    /* ----- viewer ----- */
    const prog = App.ProgramViewer({ empty: 'Add clips to the timeline to grade them.' });
    const bypass = el('button', { class: 'btn sm outline', title: 'Hold to view the ungraded image' }, 'Hold for ungraded');
    bypass.addEventListener('mousedown', () => { if (!clip) return; page._saved = clip.grade; clip.grade = null; Engine.request(); });
    const unBypass = () => { if (page._saved !== undefined && clip) { clip.grade = page._saved; page._saved = undefined; Engine.request(); } };
    addEventListener('mouseup', unBypass);
    const picker = timelinePicker();
    const viewerPane = pane('Viewer', prog, { badge: '', actions: [bypass, picker] });

    /* ----- node editor ----- */
    const nodesBox = el('div', { class: 'nodes' });
    const lutBtn = el('button', { class: 'btn sm outline', onclick: () => chooseLut() }, 'LUT');
    const graphSel = el('select', { class: 'field', style: 'height:22px', title: 'Which grade these nodes belong to' }, [['clip', 'Clip'], ['pre', 'Group pre-clip'], ['post', 'Group post-clip'], ['timeline', 'Timeline']].map(([v, t]) => el('option', { value: v }, t)));
    graphSel.addEventListener('change', () => { if ((graphSel.value === 'pre' || graphSel.value === 'post') && !App.groupOf(clip)) { toast('This clip is not in a group. Right-click it in the clip strip to make one.'); graphSel.value = st.graph || 'clip'; return; } st.graph = graphSel.value; st.node = null; renderAll(); });
    const nodesPane = pane('Nodes', nodesBox, { id: 'nodes', actions: [graphSel,
      el('button', { class: 'btn sm outline', title: 'Add serial node (Alt+S)', onclick: () => addNode() }, icon('plus'), 'Node'),
      el('button', { class: 'btn sm outline', title: 'Face Refinement: a node whose oval window follows the face and smooths the skin', onclick: () => faceRefine() }, 'Face'), lutBtn,
      el('button', { class: 'btn sm outline', title: 'Grade versions for this clip', onclick: e => versionMenu(e.currentTarget) }, ...versionLabel()),
      iconBtn('reset', 'Reset this grade', () => { const g = grade(); if (!g) return; pre(); g.nodes = [Grade.newNode(1)]; st.node = null; changed(false); renderAll(); })] });
    /* Grade versions: each clip keeps a list of named grades; clip.grade is always the active one (that's what renders). */
    function versions() { if (!clip) return null; if (!clip.versions) { clip.versions = [{ name: 'Version 1', grade: grade() }]; clip.vIdx = 0; } clip.versions[clip.vIdx].grade = clip.grade; return clip.versions; }
    function versionLabel() { return [clip && clip.versions ? clip.versions[clip.vIdx].name : 'Version 1', el('span', { style: 'color:var(--dim)' }, '▾')]; }
    function versionMenu(btn) {
      const vs = versions(); if (!vs) return; const r = btn.getBoundingClientRect();
      contextMenu(r.left, r.bottom + 2, [
        ...vs.map((v, i) => ({ label: (i === clip.vIdx ? '● ' : '   ') + v.name, on: () => { App.commit('switch version', () => { versions(); clip.vIdx = i; clip.grade = clip.versions[i].grade; }); st.node = null; App.emit('grade'); renderAll(); } })), '-',
        { label: 'Add version (copy of current)', on: () => { App.commit('add version', () => { const v = versions(); v.push({ name: `Version ${v.length + 1}`, grade: deepClone(clip.grade) }); clip.vIdx = v.length - 1; clip.grade = v[clip.vIdx].grade; }); st.node = null; App.emit('grade'); renderAll(); } },
        { label: 'Rename version', on: async () => { const n = await prompt2('Rename version', 'Version name', vs[clip.vIdx].name); if (n) App.commit('rename version', () => { versions()[clip.vIdx].name = n; }); } },
        { label: 'Delete version', danger: true, disabled: vs.length < 2, on: () => { App.commit('delete version', () => { const v = versions(); v.splice(clip.vIdx, 1); clip.vIdx = Math.max(0, clip.vIdx - 1); clip.grade = v[clip.vIdx].grade; }); st.node = null; App.emit('grade'); renderAll(); } }]);
    }
    const videoClips = () => App.tl().clips.filter(c => App.track(c.track).kind === 'video' && c.type === 'media').sort((a, b) => a.start - b.start || a.track.localeCompare(b.track));
    function pasteGrade(g, targets) {
      if (!g) return toast('Copy a grade first (Ctrl+C)');
      targets = targets.filter(Boolean); if (!targets.length) return;
      App.commit('paste grade', () => { for (const c of targets) { c.grade = deepClone(g); if (c.versions) c.versions[c.vIdx].grade = c.grade; } });
      st.node = null; App.emit('grade'); renderAll(); toast(`Grade applied to ${targets.length} clip${targets.length > 1 ? 's' : ''}`);
    }
    async function faceRefine() {
      if (!clip || clip.type !== 'media' || (App.media(clip.mediaId) || {}).kind !== 'video') return toast('Face Refinement needs a video clip'); if ((st.graph || 'clip') !== 'clip') return toast('Face Refinement grades the clip. Switch the node graph to Clip.');
      if (!await AI.allow('faces')) return; toast('Face Refinement: finding the face...'); let r; try { r = await AI.faceRefine([clip.id]); } catch (e) { return AI.fail(e, 'Face Refinement'); } if (!r || !r.length) return;
      if (!r[0].faces) return toast('No face found; nothing changed'); const ns = Grade.allNodes(grade()); st.node = ns[ns.length - 1].id; renderAll(); toast(`Face node added: the face is in ${r[0].faces}% of the frames. Grade it like any node.`);
    }
    function addNode(given) {
      const g = grade(); if (!g) return; pre(); const n = given || Grade.newNode(Grade.allNodes(g).filter(x => !Grade.isGroup(x)).length + 1);
      const p = st.node && parentOf(st.node);
      if (p && p.grp) { const top = g.nodes.indexOf(p.grp); g.nodes.splice(top + 1, 0, n); } else g.nodes.splice(p ? p.i + 1 : g.nodes.length, 0, n); // serial nodes go after the current one, or after its mixer
      st.node = n.id; changed(false); renderAll();
    }
    /* Parallel (Alt+P) averages its inputs; layer (Alt+L) stacks them, top input winning where it applies. */
    function addGroup(kind) {
      const g = grade(); if (!g) return; const cur = node(); if (!cur) return; pre(); const p = parentOf(cur.id), n = Grade.newNode(Grade.allNodes(g).filter(x => !Grade.isGroup(x)).length + 1);
      if (p.grp) { p.grp.nodes.push(n); if (p.grp.kind !== kind) p.grp.kind = kind; }
      else { const grp = Grade.newGroup(kind, [cur, n]); p.arr.splice(p.i, 1, grp); }
      st.node = n.id; changed(false); renderAll();
    }
    // outside node: the same key turned inside out, for grading everything the previous node left alone
    function addOutside(n) { const o = Grade.newNode(Grade.allNodes(grade()).filter(x => !Grade.isGroup(x)).length + 1); o.name = 'Outside'; o.qual = deepClone(n.qual || null); o.windows = deepClone(n.windows || []); o.track = deepClone(n.track || null); o.keyInv = !n.keyInv; st.node = n.id; addNode(o); }
    function addShared(src) { const x = deepClone(src); x.id = uid('n_'); x.enabled = true; addNode(x); }
    function deleteNode(id) {
      const g = grade(), p = parentOf(id); if (!p) return; if (!p.grp && g.nodes.length < 2) return toast('A grade needs at least one node'); pre();
      p.arr.splice(p.i, 1);
      if (p.grp && p.grp.nodes.length < 2) { const top = g.nodes.indexOf(p.grp); g.nodes.splice(top, 1, ...p.grp.nodes); } // a mixer with one input is just that node
      st.node = null; changed(false); renderAll();
    }
    async function chooseLut() {
      const n = node(); if (!n) return;
      const def = await host.dataDir('LUT'); /* ClipWorks' own LUT folder (app:dataDir in main.js); the last folder used wins */
      const [p] = await host.openDialog({ title: 'Apply LUT to node', defaultPath: st.lutDir || ((await host.exists(def)) ? def : undefined), properties: ['openFile'], filters: [{ name: '3D/1D LUT', extensions: ['cube'] }] });
      if (!p) return; st.lutDir = p.replace(/[\\/][^\\/]+$/, '');
      try { await Grade.loadLut(p); pre(); n.lut = { path: p, name: p.split(/[\\/]/).pop() }; changed(false); renderAll(); toast(`LUT ${n.lut.name} applied`); } catch (e) { toast(e.message); }
    }
    function renderNodes() {
      const g = clip || st.graph === 'timeline' ? grade() : null;
      if (!g) { nodesBox.replaceChildren(el('div', { class: 'empty' }, 'No clip under the playhead')); return; }
      const out = [], y0 = 40; let x = 30, num = 0, maxY = 140;
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none');
      const line = (x1, y1, x2, y2) => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`); p.setAttribute('stroke', Theme.css(0.8)); p.setAttribute('stroke-width', '2'); p.setAttribute('fill', 'none'); svg.append(p); };
      const thumb = clip && clip.type === 'media' && App.media(clip.mediaId) && App.media(clip.mediaId).thumb ? `url("${fileUrl(App.media(clip.mediaId).thumb)}")` : '';
      const nodeBox = (n, nx, ny) => { num++; const label = String(num).padStart(2, '0');
        return el('div', { class: 'gnode' + (n.id === st.node ? ' sel' : '') + (n.enabled ? '' : ' off'), style: { left: nx + 'px', top: ny + 'px' }, title: 'Click to select, double-click to enable or disable',
          onclick: () => { if (st.node === n.id) return; st.node = n.id; renderNodes(); renderControls(); }, ondblclick: () => { pre(); n.enabled = !n.enabled; changed(false); },
          oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
            { label: n.enabled ? 'Disable node' : 'Enable node', key: 'Ctrl+D', on: () => { pre(); n.enabled = !n.enabled; changed(false); } },
            { label: 'Reset node', on: () => { pre(); Object.assign(n, { ...Grade.newNode(num), id: n.id, name: n.name }); changed(false); renderControls(); } },
            { label: 'Add parallel node', key: 'Alt+P', on: () => { st.node = n.id; addGroup('parallel'); } }, { label: 'Add layer node', key: 'Alt+L', on: () => { st.node = n.id; addGroup('layer'); } },
            { label: 'Add outside node', key: 'Alt+O', disabled: !Grade.nodeHasMask(n), on: () => addOutside(n) },
            n.shareId ? { label: 'Unshare node', on: () => { pre(); delete n.shareId; changed(false); } } : { label: 'Save as shared node', on: async () => { const nm = await prompt2('Shared node', 'Name', n.name); if (!nm) return; pre(); n.shareId = uid('sh_'); n.name = nm; changed(false); toast('Shared. Add it to other clips from any node menu.'); } },
            ...sharedList().filter(x => x.shareId !== n.shareId).map(x => ({ label: 'Add shared node: ' + x.name, on: () => { st.node = n.id; addShared(x); } })),
            { label: 'Apply LUT', on: () => { st.node = n.id; chooseLut(); } }, { label: 'Clear LUT', disabled: !n.lut, on: () => { pre(); n.lut = null; changed(false); } },
            '-', { label: 'Delete node', danger: true, on: () => deleteNode(n.id) }]); } },
          el('div', { class: 'gh' }, el('span', null, label + (n.shareId ? ' S' : '') + (n.keyInv ? ' O' : '')), el('span', { style: 'color:var(--dim)', title: 'W window, Q qualifier, T tracked' }, [(n.windows || []).some(w => w.on) ? 'W' : '', n.qual && n.qual.on ? 'Q' : '', n.track && n.track.d && n.track.d.length ? 'T' : '', n.lut ? 'LUT' : Grade.nodeIsNeutral(n) ? '' : '●'].filter(Boolean).join(' '))),
          el('div', { class: 'gt', style: { backgroundImage: thumb } })); };
      const mid = 34; let prevX = 0;
      g.nodes.forEach((n) => {
        if (Grade.isGroup(n)) { // mixer: inputs stacked, each fed from the left, all joined into the mixer on the right
          const h = n.nodes.length * 86, gy = y0 + mid - h / 2 + 8, top = Math.max(8, gy);
          n.nodes.forEach((sub, k) => { const ny = top + k * 86; out.push(nodeBox(sub, x + 18, ny)); line(prevX, y0 + mid, x + 18, ny + mid); line(x + 130, ny + mid, x + 170, y0 + mid); maxY = Math.max(maxY, ny + 90); });
          out.push(el('div', { class: 'gnode' + (n.enabled ? '' : ' off'), style: { left: x + 170 + 'px', top: y0 + mid - 14 + 'px', width: '28px', height: '28px', borderRadius: '50%', display: 'grid', placeItems: 'center', font: '700 10px var(--font-mono)' }, title: `${n.kind === 'layer' ? 'Layer' : 'Parallel'} mixer: right-click for options`,
            oncontextmenu: e => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [
              { label: n.kind === 'layer' ? 'Change to parallel mixer' : 'Change to layer mixer', on: () => { pre(); n.kind = n.kind === 'layer' ? 'parallel' : 'layer'; n.name = n.kind === 'layer' ? 'Layer Mixer' : 'Parallel Mixer'; changed(false); } },
              { label: n.enabled ? 'Disable mixer' : 'Enable mixer', on: () => { pre(); n.enabled = !n.enabled; changed(false); } }]); } }, n.kind === 'layer' ? 'L' : 'P'));
          x += 210; prevX = x - 12;
        } else { out.push(nodeBox(n, x, y0)); line(prevX, y0 + mid, x, y0 + mid); x += 112; prevX = x; x += 36; }
      });
      line(prevX, y0 + mid, 4000, y0 + mid);
      nodesBox.replaceChildren(svg, ...out, el('div', { class: 'hint', style: { position: 'absolute', left: '30px', top: maxY + 'px' } }, 'Nodes apply left to right. Alt+S serial, Alt+P parallel, Alt+L layer. Right-click a node for more.'));
      lutBtn.textContent = node() && node().lut ? `LUT: ${node().lut.name}` : 'LUT';
    }

    /* ----- clip strip + mini timeline ----- */
    const clipRow = el('div', { class: 'cliprow' });
    const mini = App.Timeline({ mode: 'overview', headers: false, trackH: { video: 14, audio: 8 }, kinds: ['video'], allowDrop: false });
    const clipsPane = pane('Clips', el('div', { style: 'display:grid;grid-template-rows:minmax(0,1fr) 34px;height:100%' }, clipRow, mini), { id: 'clips', noHead: true });
    function renderClips() {
      const vids = App.tl().clips.filter(c => App.track(c.track).kind === 'video' && c.type === 'media').sort((a, b) => a.start - b.start || a.track.localeCompare(b.track));
      if (!vids.length) { clipRow.replaceChildren(el('div', { class: 'empty', style: 'width:100%' }, 'No video clips on this timeline')); return; }
      clipRow.replaceChildren(...vids.map((c, i) => { const m = App.media(c.mediaId) || {};
        return el('div', { class: 'cthumb' + (clip && clip.id === c.id || App.sel.clips.has(c.id) ? ' sel' : ''), title: 'Click to grade. Ctrl+click to pick several clips. Right-click for groups and shot match.', oncontextmenu: e => clipMenu(e, c),
          onclick: e => { if (e.ctrlKey) { App.sel.clips.has(c.id) ? App.sel.clips.delete(c.id) : App.sel.clips.add(c.id); App.emit('selection'); return; } Engine.pause(); App.sel.clips = new Set([c.id]); App.setPlayhead(c.start); App.emit('selection'); } },
          el('img', { src: m.thumb ? fileUrl(m.thumb) : '' }), c.grade && !Grade.isNeutral(c.grade) ? el('span', { class: 'graded', title: 'Graded' }) : null,
          el('div', { class: 'n' }, el('span', null, String(i + 1).padStart(2, '0')), el('span', null, App.groupOf(c) ? App.groupOf(c).name : c.track), el('span', null, fmtTC(c.start, fps()))));
      }));
      const sel = clipRow.querySelector('.sel'); if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function clipMenu(e, c) {
      e.preventDefault(); const sel = App.selectedClips().filter(x => App.track(x.track).kind === 'video' && x.type === 'media'), these = sel.includes(c) ? sel : [c], groups = App.project.groups || [];
      const others = sel.filter(x => x !== c).length ? sel.filter(x => x !== c) : clip && clip !== c ? [clip] : [];
      contextMenu(e.clientX, e.clientY, [
        { label: 'Shot match to this clip', disabled: !others.length, on: () => shotMatch(c, others) },
        '-',
        { label: 'Add into a new group...', on: async () => { const nm = await prompt2('New group', 'Group name', 'Group ' + (groups.length + 1)); if (!nm) return; App.commit('group', () => { const gp = { id: uid('g_'), name: nm, pre: null, post: null }; (App.project.groups = App.project.groups || []).push(gp); for (const x of these) x.groupId = gp.id; }); renderAll(); } },
        ...groups.map(gp => ({ label: 'Add into group: ' + gp.name, on: () => { App.commit('group', () => { for (const x of these) x.groupId = gp.id; }); renderAll(); } })),
        { label: 'Remove from group', disabled: !these.some(x => x.groupId), on: () => { App.commit('ungroup', () => { for (const x of these) delete x.groupId; }); if (st.graph === 'pre' || st.graph === 'post') st.graph = 'clip'; renderAll(); } }]);
    }
    // a small RGB grab of a clip's source at a source frame, decoded the way renders decode it
    async function framePixels(c, F) {
      const m = c && c.type === 'media' ? App.media(c.mediaId) : null; if (!m || !m.hasVideo) return null;
      const buf = new Uint8Array(await host.rgbFrame(m.kind === 'image' && m.proxy ? m.proxy : m.path, m.kind === 'image' ? 0 : F / App.fps(), 64, 36, m.kind === 'video' && !m.colorSpace)), out = [];
      for (let i = 0; i + 2 < buf.length; i += 3) out.push([buf[i] / 255, buf[i + 1] / 255, buf[i + 2] / 255]); return out.length ? out : null;
    }
    const midF = c => { const it = App.renderPlan(App.tl(), 'video').find(x => x.clip === c); return it ? App.srcFrame(it, Math.floor((it.s + it.e) / 2)) : 0; };
    const stats = px => [0, 1, 2].map(i => { const v = px.map(p => p[i]), m = v.reduce((a, b) => a + b, 0) / v.length; return [m, Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length)]; });
    // shot match: a new node on each target that maps its graded picture's per-channel mean and spread onto the reference's
    async function shotMatch(ref, targets) {
      const pr = await framePixels(ref, ref === clip ? srcFrameNow() : midF(ref)); if (!pr) return toast('Shot match needs video or still clips');
      const R = stats(pr.map(p => Grade.applySpec(App.colorSpec(ref), p))), work = [];
      for (const t of targets) { const pt = await framePixels(t, t === clip ? srcFrameNow() : midF(t)); if (pt) work.push([t, stats(pt.map(p => Grade.applySpec(App.colorSpec(t), p)))]); }
      App.commit('shot match', () => { for (const [t, T] of work) { const n = Grade.newNode(1); n.name = 'Shot Match';
        for (let i = 0; i < 3; i++) { const gn = clamp(R[i][1] / Math.max(T[i][1], 1e-3), 0.25, 4); n.gain[i + 1] = gn - 1; n.offset[i + 1] = (R[i][0] - T[i][0] * gn) / gn; }
        if (!t.grade) t.grade = Grade.newGrade(); t.grade.nodes.push(n); } });
      st.node = null; renderAll(); toast('Matched ' + work.length + ' clip' + (work.length === 1 ? '' : 's') + ' to ' + App.clipName(ref));
    }
    // auto balance: gains that bring this node's input average to neutral grey
    async function autoBalance() {
      const n = node(); if (!n || !clip || st.graph === 'timeline') return toast('Pick a clip node to balance');
      const px = await framePixels(clip, srcFrameNow()); if (!px) return toast('Auto balance needs a video or still clip');
      const c = px.map(nodeInputColor).filter(p => Math.max(...p) < 0.97 && Math.max(...p) > 0.03); if (!c.length) return toast('The picture is too dark or bright to balance');
      const mean = [0, 1, 2].map(i => c.reduce((s, p) => s + p[i], 0) / c.length), Y = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2];
      pre(); for (let i = 0; i < 3; i++) { const G = 1 + n.gain[0] + n.gain[i + 1]; n.gain[i + 1] = G * Y / Math.max(mean[i], 1e-3) - 1 - n.gain[0]; } changed(false); renderControls(); toast('Balanced to neutral grey');
    }

    /* ----- primaries: wheels ----- */
    const WHEELS = [['lift', 'Lift', 0.25], ['gamma', 'Gamma', 0.25], ['gain', 'Gain', 0.5], ['offset', 'Offset', 0.25]];
    const DIRS = [[0, -1], [-Math.sqrt(3) / 2, 0.5], [Math.sqrt(3) / 2, 0.5]]; // red up, green lower-left, blue lower-right (screen coords)
    const makeWheel = ([key, label, range]) => {
      const A = n => key.startsWith('log.') ? n.log[key.slice(4)] : n[key];
      const cv = el('canvas', { width: 300, height: 300 }), master = el('canvas', { class: 'master', width: 300, height: 28, title: 'Drag for the master level' });
      const inputs = [0, 1, 2, 3].map(i => { const inp = el('input', { class: 'field num' }); inp.addEventListener('change', () => { const n = node(); if (!n) return; pre(); A(n)[i] = Number(inp.value) - (key === 'gain' && i === 0 ? 1 : 0) || 0; changed(false); drawWheel(); }); return inp; });
      const reset = iconBtn('reset', `Reset ${label.toLowerCase()}`, () => { const n = node(); if (!n) return; pre(); A(n).splice(0, 4, 0, 0, 0, 0); changed(false); drawWheel(); });
      const wrapEl = el('div', { class: 'wheel' }, el('div', { class: 'wname' }, label, reset), cv, master, el('div', { class: 'vals' }, inputs));
      function drawWheel() {
        const n = node(), x = cv.getContext('2d'), S = 300, c = S / 2, R = S / 2 - 14;
        x.clearRect(0, 0, S, S);
        for (let a = 0; a < 360; a += 2) { const r0 = (a - 90) * Math.PI / 180; x.strokeStyle = `hsl(${(a + 0) % 360} 75% 55%)`; x.lineWidth = 7; x.beginPath(); x.arc(c, c, R + 5, r0, r0 + 0.04); x.stroke(); }
        x.fillStyle = '#0c0f13'; x.beginPath(); x.arc(c, c, R, 0, Math.PI * 2); x.fill();
        x.strokeStyle = '#2a323b'; x.lineWidth = 1; x.beginPath(); x.moveTo(c - R, c); x.lineTo(c + R, c); x.moveTo(c, c - R); x.lineTo(c, c + R); x.stroke();
        const v = n ? A(n) : [0, 0, 0, 0]; const mean = (v[1] + v[2] + v[3]) / 3, d = [v[1] - mean, v[2] - mean, v[3] - mean];
        let px = 0, py = 0; for (let i = 0; i < 3; i++) { px += d[i] * DIRS[i][0]; py += d[i] * DIRS[i][1]; }
        const k = R / range * 1.5; const qx = c + px * k, qy = c + py * k;
        x.fillStyle = Theme.css(1); x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(qx, qy, 7, 0, Math.PI * 2); x.fill(); x.stroke();
        const mx = master.getContext('2d'); mx.clearRect(0, 0, 300, 28); mx.fillStyle = '#12161b'; mx.fillRect(0, 8, 300, 12);
        const mpos = 150 + clamp(v[0] / range, -1, 1) * 145; mx.fillStyle = Theme.css(0.5); mx.fillRect(Math.min(150, mpos), 8, Math.abs(mpos - 150), 12); mx.fillStyle = '#e6edf2'; mx.fillRect(mpos - 2, 4, 4, 20);
        inputs.forEach((inp, i) => { if (document.activeElement !== inp) inp.value = (v[i] + (key === 'gain' && i === 0 ? 1 : 0)).toFixed(2); });
      }
      const pick = e => {
        const n = node(); if (!n) return; const r = cv.getBoundingClientRect(); const S = r.width, R = S / 2 - 14 * S / 300, k = R / range * 1.5;
        let px = (e.clientX - r.left - S / 2) / k, py = (e.clientY - r.top - S / 2) / k; const len = Math.hypot(px, py), lim = range / 1.5 * 1.0; if (len > lim) { px *= lim / len; py *= lim / len; }
        const mean = (A(n)[1] + A(n)[2] + A(n)[3]) / 3;
        for (let i = 0; i < 3; i++) A(n)[i + 1] = (2 / 3) * (px * DIRS[i][0] + py * DIRS[i][1]) + mean;
        changed(true); drawWheel();
      };
      cv.addEventListener('mousedown', e => { if (!node()) return; pre(); pick(e); const up = () => { removeEventListener('mousemove', pick); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', pick); addEventListener('mouseup', up); });
      cv.addEventListener('dblclick', () => { const n = node(); if (!n) return; pre(); A(n)[1] = A(n)[2] = A(n)[3] = 0; changed(false); drawWheel(); });
      master.addEventListener('mousedown', e => {
        const n = node(); if (!n) return; pre(); const x0 = e.clientX, v0 = A(n)[0];
        const mv = ev => { A(n)[0] = clamp(v0 + (ev.clientX - x0) / master.getBoundingClientRect().width * range * 2, -range * 2, range * 2); changed(true); drawWheel(); };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', mv); addEventListener('mouseup', up);
      });
      master.addEventListener('dblclick', () => { const n = node(); if (!n) return; pre(); A(n)[0] = 0; changed(false); drawWheel(); });
      wrapEl.draw = drawWheel; return wrapEl;
    };
    const wheelEls = WHEELS.map(makeWheel);
    const logEls = [['log.shadow', 'Shadow', 0.25], ['log.mid', 'Midtone', 0.25], ['log.high', 'Highlight', 0.25], ['offset', 'Offset', 0.25]].map(makeWheel);
    const ADJ = [['temp', 'Temp', -100, 100, 1, 0], ['tint', 'Tint', -100, 100, 1, 0], ['contrast', 'Contrast', 0, 3, 0.01, 1], ['pivot', 'Pivot', 0, 1, 0.005, 0.435], ['sat', 'Sat', 0, 100, 0.5, 50], ['hue', 'Hue', 0, 100, 0.5, 50]];
    const adjInputs = ADJ.map(([k, label, min, max, step, def]) => {
      const inp = el('input', { class: 'field num', type: 'number', min, max, step });
      inp.addEventListener('input', () => { const n = node(); if (!n) return; pre(); n[k] = clamp(Number(inp.value), min, max); changed(true); });
      inp.addEventListener('change', () => changed(false));
      const lab = el('label', { title: 'Drag the label to adjust, double-click to reset' }, label, inp);
      lab.addEventListener('mousedown', e => { if (e.target === inp) return; const n = node(); if (!n) return; pre(); const x0 = e.clientX, v0 = n[k]; const mv = ev => { n[k] = clamp(v0 + (ev.clientX - x0) * step, min, max); inp.value = n[k].toFixed(step < 0.01 ? 3 : 2); changed(true); }; const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });
      lab.addEventListener('dblclick', () => { const n = node(); if (!n) return; pre(); n[k] = def; changed(false); inp.value = def; });
      return { k, inp, step };
    });
    /* ----- HDR zones: global, dark, shadow, light, highlight; each has colour balance, exposure and saturation ----- */
    const HDR_ZONES = [['global', 'Global'], ['dark', 'Dark'], ['shadow', 'Shadow'], ['light', 'Light'], ['highlight', 'Highlight']];
    const hdrEls = HDR_ZONES.map(([z, label]) => {
      const cv = el('canvas', { width: 200, height: 200, style: 'width:100%;max-width:120px;aspect-ratio:1;cursor:crosshair' });
      const exp = el('input', { type: 'range', min: -4, max: 4, step: 0.01, style: 'width:100%' }), sat = el('input', { type: 'range', min: 0, max: 2, step: 0.01, style: 'width:100%' });
      const vals = el('div', { class: 'mono', style: 'font-size:10px;color:var(--dim);text-align:center' });
      const zone = () => { const n = node(); return n && n.hdr[z]; };
      const drawZ = () => {
        const p = zone(), x = cv.getContext('2d'), S = 200, c = S / 2, R = 84; x.clearRect(0, 0, S, S);
        for (let a = 0; a < 360; a += 3) { x.strokeStyle = `hsl(${a} 70% 55%)`; x.lineWidth = 6; x.beginPath(); x.arc(c, c, R + 6, (a - 90) * Math.PI / 180, (a - 87) * Math.PI / 180); x.stroke(); }
        x.fillStyle = '#0c0f13'; x.beginPath(); x.arc(c, c, R, 0, Math.PI * 2); x.fill(); x.strokeStyle = '#2a323b'; x.beginPath(); x.moveTo(c - R, c); x.lineTo(c + R, c); x.moveTo(c, c - R); x.lineTo(c, c + R); x.stroke();
        if (!p) return; x.fillStyle = Theme.css(1); x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(c + p.x * R, c - p.y * R, 7, 0, Math.PI * 2); x.fill(); x.stroke();
        exp.value = p.exp; sat.value = p.sat; vals.textContent = `Exp ${p.exp.toFixed(2)}  Sat ${p.sat.toFixed(2)}`;
      };
      const pick = e => { const p = zone(); if (!p) return; const r = cv.getBoundingClientRect(); let dx = (e.clientX - r.left) / r.width * 2 - 1, dy = 1 - (e.clientY - r.top) / r.height * 2; const l = Math.hypot(dx, dy); if (l > 0.84) { dx *= 0.84 / l; dy *= 0.84 / l; } p.x = dx / 0.84; p.y = dy / 0.84; changed(true); drawZ(); };
      cv.addEventListener('mousedown', e => { if (!zone()) return; pre(); pick(e); const up = () => { removeEventListener('mousemove', pick); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', pick); addEventListener('mouseup', up); });
      cv.addEventListener('dblclick', () => { const p = zone(); if (!p) return; pre(); p.x = 0; p.y = 0; changed(false); drawZ(); });
      exp.addEventListener('input', () => { const p = zone(); if (!p) return; pre(); p.exp = Number(exp.value); changed(true); drawZ(); }); exp.addEventListener('change', () => changed(false)); exp.addEventListener('dblclick', () => { const p = zone(); if (p) { pre(); p.exp = 0; changed(false); drawZ(); } });
      sat.addEventListener('input', () => { const p = zone(); if (!p) return; pre(); p.sat = Number(sat.value); changed(true); drawZ(); }); sat.addEventListener('change', () => changed(false)); sat.addEventListener('dblclick', () => { const p = zone(); if (p) { pre(); p.sat = 1; changed(false); drawZ(); } });
      const w = el('div', { class: 'wheel' }, el('div', { class: 'wname' }, label), cv, el('div', { style: 'display:grid;grid-template-columns:30px 1fr;gap:2px 6px;width:100%;font-size:10px;color:var(--dim);align-items:center' }, 'Exp', exp, 'Sat', sat), vals);
      w.draw = drawZ; return w;
    });
    const primBody = el('div', null, el('div', { class: 'adjrow' }, adjInputs.map(a => a.inp.parentNode)), el('div', { class: 'wheels' }, wheelEls));
    const hdrBody = el('div', { hidden: true }, el('div', { style: 'display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;padding:8px 10px' }, hdrEls),
      el('div', { class: 'hint', style: 'padding:0 12px' }, 'Zones are bands of brightness, in stops around mid grey. Double-click a wheel or slider to reset it.'));
    // log wheels: shadow / midtone / highlight offsets split at the low and high range
    const logRange = [['Low range', 'lo', 0.333], ['High range', 'hi', 0.55]].map(([nm, k, def]) => numProp(nm, () => { const n = node(); return n && n.log ? n.log[k] : def; }, (v, isLive) => { const n = node(); if (!n) return; pre(); n.log[k] = v; changed(isLive); }, { min: 0, max: 1, step: 0.005, dec: 3, def }));
    const logBody = el('div', { hidden: true }, el('div', { class: 'wheels' }, logEls), el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:0 12px' }, logRange));
    // RGB mixer: how much of each input channel goes into each output
    const MIXROWS = ['Red output', 'Green output', 'Blue output'];
    const mixInputs = MIXROWS.map((_, r) => [0, 1, 2].map(ci => numProp(['R', 'G', 'B'][ci], () => { const n = node(); return n && n.mixer ? n.mixer.m[r][ci] : (r === ci ? 1 : 0); }, (v, isLive) => { const n = node(); if (!n) return; pre(); n.mixer.m[r][ci] = v; changed(isLive); }, { min: -3, max: 3, rmin: -2, rmax: 2, step: 0.01, dec: 2, def: r === ci ? 1 : 0 })));
    const mixMono = chipBtn('Monochrome', false, () => { const n = node(); if (!n) return; pre(); n.mixer.mono = !n.mixer.mono; changed(false); renderMixer(); }, 'All three outputs take the red row');
    const mixLum = chipBtn('Preserve luminance', false, () => { const n = node(); if (!n) return; pre(); n.mixer.keepLum = !n.mixer.keepLum; changed(false); renderMixer(); }, 'Keep brightness while mixing');
    const mixBody = el('div', { hidden: true, style: 'padding:6px 12px' }, el('div', { style: 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px' }, MIXROWS.map((t, r) => el('div', null, el('div', { class: 'chip lit', style: 'display:inline-block;margin-bottom:4px' }, t), mixInputs[r]))),
      el('div', { style: 'display:flex;gap:6px;margin-top:8px;align-items:center' }, mixMono, mixLum, iconBtn('reset', 'Reset the mixer', () => { const n = node(); if (!n) return; pre(); n.mixer = Grade.newMixer(); changed(false); renderMixer(); })));
    function renderMixer() { const n = node(); mixInputs.flat().forEach(r => r.sync()); mixMono.classList.toggle('lit', !!(n && n.mixer && n.mixer.mono)); mixLum.classList.toggle('lit', !!(n && n.mixer && n.mixer.keepLum)); }
    const PRIM = [['prim', 'Primaries', primBody], ['log', 'Log', logBody], ['mix', 'RGB mixer', mixBody], ['hdr', 'HDR', hdrBody]];
    const primTabs = PRIM.map(([k, t]) => el('button', { class: 'chip', onclick: () => showPrim(k) }, t));
    function showPrim(k) { st.primTab = k; PRIM.forEach(([pk, , body], i) => { body.hidden = pk !== k; primTabs[i].classList.toggle('lit', pk === k); }); if (k === 'hdr') hdrEls.forEach(h => h.draw()); if (k === 'log') { logEls.forEach(w => w.draw()); logRange.forEach(r => r.sync()); } if (k === 'mix') renderMixer(); }
    const primPane = pane('Primaries', el('div', null, primBody, logBody, mixBody, hdrBody), { actions: [...primTabs, el('button', { class: 'btn sm outline', title: 'Auto balance: bring the average colour at this node to neutral grey', onclick: () => autoBalance() }, 'Auto')] });
    showPrim(st.primTab || 'prim');

    /* ----- curves ----- */
    const ccv = el('canvas', { width: 600, height: 600, style: 'width:min(100cqw,100cqh);height:min(100cqw,100cqh);cursor:crosshair;display:block' });
    // curve modes: custom (Y/R/G/B), the five "vs" curves, and the colour warper mesh
    const CMODES = [['custom', 'Custom'], ['hh', 'Hue v hue'], ['hs', 'Hue v sat'], ['hl', 'Hue v lum'], ['ls', 'Lum v sat'], ['ss', 'Sat v sat'], ['warp', 'Warper']];
    st.curveMode = st.curveMode || 'custom';
    const modeSel = el('select', { class: 'field', style: 'height:22px' }, CMODES.map(([k, t]) => el('option', { value: k, selected: st.curveMode === k }, t)));
    modeSel.addEventListener('change', () => { st.curveMode = modeSel.value; chBtns.forEach(b => b.hidden = st.curveMode !== 'custom'); drawCurve(); });
    const chBtns = ['y', 'r', 'g', 'b'].map(ch => el('button', { class: 'chip' + (st.curveCh === ch ? ' lit' : ''), hidden: st.curveMode !== 'custom', onclick: () => { st.curveCh = ch; chBtns.forEach((b, i) => b.classList.toggle('lit', ['y', 'r', 'g', 'b'][i] === ch)); drawCurve(); } }, ch.toUpperCase()));
    const resetCurve = () => { const n = node(); if (!n) return; pre(); const m = st.curveMode; if (m === 'custom') n.curves[st.curveCh] = [[0, 0], [1, 1]]; else if (m === 'warp') n.warp = Grade.newWarp(); else n.hcurves[m] = Grade.newHueCurves()[m]; changed(false); drawCurve(); };
    const curveBody = el('div', { style: 'height:100%;padding:8px;box-sizing:border-box' }, el('div', { style: 'height:100%;width:100%;container-type:size;display:grid;place-items:center' }, ccv));
    const curveActs = [modeSel, ...chBtns, iconBtn('reset', 'Reset this curve', resetCurve)];
    const CH_COL = { y: '#e6edf2', r: '#e0463c', g: '#3fbf5a', b: '#4a7ae8' };
    const HUE_RANGE = { hh: [-0.5, 0.5], hl: [-0.5, 0.5], hs: [0, 2], ls: [0, 2], ss: [0, 2] }; // value axis per curve
    const isHueX = m => m === 'hh' || m === 'hs' || m === 'hl';
    function drawHueCurve(n, m) {
      const x = ccv.getContext('2d'), S = 600, [lo, hi] = HUE_RANGE[m], toY = v => S - (v - lo) / (hi - lo) * S, neutral = m === 'hh' || m === 'hl' ? 0 : 1;
      x.clearRect(0, 0, S, S); x.fillStyle = '#0c0f13'; x.fillRect(0, 0, S, S);
      for (let i = 0; i < S; i++) { x.fillStyle = isHueX(m) ? `hsla(${i / S * 360},70%,50%,0.18)` : `rgba(255,255,255,${(m === 'ls' ? i / S : 0.05 + i / S * 0.15) * 0.25})`; x.fillRect(i, 0, 1, S); }
      x.strokeStyle = '#2a323b'; x.beginPath(); x.moveTo(0, toY(neutral)); x.lineTo(S, toY(neutral)); x.stroke();
      const pts = n.hcurves[m], T = isHueX(m) ? Grade.hueTable(pts) : Grade.curveTable(pts);
      x.strokeStyle = '#e6edf2'; x.lineWidth = 2.5; x.beginPath(); for (let i = 0; i <= 300; i++) { const u = i / 300, v = isHueX(m) ? Grade.lookupWrap(T, u) : Grade.lookup(T, u); i ? x.lineTo(u * S, toY(v)) : x.moveTo(0, toY(v)); } x.stroke();
      for (const [px, py] of pts) { x.fillStyle = isHueX(m) ? `hsl(${px * 360} 70% 50%)` : '#0c0f13'; x.strokeStyle = '#e6edf2'; x.lineWidth = 2; x.beginPath(); x.arc(px * S, toY(py), 8, 0, Math.PI * 2); x.fill(); x.stroke(); }
    }
    function drawWarp(n) {
      const x = ccv.getContext('2d'), S = 600, c = S / 2, R = 270; x.clearRect(0, 0, S, S); x.fillStyle = '#0c0f13'; x.fillRect(0, 0, S, S);
      for (let a = 0; a < 360; a += 2) for (let r = 0; r < R; r += 6) { x.fillStyle = `hsla(${a},${r / R * 80}%,45%,0.5)`; const t = (a - 90) * Math.PI / 180; x.fillRect(c + Math.cos(t) * r, c + Math.sin(t) * r, 6, 6); }
      const W = n.warp, pt = (i, ring) => { const h = i / 12 + W.dh[ring * 12 + i], s = (ring + 1) / 3 * (1 + W.ds[ring * 12 + i]); const t = h * 2 * Math.PI - Math.PI / 2; return [c + Math.cos(t) * s * R, c + Math.sin(t) * s * R]; };
      x.strokeStyle = 'rgba(255,255,255,0.5)'; x.lineWidth = 1;
      for (let ring = 0; ring < 3; ring++) { x.beginPath(); for (let i = 0; i <= 12; i++) { const [px, py] = pt(i % 12, ring); i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); }
      for (let i = 0; i < 12; i++) { x.beginPath(); x.moveTo(c, c); for (let ring = 0; ring < 3; ring++) { const [px, py] = pt(i, ring); x.lineTo(px, py); } x.stroke(); }
      for (let ring = 0; ring < 3; ring++) for (let i = 0; i < 12; i++) { const [px, py] = pt(i, ring), moved = W.dh[ring * 12 + i] || W.ds[ring * 12 + i]; x.fillStyle = moved ? Theme.css(1) : '#e6edf2'; x.beginPath(); x.arc(px, py, 6, 0, Math.PI * 2); x.fill(); }
    }
    function drawCurve() {
      const nn = node(); if (nn && st.curveMode === 'warp') return drawWarp(nn); if (nn && st.curveMode !== 'custom') return drawHueCurve(nn, st.curveMode);
      const n = nn, x = ccv.getContext('2d'), S = 600; x.clearRect(0, 0, S, S); x.fillStyle = '#0c0f13'; x.fillRect(0, 0, S, S);
      x.strokeStyle = '#1f262e'; x.lineWidth = 1; for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(i * S / 4, 0); x.lineTo(i * S / 4, S); x.moveTo(0, i * S / 4); x.lineTo(S, i * S / 4); x.stroke(); }
      x.strokeStyle = '#2a323b'; x.beginPath(); x.moveTo(0, S); x.lineTo(S, 0); x.stroke();
      if (!n) return;
      for (const ch of ['y', 'r', 'g', 'b']) {
        if (ch === st.curveCh) continue; const pts = n.curves[ch]; if (pts.length === 2 && pts[0][1] === 0 && pts[1][1] === 1) continue;
        const T = Grade.curveTable(pts); x.strokeStyle = CH_COL[ch] + '66'; x.beginPath(); for (let i = 0; i <= 100; i++) { const v = Grade.lookup(T, i / 100); i ? x.lineTo(i / 100 * S, S - v * S) : x.moveTo(0, S - v * S); } x.stroke();
      }
      const pts = n.curves[st.curveCh], T = Grade.curveTable(pts);
      x.strokeStyle = CH_COL[st.curveCh]; x.lineWidth = 2.5; x.beginPath(); for (let i = 0; i <= 200; i++) { const v = Grade.lookup(T, i / 200); i ? x.lineTo(i / 200 * S, S - v * S) : x.moveTo(0, S - v * S); } x.stroke();
      for (const [px, py] of pts) { x.fillStyle = '#0c0f13'; x.strokeStyle = CH_COL[st.curveCh]; x.lineWidth = 2; x.beginPath(); x.arc(px * S, S - py * S, 8, 0, Math.PI * 2); x.fill(); x.stroke(); }
    }
    ccv.addEventListener('mousedown', e => {
      const n = node(); if (!n) return; const r = ccv.getBoundingClientRect(); const toP = ev => [clamp((ev.clientX - r.left) / r.width, 0, 1), clamp(1 - (ev.clientY - r.top) / r.height, 0, 1)];
      const m = st.curveMode;
      if (m === 'warp') { // drag a mesh point: angle moves its hue, distance its saturation
        const W = n.warp, c = r.width / 2, R = r.width * 270 / 600; let best = null, bd = 14;
        for (let ring = 0; ring < 3; ring++) for (let i = 0; i < 12; i++) { const h = i / 12 + W.dh[ring * 12 + i], s = (ring + 1) / 3 * (1 + W.ds[ring * 12 + i]), t = h * 2 * Math.PI - Math.PI / 2; const d = Math.hypot(e.clientX - r.left - (c + Math.cos(t) * s * R), e.clientY - r.top - (c + Math.sin(t) * s * R)); if (d < bd) { bd = d; best = [ring, i]; } }
        if (!best) return; const [ring, i] = best, k = ring * 12 + i; pre();
        if (e.detail === 2) { W.dh[k] = 0; W.ds[k] = 0; changed(false); return drawCurve(); }
        const mv = ev => { const dx = ev.clientX - r.left - c, dy = ev.clientY - r.top - c; let h = (Math.atan2(dy, dx) + Math.PI / 2) / (2 * Math.PI); h = ((h % 1) + 1) % 1; let dh = h - i / 12; if (dh > 0.5) dh -= 1; if (dh < -0.5) dh += 1;
          W.dh[k] = clamp(dh, -1 / 12, 1 / 12); W.ds[k] = clamp(Math.hypot(dx, dy) / R / ((ring + 1) / 3) - 1, -0.9, 1.5); changed(true); drawCurve(); };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); return;
      }
      if (m !== 'custom') { // hue/lum/sat "vs" curves: value axis per curve, hue curves wrap around
        const [lo, hi] = HUE_RANGE[m], pts = n.hcurves[m], toV = y => lo + y * (hi - lo); let [px, py] = toP(e); pre();
        let idx = pts.findIndex(p => Math.hypot((p[0] - px) * r.width, ((p[1] - lo) / (hi - lo) - py) * r.height) < 12);
        if (e.detail === 2) { if (idx >= 0 && pts.length > 2) { pts.splice(idx, 1); changed(false); drawCurve(); } return; }
        if (idx < 0) { pts.push([px, toV(py)]); pts.sort((a, b) => a[0] - b[0]); idx = pts.findIndex(p => p[0] === px); }
        const mv = ev => { const [qx, qy] = toP(ev); pts[idx] = [isHueX(m) ? qx : (idx === 0 ? 0 : idx === pts.length - 1 && pts[idx][0] === 1 ? 1 : qx), toV(qy)]; changed(true); drawCurve(); };
        const up = () => { pts.sort((a, b) => a[0] - b[0]); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); changed(true); drawCurve(); return;
      }
      const pts = n.curves[st.curveCh]; let [px, py] = toP(e); pre();
      let idx = pts.findIndex(p => Math.hypot((p[0] - px) * r.width, (p[1] - py) * r.height) < 12);
      if (e.button === 2 || e.detail === 2) { if (idx > 0 && idx < pts.length - 1) { pts.splice(idx, 1); changed(false); drawCurve(); } return; }
      if (idx < 0) { pts.push([px, py]); pts.sort((a, b) => a[0] - b[0]); idx = pts.findIndex(p => p[0] === px && p[1] === py); }
      const end = idx === 0 || idx === pts.length - 1;
      const mv = ev => { const [qx, qy] = toP(ev); const lo = idx > 0 ? pts[idx - 1][0] + 0.01 : 0, hi = idx < pts.length - 1 ? pts[idx + 1][0] - 0.01 : 1; pts[idx] = [end ? pts[idx][0] : clamp(qx, lo, hi), qy]; changed(true); drawCurve(); };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); changed(false); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); changed(true); drawCurve();
    });
    ccv.addEventListener('contextmenu', e => e.preventDefault());

    /* ----- keys: the qualifier, power windows and the window tracker (palettes beside the curves) ----- */
    const live = (fn, redraw) => (v, isLive) => { const n = node(); if (!n) return; pre(); fn(n, v); changed(isLive); if (redraw) redraw(); drawOverlay(); };
    // the playing clip's plan item, and the source frame under the playhead (windows and tracks are kept in source frames)
    const planItem = () => clip && App.renderPlan(App.tl(), 'video').find(it => it.clip === clip);
    const srcFrameNow = () => { if (st.graph === 'timeline') return App.playhead; const it = planItem(); return it ? (clip.type === 'media' ? App.srcFrame(it, clamp(App.playhead, it.s, it.e - 1)) : App.playhead - clip.start) : 0; };
    const srcDims = () => { const m = st.graph !== 'timeline' && clip && clip.type === 'media' ? App.media(clip.mediaId) : null; if (!m) return [App.project.width, App.project.height]; return Math.abs(m.rotation || 0) % 180 === 90 ? [m.height, m.width] : [m.width, m.height]; };

    // qualifier
    const ensureQual = () => { const n = node(); if (!n) return null; if (!n.qual) n.qual = { ...Grade.newQualifier(), on: false }; for (const [k, v] of Object.entries(Grade.newQualifier())) if (n.qual[k] === undefined) n.qual[k] = deepClone(v); return n.qual; };
    const qualBars = {}, qualRows = []; let qualInfo3d = null;
    const QCH = [['h', 'Hue', ['Center', 'Width', 'Soft']], ['s', 'Sat', ['Low', 'High', 'Soft']], ['l', 'Lum', ['Low', 'High', 'Soft']], ['r', 'Red', ['Low', 'High', 'Soft']], ['g', 'Green', ['Low', 'High', 'Soft']], ['b', 'Blue', ['Low', 'High', 'Soft']]];
    const qualHead = {}, qualSec = {};
    const QMODE_CH = { hsl: ['h', 's', 'l'], rgb: ['r', 'g', 'b'], luma: ['l'], '3d': [] };
    const qualBody = el('div', { style: 'padding:6px 12px;overflow:auto;height:100%;box-sizing:border-box' }, QCH.map(([ch, label, names]) => {
      const bar = qualBars[ch] = el('canvas', { width: 400, height: 14, style: 'width:100%;height:14px;display:block;margin:2px 0 4px' });
      const tog = qualHead[ch] = chipBtn(label, true, () => { const q = ensureQual(); if (!q) return; pre(); q[ch + 'On'] = !q[ch + 'On']; changed(false); renderQual(); }, `Use ${label.toLowerCase()} in the key`);
      const rows = names.map((nm, i) => numProp(nm, () => { const n = node(); return n && n.qual && n.qual[ch] ? n.qual[ch][i] : Grade.newQualifier()[ch][i]; }, live((n, v) => { const q = ensureQual(); q.on = true; q[ch][i] = v; }, drawQualBars), { min: 0, max: i === 2 ? 0.5 : 1, step: 0.005, dec: 3 }));
      qualRows.push(...rows);
      return (qualSec[ch] = el('div', { style: 'margin-bottom:6px' }, el('div', { style: 'display:flex;align-items:center;gap:6px' }, tog), bar, rows));
    }), (qualSec['3d'] = (() => { // 3D: keys by nearness to colours picked in the viewer
      const rows = [['Radius', 'rad', 0.01, 0.5, 0.08], ['Soft', 'soft3', 0, 0.3, 0.05]].map(([nm, k, min, max, def]) => numProp(nm, () => { const n = node(); return n && n.qual ? (n.qual[k] ?? def) : def; }, live((n, v) => { const q = ensureQual(); q.on = true; q[k] = v; }), { min, max, step: 0.005, dec: 3, def }));
      qualRows.push(...rows); qualInfo3d = el('span', { class: 'mono', style: 'font-size:11px;color:var(--dim)' });
      return el('div', { style: 'margin-bottom:6px' }, el('div', { style: 'display:flex;align-items:center;gap:8px;margin-bottom:4px' }, el('div', { class: 'chip lit' }, '3D'), qualInfo3d, el('button', { class: 'btn sm outline', onclick: () => { const q = ensureQual(); if (!q) return; pre(); q.pts = []; q.neg = []; changed(false); renderQual(); } }, 'Clear')), rows,
        el('div', { class: 'hint' }, 'With Pick on, click the colours to key; Alt+click picks colours to leave out.'));
    })()), (() => { // matte finesse: levels on the key, then a blur
      const MF = [['Clean black', 'cb', 0, 1, 0.005, 3, 0], ['Clean white', 'cw', 0, 1, 0.005, 3, 1], ['Blur', 'blur', 0, 100, 0.5, 1, 0]];
      const rows = MF.map(([nm, k, min, max, step, dec, def]) => numProp(nm, () => { const n = node(); return n && n.qual ? (n.qual[k] ?? def) : def; }, live((n, v) => { const q = ensureQual(); q.on = true; q[k] = v; }), { min, max, step, dec, def }));
      qualRows.push(...rows); return el('div', null, el('div', { class: 'chip lit', style: 'display:inline-block;margin:2px 0 4px' }, 'Matte finesse'), rows);
    })());
    function drawQualBars() {
      const q = node() && node().qual;
      for (const [ch] of QCH) {
        const cv = qualBars[ch], x = cv.getContext('2d'), W = 400, H = 14;
        for (let i = 0; i < W; i++) { const t = i / W, c8 = Math.round(t * 255); x.fillStyle = ch === 'h' ? `hsl(${t * 360} 75% 50%)` : ch === 's' ? `hsl(30 ${t * 100}% 50%)` : ch === 'r' ? `rgb(${c8},0,0)` : ch === 'g' ? `rgb(0,${c8},0)` : ch === 'b' ? `rgb(0,0,${c8})` : `hsl(0 0% ${t * 100}%)`; x.fillRect(i, 0, 1, H); }
        if (!q || !q.on || !q[ch] || ((q.mode || 'hsl') !== 'luma' && q[ch + 'On'] === false)) { x.fillStyle = 'rgba(8,10,12,0.6)'; x.fillRect(0, 0, W, H); continue; }
        x.fillStyle = 'rgba(8,10,12,0.72)';
        for (let i = 0; i < W; i++) { const t = (i + 0.5) / W, sm = Grade.smooth; let k;
          if (ch === 'h') { const d = Math.abs((((t - q.h[0]) % 1) + 1.5) % 1 - 0.5); k = 1 - sm(q.h[1] / 2, q.h[1] / 2 + q.h[2], d); } else { const [lo, hi, sf] = q[ch]; k = sm(lo - sf, lo, t) * (1 - sm(hi, hi + sf, t)); }
          x.globalAlpha = 1 - k; x.fillRect(i, 0, 1, H); }
        x.globalAlpha = 1;
      }
    }
    const qOn = chipBtn('Qualifier', false, () => { const q = ensureQual(); if (!q) return; pre(); q.on = !q.on; changed(false); renderQual(); }, 'Key this node by colour');
    const qPick = chipBtn('Pick', false, () => { st.pick = !st.pick; renderQual(); drawOverlay(); }, 'Click the viewer to key that colour. Shift+click adds to the key.');
    const qHl = chipBtn('Highlight', false, () => { st.hl = !st.hl; renderQual(); applyHighlight(); }, 'Show the key: selected areas in colour, the rest grey (Shift+H)');
    const qInv = chipBtn('Invert', false, () => { const q = ensureQual(); if (!q) return; pre(); q.inv = !q.inv; changed(false); renderQual(); }, 'Key everything except the selected colours');
    const qMode = el('select', { class: 'field', style: 'height:22px', title: 'Qualifier type' }, [['hsl', 'HSL'], ['rgb', 'RGB'], ['luma', 'Lum'], ['3d', '3D']].map(([v, t]) => el('option', { value: v }, t)));
    qMode.addEventListener('change', () => { const q = ensureQual(); if (!q) return; pre(); q.mode = qMode.value; q.on = true; changed(false); renderQual(); });
    const qualActs = [qOn, qMode, qPick, qHl, qInv, iconBtn('reset', 'Reset the qualifier', () => { const n = node(); if (!n) return; pre(); n.qual = null; changed(false); renderQual(); })];
    function renderQual() {
      const q = node() && node().qual; qOn.classList.toggle('lit', !!(q && q.on)); qPick.classList.toggle('lit', !!st.pick); qHl.classList.toggle('lit', !!st.hl); qInv.classList.toggle('lit', !!(q && q.inv));
      for (const [ch] of QCH) qualHead[ch].classList.toggle('lit', !q || q[ch + 'On'] !== false);
      const mode = (q && q.mode) || 'hsl'; qMode.value = mode; for (const k of Object.keys(qualSec)) qualSec[k].hidden = k === '3d' ? mode !== '3d' : !QMODE_CH[mode].includes(k);
      if (qualInfo3d) qualInfo3d.textContent = `${(q && q.pts || []).length} picked, ${(q && q.neg || []).length} left out`;
      qualRows.forEach(r => r.sync()); drawQualBars();
    }
    const applyHighlight = () => { const n = node(); Engine.highlight = st.hl && n && (clip || st.graph === 'timeline') ? { clipId: st.graph === 'timeline' ? 'timeline' : clip.id, nodeId: n.id } : null; Engine.request(); };
    // the colour at this node's input: the source through the input transform and the nodes before it (their keys aside)
    function nodeInputColor(rgb) {
      const cs = App.colorSpec(clip), n = node(), chain = (App.gradeChain(clip) || { nodes: [] }).nodes; let v = Grade.inputTransform(cs.input, rgb);
      const top = chain.findIndex(x => x.id === n.id || (Grade.isGroup(x) && Grade.allNodes({ nodes: [x] }).some(y => y.id === n.id)));
      for (const x of chain.slice(0, Math.max(0, top))) if (x.enabled && !Grade.nodeIsNeutral(x)) v = Grade.applyNode(Grade.compile(x), v);
      return v.map(t => clamp(t, 0, 1));
    }
    function pickColor(u, v, add, out) {
      if (st.graph === 'timeline') return toast('Pick colours on a clip grade');
      const raw = Engine.samplePixel(clip, u, v); if (!raw) return toast('No picture to sample here yet');
      const c = nodeInputColor(raw), H = Grade.rgbToHsv(c)[0], S = Math.max(...c) - Math.min(...c), L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      const q = ensureQual(); pre(); q.on = true; const mode = q.mode || 'hsl';
      if (mode === '3d') (out ? q.neg : q.pts).push(c.map(x => +x.toFixed(4)));
      else if (mode === 'rgb') ['r', 'g', 'b'].forEach((ch, i) => { const x = c[i]; q[ch] = add ? [Math.min(q[ch][0], x - 0.06), Math.max(q[ch][1], x + 0.06), q[ch][2]] : [Math.max(0, x - 0.12), Math.min(1, x + 0.12), 0.05]; });
      else if (mode === 'luma') q.l = add ? [Math.min(q.l[0], L - 0.05), Math.max(q.l[1], L + 0.05), q.l[2]] : [Math.max(0, L - 0.15), Math.min(1, L + 0.15), 0.08];
      else if (!add) { q.h = [H, 0.08, 0.04]; q.s = [Math.max(0, S - 0.15), Math.min(1, S + 0.25), 0.08]; q.l = [Math.max(0, L - 0.2), Math.min(1, L + 0.2), 0.08]; }
      else { // widen the hue arc and the ranges to include this colour
        const d = (((H - q.h[0]) % 1) + 1.5) % 1 - 0.5, lo = Math.min(-q.h[1] / 2, d - 0.03), hi = Math.max(q.h[1] / 2, d + 0.03);
        q.h = [(((q.h[0] + (lo + hi) / 2) % 1) + 1) % 1, Math.min(1, hi - lo), q.h[2]];
        q.s = [Math.min(q.s[0], Math.max(0, S - 0.1)), Math.max(q.s[1], Math.min(1, S + 0.1)), q.s[2]]; q.l = [Math.min(q.l[0], Math.max(0, L - 0.1)), Math.max(q.l[1], Math.min(1, L + 0.1)), q.l[2]];
      }
      changed(false); renderQual();
    }

    // windows
    const curWin = () => { const n = node(), ws = (n && n.windows) || []; return ws.find(w => w.id === st.win) || ws[0] || null; };
    function addWindow(t) { const n = node(); if (!n) return toast('Select a clip to grade'); pre(); (n.windows = n.windows || []).push(Grade.newWindow(t)); st.win = n.windows[n.windows.length - 1].id; changed(false); renderWin(); drawOverlay(); }
    const winActs = [['linear', 'Linear'], ['circle', 'Circle'], ['polygon', 'Polygon'], ['curve', 'Curve'], ['gradient', 'Gradient']].map(([t, lab]) => el('button', { class: 'btn sm outline', title: `Add a ${t} window to this node`, onclick: () => addWindow(t) }, icon('plus'), lab));
    /* AI mattes key this node too (multiplied with its windows): Magic Mask follows an object clicked in the viewer, Depth a range of distance */
    const aiReady = () => { const n = node(); if (!n || !clip) { toast('Select a clip to grade'); return null; } if ((st.graph || 'clip') !== 'clip') { toast('AI mattes follow clip grades. Switch the node graph to Clip.'); return null; }
      if (clip.type !== 'media' || (App.media(clip.mediaId) || {}).kind !== 'video') { toast('AI mattes need a video clip'); return null; } return n; };
    async function runAI(title, go) { const msg = el('div', { class: 'mono', style: 'min-width:300px' }, 'Starting...'); let pp = null;
      try { return await go(p => { if (!pp) pp = popup(title, msg, []); msg.textContent = `Analysing every frame of the clip... ${p}%`; }); } catch (e) { AI.fail(e, { 'Depth map': 'Depth Map', 'Magic mask': 'Magic Mask' }[title] || title); return null; } finally { if (pp) pp.close(); } }
    async function magicMaskAt(u, v, F) { const n = aiReady(); if (!n) return; const r = await runAI('Magic mask', p => AI.magicMask(clip.id, u, v, F, { node: n.id }, p)); if (r) { renderWin(); toast('Magic Mask keys this node'); } }
    winActs.push(
      el('button', { class: 'btn sm outline', title: 'Magic Mask: click an object in the viewer; it is followed through the clip and keys this node', onclick: async () => { if (!aiReady() || !await AI.allow('mask')) return; st.aiPick = !st.aiPick; drawOverlay(); if (st.aiPick) toast('Click the object to mask in the viewer'); } }, 'Magic mask'),
      el('button', { class: 'btn sm outline', title: 'Depth Map: keys this node to a range of distance, from a depth model run on every frame', onclick: async () => { const n = aiReady(); if (!n) return; const r = await runAI('Depth map', p => AI.depthMap([clip.id], { node: n.id }, p)); if (r && r.length) { renderWin(); toast('Depth keys this node: set its range under the windows'); } } }, 'Depth'));
    const winList = el('div', { style: 'display:flex;flex-direction:column;gap:2px;margin-bottom:6px' }), aiBox = el('div'), winProps = el('div');
    const winBody = el('div', { style: 'padding:6px 12px;overflow:auto;height:100%;box-sizing:border-box' }, winList, aiBox, winProps, el('div', { class: 'hint', style: 'padding:4px 0' }, 'Drag a window in the viewer to move it, its handles to size and turn it. Polygon and curve points drag one by one; Shift+click an edge adds a point, double-click a point removes it.'));
    let winRows = [];
    function renderWin() {
      const n = node(), ws = (n && n.windows) || [], cw = curWin(), ai = n && n.ai;
      aiBox.replaceChildren(...(ai ? [el('div', { style: 'display:flex;align-items:center;gap:6px;padding:3px 6px;margin-bottom:4px;border:1px solid var(--line)' },
          el('span', { class: 'mono', style: 'flex:1;font-size:11px' }, ai.kind === 'depth' ? 'AI depth map' : 'AI magic mask'),
          chipBtn(ai.on !== false ? 'On' : 'Off', ai.on !== false, () => { pre(); ai.on = ai.on === false; changed(false); renderWin(); }, 'Use this matte'),
          chipBtn('Invert', !!ai.inv, () => { pre(); ai.inv = !ai.inv; changed(false); renderWin(); }, 'Grade outside it instead'),
          iconBtn('trash', 'Take the matte off this node', () => { pre(); delete n.ai; changed(false); renderWin(); })),
        ...(ai.kind === 'depth' ? [numProp('Depth from', () => n.ai.lo, live((nd, v) => { nd.ai.lo = v; }), { min: 0, max: 1, step: 0.01, dec: 2, def: 0.5 }), numProp('Depth to', () => n.ai.hi, live((nd, v) => { nd.ai.hi = v; }), { min: 0, max: 1, step: 0.01, dec: 2, def: 1 }),
          numProp('Depth soft', () => n.ai.soft, live((nd, v) => { nd.ai.soft = v; }), { min: 0, max: 0.5, step: 0.005, dec: 3, def: 0.1 }), el('div', { class: 'hint', style: 'padding:2px 0 6px' }, 'Depth runs from 0 (farthest) to 1 (nearest). Shift+H shows the key.')] : [])] : []));
      winList.replaceChildren(...(ws.length ? ws.map((w, i) => el('div', { style: `display:flex;align-items:center;gap:6px;padding:3px 6px;cursor:pointer;border:1px solid ${w === cw ? 'var(--accent)' : 'var(--line)'}`, onclick: () => { st.win = w.id; renderWin(); drawOverlay(); } },
        el('span', { class: 'mono', style: 'flex:1;font-size:11px' }, `${i + 1}  ${w.type}`),
        chipBtn(w.on ? 'On' : 'Off', w.on, e => { e.stopPropagation(); pre(); w.on = !w.on; changed(false); renderWin(); drawOverlay(); }, 'Use this window'),
        chipBtn('Invert', w.inv, e => { e.stopPropagation(); pre(); w.inv = !w.inv; changed(false); renderWin(); }, 'Grade outside the window instead'),
        iconBtn('trash', 'Delete this window', e => { e.stopPropagation(); pre(); n.windows = ws.filter(x => x !== w); changed(false); renderWin(); drawOverlay(); }))) : [el('div', { class: 'empty', style: 'padding:8px' }, n ? 'No windows on this node. Add one above.' : 'Select a clip to grade.')]));
      const w = cw; if (!w) { winProps.replaceChildren(); winRows = []; return; }
      const wl = fn => live((nd, v) => fn(w, v), null), shape = w.type !== 'gradient';
      winRows = [
        shape ? numProp('Size', () => w.size[1], wl((x, v) => { const a = x.size[0] / x.size[1]; x.size = [v * a, v]; }), { min: 0.01, max: 4, rmax: 1.5, step: 0.005, dec: 3, def: Grade.newWindow(w.type).size[1] }) : null,
        shape ? numProp('Aspect', () => w.size[0] / w.size[1], wl((x, v) => { x.size = [x.size[1] * v, x.size[1]]; }), { min: 0.05, max: 20, rmax: 4, step: 0.01, dec: 2, def: 1 }) : null,
        numProp('Pan', () => w.c[0], wl((x, v) => { x.c = [v, x.c[1]]; }), { min: -3, max: 3, rmin: -1, rmax: 1, step: 0.005, dec: 3, def: 0 }),
        numProp('Tilt', () => w.c[1], wl((x, v) => { x.c = [x.c[0], v]; }), { min: -3, max: 3, rmin: -0.6, rmax: 0.6, step: 0.005, dec: 3, def: 0 }),
        numProp('Rotate', () => w.rot, wl((x, v) => { x.rot = v; }), { min: -360, max: 360, rmin: -180, rmax: 180, step: 0.5, dec: 1, def: 0 }),
        numProp('Soft', () => w.soft, wl((x, v) => { x.soft = v; }), { min: 0, max: 2, rmax: 0.5, step: 0.002, dec: 3, def: w.type === 'gradient' ? 0.3 : 0.03 })].filter(Boolean);
      winProps.replaceChildren(...winRows);
    }

    // tracker: block matching on small grey frames; several points give pan, tilt, zoom and rotation for the node's windows
    const trackInfo = el('div', { class: 'mono', style: 'font-size:11px;color:var(--dim);padding:4px 0' });
    const trackCv = el('canvas', { width: 600, height: 150, style: 'width:100%;height:120px;display:block;background:#07090b' });
    const trackBody = el('div', { style: 'padding:6px 12px;overflow:auto;height:100%;box-sizing:border-box' }, trackCv, trackInfo,
      el('div', { class: 'hint', style: 'padding:4px 0' }, 'Tracks what is inside this node\'s windows from the playhead. The windows then follow it; moving a window afterwards moves the whole track.'));
    const trackActs = [el('button', { class: 'btn sm outline', title: 'Track backward from the playhead', onclick: () => trackWindows(-1) }, '◀ Track'), el('button', { class: 'btn sm outline', title: 'Track forward from the playhead', onclick: () => trackWindows(1) }, 'Track ▶'),
      el('button', { class: 'btn sm outline', title: 'Stop tracking', onclick: () => { st.trackStop = true; } }, 'Stop'),
      iconBtn('trash', 'Clear the track', () => { const n = node(); if (!n || !n.track) return; pre(); n.track = null; changed(false); drawTrack(); drawOverlay(); })];
    function drawTrack() {
      const x = trackCv.getContext('2d'), W = 600, H = 150, n = node(), tr = n && n.track; x.clearRect(0, 0, W, H);
      x.strokeStyle = '#1c232b'; x.beginPath(); x.moveTo(0, H / 2); x.lineTo(W, H / 2); x.stroke();
      if (!tr || !tr.d || !tr.d.length) { trackInfo.textContent = st.tracking || 'No track on this node'; return; }
      const L = tr.d.length, ser = [[0, '#e0463c', 0.25], [1, '#3fbf5a', 0.25], [2, '#4a7ae8', 0.25], [3, '#d9b13a', 30]];
      for (const [k, col, span] of ser) { x.strokeStyle = col; x.lineWidth = 1.5; x.beginPath(); tr.d.forEach((d, i) => { const v = k === 2 ? d[2] - 1 : d[k]; const px = L > 1 ? i / (L - 1) * W : W / 2, py = H / 2 - clamp(v / span, -1, 1) * (H / 2 - 4); i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke(); }
      const F = srcFrameNow(); if (F >= tr.start && F < tr.start + L) { const px = L > 1 ? (F - tr.start) / (L - 1) * W : W / 2; x.fillStyle = Theme.css(1); x.fillRect(px - 1, 0, 2, H); }
      trackInfo.textContent = st.tracking || `${L} frames tracked (source ${tr.start}–${tr.start + L - 1})   Pan red  Tilt green  Zoom blue  Rotate yellow`;
    }
    async function trackWindows(dir) {
      if (st.trackBusy) return; const n = node(); if (!n || !clip) return toast('Select a clip to grade'); if (st.graph === 'timeline') return toast('Tracking follows clip grades. Switch the node graph to Clip.');
      const m = clip.type === 'media' ? App.media(clip.mediaId) : null; if (!m || m.kind !== 'video') return toast('Tracking needs a video clip');
      const ws = (n.windows || []).filter(w => w.on); if (!ws.length) return toast('Add a window to this node first');
      const it = planItem(); if (!it) return;
      const fps = App.fps(), [sw, sh] = srcDims(), aspect = sw / sh, AW = 480, AH = Math.max(2, Math.round(AW / aspect / 2) * 2);
      const ends = [App.srcFrame(it, it.s), App.srcFrame(it, it.e - 1)], first = Math.max(0, Math.floor(Math.min(...ends))), last = Math.min(App.mediaFrames(m, fps) - 1, Math.ceil(Math.max(...ends)));
      const F0 = Math.round(srcFrameNow()), stop = dir > 0 ? last : first; if (F0 === stop) return toast('Nothing to track in that direction');
      // feature points around the first window, where it sits at F0
      const w0 = Grade.winAt(ws[0], n.track, F0), a = w0.rot * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
      const half = w0.type === 'gradient' ? [0.15, 0.15] : [Math.max(0.03, w0.size[0] * 0.3), Math.max(0.03, w0.size[1] * 0.3)];
      const toPx = ([x, y]) => [(x / aspect + 0.5) * AW, (y + 0.5) * AH], toW = ([px, py]) => [(px / AW - 0.5) * aspect, py / AH - 0.5];
      const P0 = [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => { const lx = i * half[0], ly = j * half[1]; return toPx([w0.c[0] + cos * lx + sin * ly, w0.c[1] - sin * lx + cos * ly]); });
      const T0 = Grade.trackAt(n.track, F0) || [0, 0, 1, 0], ref = n.track ? n.track.ref : null;
      const R = 10, S = 14; // template half size, search radius (analysis pixels per frame)
      const patch = (img, cx, cy) => { const out = new Float32Array((2 * R + 1) ** 2); let k = 0; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) out[k++] = img[clamp(Math.round(cy) + y, 0, AH - 1) * AW + clamp(Math.round(cx) + x, 0, AW - 1)]; return out; };
      // sum of squared differences of a template against the frame at (ox, oy); stops early once past cap
      const ssd = (img, tpl, ox, oy, cap) => { let s = 0, k = 0; for (let y = -R; y <= R; y++) { const row = clamp(oy + y, 0, AH - 1) * AW; for (let x = -R; x <= R; x++) { const d = img[row + clamp(ox + x, 0, AW - 1)] - tpl[k++]; s += d * d; } if (s > cap) return s; } return s; };
      // where the template's centre is now, searched around (cx, cy), to a fraction of a pixel; err is the mean squared difference
      const match = (img, tpl, cx, cy) => {
        const bx = Math.round(cx), by = Math.round(cy); let best = Infinity, ix = 0, iy = 0;
        for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) { const s = ssd(img, tpl, bx + dx, by + dy, best); if (s < best) { best = s; ix = dx; iy = dy; } }
        const f = (dx, dy) => ssd(img, tpl, bx + dx, by + dy, Infinity), sub = (m1, c0, p1) => { const d = m1 - 2 * c0 + p1; return d > 0 ? clamp((m1 - p1) / (2 * d), -0.5, 0.5) : 0; };
        return [bx + ix + sub(f(ix - 1, iy), best, f(ix + 1, iy)), by + iy + sub(f(ix, iy - 1), best, f(ix, iy + 1)), best / (2 * R + 1) ** 2];
      };
      // points are matched against an anchor frame (refreshed every 12 frames) so small per-frame errors don't pile up
      const anchorOf = (img, P) => ({ img, P: P.map(p => p.slice()), tpl: P.map(p => patch(img, p[0], p[1])), n: 0 });
      let anchor = null;
      const setEntry = (F, v) => {
        if (!n.track) n.track = { ref: v.ref, start: F, d: [] };
        const tr = n.track; if (!tr.d.length) tr.start = F;
        while (F < tr.start) { tr.d.unshift(tr.d[0] ? tr.d[0].slice() : v.d); tr.start--; }
        while (F >= tr.start + tr.d.length) tr.d.push(tr.d.length ? tr.d[tr.d.length - 1].slice() : v.d);
        tr.d[F - tr.start] = v.d;
      };
      st.trackBusy = true; st.trackStop = false; pre();
      const c0 = toW([P0.reduce((s, p) => s + p[0], 0) / 5, P0.reduce((s, p) => s + p[1], 0) / 5]), refPt = ref || c0;
      if (!n.track) setEntry(F0, { ref: refPt, d: [0, 0, 1, 0] }); else setEntry(F0, { d: T0.slice() });
      let pts = P0.map(p => p.slice()), alive = P0.map(() => true), prev = null, done = 0; const total = Math.abs(stop - F0);
      try {
        for (let F = F0; F !== stop && !st.trackStop;) {
          const cnt = Math.min(30, Math.abs(stop - F)), a0 = dir > 0 ? F : F - cnt; // chunk of frames (in time order) covering F..F+dir*cnt
          const buf = new Uint8Array(await host.grayFrames(m.path, a0 / fps, cnt + 1, fps, AW, AH)), got = Math.floor(buf.length / (AW * AH)); if (got < 2) break;
          const frame = i => buf.subarray(i * AW * AH, (i + 1) * AW * AH);
          const order = dir > 0 ? [...Array(got).keys()] : [...Array(got).keys()].reverse();
          for (const i of order) {
            const img = frame(i), Fi = a0 + i;
            if (!prev) { prev = { img, F: Fi }; if (!anchor) anchor = anchorOf(img, pts); continue; } if (Fi === prev.F) continue;
            pts = pts.map((p, k) => { if (!alive[k]) return p; const A = anchor.P[k], [X, Y, err] = match(img, anchor.tpl[k], p[0], p[1]);
              const q = [A[0] + X - Math.round(A[0]), A[1] + Y - Math.round(A[1])]; // the template was cut at the anchor point rounded; keep its fraction
              if (err > 2500 || q[0] < R || q[1] < R || q[0] > AW - R || q[1] > AH - R) alive[k] = false; return q; });
            const live = pts.map((_, k) => k).filter(k => alive[k]); if (!live.length) { st.trackStop = true; toast('Lost the track'); break; }
            // similarity from the start points to these (shift of the centre, scale and rotation of the spread), in picture pixels
            const fit = ids => {
              const mean = A => [ids.reduce((s, k) => s + A[k][0], 0) / ids.length, ids.reduce((s, k) => s + A[k][1], 0) / ids.length], m0 = mean(P0), m1 = mean(pts);
              let dot = 0, crs = 0, d0 = 0, d1 = 0; for (const k of ids) { const ax = P0[k][0] - m0[0], ay = P0[k][1] - m0[1], bx = pts[k][0] - m1[0], by = pts[k][1] - m1[1]; dot += ax * bx + ay * by; crs += ax * by - ay * bx; d0 += ax * ax + ay * ay; d1 += bx * bx + by * by; }
              const s = ids.length > 1 && d0 > 1e-6 ? Math.sqrt(d1 / d0) : 1, th = ids.length > 1 ? Math.atan2(crs, dot) : 0; // th: clockwise on screen
              return { m0, m1, s, th, at: k => { const ax = P0[k][0] - m0[0], ay = P0[k][1] - m0[1]; return [m1[0] + s * (Math.cos(th) * ax - Math.sin(th) * ay), m1[1] + s * (Math.sin(th) * ax + Math.cos(th) * ay)]; } };
            };
            // a point that disagrees with the others (it slid along an edge or a flat patch) is left out and put back where the fit says
            const f1 = fit(live), err = k => Math.hypot(pts[k][0] - f1.at(k)[0], pts[k][1] - f1.at(k)[1]);
            let keep = live.filter(k => err(k) <= 3); if (keep.length < Math.min(2, live.length)) keep = live.slice().sort((a, b) => err(a) - err(b)).slice(0, Math.min(2, live.length));
            const fm = fit(keep); for (const k of live) if (!keep.includes(k)) pts[k] = fm.at(k);
            if (++anchor.n >= 12) anchor = anchorOf(img, pts);
            const m0 = fm.m0, m1 = fm.m1, sM = fm.s, rM = -fm.th * 180 / Math.PI;
            const ctr0 = toW(m0), ctr1 = toW(m1), D = [ctr1[0] - ctr0[0], ctr1[1] - ctr0[1]];
            // compose with the track already at F0: new = motion o T0, about the same reference point
            const ra = rM * Math.PI / 180, rc = Math.cos(ra), rs = Math.sin(ra), qx = refPt[0] + T0[0] - ctr0[0], qy = refPt[1] + T0[1] - ctr0[1];
            setEntry(Fi, { d: [ctr0[0] + D[0] + sM * (rc * qx + rs * qy) - refPt[0], ctr0[1] + D[1] + sM * (-rs * qx + rc * qy) - refPt[1], sM * T0[2], rM + T0[3]] });
            prev = { img, F: Fi }; done++; st.tracking = `Tracking ${done}/${total}`;
          }
          F = dir > 0 ? a0 + got - 1 : a0; if (got < cnt + 1 && dir > 0) break;
          prev = null; // next chunk restarts from F's own frame
          const spd = App.clipSpeed(clip); if (spd.sp === 1 && !spd.retime && !spd.reverse && !spd.freeze) App.setPlayhead(clamp(clip.start + F - (clip.in || 0), it.s, it.e - 1));
          drawTrack(); drawOverlay(); Engine.request(); await new Promise(r => setTimeout(r, 0));
        }
      } catch (e) { toast('Tracking failed: ' + e.message); }
      st.trackBusy = false; st.tracking = null; changed(false); drawTrack(); drawOverlay();
    }

    // viewer overlay: window outlines and handles, the qualifier picker
    const ov = el('canvas', { style: 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2' });
    let ovMap = null; // screen <-> window space for the graded clip at this frame
    function overlayMap() {
      const stage = prog.querySelector('.viewer-stage'); if (!stage || (!clip && st.graph !== 'timeline') || !Engine.canvas || !Engine.canvas.isConnected) return null;
      const sr = stage.getBoundingClientRect(), cr = Engine.canvas.getBoundingClientRect(); if (!cr.width) return null;
      const tlg = st.graph === 'timeline', [sw, sh] = srcDims(), aspect = sw / sh, v = tlg ? App.clipVideo({}) : App.clipVideoAt(clip, App.playhead - clip.start), M = Engine.quad(sw, sh, v, tlg || clip.type !== 'media');
      const ox = cr.left - sr.left, oy = cr.top - sr.top, fl = v.flipH ? -1 : 1;
      // window point -> p (quad space) -> NDC -> stage pixels, and back
      const fwd = ([x, y]) => { const px = fl * (x / aspect), py = -y, nx = M[0] * px + M[3] * py + M[6], ny = M[1] * px + M[4] * py + M[7]; return [ox + (nx + 1) / 2 * cr.width, oy + (1 - ny) / 2 * cr.height]; };
      const det = M[0] * M[4] - M[3] * M[1];
      const inv = ([X, Y]) => { const nx = (X - ox) / cr.width * 2 - 1 - M[6], ny = 1 - (Y - oy) / cr.height * 2 - M[7], px = (M[4] * nx - M[3] * ny) / det, py = (-M[1] * nx + M[0] * ny) / det; return [fl * px * aspect, -py]; };
      return { fwd, inv, aspect, sr, F: srcFrameNow() };
    }
    const shapeOf = w => { // outline in window space
      const a = w.rot * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), T = ([lx, ly]) => [w.c[0] + cos * lx + sin * ly, w.c[1] - sin * lx + cos * ly];
      if (w.type === 'linear') return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => T([i * w.size[0] / 2, j * w.size[1] / 2]));
      if (w.type === 'circle') return Array.from({ length: 48 }, (_, k) => T([Math.cos(k / 48 * 2 * Math.PI) * w.size[0] / 2, Math.sin(k / 48 * 2 * Math.PI) * w.size[1] / 2]));
      if (w.type === 'gradient') return [T([-3, 0]), T([3, 0])];
      return Grade.shapePts(w).map(([x, y]) => T([x * w.size[0], y * w.size[1]]));
    };
    const handlesOf = w => { const a = w.rot * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), T = ([lx, ly]) => [w.c[0] + cos * lx + sin * ly, w.c[1] - sin * lx + cos * ly];
      const hy = w.type === 'gradient' ? 0.08 : w.size[1] / 2;
      return { center: w.c, rot: T([0, -hy - 0.06]), ...(w.type === 'gradient' ? {} : { w: T([w.size[0] / 2, 0]), h: T([0, w.size[1] / 2]) }), pts: w.pts ? w.pts.map(([x, y]) => T([x * w.size[0], y * w.size[1]])) : [] }; };
    function wipeLine() { // the wipe line in stage pixels [x0, y0, x1, y1], when a horizontal or vertical wipe is showing
      if (!Engine.wipe || st.wipe.mode === 'mix' || !Engine.canvas || !Engine.canvas.isConnected) return null; const stage = prog.querySelector('.viewer-stage'); if (!stage) return null;
      const sr = stage.getBoundingClientRect(), cr = Engine.canvas.getBoundingClientRect(), ox = cr.left - sr.left, oy = cr.top - sr.top;
      return st.wipe.mode === 'v' ? [ox, oy + cr.height * st.wipe.pos, ox + cr.width, oy + cr.height * st.wipe.pos] : [ox + cr.width * st.wipe.pos, oy, ox + cr.width * st.wipe.pos, oy + cr.height];
    }
    function drawOverlay() {
      const n = node(), stage = prog.querySelector('.viewer-stage'); if (!stage) return;
      if (ov.parentNode !== stage) stage.append(ov);
      const r = stage.getBoundingClientRect(), dpr = devicePixelRatio || 1; ov.width = Math.round(r.width * dpr); ov.height = Math.round(r.height * dpr);
      const x = ov.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, r.width, r.height);
      const ws = (n && n.windows) || []; ovMap = overlayMap();
      ov.style.pointerEvents = ovMap && (ws.length || st.pick || st.aiPick) ? 'auto' : 'none'; ov.style.cursor = st.pick || st.aiPick ? 'crosshair' : 'default';
      const wl = wipeLine(); if (wl) { x.strokeStyle = '#e6edf2'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(wl[0], wl[1]); x.lineTo(wl[2], wl[3]); x.stroke(); ov.style.pointerEvents = 'auto'; }
      if (!ovMap) return; const cw = curWin();
      for (const w0 of ws) {
        const w = Grade.winAt(w0, n.track, ovMap.F), sel = w0 === cw, path = shapeOf(w).map(ovMap.fwd);
        x.strokeStyle = !w0.on ? 'rgba(160,170,180,0.45)' : sel ? Theme.css(1) : 'rgba(230,237,242,0.75)'; x.lineWidth = sel ? 2 : 1.25; x.setLineDash(w0.inv ? [6, 4] : []);
        x.beginPath(); path.forEach(([px, py], i) => i ? x.lineTo(px, py) : x.moveTo(px, py)); if (w.type !== 'gradient') x.closePath(); x.stroke(); x.setLineDash([]);
        if (w.soft > 0.005 && (w.type === 'linear' || w.type === 'circle')) for (const sg of [-1, 1]) { const g = { ...w, size: w.size.map(s => Math.max(0.001, s + sg * w.soft)) }; x.strokeStyle = 'rgba(230,237,242,0.25)'; x.lineWidth = 1; x.beginPath(); shapeOf(g).map(ovMap.fwd).forEach(([px, py], i) => i ? x.lineTo(px, py) : x.moveTo(px, py)); x.closePath(); x.stroke(); }
        if (!sel) continue;
        const h = handlesOf(w), dot = (p, sq) => { const [px, py] = ovMap.fwd(p); x.fillStyle = sq ? Theme.css(1) : '#e6edf2'; x.strokeStyle = '#0c0f13'; x.lineWidth = 1; x.beginPath(); sq ? x.rect(px - 4, py - 4, 8, 8) : x.arc(px, py, 4.5, 0, Math.PI * 2); x.fill(); x.stroke(); };
        const [cx, cy] = ovMap.fwd(h.center), [rx, ry] = ovMap.fwd(h.rot); x.strokeStyle = 'rgba(230,237,242,0.6)'; x.beginPath(); x.moveTo(cx, cy); x.lineTo(rx, ry); x.stroke();
        dot(h.center, true); dot(h.rot); if (h.w) { dot(h.w); dot(h.h); } h.pts.forEach(p => dot(p));
      }
      if (n && n.track && n.track.d && n.track.d.length) { const [tx, ty] = ovMap.fwd(Grade.winAt({ c: n.track.ref, size: [1, 1], rot: 0 }, n.track, ovMap.F).c); x.strokeStyle = '#3fbf5a'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(tx - 7, ty); x.lineTo(tx + 7, ty); x.moveTo(tx, ty - 7); x.lineTo(tx, ty + 7); x.stroke(); }
    }
    ov.addEventListener('mousedown', e => {
      const wl = wipeLine(); if (wl) { const sr = ov.getBoundingClientRect(), px = e.clientX - sr.left, py = e.clientY - sr.top, v = st.wipe.mode === 'v';
        if (Math.abs(v ? py - wl[1] : px - wl[0]) < 10) { e.preventDefault(); const cr = Engine.canvas.getBoundingClientRect();
          const mv = ev => { st.wipe.pos = clamp(v ? (ev.clientY - cr.top) / cr.height : (ev.clientX - cr.left) / cr.width, 0, 1); applyWipe(); };
          const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); return; } }
      const n = node(); if (!n || !ovMap) return; e.preventDefault();
      const P = [e.clientX - ovMap.sr.left, e.clientY - ovMap.sr.top], Pw = ovMap.inv(P);
      if (st.aiPick) { const u = Pw[0] / ovMap.aspect + 0.5, v = Pw[1] + 0.5; if (u < 0 || u > 1 || v < 0 || v > 1) return; st.aiPick = false; drawOverlay(); magicMaskAt(u, v, ovMap.F); return; }
      if (st.pick) { const u = Pw[0] / ovMap.aspect + 0.5, v = Pw[1] + 0.5; if (u < 0 || u > 1 || v < 0 || v > 1) return; pickColor(u, v, e.shiftKey, e.altKey); return; }
      const near = (q, r = 8) => { const [qx, qy] = ovMap.fwd(q); return Math.hypot(qx - P[0], qy - P[1]) <= r; };
      const tr = Grade.trackAt(n.track, ovMap.F) || [0, 0, 1, 0], ts = tr[2], tr0 = tr[3] * Math.PI / 180, tc = Math.cos(tr0), tsn = Math.sin(tr0);
      const unTrack = d => [(tc * d[0] - tsn * d[1]) / ts, (tsn * d[0] + tc * d[1]) / ts]; // a move in the picture -> a move of the untracked window
      let target = null, kind = null, ptIdx = -1;
      const cw = curWin();
      if (cw) { const w = Grade.winAt(cw, n.track, ovMap.F), h = handlesOf(w);
        if (near(h.rot)) kind = 'rot'; else if (h.w && near(h.w)) kind = 'w'; else if (h.h && near(h.h)) kind = 'h';
        else { ptIdx = h.pts.findIndex(p => near(p, 7)); if (ptIdx >= 0) kind = 'pt'; }
        if (kind) target = cw;
      }
      if (!target) { // inside a window (or on a gradient line): select and move it
        const inside = w0 => { const w = Grade.winAt(w0, n.track, ovMap.F), path = shapeOf(w).map(ovMap.fwd); if (w.type === 'gradient') { const [a, b] = path, t = ((P[0] - a[0]) * (b[0] - a[0]) + (P[1] - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2); return Math.hypot(a[0] + t * (b[0] - a[0]) - P[0], a[1] + t * (b[1] - a[1]) - P[1]) < 8; }
          let c = false; for (let i = 0, j = path.length - 1; i < path.length; j = i++) { const [xi, yi] = path[i], [xj, yj] = path[j]; if ((yi > P[1]) !== (yj > P[1]) && P[0] < (xj - xi) * (P[1] - yi) / (yj - yi) + xi) c = !c; } return c; };
        target = [...(n.windows || [])].reverse().find(w => w.on && inside(w)) || null; kind = target ? 'move' : null;
        if (target && st.win !== target.id) { st.win = target.id; renderWin(); }
      }
      if (!target) return;
      const w0 = target;
      if (kind === 'pt' && e.detail === 2) { if (w0.pts.length > 3) { pre(); w0.pts.splice(ptIdx, 1); changed(false); } drawOverlay(); return; }
      if (e.shiftKey && (w0.type === 'polygon' || w0.type === 'curve') && kind === 'move') { // add a point on the nearest edge
        const w = Grade.winAt(w0, n.track, ovMap.F), hp = handlesOf(w).pts.map(ovMap.fwd); let bi = 0, bd = Infinity;
        for (let i = 0; i < hp.length; i++) { const a = hp[i], b = hp[(i + 1) % hp.length], t = clamp(((P[0] - a[0]) * (b[0] - a[0]) + (P[1] - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1), 0, 1), d = Math.hypot(a[0] + t * (b[0] - a[0]) - P[0], a[1] + t * (b[1] - a[1]) - P[1]); if (d < bd) { bd = d; bi = i; } }
        pre(); const A = w0.pts[bi], B = w0.pts[(bi + 1) % w0.pts.length]; w0.pts.splice(bi + 1, 0, [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]); changed(false); drawOverlay(); return;
      }
      pre(); const start = Pw, c0 = w0.c.slice(), s0 = w0.size.slice(), r0 = w0.rot, pts0 = w0.pts ? w0.pts.map(p => p.slice()) : null;
      const mv = ev => {
        const Q = ovMap.inv([ev.clientX - ovMap.sr.left, ev.clientY - ovMap.sr.top]), w = Grade.winAt({ ...w0, c: c0, size: s0, rot: r0 }, n.track, ovMap.F);
        const a = w.rot * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a), dx = Q[0] - w.c[0], dy = Q[1] - w.c[1], local = [cos * dx - sin * dy, sin * dx + cos * dy];
        if (kind === 'move') { const d = unTrack([Q[0] - start[0], Q[1] - start[1]]); w0.c = [c0[0] + d[0], c0[1] + d[1]]; }
        if (kind === 'w') w0.size = [Math.max(0.01, 2 * Math.abs(local[0]) / ts), s0[1]];
        if (kind === 'h') w0.size = [s0[0], Math.max(0.01, 2 * Math.abs(local[1]) / ts)];
        if (kind === 'rot') w0.rot = Math.round((Math.atan2(-dx, -dy) * 180 / Math.PI - tr[3]) * 10) / 10;
        if (kind === 'pt') w0.pts[ptIdx] = [local[0] / w.size[0], local[1] / w.size[1]];
        changed(true); drawOverlay(); winRows.forEach(r => r.sync());
      };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); changed(false); renderWin(); drawOverlay(); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });

    // blur palette: blur, sharpen or mist on this node (inside its key)
    const blurMode = el('select', { class: 'field', style: 'height:22px' }, [['blur', 'Blur'], ['sharpen', 'Sharpen'], ['mist', 'Mist']].map(([v, t]) => el('option', { value: v }, t)));
    blurMode.addEventListener('change', () => { const n = node(); if (!n) return; pre(); n.blur = { radius: 0, amount: 1, ...(n.blur || {}), mode: blurMode.value }; changed(false); renderBlur(); });
    const blurRows = [['Radius', 'radius', 0, 100, 0.5, 1, 0], ['Amount', 'amount', 0, 3, 0.01, 2, 1]].map(([nm, k, min, max, step, dec, def]) => numProp(nm, () => { const n = node(); return n && n.blur ? (n.blur[k] ?? def) : def; }, live((n, v) => { n.blur = { mode: 'blur', radius: 0, amount: 1, ...(n.blur || {}), [k]: v }; }), { min, max, step, dec, def }));
    const blurBody = el('div', { style: 'padding:6px 12px' }, blurRows, el('div', { class: 'hint', style: 'padding:6px 0' }, 'Radius 100 blurs by 2% of the picture height. Amount sets how strongly sharpen and mist mix back in. The node\'s key limits where it applies.'));
    const blurActs = [blurMode, iconBtn('reset', 'Reset the blur palette', () => { const n = node(); if (!n) return; pre(); n.blur = null; changed(false); renderBlur(); })];
    function renderBlur() { const n = node(); blurMode.value = (n && n.blur && n.blur.mode) || 'blur'; blurRows.forEach(r => r.sync()); }
    // motion effects palette: temporal and spatial noise reduction on this node's input
    const nrSel = (opts, get, set) => { const s = el('select', { class: 'field', style: 'height:22px;flex:1' }, opts.map(([v, t]) => el('option', { value: v }, t)));
      s.addEventListener('change', () => { const n = node(); if (!n) return; pre(); n.nr = { ...Grade.newNR(), ...(n.nr || {}) }; set(n.nr, s.value); changed(false); }); s.sync = () => { const n = node(); s.value = String(get({ ...Grade.newNR(), ...((n && n.nr) || {}) })); }; return s; };
    const nrNum = (nm, k, max = 100) => numProp(nm, () => { const n = node(); return { ...Grade.newNR(), ...((n && n.nr) || {}) }[k]; }, live((n, v) => { n.nr = { ...Grade.newNR(), ...(n.nr || {}), [k]: v }; }), { min: 0, max, step: 1, dec: 0, def: Grade.newNR()[k] });
    const nrFrames = nrSel([['0', 'Off'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']], r => r.tf, (r, v) => { r.tf = Number(v); });
    const nrMode = nrSel([['faster', 'Faster'], ['better', 'Better']], r => r.mode, (r, v) => { r.mode = v; });
    const nrRad = nrSel([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], r => r.radius, (r, v) => { r.radius = v; });
    const nrRows = [nrNum('Luma', 'tl'), nrNum('Chroma', 'tc'), nrNum('Luma', 'sl'), nrNum('Chroma', 'sc'), nrNum('Blend', 'blend')];
    const mbSel = (opts, k) => { const s = el('select', { class: 'field', style: 'height:22px;flex:1' }, opts.map(([v, t]) => el('option', { value: v }, t)));
      s.addEventListener('change', () => { const n = node(); if (!n) return; pre(); n.mblur = { ...Grade.newMB(), ...(n.mblur || {}), [k]: s.value }; changed(false); }); s.sync = () => { const n = node(); s.value = { ...Grade.newMB(), ...((n && n.mblur) || {}) }[k]; }; return s; };
    const mbMode = mbSel([['faster', 'Faster'], ['better', 'Better']], 'mode'), mbRange = mbSel([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], 'range');
    const mbAmt = numProp('Amount', () => { const n = node(); return ((n && n.mblur) || Grade.newMB()).amount; }, live((n, v) => { n.mblur = { ...Grade.newMB(), ...(n.mblur || {}), amount: v }; }), { min: 0, max: 100, step: 1, dec: 0, def: 0 });
    const lab2 = (t, ctl) => el('div', { style: 'display:flex;align-items:center;gap:8px;margin:4px 0' }, el('span', { class: 'hint', style: 'width:110px' }, t), ctl);
    const nrBody = el('div', { style: 'padding:6px 12px' },
      el('div', { class: 'section-head', style: 'margin:0 0 4px' }, 'Temporal NR'), lab2('Frames either side', nrFrames), nrRows[0], nrRows[1],
      el('div', { class: 'section-head', style: 'margin:8px 0 4px' }, 'Spatial NR'), lab2('Mode', nrMode), lab2('Radius', nrRad), nrRows[2], nrRows[3],
      el('div', { class: 'section-head', style: 'margin:8px 0 4px' }, 'Blend'), nrRows[4],
      el('div', { class: 'section-head', style: 'margin:8px 0 4px' }, 'Motion blur'), lab2('Motion est.', mbMode), lab2('Motion range', mbRange), mbAmt,
      el('div', { class: 'hint', style: 'padding:6px 0' }, 'Temporal NR and motion blur show when the viewer stops (they need the frames either side; motion blur is rendered by ffmpeg); renders always apply them. NR thresholds: higher removes more noise. Motion blur amount: the shutter, 100 = a full frame.'));
    const nrActs = [iconBtn('reset', 'Reset noise reduction and motion blur', () => { const n = node(); if (!n) return; pre(); n.nr = null; n.mblur = null; changed(false); renderNR(); })];
    function renderNR() { [nrFrames, nrMode, nrRad, mbMode, mbRange].forEach(s => s.sync()); nrRows.forEach(r => r.sync()); mbAmt.sync(); }
    // keyframes palette: each node's keys across the clip
    const kfCv = el('canvas', { width: 600, height: 150, style: 'width:100%;height:130px;display:block;background:#07090b;cursor:pointer' });
    const kfEase = el('select', { class: 'field', style: 'height:22px' }, [['linear', 'Linear'], ['in', 'Ease in'], ['out', 'Ease out'], ['inout', 'Ease in-out']].map(([v, t]) => el('option', { value: v }, t)));
    const kfBody = el('div', { style: 'padding:6px 12px' }, kfCv, el('div', { class: 'hint', style: 'padding:6px 0' }, 'A key holds a node\'s settings at a frame. A static key (grey) holds until the next key; a dynamic key (lit) dissolves into the next. Editing a keyed node away from its keys adds a key at the playhead.'));
    const kfAt = n => n && n.keys ? n.keys.find(k => k.f === clipF()) : null;
    const addKey = dyn => { const n = node(); if (!keysOn() || !n) return toast('Keyframes go on clip grades'); pre(); n.keys = n.keys || []; let k = kfAt(n); if (!k) { k = { f: clipF(), ease: 'linear' }; n.keys.push(k); n.keys.sort((a, b) => a.f - b.f); } k.dyn = dyn; k.s = Grade.nodeState(n); changed(false); drawKeys(); };
    const delKey = () => { const n = node(), k = kfAt(n); if (!k) return toast('No keyframe at the playhead'); pre(); n.keys.splice(n.keys.indexOf(k), 1); if (!n.keys.length) delete n.keys; changed(false); drawKeys(); };
    const jumpKey = d => { const n = node(); if (!n || !n.keys || !clip) return; const F = clipF(), k = d > 0 ? n.keys.find(x => x.f > F) : [...n.keys].reverse().find(x => x.f < F); if (k) App.setPlayhead(clip.start + k.f); };
    kfEase.addEventListener('change', () => { const k = kfAt(node()); if (!k) return toast('No keyframe at the playhead'); pre(); k.ease = kfEase.value; changed(false); });
    const kfActs = [el('button', { class: 'btn sm outline', title: 'Static keyframe at the playhead', onclick: () => addKey(false) }, '+ Static'), el('button', { class: 'btn sm outline', title: 'Dynamic keyframe at the playhead', onclick: () => addKey(true) }, '+ Dynamic'),
      iconBtn('trash', 'Delete the keyframe at the playhead', delKey), el('button', { class: 'btn sm outline', title: 'Previous keyframe', onclick: () => jumpKey(-1) }, '◀'), el('button', { class: 'btn sm outline', title: 'Next keyframe', onclick: () => jumpKey(1) }, '▶'), kfEase];
    const kfRows = () => keysOn() ? Grade.allNodes(grade()).filter(n => !Grade.isGroup(n)) : [];
    function drawKeys() {
      const x = kfCv.getContext('2d'), Wd = kfCv.width, Ht = kfCv.height; x.fillStyle = '#07090b'; x.fillRect(0, 0, Wd, Ht); x.font = '11px sans-serif';
      if (!keysOn()) { x.fillStyle = '#8a96a3'; x.fillText('Keyframes go on clip grades (node graph: Clip)', 10, 20); return; }
      const nodes = kfRows(), D = Math.max(1, clip.dur - 1), L = 70, X = f => L + f / D * (Wd - L - 10), rh = Math.min(24, (Ht - 10) / Math.max(1, nodes.length));
      nodes.forEach((n, i) => { const y = 8 + i * rh + rh / 2; x.fillStyle = n.id === st.node ? '#ffffff' : '#8a96a3'; x.fillText(n.label || String(i + 1).padStart(2, '0'), 6, y + 4);
        x.strokeStyle = '#2a3440'; x.beginPath(); x.moveTo(L, y); x.lineTo(Wd - 10, y); x.stroke();
        (n.keys || []).forEach((k, j) => { const kx = X(k.f); if (k.dyn && n.keys[j + 1]) { x.strokeStyle = Theme.css(1); x.lineWidth = 2; x.beginPath(); x.moveTo(kx, y); x.lineTo(X(n.keys[j + 1].f), y); x.stroke(); x.lineWidth = 1; }
          x.save(); x.translate(kx, y); x.rotate(Math.PI / 4); x.fillStyle = k.dyn ? Theme.css(1) : '#d0d6dc'; x.fillRect(-4, -4, 8, 8); x.restore(); }); });
      x.fillStyle = '#e04040'; x.fillRect(X(clipF()) - 1, 0, 2, Ht);
      const k = kfAt(node()); kfEase.value = (k && k.ease) || 'linear';
    }
    kfCv.addEventListener('mousedown', e => { if (!keysOn()) return; const r = kfCv.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width * kfCv.width, fy = (e.clientY - r.top) / r.height * kfCv.height;
      const nodes = kfRows(), rh = Math.min(24, (kfCv.height - 10) / Math.max(1, nodes.length)), row = nodes[Math.floor((fy - 8) / rh)]; if (row && row.id !== st.node) { st.node = row.id; renderNodes(); renderControls(); }
      App.setPlayhead(clip.start + Math.round(clamp((fx - 70) / (kfCv.width - 80), 0, 1) * Math.max(1, clip.dur - 1))); });
    // the middle palette: curves, qualifier, windows, tracker
    const PALS = [['curves', 'Curves', curveBody, curveActs], ['qual', 'Qualifier', qualBody, qualActs], ['win', 'Window', winBody, winActs], ['track', 'Tracker', trackBody, trackActs], ['blur', 'Blur', blurBody, blurActs], ['nr', 'Motion FX', nrBody, nrActs], ['keys', 'Keyframes', kfBody, kfActs]];
    st.pal = st.pal || 'curves';
    const palActs = el('div', { style: 'display:flex;gap:4px;align-items:center;flex-wrap:wrap;padding:6px 10px 4px;border-bottom:1px solid var(--line)' }); // the open palette's own buttons
    const palTabs = PALS.map(([k, t]) => el('button', { class: 'chip' + (st.pal === k ? ' lit' : ''), onclick: () => showPal(k) }, t));
    const palBody = el('div', { style: 'flex:1;min-height:0' });
    const curvePane = pane('', el('div', { style: 'display:flex;flex-direction:column;height:100%;min-height:0' }, palActs, palBody), { actions: palTabs });
    function showPal(k) {
      st.pal = k; const [, , body, acts] = PALS.find(p => p[0] === k); palTabs.forEach((b, i) => b.classList.toggle('lit', PALS[i][0] === k));
      palBody.replaceChildren(body); palActs.replaceChildren(...acts);
      if (k === 'curves') drawCurve(); if (k === 'qual') renderQual(); if (k === 'win') renderWin(); if (k === 'track') drawTrack(); if (k === 'blur') renderBlur(); if (k === 'nr') renderNR(); if (k === 'keys') drawKeys();
    }
    showPal(st.pal);
    function renderKeys() { renderQual(); renderWin(); drawTrack(); renderBlur(); renderNR(); drawKeys(); applyHighlight(); drawOverlay(); }

    /* ----- scopes ----- */
    const scv = el('canvas', { width: 512, height: 300, style: 'width:100%;height:100%;display:block' });
    const scopeSel = el('select', { class: 'field', style: 'height:22px' }, [['parade', 'Parade'], ['waveform', 'Waveform'], ['vector', 'Vectorscope'], ['histogram', 'Histogram'], ['cie', 'CIE chromaticity']].map(([v, t]) => el('option', { value: v, selected: st.scope === v }, t)));
    scopeSel.addEventListener('change', () => { st.scope = scopeSel.value; drawScope(); });
    const scopePane = pane('Scopes', el('div', { class: 'scopes', style: 'height:100%;padding:6px' }, scv), { id: 'scopes', actions: [scopeSel] });
    let lastScope = 0;
    function drawScope() {
      const now = performance.now(); if (Engine.playing && now - lastScope < 100) return; lastScope = now;
      const w = 256, h = Math.round(256 * App.project.height / App.project.width); const { ctx } = Engine.grab(w, h); const d = ctx.getImageData(0, 0, w, h).data;
      const r = scv.getBoundingClientRect(); const W = Math.max(200, Math.round(r.width)), H = Math.max(120, Math.round(r.height)); scv.width = W; scv.height = H;
      const x = scv.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#07090b'; x.fillRect(0, 0, W, H);
      x.strokeStyle = '#1c232b'; x.font = '10px "Spline Sans Mono", Consolas'; x.fillStyle = '#414b57';
      const img = x.getImageData(0, 0, W, H), o = img.data;
      const plot = (px, py, cr, cg, cb) => { px |= 0; py |= 0; if (px < 0 || py < 0 || px >= W || py >= H) return; const i = (py * W + px) * 4; o[i] = Math.min(255, o[i] + cr); o[i + 1] = Math.min(255, o[i + 1] + cg); o[i + 2] = Math.min(255, o[i + 2] + cb); };
      if (st.scope === 'waveform' || st.scope === 'parade') {
        for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
          const i = (yy * w + xx) * 4, R = d[i], G = d[i + 1], B = d[i + 2];
          if (st.scope === 'waveform') { const L = 0.2126 * R + 0.7152 * G + 0.0722 * B; plot(xx / w * W, H - 6 - L / 255 * (H - 12), 22, 34, 26); }
          else { const third = W / 3; plot(xx / w * third, H - 6 - R / 255 * (H - 12), 40, 6, 6); plot(third + xx / w * third, H - 6 - G / 255 * (H - 12), 6, 34, 8); plot(2 * third + xx / w * third, H - 6 - B / 255 * (H - 12), 8, 12, 44); }
        }
      } else if (st.scope === 'vector') {
        const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 8;
        for (let i = 0; i < d.length; i += 4) { const R0 = d[i] / 255, G0 = d[i + 1] / 255, B0 = d[i + 2] / 255; const cb = -0.1146 * R0 - 0.3854 * G0 + 0.5 * B0, cr = 0.5 * R0 - 0.4542 * G0 - 0.0458 * B0; plot(cx + cb * R * 1.8, cy - cr * R * 1.8, 20, 30, 22); }
      } else if (st.scope === 'cie') { // each pixel's chromaticity (Rec.709 primaries, display gamma 2.4) on the CIE 1931 xy plane
        const sc = Math.min((W - 28) / 0.8, (H - 28) / 0.9), ox = (W - 0.8 * sc) / 2, oy = (H - 0.9 * sc) / 2, cx = x0 => ox + x0 * sc, cy = y0 => H - oy - y0 * sc;
        for (let i = 0; i < d.length; i += 4) { const R0 = (d[i] / 255) ** 2.4, G0 = (d[i + 1] / 255) ** 2.4, B0 = (d[i + 2] / 255) ** 2.4;
          const X = 0.4124 * R0 + 0.3576 * G0 + 0.1805 * B0, Y = 0.2126 * R0 + 0.7152 * G0 + 0.0722 * B0, Z = 0.0193 * R0 + 0.1192 * G0 + 0.9505 * B0, s = X + Y + Z; if (s < 1e-4) continue;
          plot(cx(X / s), cy(Y / s), 26, 26, 26); }
      } else {
        const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
        for (let i = 0; i < d.length; i += 4) { bins[0][d[i]]++; bins[1][d[i + 1]]++; bins[2][d[i + 2]]++; }
        const mx = Math.max(...bins.map(b => Math.max(...b.slice(1, 255)))) || 1;
        bins.forEach((b, ci) => { for (let v = 0; v < 256; v++) { const hh = Math.min(1, b[v] / mx) * (H - 10); for (let yy = 0; yy < hh; yy++) plot(v / 255 * (W - 1), H - 2 - yy, ci === 0 ? 90 : 0, ci === 1 ? 90 : 0, ci === 2 ? 110 : 0); } });
      }
      x.putImageData(img, 0, 0);
      x.strokeStyle = 'rgba(255,255,255,0.08)'; x.fillStyle = '#6c7884';
      if (st.scope === 'cie') { // spectral locus (CIE 1931 2 degree), Rec.709 and Rec.2020 gamuts, D65
        const sc = Math.min((W - 28) / 0.8, (H - 28) / 0.9), ox = (W - 0.8 * sc) / 2, oy = (H - 0.9 * sc) / 2, cx = x0 => ox + x0 * sc, cy = y0 => H - oy - y0 * sc, poly = (pts, col, close) => { x.strokeStyle = col; x.beginPath(); pts.forEach(([a, b], i) => i ? x.lineTo(cx(a), cy(b)) : x.moveTo(cx(a), cy(b))); if (close) x.closePath(); x.stroke(); };
        poly([[0.1741, 0.005], [0.144, 0.0297], [0.1241, 0.0578], [0.0913, 0.1327], [0.0454, 0.295], [0.0082, 0.5384], [0.0139, 0.7502], [0.0743, 0.8338], [0.1547, 0.8059], [0.2296, 0.7543], [0.3016, 0.6923], [0.3731, 0.6245], [0.4441, 0.5547], [0.5125, 0.4866], [0.5752, 0.4242], [0.627, 0.3725], [0.6658, 0.334], [0.6915, 0.3083], [0.7079, 0.292], [0.7347, 0.2653]], 'rgba(230,237,242,0.45)', true);
        poly([[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]], 'rgba(120,160,220,0.6)', true); poly([[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], 'rgba(217,137,43,0.8)', true);
        x.fillStyle = '#e6edf2'; x.fillRect(cx(0.3127) - 2, cy(0.329) - 2, 4, 4); x.fillStyle = '#6c7884'; x.fillText('709', cx(0.64) + 4, cy(0.33)); x.fillText('2020', cx(0.708) + 4, cy(0.292) + 12); }
      if (st.scope === 'vector') { const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 8; x.beginPath(); x.arc(cx, cy, R, 0, Math.PI * 2); x.moveTo(cx - R, cy); x.lineTo(cx + R, cy); x.moveTo(cx, cy - R); x.lineTo(cx, cy + R); x.stroke();
        const tgt = [['R', 1, 0, 0], ['G', 0, 1, 0], ['B', 0, 0, 1], ['Y', 1, 1, 0], ['C', 0, 1, 1], ['M', 1, 0, 1]]; for (const [lab, r0, g0, b0] of tgt) { const cb = -0.1146 * r0 - 0.3854 * g0 + 0.5 * b0, cr = 0.5 * r0 - 0.4542 * g0 - 0.0458 * b0; x.strokeRect(cx + cb * R * 1.8 - 5, cy - cr * R * 1.8 - 5, 10, 10); x.fillText(lab, cx + cb * R * 1.8 + 7, cy - cr * R * 1.8 + 3); }
        x.strokeStyle = 'rgba(217,137,43,0.35)'; x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx - R * 0.55, cy - R * 0.84); x.stroke(); }
      else if (st.scope !== 'histogram' && st.scope !== 'cie') { for (const lv of [0, 256, 512, 768, 1023]) { const yy = H - 6 - lv / 1023 * (H - 12); x.beginPath(); x.moveTo(0, yy); x.lineTo(W, yy); x.stroke(); x.fillText(String(lv), 2, yy - 2); } }
    }

    /* ----- layout ----- */
    const root = el('div', { class: 'page', style: { gridTemplateColumns: '290px minmax(0,1fr) 400px', gridTemplateRows: 'minmax(0,1fr) 128px 330px' } }, galPane, viewerPane, nodesPane, clipsPane);
    const bottom = el('div', { style: 'display:grid;gap:4px;grid-column:1 / span 3;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr) minmax(0,1fr);min-height:0' }, primPane, curvePane, scopePane);
    root.append(bottom); clipsPane.style.gridColumn = '1 / span 3';
    page.applyPanels = () => {
      const P = page.panelState, g = P.gallery !== false, n = P.nodes !== false, c = P.clips !== false, s = P.scopes !== false;
      galPane.hidden = !g; nodesPane.hidden = !n; clipsPane.hidden = !c; scopePane.hidden = !s;
      root.style.gridTemplateColumns = `${g ? '290px ' : ''}minmax(0,1fr)${n ? ' 400px' : ''}`; const cols = 1 + g + n;
      root.style.gridTemplateRows = `minmax(0,1fr)${c ? ' 128px' : ''} 330px`; clipsPane.style.gridColumn = `1 / span ${cols}`; bottom.style.gridColumn = `1 / span ${cols}`;
      bottom.style.gridTemplateColumns = s ? 'minmax(0,1.35fr) minmax(0,1fr) minmax(0,1fr)' : 'minmax(0,1.35fr) minmax(0,1fr)';
    };
    function renderControls() { renderKeys(); wheelEls.forEach(w => w.draw()); if (!hdrBody.hidden) hdrEls.forEach(h => h.draw()); if (!logBody.hidden) { logEls.forEach(w => w.draw()); logRange.forEach(r => r.sync()); } if (!mixBody.hidden) renderMixer(); const n = node(); adjInputs.forEach(a => { if (document.activeElement !== a.inp) a.inp.value = n ? Number(n[a.k]).toFixed(a.step < 0.01 ? 3 : 2) : ''; a.inp.disabled = !n; }); drawCurve(); lutBtn.textContent = n && n.lut ? `LUT: ${n.lut.name}` : 'LUT'; }
    function renderAll() {
      const prev = clip && clip.id; clip = target(); if ((clip && clip.id) !== prev) { st.node = null; pushed = false; }
      if ((st.graph === 'pre' || st.graph === 'post') && !App.groupOf(clip)) st.graph = 'clip'; graphSel.value = st.graph || 'clip';
      viewerPane.setBadge(clip ? App.clipName(clip) : ''); if (clip) Grade.ensureLuts(clip.grade).then(() => Engine.request());
      loadKeys(); renderNodes(); renderControls(); renderClips();
      const vb = nodesPane.head.querySelector('button[title="Grade versions for this clip"]'); if (vb) vb.replaceChildren(...versionLabel());
    }
    page.offs = [App.on('playhead', () => { const c2 = target(); if ((c2 && c2.id) !== (clip && clip.id)) renderAll(); else if (keysOn() && clip.grade && Grade.hasKeys(clip.grade) && !pushed) { loadKeys(); renderControls(); } else if (st.pal === 'keys') drawKeys(); }), App.on('selection', renderAll), App.on('timeline', () => { if (!pushed) renderAll(); }), App.on('drawn', drawScope), App.on('drawn', () => { drawOverlay(); if (st.pal === 'track' && !st.trackBusy) drawTrack(); if (st.pal === 'keys') drawKeys(); }), App.on('theme', renderAll)];
    const u1 = App.bindKeys(App.timelineKeys((k) => {
      if (k === 'alt+s') { addNode(); return true; } if (k === 'alt+p') { addGroup('parallel'); return true; } if (k === 'alt+l') { addGroup('layer'); return true; } if (k === 'ctrl+alt+g') { grabStill(); return true; } if (k === 'alt+o') { const n = node(); if (n && Grade.nodeHasMask(n)) addOutside(n); else toast('The outside node needs a node with a window or qualifier'); return true; } if (k === 'shift+h') { st.hl = !st.hl; renderQual(); applyHighlight(); return true; }
      if (k === 'ctrl+d') { const n = node(); if (n) { pre(); n.enabled = !n.enabled; changed(false); } return true; }
      if (k === 'ctrl+w') { toggleWipe(); return true; }
      return false;
    }));
    // grade copy/paste outranks the timeline's clip copy/paste on this page (later bindings are checked first)
    const u2 = App.bindKeys(k => {
      if (k === 'ctrl+c') { if (!clip) return true; App.gradeClipboard = deepClone(grade()); toast('Grade copied'); return true; }
      if (k === 'ctrl+v') { const sel = App.selectedClips().filter(c => App.track(c.track).kind === 'video' && c.type === 'media'); pasteGrade(App.gradeClipboard, sel.length ? sel : [clip]); return true; }
      if (k === '=') { const vc = videoClips(), i = vc.findIndex(c => c === clip); if (i > 0) pasteGrade(vc[i - 1].grade || Grade.newGrade(), [clip]); else toast('No previous clip'); return true; }
      return false;
    });
    page.unkeys = () => { u1(); u2(); Engine.wipe = null; Engine.request(); }; // the wipe belongs to this page
    page.parts = [prog, mini, picker];
    page.after = () => { renderGallery(); renderAll(); };
    page.unbypass = unBypass;
    return root;
  },
  unmount() { Engine.highlight = null; this.offs.forEach(f => f()); this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); removeEventListener('mouseup', this.unbypass); }
});
