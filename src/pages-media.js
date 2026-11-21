// Media page (storage browser, source viewer, metadata, media pool) and Photo page (stills: adjust, rate, export).
'use strict';

function metadataView(getItem) {
  const box = el('div');
  const render = () => {
    const m = getItem();
    if (!m) { box.replaceChildren(el('div', { class: 'empty' }, 'Nothing to inspect')); return; }
    const fps = m.fps ? (Math.round(m.fps * 1000) / 1000) : '';
    const rows = [['Name', m.name], ['Type', m.kind], ['Path', m.path], ['Duration', m.kind === 'image' ? 'Still' : fmtTC(Math.round(m.duration * (m.fps || App.fps())), m.fps || App.fps(), 0)],
      ['Resolution', m.width ? `${m.width} x ${m.height}` : ''], ['Frame rate', fps], ['Video codec', m.vcodec], ['Audio codec', m.acodec],
      ['Audio', m.channels ? `${m.channels} ch at ${m.sampleRate} Hz` : ''], ['Format', m.format], ['Size', fmtBytes(m.size)], ['Bit rate', m.bitrate ? `${Math.round(m.bitrate / 1000)} kb/s` : ''],
      ['Created', m.created], ['Preview', m.kind === 'video' ? (m.previewable ? 'Direct' : m.proxy ? 'Proxy' : 'Building proxy') : '']];
    const kv = el('dl', { class: 'kv' }, rows.filter(r => r[1]).flatMap(([k, v]) => [el('dt', null, k), el('dd', { class: /Duration|Resolution|Frame|Size|Bit/.test(k) ? 'mono' : '' }, String(v))]));
    const out = [kv];
    if (m.id && App.media(m.id)) {
      const stars = el('span', { class: 'stars' }, [1, 2, 3, 4, 5].map(n => el('button', { class: m.rating >= n ? 'on' : '', title: `${n} star${n > 1 ? 's' : ''}`, onclick: () => { App.commit('rating', () => { m.rating = m.rating === n ? 0 : n; }); App.emit('media'); render(); } }, '★'))); // each edit here is an undo step
      const notes = el('textarea', { class: 'field', style: 'width:100%', placeholder: 'Notes for this clip' }); notes.value = m.notes || '';
      notes.addEventListener('change', () => { App.commit('notes', () => { m.notes = notes.value; }); });
      out.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Clip'), el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Rating'), stars), notes));
      // editable shot metadata; it feeds the media pool search and smart bins
      m.meta = m.meta || {};
      const metaRow = (key, label, ph) => { const i = el('input', { class: 'field', value: m.meta[key] || '', placeholder: ph || '' }); i.addEventListener('change', () => { App.commit('clip metadata', () => { m.meta[key] = i.value.trim(); }); App.emit('media'); }); return el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, label), i); };
      const swatch = (pal, key) => el('span', { style: { display: 'inline-block', width: '12px', height: '12px', borderRadius: '2px', background: pal[key] || 'transparent', border: pal[key] ? '0' : '1px solid var(--rule)', marginRight: '6px', verticalAlign: '-2px' } });
      out.push(el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Shot and scene'),
        metaRow('scene', 'Scene', '4A'), metaRow('shot', 'Shot', 'Wide'), metaRow('take', 'Take', '3'), metaRow('camera', 'Camera', 'A-cam'),
        metaRow('description', 'Description'), metaRow('keywords', 'Keywords', 'interview, exterior'), metaRow('comments', 'Comments'),
        el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Clip color'), el('button', { class: 'btn sm outline', style: 'justify-content:flex-start', onclick: async () => { const k = await App.pickColor('Clip color', App.CLIP_COLORS, m.label); if (k !== null) { App.commit('clip color', () => { m.label = k; }); App.emit('media'); render(); } } }, swatch(App.CLIP_COLORS, m.label), m.label || 'None')),
        el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Flag'), el('button', { class: 'btn sm outline', style: 'justify-content:flex-start', onclick: async () => { const k = await App.pickColor('Flag', App.MARKER_COLORS, m.flag); if (k !== null) { App.commit('flag', () => { m.flag = k; }); App.emit('media'); render(); } } }, swatch(App.MARKER_COLORS, m.flag), m.flag || 'None'))));
      if (App.isOffline(m)) out.unshift(el('div', { class: 'section', style: 'color:var(--off)' }, 'This clip is offline: the file has moved or been deleted. ', el('button', { class: 'btn sm outline', onclick: () => App.relink([m.id]) }, 'Relink...')));
    }
    box.replaceChildren(...out);
  };
  box.render = render; render(); return box;
}

/* ================= Media page ================= */
App.registerPage('media', {
  label: 'Media', panelState: {},
  panels: [{ id: 'storage', label: 'Media storage', icon: 'folder' }, { id: 'meta', label: 'Metadata', icon: 'media' }],
  mount() {
    const page = this; const st = page.st = page.st || { dir: null, files: [], sel: new Set(), places: null };
    const placesEl = el('div', { class: 'bins' }), crumbs = el('div', { class: 'breadcrumbs' }), listBody = el('tbody');
    const table = el('table', { class: 'list' }, el('thead', null, el('tr', null, el('th', null, 'Name'), el('th', null, 'Type'), el('th', { style: 'text-align:right' }, 'Size'))), listBody);
    const filesWrap = el('div', { style: 'overflow:auto;height:100%' }, table);
    const addSel = el('button', { class: 'btn primary sm', onclick: () => addFiles([...st.sel]) }, icon('import'), 'Add to media pool');
    const addAll = el('button', { class: 'btn outline sm', onclick: () => addFiles(st.files.filter(f => !f.dir && App.isMedia(f.path)).map(f => f.path)) }, 'Add folder');
    // clone tool: copy the open folder somewhere else and check every file against its copy
    const cloneBtn = el('button', { class: 'btn outline sm', title: 'Copy this folder to another drive and verify every file', onclick: async () => {
      if (!st.dir) return toast('Open a folder in the media storage first'); const [dst] = await host.openDialog({ title: 'Clone to', properties: ['openDirectory', 'createDirectory'] }); if (!dst) return;
      const msg = el('div', { class: 'mono' }, 'Starting...'), id = uid('cl_'), pp = popup('Clone', msg, [{ label: 'Hide' }]);
      host.onCloneProgress(d => { if (d.id === id) msg.textContent = `${d.done} of ${d.total}  ${d.file}`; });
      const r = await host.clone(st.dir, dst, id); msg.textContent = `${r.verified} of ${r.total} files copied and verified${r.failed.length ? '. Failed: ' + r.failed.join(', ') : ''}. Checksums: clipworks-clone.md5`; } }, 'Clone');
    const storage = pane('Media storage', el('div', { class: 'pool' }, placesEl, el('div', { style: 'display:flex;flex-direction:column;min-height:0' }, crumbs, el('div', { style: 'flex:1;min-height:0' }, filesWrap))), { id: 'storage', actions: [cloneBtn, addAll, addSel] });
    const viewer = App.SourceViewer({ empty: 'Select a clip in the media storage or media pool' });
    const viewerPane = pane('Viewer', viewer, { badge: '' });
    let metaItem = null; const meta = metadataView(() => metaItem);
    const metaPane = pane('Metadata', meta, { id: 'meta' });
    const pool = App.MediaPool({ pictureSearch: true, onOpen: (m, at) => preview(m, at) });
    const poolPane = pane('Media pool', pool, { actions: [el('button', { class: 'btn sm outline', onclick: App.importDialog }, icon('import'), 'Import'), iconBtn('trash', 'Remove selected from media pool', () => { if (App.sel.media.size) App.removeMedia([...App.sel.media]); })] });
    const root = el('div', { class: 'page', style: { gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) 330px', gridTemplateRows: 'minmax(0,1fr) minmax(0,1fr)' } }, storage, viewerPane, metaPane, poolPane);
    metaPane.style.gridRow = '1 / span 2'; metaPane.style.gridColumn = '3'; poolPane.style.gridColumn = '1 / span 2';
    page.applyPanels = () => {
      const s = page.panelState.storage !== false, md = page.panelState.meta !== false;
      storage.hidden = !s; metaPane.hidden = !md;
      root.style.gridTemplateColumns = `${s ? 'minmax(0,1fr) ' : ''}minmax(0,1fr)${md ? ' 330px' : ''}`;
      viewerPane.style.gridColumn = s ? '2' : '1'; poolPane.style.gridColumn = s ? '1 / span 2' : '1'; metaPane.style.gridColumn = s ? '3' : '2';
    };
    async function preview(itemOrPath, at) {
      let m = itemOrPath;
      if (typeof itemOrPath === 'string') { try { m = await host.probe(itemOrPath); } catch (e) { toast('Not a readable media file'); return; } }
      metaItem = m; meta.render(); viewer.api.load(m, at); viewerPane.setBadge(m ? m.name : '');
    }
    async function addFiles(paths) { if (!paths.length) return toast('Select media files first'); await App.importPaths(paths); }
    async function go(dir) {
      st.dir = dir; st.files = await host.list(dir); st.sel.clear(); renderList();
      const parts = dir.split(/[\\/]/).filter(Boolean); let acc = '';
      crumbs.replaceChildren(...parts.flatMap((p, i) => { acc += (i === 0 ? p + '\\' : p + '\\'); const target = acc; return [i ? el('span', { style: 'color:var(--faint)' }, '›') : null, el('button', { onclick: () => go(target) }, p)]; }).filter(Boolean),
        el('span', { class: 'grow', style: 'flex:1' }), el('button', { title: 'Up one folder', onclick: () => { const up = dir.replace(/[\\/][^\\/]+[\\/]?$/, '') || dir; go(/^[A-Za-z]:$/.test(up) ? up + '\\' : up); } }, icon('up')));
    }
    function renderList() {
      const shown = st.files.filter(f => f.dir || App.isMedia(f.path));
      if (!shown.length) { listBody.replaceChildren(el('tr', null, el('td', { colspan: 3, class: 'empty' }, 'No folders or media here'))); return; }
      listBody.replaceChildren(...shown.map(f => {
        const tr = el('tr', { class: st.sel.has(f.path) ? 'sel' : '', draggable: f.dir ? null : 'true', 'data-path': f.path },
          el('td', null, f.dir ? '▸ ' : '', f.name), el('td', { style: 'color:var(--dim)' }, f.dir ? 'Folder' : f.ext.slice(1).toUpperCase()), el('td', { class: 'mono', style: 'text-align:right;color:var(--dim)' }, f.dir ? '' : fmtBytes(f.size)));
        tr.addEventListener('mousedown', e => { if (f.dir) return; if (e.ctrlKey) { st.sel.has(f.path) ? st.sel.delete(f.path) : st.sel.add(f.path); } else { st.sel.clear(); st.sel.add(f.path); preview(f.path); } for (const r of listBody.children) r.classList.toggle('sel', st.sel.has(r.dataset.path)); }); // in place, so a double-click still lands
        tr.addEventListener('dblclick', () => f.dir ? go(f.path) : addFiles([f.path]));
        tr.addEventListener('dragstart', e => { const paths = st.sel.has(f.path) ? [...st.sel] : [f.path]; e.dataTransfer.setData('application/x-bf-files', JSON.stringify(paths)); });
        return tr;
      }));
    }
    async function renderPlaces() {
      if (!st.places) { const h = await host.home(); const drives = await host.drives(); st.places = [['Videos', h.videos], ['Desktop', h.desktop], ['Pictures', h.pictures], ['Music', h.music], ['Home', h.home], ...drives.map(d => [d, d])]; }
      placesEl.replaceChildren(...st.places.map(([n, p]) => el('div', { class: 'bin' + (st.dir && st.dir.toLowerCase().startsWith(p.toLowerCase()) && n !== 'Home' ? ' sel' : ''), title: p, onclick: () => { go(p); setTimeout(renderPlaces, 50); } }, n)));
      if (!st.dir) go(st.places[0][1]);
    }
    renderPlaces();
    page.offs = [App.on('media-select', m => preview(m)), App.on('media', () => { if (metaItem && metaItem.id) meta.render(); })];
    page.unkeys = App.bindKeys(k => {
      if (k === ' ') { viewer.api.toggle(); return true; } if (k === 'i') { viewer.api.markIn(); return true; } if (k === 'o') { viewer.api.markOut(); return true; }
      if ((k === 'delete' || k === 'backspace') && App.sel.media.size) { App.removeMedia([...App.sel.media]); return true; }
      return false;
    });
    page.parts = [pool, viewer];
    return root;
  },
  unmount() { this.offs.forEach(f => f()); this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); }
});

/* ================= Photo page ================= */
App.registerPage('photo', {
  label: 'Photo', panelState: {},
  panels: [{ id: 'pool', label: 'Photo pool', icon: 'media' }, { id: 'inspector', label: 'Inspector', icon: 'gear' }, { id: 'album', label: 'Album', icon: 'photo' }],
  mount() {
    const page = this; const st = page.st = page.st || { current: null, minRating: 0, fmt: 'jpg', size: 'original', quality: 92 };
    const isImg = m => m.kind === 'image';
    const pool = App.MediaPool({ filter: isImg, empty: 'Import photos (JPG, PNG, TIFF, WebP) to start', onOpen: m => select(m) });
    const poolPane = pane('Photo pool', pool, { id: 'pool', actions: [el('button', { class: 'btn sm outline', onclick: App.importDialog }, icon('import'), 'Import')] });
    const stage = el('div', { class: 'viewer-stage' }), msg = el('div', { class: 'ov-msg' }, 'Select a photo'); stage.append(msg);
    const info = el('span', { class: 'mono', style: 'color:var(--dim);font-size:12px' });
    const compare = el('button', { class: 'btn sm outline', title: 'Hold to view the original' }, 'Hold for original');
    const viewerPane = pane('Viewer', el('div', { class: 'viewer' }, stage, el('div', { class: 'transport' }, info, el('span', { class: 'grow' }), compare)), { badge: '' });
    const insp = el('div'); const inspPane = pane('Inspector', insp, { id: 'inspector' });
    const album = el('div', { class: 'cliprow' });
    const filt = el('select', { class: 'field', style: 'height:22px' }, [0, 1, 2, 3, 4, 5].map(n => el('option', { value: n, selected: st.minRating === n }, n ? `${n}+ stars` : 'All photos')));
    filt.addEventListener('change', () => { st.minRating = Number(filt.value); renderAlbum(); });
    const albumPane = pane('Album', album, { id: 'album', actions: [filt] });
    const root = el('div', { class: 'page', style: { gridTemplateColumns: '300px minmax(0,1fr) 340px', gridTemplateRows: 'minmax(0,1fr) 150px' } }, poolPane, viewerPane, inspPane, albumPane);
    albumPane.style.gridColumn = '1 / span 3';
    page.applyPanels = () => {
      const p = page.panelState.pool !== false, i = page.panelState.inspector !== false, a = page.panelState.album !== false;
      poolPane.hidden = !p; inspPane.hidden = !i; albumPane.hidden = !a;
      root.style.gridTemplateColumns = `${p ? '300px ' : ''}minmax(0,1fr)${i ? ' 340px' : ''}`; root.style.gridTemplateRows = a ? 'minmax(0,1fr) 150px' : 'minmax(0,1fr)';
      albumPane.style.gridColumn = `1 / span ${1 + p + i}`;
    };
    const cur = () => st.current && App.media(st.current);
    function select(m) { st.current = m ? m.id : null; App.sel.media = new Set(m ? [m.id] : []); show(); renderInspector(); renderAlbum(); }
    function show() {
      const m = cur(); msg.textContent = m ? '' : 'Select a photo';
      Engine.override = m ? { kind: 'still', mediaId: m.id, grade: m.grade } : { kind: 'still', mediaId: null };
      viewerPane.setBadge(m ? m.name : ''); info.textContent = m ? `${m.width} x ${m.height}  ${m.format || ''}` : '';
      Engine.request();
    }
    compare.addEventListener('mousedown', () => { const m = cur(); if (m) { Engine.override = { kind: 'still', mediaId: m.id, grade: null }; Engine.request(); } });
    addEventListener('mouseup', page._up = () => { if (cur() && Engine.override && Engine.override.kind === 'still') show(); });
    function renderInspector() {
      const m = cur();
      if (!m) { insp.replaceChildren(el('div', { class: 'empty' }, 'Nothing to inspect')); return; }
      m.photo = Object.assign(Grade.photoDefaults(), m.photo || {});
      let pushed = false;
      const upd = (live) => { m.grade = Grade.isNeutral(Grade.photoToGrade(m.photo)) ? null : Grade.photoToGrade(m.photo); Engine.override = { kind: 'still', mediaId: m.id, grade: m.grade }; Engine.request(); if (!live) { App.markDirty(); pushed = false; renderAlbum(); } };
      const pre = () => { if (!pushed) { App.undoStack.push({ label: 'photo adjust', s: snapshot() }); App.redoStack = []; pushed = true; } };
      const sl = (k, label, min, max, step, dec = 0) => App.numProp(label, () => m.photo[k], (v, live) => { pre(); m.photo[k] = v; upd(live); }, { min, max, step, dec, def: 0 });
      const stars = el('span', { class: 'stars' }, [1, 2, 3, 4, 5].map(n => el('button', { class: m.rating >= n ? 'on' : '', onclick: () => { App.commit('rating', () => { m.rating = m.rating === n ? 0 : n; }); renderInspector(); renderAlbum(); App.emit('media'); } }, '★')));
      const fmtSel = el('select', { class: 'field' }, [['jpg', 'JPEG'], ['png', 'PNG'], ['tif', 'TIFF'], ['webp', 'WebP']].map(([v, t]) => el('option', { value: v, selected: st.fmt === v }, t)));
      const sizeSel = el('select', { class: 'field' }, [['original', 'Original size'], ['3840', 'Long edge 3840'], ['2048', 'Long edge 2048'], ['1080', 'Long edge 1080']].map(([v, t]) => el('option', { value: v, selected: st.size === v }, t)));
      fmtSel.addEventListener('change', () => st.fmt = fmtSel.value); sizeSel.addEventListener('change', () => st.size = sizeSel.value);
      insp.replaceChildren(
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Light', el('span', { class: 'grow' }), el('button', { class: 'btn sm', onclick: () => { pre(); m.photo = Grade.photoDefaults(); upd(false); renderInspector(); } }, 'Reset')),
          sl('exposure', 'Exposure', -4, 4, 0.01, 2), sl('contrast', 'Contrast', -100, 100, 1), sl('highlights', 'Highlights', -100, 100, 1), sl('shadows', 'Shadows', -100, 100, 1)),
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Color'), sl('saturation', 'Saturation', -100, 100, 1), sl('vibrance', 'Vibrance', -100, 100, 1), sl('temp', 'Temperature', -100, 100, 1), sl('tint', 'Tint', -100, 100, 1)),
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Rating'), el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Stars'), stars)),
        el('div', { class: 'section' }, el('div', { class: 'section-head' }, 'Export'),
          el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Format'), fmtSel),
          el('div', { class: 'prop', style: 'grid-template-columns:96px 1fr' }, el('span', null, 'Size'), sizeSel),
          el('div', { style: 'display:flex;gap:6px;padding-top:8px;flex-wrap:wrap' },
            el('button', { class: 'btn primary', onclick: () => exportPhotos([m]) }, icon('deliver'), 'Export photo'),
            el('button', { class: 'btn outline', onclick: () => exportPhotos(albumItems()) }, 'Export album'))));
    }
    const albumItems = () => App.project.media.filter(m => isImg(m) && (m.rating || 0) >= st.minRating);
    function renderAlbum() {
      const items = albumItems();
      if (!items.length) { album.replaceChildren(el('div', { class: 'empty', style: 'width:100%' }, st.minRating ? 'No photos with that rating' : 'Import photos to build an album')); return; }
      album.replaceChildren(...items.map(m => el('div', { class: 'cthumb' + (st.current === m.id ? ' sel' : ''), onclick: () => select(m) },
        el('img', { src: m.thumb ? fileUrl(m.thumb) : '' }), m.grade ? el('span', { class: 'graded', title: 'Adjusted' }) : null,
        el('div', { class: 'n' }, el('span', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, m.name), el('span', { style: 'color:var(--accent)' }, '★'.repeat(m.rating || 0))))));
    }
    async function exportPhotos(list) {
      if (!list.length) return toast('No photos to export');
      const dir = (await host.openDialog({ title: 'Choose export folder', properties: ['openDirectory', 'createDirectory'] }))[0]; if (!dir) return;
      const tmp = await host.tempDir('photo'); let ok = 0;
      for (const m of list) {
        const vf = [];
        const cs = Grade.spec(m.grade, m.inputSpace, App.project.outputSpace);
        if (!Grade.specNeutral(cs)) { await Grade.ensureLuts(cs.grade); const cube = `${tmp}\\${m.id}.cube`; await host.writeText(cube, Grade.toCube(cs, undefined, Grade.RB)); vf.push(`lut3d=file='${App.ffPath(cube)}'`); }
        if (st.size !== 'original') { const L = Number(st.size); vf.push(m.width >= m.height ? `scale=${L}:-2:flags=lanczos` : `scale=-2:${L}:flags=lanczos`); }
        const out = `${dir}\\${m.name.replace(/\.[^.]+$/, '')}_edit.${st.fmt}`;
        const args = ['-i', m.raw ? m.proxy : m.path, ...(vf.length ? ['-vf', vf.join(',')] : []), '-frames:v', '1', ...(st.fmt === 'jpg' ? ['-q:v', '2'] : st.fmt === 'webp' ? ['-quality', '92'] : st.fmt === 'png' ? ['-pix_fmt', 'rgb24'] : ['-pix_fmt', 'rgb24']), '-y', out];
        const id = uid('ph_');
        const done = new Promise(res => { const h = d => { if (d.id === id && d.done) { App.off('render-progress', h); res(d.ok); } }; App.on('render-progress', h); });
        await host.renderStart(id, args, 1);
        if (await done) ok++; else toast(`Couldn't export ${m.name}`);
      }
      await host.removeDir(tmp);
      toast(`Exported ${ok} of ${list.length} photo${list.length > 1 ? 's' : ''}`); if (ok) host.reveal(dir);
    }
    page.offs = [App.on('media', () => { renderAlbum(); if (st.current && !cur()) select(null); }), App.on('media-select', m => { if (isImg(m)) select(m); })];
    page.unkeys = App.bindKeys(k => { const items = albumItems(); const i = items.findIndex(m => m.id === st.current);
      if (k === 'arrowright' && items.length) { select(items[Math.min(items.length - 1, i + 1)]); return true; } if (k === 'arrowleft' && items.length) { select(items[Math.max(0, i - 1)]); return true; }
      const n = /^[0-5]$/.exec(k); if (n && cur()) { const m = cur(); App.commit('rating', () => { m.rating = Number(k); }); renderInspector(); renderAlbum(); App.emit('media'); return true; } return false; });
    page.parts = [pool];
    page.after = () => { Engine.attach(stage); if (!st.current) { const first = App.project.media.find(isImg); if (first) select(first); else show(); } else { show(); renderInspector(); } renderAlbum(); };
    return root;
  },
  unmount() { this.offs.forEach(f => f()); this.unkeys(); this.parts.forEach(p => p.destroy && p.destroy()); removeEventListener('mouseup', this._up); Engine.override = null; Engine.request(); }
});
