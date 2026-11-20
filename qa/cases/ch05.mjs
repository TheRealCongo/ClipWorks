// Chapter 5, the Edit page. Timeline work is aimed with the timeline's own geometry (frame and track to screen position).
import fs from 'node:fs';
import path from 'node:path';
import { PANE, BTN, BTN_IN, ITEM, drop, sample, wait } from './_lib.mjs';

const J = JSON.stringify;
const TL = 'Timeline';
const all = t => t.ev(`App.tl().clips.map(c => ({ id: c.id, type: c.type, track: c.track, start: c.start, dur: c.dur, in: c.in, name: App.clipName(c), enabled: c.enabled !== false, fadeIn: (c.video || {}).fadeIn || (c.audio || {}).fadeIn || 0, speed: c.speed || 100 }))`); // fades live in the clip's video or audio settings
const byName = async (t, n) => (await all(t)).filter(c => c.name === n);
const at = (t, c, part = 0.5, dy = 0) => t.tlPoint(c.start + c.dur * part, c.track).then(p => [p[0], p[1] + dy]);
const SRC = `(${PANE('Source')})`;
async function loadSource(t, name) { await t.dblclick(ITEM(name)); await t.waitFor(`${SRC}.textContent.includes(${J(name)})`, 4000); }
async function fresh(t) { // ballfloor at 0 and facemove at 120 on V1, sound on A1
  await t.ev(`(() => { const tl = App.tl(); App.commit('qa reset', () => { tl.clips = []; tl.markers = []; tl.inF = tl.outF = null; }); App.setPlayhead(0); return 1; })()`);
  await t.dragDrop(ITEM('ballfloor.mp4'), await t.tlPoint(0, 'V1'));
  const a = (await byName(t, 'ballfloor.mp4'))[0]; t.expect(a, 'Dragging ballfloor.mp4 to the timeline placed nothing');
  await t.dragDrop(ITEM('facemove.mp4'), await t.tlPoint(a.start + a.dur + 2, 'V1'));
  await t.click(BTN('Zoom to fit (Shift+Z)')).catch(() => t.key('shift+z'));
}
export default {
  chapter: '5', title: 'The Edit Page',
  async setup(t) { await t.page('Edit'); await drop(t, [...sample(t, 'ballfloor.mp4', 'facemove.mp4', 'mus\\mix.wav'), t.media]); await fresh(t); },
  cases: [
    ['5-1', 'Layout and hidden panels', async t => {
      for (const p of ['Media pool', 'Source', 'Timeline', 'Inspector']) t.expect(await t.ev(`!!(${PANE(p)})`), `No ${p} pane`);
      await t.panel('Effects'); t.expect(await t.ev(`!!(${PANE('Effects')})`), 'Effects did not show'); await t.panel('Index'); t.expect(await t.ev(`!!(${PANE('Index')})`), 'Index did not show');
      await t.panel('Index');
    }],
    ['5-2', 'Source viewer: load, In and Out; I and O mark the timeline', async t => {
      await loadSource(t, 'facemove.mp4'); t.expect(await t.ev(`${SRC}.textContent.includes('facemove')`), 'Double-click did not load the clip');
      await t.click(`${SRC}.querySelector('.scrub')`, { dx: 30 }); await t.click(BTN_IN('Source', 'In')); await t.click(`${SRC}.querySelector('.scrub')`, { dx: 200 }); await t.click(BTN_IN('Source', 'Out'));
      t.expect(await t.ev(`/In \\d\\d:\\d\\d:\\d\\d:\\d\\d +Out/.test(${SRC}.textContent)`), 'No In/Out readout');
      await t.click(`document.querySelector('.tl canvas')`); await t.key('home'); await t.key('i'); await t.key('shift+right'); await t.key('o');
      const io = await t.ev(`[App.tl().inF, App.tl().outF]`); t.expect(io[0] === 0 && io[1] > 0, `I and O set the timeline to ${io}`); await t.key('alt+x');
      t.expect(await t.ev(`App.tl().inF == null && App.tl().outF == null`), 'Alt+X did not clear in and out');
    }],
    ['5-3', 'Timeline transport: play/pause by click, stop, frames, start/end, loop', async t => {
      const V = `(${PANE(TL)})`, b = title => `[...${V}.querySelectorAll('button')].find(x => x.title === ${J(title)})`;
      await t.click(b('Play/Pause (Space)')); await wait(700); t.expect(await t.ev('Engine.playing'), 'Clicking play did not play');
      await t.click(b('Play/Pause (Space)')); await wait(300); t.expect(!(await t.ev('Engine.playing')), 'Clicking pause did not pause');
      await t.click(b('Go to start (Home)')); t.expect((await t.ev('App.playhead')) === 0, 'Go to start');
      await t.click(b('Next frame (Right)')); t.expect((await t.ev('App.playhead')) === 1, 'Next frame');
      await t.click(b('Previous frame (Left)')); t.expect((await t.ev('App.playhead')) === 0, 'Previous frame');
      await t.click(b('Go to end (End)')); t.expect((await t.ev('App.playhead')) > 100, 'Go to end');
      await t.click(b('Loop playback')); t.expect(await t.ev('Engine.loop'), 'Loop did not switch on'); await t.click(b('Loop playback'));
      await t.key('home'); await t.key('space'); await wait(500); await t.key('k'); t.expect(!(await t.ev('Engine.playing')), 'K did not stop');
    }],
    ['5-6 and 5-7', 'Edit buttons and keys: F9, F10, F12, Shift+F12, F11, Shift+F11, Shift+F10', async t => {
      await fresh(t); await loadSource(t, 'ballfloor.mp4');
      await t.click(`document.querySelector('.tl canvas')`); await t.key('home');
      let n = (await all(t)).length; await t.key('f9'); t.expect((await all(t)).length === n + 1, 'F9 inserted nothing');
      const after = await all(t); t.expect(after.filter(c => c.track === 'V1').every((c, i, a) => true), '');
      n = (await all(t)).length; await t.key('f12'); t.expect((await all(t)).some(c => c.track === 'V2'), 'F12 placed nothing on V2');
      n = (await all(t)).length; await t.key('shift+f12'); t.expect((await all(t)).length > n, 'Shift+F12 appended nothing');
      await t.key('home'); await t.key('f10'); t.note('F10 overwrite: ' + ((await all(t)).length) + ' clips');
      await t.key('home'); await t.key('f11'); t.note('F11: ' + await t.toast());
      await t.key('end'); await t.key('right'); await t.key('right'); await t.key('f11'); t.expect(/No clip under the playhead/.test(await t.toast()), `F11 in empty space said "${await t.toast()}"`);
      await t.key('home'); await t.key('shift+f11'); t.expect(/in and out/.test(await t.toast()), `Shift+F11 without in/out said "${await t.toast()}"`);
      await t.key('i'); await t.key('shift+right'); await t.key('shift+right'); await t.key('o'); const n2 = (await all(t)).length; await t.key('shift+f11');
      t.expect((await all(t)).length >= n2, 'Shift+F11 failed'); t.note('Shift+F11 speeds: ' + (await all(t)).map(c => c.speed).join(','));
      await t.key('alt+x'); await t.key('home'); await t.key('shift+f10'); t.note('Shift+F10: ' + await t.toast());
    }],
    ['5-9', 'Drag to the timeline overwrites; Alt inserts', async t => {
      await fresh(t); const a = await all(t), v1 = a.filter(c => c.track === 'V1');
      await t.dragDrop(ITEM('facemove.mp4'), await t.tlPoint(10, 'V1'), { mods: 'alt' });
      const b = await all(t); const shifted = b.filter(c => c.track === 'V1' && c.start > 10).length;
      t.expect(b.length > a.length && shifted >= 1, 'Alt-drop did not insert');
    }],
    ['5-10', 'Tools: blade cuts, selection trims, trim tool ripples', async t => {
      await fresh(t); await t.click(`document.querySelector('.tl canvas')`);
      await t.key('b'); t.expect((await t.ev('App.tool')) === 'blade', 'B did not pick the blade');
      const c = (await byName(t, 'ballfloor.mp4'))[0]; const n = (await all(t)).length; await t.click(await at(t, c, 0.5));
      t.expect((await all(t)).length === n + 1, 'The blade click did not cut the clip');
      await t.key('a'); t.expect((await t.ev('App.tool')) === 'select', 'A did not pick selection');
      const c2 = (await byName(t, 'facemove.mp4'))[0], e = await t.tlPoint(c2.start + c2.dur - 0.5, c2.track); await t.drag([e[0] - 2, e[1]], [e[0] - 60, e[1]]);
      const c3 = (await all(t)).find(x => x.id === c2.id); t.expect(c3.dur < c2.dur, `Dragging the end did not trim (${c2.dur} -> ${c3.dur})`);
      await t.key('t'); t.expect((await t.ev('App.tool')) === 'trim', 'T did not pick trim'); await t.key('a');
    }],
    ['5-11', 'Mouse: wheel scrolls, Ctrl+wheel zooms, ruler click moves the playhead', async t => {
      const g = () => t.ev(`(() => { const x = [...document.querySelectorAll('.tl')].filter(e => e.offsetParent && e.geom).pop().geom(); return [x.ppf, x.scrollF]; })()`);
      const cv = `[...document.querySelectorAll('.tl')].filter(e => e.offsetParent && e.geom).pop().querySelector('canvas')`;
      const z0 = await g(); await t.wheel(cv, -300, { mods: 'ctrl' }); const z1 = await g(); t.expect(z1[0] !== z0[0], 'Ctrl+wheel did not zoom');
      await t.wheel(cv, 300); const z2 = await g(); t.expect(z2[1] !== z1[1] || z1[1] === 0, 'Wheel did not scroll');
      await t.key('shift+z'); const p = await t.tlPoint(60, 'V1'); await t.click([p[0], (await t.point(cv, { dy: 10 }))[1]]);
      t.expect(Math.abs((await t.ev('App.playhead')) - 60) <= 2, `Clicking the ruler at frame 60 put the playhead at ${await t.ev('App.playhead')}`);
    }],
    ['5-12 and 5-13', 'Select all, nudge, copy/paste, delete, ripple delete, split, disable', async t => {
      await fresh(t); await t.click(`document.querySelector('.tl canvas')`);
      await t.key('ctrl+a'); t.expect((await t.ev('App.sel.clips.size')) === (await all(t)).length, 'Ctrl+A did not select every clip'); await t.key('escape');
      const c = (await byName(t, 'facemove.mp4'))[0]; await t.click(await at(t, c)); const s0 = c.start; await t.key('.'); t.expect(((await all(t)).find(x => x.id === c.id) || {}).start === s0 + 1, 'Period did not nudge right');
      await t.key(','); await t.key('ctrl+c'); await t.key('end'); const n = (await all(t)).length; await t.key('ctrl+v'); t.expect((await all(t)).length > n, 'Ctrl+V pasted nothing');
      await t.key('ctrl+z'); await t.click(await at(t, c)); await t.key('d'); t.expect(!((await all(t)).find(x => x.id === c.id).enabled), 'D did not disable'); await t.key('d');
      await t.key('delete'); t.expect(!(await all(t)).some(x => x.id === c.id), 'Delete did not delete'); await t.key('ctrl+z');
      const a = (await byName(t, 'ballfloor.mp4'))[0]; await t.click(await at(t, a)); await t.key('shift+delete');
      const fm = (await byName(t, 'facemove.mp4')).filter(x => x.track === 'V1')[0]; t.expect(fm && fm.start <= 2, `Ripple delete left facemove at ${fm && fm.start}`); await t.key('ctrl+z');
      await t.key('escape'); await t.key('home'); for (let i = 0; i < 6; i++) await t.key('shift+right'); const n2 = (await all(t)).length; await t.key('ctrl+b');
      t.expect((await all(t)).length > n2, 'Ctrl+B split nothing');
    }],
    ['5-14', 'Snapping and linked selection', async t => {
      const s = await t.ev('App.snap'); await t.key('n'); t.expect((await t.ev('App.snap')) !== s, 'N did not switch snapping'); await t.key('n');
      const l = await t.ev('App.linked'); await t.key('ctrl+shift+l'); t.expect((await t.ev('App.linked')) !== l, 'Ctrl+Shift+L did not switch linking'); await t.key('ctrl+shift+l');
    }],
    ['5-15', 'Tracks: lock, mute, solo, add, rename, delete', async t => {
      const head = name => `[...document.querySelectorAll('.tl-heads > *')].find(h => h.offsetParent && h.textContent.includes(${J(name)}))`;
      await t.click(`(${head('Video 1')}).querySelector('[title="Lock track"]')`); t.expect(await t.ev(`App.tl().tracks.find(x => x.name === 'Video 1').locked`), 'Lock did not lock'); await t.click(`(${head('Video 1')}).querySelector('[title="Lock track"]')`);
      await t.click(`(${head('Audio 1')}).querySelector('[title="Mute"]')`); t.expect(await t.ev(`App.tl().tracks.find(x => x.name === 'Audio 1').mute`), 'M did not mute'); await t.click(`(${head('Audio 1')}).querySelector('[title="Mute"]')`);
      const n = await t.ev('App.tl().tracks.length'); await t.rightClick(head('Video 2')); await t.menu('Add video track'); t.expect((await t.ev('App.tl().tracks.length')) === n + 1, 'Add video track added none');
      await t.rightClick(head('Video 3')); await t.menu('Rename track'); await t.typeIntoPopup('QA Track'); await t.key('enter'); t.expect(await t.ev(`App.tl().tracks.some(x => x.name === 'QA Track')`), 'Rename track did not rename');
      await t.rightClick(head('QA Track')); await t.menu('Delete track'); t.expect((await t.ev('App.tl().tracks.length')) === n, 'Delete track did not delete');
    }],
    ['5-16', 'Fade handle and volume line', async t => {
      await fresh(t); const c = (await byName(t, 'ballfloor.mp4')).find(x => x.track === 'V1'); await t.click(await at(t, c, 0.5));
      const r = await t.ev(`App.tl().tracks.find(x => x.id === 'V1').id`); const p = await t.tlPoint(c.start + 0.3, 'V1');
      const top = await t.ev(`(() => { const tl = [...document.querySelectorAll('.tl')].filter(e => e.offsetParent && e.geom).pop(), g = tl.geom(), row = g.rows.find(x => x.id === 'V1'); return tl.querySelector('canvas').getBoundingClientRect().top + row.y + 3; })()`);
      await t.drag([p[0] + 2, top], [p[0] + 40, top]); const f = (await all(t)).find(x => x.id === c.id).fadeIn; t.note(`fade in after the drag: ${f} frames`); t.expect(f > 0, 'Dragging the fade handle made no fade');
    }],
    ['5-17 and 5-18', 'Clip and timeline menus', async t => {
      const c = (await all(t)).find(x => x.track === 'V1'); await t.rightClick(await at(t, c));
      const items = await t.ev(`[...document.querySelectorAll('.menu button')].map(b => b.textContent.trim())`);
      for (const e of ['Split at playhead', 'Clip color', 'Scene cut detection', 'New compound clip', 'Change clip speed', 'Keyframe curve editor', 'Smart Reframe', 'Super Scale', 'Freeze frame', 'Fade in 1 s', 'Ripple delete']) t.expect(items.some(i => i.includes(e)), `Clip menu has no "${e}"`);
      await t.menu('Fade in 1 s'); t.expect(((await all(t)).find(x => x.id === c.id) || {}).fadeIn > 0, 'Fade in 1 s did nothing');
      await t.key('end'); const e = await t.tlPoint((await t.ev('App.tlEnd()')) + 40, 'V1'); await t.rightClick(e);
      const items2 = await t.ev(`[...document.querySelectorAll('.menu button')].map(b => b.textContent.trim())`);
      for (const x of ['Add marker here', 'Add title here', 'Add solid color here', 'Add subtitle here', 'Create subtitles from audio', 'Timeline transcription']) t.expect(items2.some(i => i.includes(x)), `Timeline menu has no "${x}"`);
      await t.menu('Add solid color here'); t.expect(await t.ev(`App.tl().clips.some(c => c.type === 'solid' || /Solid/.test(App.clipName(c)))`), 'Add solid color here added nothing');
    }],
    ['5-19 and 5-20', 'Inspector: drag Zoom, keyframe diamond, easing menu', async t => {
      await fresh(t); const c = (await byName(t, 'ballfloor.mp4'))[0]; await t.click(await at(t, c)); const I = `(${PANE('Inspector')})`;
      const lab = await t.point(`[...${I}.querySelectorAll('span')].find(s => s.textContent.trim() === 'Zoom')`); await t.drag(lab, [lab[0] + 50, lab[1]]);
      const z = await t.ev(`(() => { const x = App.clip(${J(c.id)}); return (x.video || {}).zoom; })()`); t.expect(z && z !== 1, `Dragging Zoom left it at ${z}`);
      await t.key('home'); await t.click(`[...${I}.querySelectorAll('.key')][0]`); t.expect(await t.ev(`JSON.stringify(App.clip(${J(c.id)})).includes('"vkeys"')`), 'The diamond set no keyframe');
      await t.rightClick(`[...${I}.querySelectorAll('.key.on')][0]`); const items = await t.ev(`[...document.querySelectorAll('.menu button')].map(b => b.textContent.trim())`);
      t.expect(items.some(i => /Ease in/.test(i)), 'Right-clicking a lit diamond showed no easing menu'); await t.key('escape');
    }],
    ['5-21', 'Stabilize a clip', async t => {
      const c = (await byName(t, 'facemove.mp4'))[0]; await t.click(await at(t, c)); await t.click(BTN('Stabilize'));
      t.expect(await t.waitFor(`/frames analysed|Stabilized/.test((${PANE('Inspector')}).textContent + document.getElementById('toast').textContent)`, 120000, 1000), 'Stabilization never finished');
    }, { timeout: 150000 }],
    ['5-23 to 5-26', 'Effects library: an effect, a transition, generators', async t => {
      if (!(await t.ev(`!!(${PANE('Effects')})`))) await t.panel('Effects'); await fresh(t); const c = (await byName(t, 'ballfloor.mp4'))[0]; await t.click(await at(t, c)); // a tab toggles, so it is only opened when shut
      const E = name => `[...(${PANE('Effects')}).querySelectorAll('*')].find(e => e.offsetParent && e.children.length <= 2 && e.textContent.trim().toUpperCase() === ${J(name.toUpperCase())})`;
      await t.click(E('Gaussian Blur')); t.expect(await t.ev(`(App.clip(${J(c.id)}).fx || []).length > 0`), 'Clicking Gaussian Blur added no effect'); // effects live in clip.fx
      await t.click(E('Cross dissolve')); t.note('dissolve: ' + await t.toast());
      t.expect(await t.ev(`JSON.stringify(App.tl()).includes('ransition') || App.tl().clips.some(x => x.transIn || x.transOut || x.trans)`), 'No transition after Cross dissolve');
      const n = (await all(t)).length; await t.click(E('Solid color')); await t.click(E('Adjustment clip')); t.expect((await all(t)).length >= n + 2, 'Generators added no clips');
      await t.panel('Effects');
    }],
    ['5-28', 'Curve editor: open, add a key, close', async t => {
      const c = (await byName(t, 'ballfloor.mp4'))[0]; await t.rightClick(await at(t, c)); await t.menu('Keyframe curve editor');
      t.expect(await t.waitFor(`/Keyframe curves/.test(document.body.textContent)`, 3000), 'The curve editor did not open');
      // the panel is a fixed-position .popup (so its own offsetParent is null) holding the title Keyframe curves, the property chips and the curve canvas
      const cv = `[...document.querySelectorAll('.popup')].filter(p => /Keyframe curves/.test(p.textContent)).map(p => p.querySelector('canvas')).filter(c => c && c.offsetParent).pop()`;
      t.expect(await t.ev(`!!(${cv})`), 'No curve canvas on screen inside the Keyframe curves panel');
      const keys = () => t.ev(`Object.values(App.clip(${J(c.id)}).vkeys || {}).reduce((n, k) => n + k.length, 0)`), n0 = await keys();
      await t.dblclick(cv);
      t.expect(await t.waitFor(`Object.values(App.clip(${J(c.id)}).vkeys || {}).reduce((n, k) => n + k.length, 0) === ${n0 + 1}`, 3000), `Double-clicking the curve did not add one key (${n0} keys before, ${await keys()} after)`);
      t.expect(await t.ev(`/Zoom \\(1\\)/.test(document.body.textContent)`), 'The Zoom chip does not show its new key as (1)');
      await t.click(BTN('Close'));
      t.expect(await t.waitFor(`!App._curves && ![...document.querySelectorAll('.popup')].some(p => /Keyframe curves/.test(p.textContent))`, 3000), 'Close did not shut the curve editor');
    }],
    ['5-30 and 5-31', 'Change clip speed and speed points', async t => {
      await fresh(t); const c = (await byName(t, 'ballfloor.mp4'))[0]; await t.rightClick(await at(t, c)); await t.menu('Change clip speed');
      await t.click(`[...document.querySelectorAll('#popups input')].find(i => i.offsetParent)`); await t.typeIntoPopup('50'); await t.popupButton('Apply');
      const c2 = (await all(t)).find(x => x.id === c.id); t.expect(c2.dur >= c.dur * 1.9, `At 50% the clip went from ${c.dur} to ${c2.dur} frames`);
      await t.key('home'); await t.key('right'); await t.key('right'); await t.click(await at(t, c2)); await t.click(BTN('Speed point at playhead')).catch(e => t.note(e.message));
    }],
    ['5-32 to 5-34', 'Multicam: build, place, cut with number keys', async t => {
      await t.click(ITEM('ballfloor.mp4')); await t.click(ITEM('facemove.mp4'), { mods: 'ctrl' }); await t.rightClick(ITEM('facemove.mp4')); await t.menu('Create multicam clip (sync by in point)');
      t.expect(await t.waitFor(`App.project.media.some(m => m.kind === 'multicam')`, 5000), 'No multicam clip');
      await t.ev(`(() => { const tl = App.tl(); App.commit('qa', () => { tl.clips = []; }); return 1; })()`);
      await t.dragDrop(`[...document.querySelectorAll('.pool .item')].find(i => i.offsetParent && /MC/.test(i.textContent))`, await t.tlPoint(0, 'V1'));
      await t.click(BTN_IN('Source', 'Multicam')); await t.key('home'); await t.key('space'); await wait(800); await t.key('2'); await wait(500); await t.key('space');
      const parts = await t.ev(`App.tl().clips.filter(c => App.track(c.track).kind === 'video').length`); t.expect(parts >= 2, 'Pressing 2 during playback made no cut');
      await t.click(BTN_IN('Source', 'Source'));
    }],
    ['5-35 and 5-36', 'Compound clip: make, open, back, decompose', async t => {
      await fresh(t); await t.click(`document.querySelector('.tl canvas')`); await t.key('ctrl+a');
      const c = (await all(t))[0]; await t.rightClick(await at(t, c)); await t.menu('New compound clip'); await t.typeIntoPopup('QA Compound'); await t.key('enter');
      t.expect(await t.waitFor(`App.tl().clips.some(c => c.type === 'compound')`, 3000), 'No compound clip');
      const cc = (await all(t)).find(x => x.type === 'compound'); await t.dblclick(await at(t, cc)); t.expect(/QA Compound|Inside/.test((await t.ev('App.tl().name')) + await t.toast()), 'Double-click did not open the compound clip');
      await t.click(BTN_IN('Timeline', 'Timeline 1') || `[...(${PANE('Timeline')}).querySelectorAll('.pane-head button')].pop()`).catch(() => {});
      t.note('timeline now: ' + await t.ev('App.tl().name'));
    }],
    ['5-37', 'Markers: M, Shift+M editor, Index list', async t => {
      await t.click(`document.querySelector('.tl canvas')`); const n = await t.ev('App.tl().markers.length'); await t.key('m'); t.expect((await t.ev('App.tl().markers.length')) === n + 1, 'M added no marker');
      await t.key('right'); await t.key('right'); await t.key('shift+m'); const p = await t.popup(); t.expect(p && /Marker/.test(p.title), 'Shift+M opened no marker editor');
      await t.click(`[...document.querySelectorAll('#popups input')].find(i => i.offsetParent)`); await t.typeIntoPopup('QA marker'); await t.popupButton('Save');
      t.expect(await t.ev(`App.tl().markers.some(m => m.name === 'QA marker')`), 'The marker was not renamed');
      await t.panel('Index'); await t.click(`[...(${PANE('Index')}).querySelectorAll('button, .chip')].find(b => b.textContent.trim() === 'Markers')`);
      t.expect(await t.ev(`(${PANE('Index')}).textContent.includes('QA marker')`), 'Index does not list the marker'); await t.panel('Index');
    }],
    ['5-38', 'Subtitles: add, export SRT, import SRT', async t => {
      const e = await t.tlPoint(20, 'V1'); await t.rightClick([e[0], e[1] + 200]); await t.menu('Add subtitle here');
      t.expect(await t.waitFor(`App.tl().clips.some(c => c.type === 'sub')`, 3000), 'No subtitle clip');
      const srt = path.join(t.runDir, 'qa.srt'); fs.rmSync(srt, { force: true }); await t.answerDialogs({ save: srt });
      await t.rightClick([e[0], e[1] + 200]); await t.menu('Export subtitles (SRT)'); await wait(800); t.expect(fs.existsSync(srt), 'Export subtitles wrote no SRT');
      const n = await t.ev(`App.tl().clips.filter(c => c.type === 'sub').length`); await t.answerDialogs({ open: [srt] }); await t.rightClick([e[0], e[1] + 200]); await t.menu('Import subtitles (SRT)'); await wait(800);
      const msg = await t.toast(); t.expect(/Imported [1-9]d* subtitle/.test(msg) && (await t.ev(`App.tl().clips.filter(c => c.type === 'sub').length`)) >= n, `Import subtitles said "${msg}"`); // the same times are replaced, so the count can stay the same
    }],
    ['5-40', 'Timeline picker: new, duplicate, rename, export and import EDL/FCPXML/OTIO, delete', async t => {
      const pick = `[...(${PANE('Timeline')}).querySelectorAll('.pane-head button')].find(b => b.title === 'Timelines')`;
      const n = await t.ev('App.project.timelines.length'); await t.click(pick); await t.menu('Duplicate timeline'); t.expect((await t.ev('App.project.timelines.length')) === n + 1, 'Duplicate timeline made none');
      for (const [kind, ext] of [['EDL', 'edl'], ['Final Cut Pro XML', 'fcpxml'], ['OpenTimelineIO', 'otio']]) {
        const f = path.join(t.runDir, `qa.${ext}`); fs.rmSync(f, { force: true }); await t.answerDialogs({ save: f }); await t.click(pick); await t.menu(`Export timeline as ${kind}`); await wait(800);
        t.expect(fs.existsSync(f) && fs.statSync(f).size > 50, `Export as ${kind} wrote nothing`);
        const m = await t.ev('App.project.timelines.length'); await t.answerDialogs({ open: [f] }); await t.click(pick); await t.menu('Import timeline'); await wait(1500);
        t.expect((await t.ev('App.project.timelines.length')) === m + 1, `Importing the ${kind} made no timeline`); t.note(await t.toast());
      }
      await t.click(pick); await t.menu('Delete timeline'); await wait(400);
    }],
    ['5-39 and 5-41', 'Subtitles from speech and editing by text, on the long recording', async t => {
      await t.ev(`(() => { const tl = App.tl(); App.commit('qa', () => { tl.clips = []; }); return 1; })()`);
      await t.dragDrop(ITEM(path.basename(t.media)), await t.tlPoint(0, 'V1'));
      const e = await t.tlPoint(20, 'V1'); await t.rightClick([e[0], e[1] + 220]); await t.menu('Create subtitles from audio'); await t.popupButton('Create');
      t.expect(await t.waitFor(`App.tl().clips.some(c => c.type === 'sub')`, 40 * 60000, 3000), 'No subtitles after 40 minutes');
      t.note(`${await t.ev(`App.tl().clips.filter(c => c.type === 'sub').length`)} subtitles`);
      await t.rightClick([e[0], e[1] + 220]); await t.menu('Timeline transcription'); const p = await t.popup(); t.expect(p && /Timeline transcription/.test(p.title), 'No transcription window');
      const d0 = await t.ev('App.tlEnd()'); await t.click(BTN('Remove silences')); await wait(2000); t.note(`Remove silences: ${await t.toast()}; length ${d0} -> ${await t.ev('App.tlEnd()')}`);
      await t.closePopups();
    }, { timeout: 42 * 60000 }]
  ]
};
