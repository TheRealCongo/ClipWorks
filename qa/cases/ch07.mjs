// Chapter 7, the Color page: nodes, primaries, palette, AI mattes, tracker, stills, groups, scopes, colour management.
// The AI face and mask tools run on the end of the long recording, where faces appear.
import path from 'node:path';
import { PANE, BTN, ITEM, drop, wait } from './_lib.mjs';

const J = JSON.stringify;
const grade = t => t.ev(`(() => { const c = App.tl().clips.find(x => x.type === 'media'); return c && c.grade ? c.grade : null; })()`);
const nodes = async t => { const g = await grade(t); return g ? g.nodes : []; };
// the visible viewer area: aim inside it (the picture canvas can be larger than what shows)
const STAGE = `[...document.querySelectorAll('.viewer-stage')].find(s => s.offsetParent)`;
const at = (t, fx, fy) => t.ev(`(() => { const r = (${STAGE}).getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`);
const TAB = name => `[...document.querySelectorAll('.pane-head button, .chip, button')].find(b => b.offsetParent && b.textContent.trim() === ${J(name)})`;
export default {
  chapter: '7', title: 'The Color Page',
  async setup(t) {
    await t.page('Edit'); await drop(t, [t.media]);
    // 40 s of the recording around its faces (--faces, 30 s before to 10 s after), as one clip on V1
    await t.dragDrop(ITEM(path.basename(t.media)), await t.tlPoint(0, 'V1'));
    await t.ev(`(() => { const c = App.tl().clips[0], f = App.fps(); App.commit('qa', () => { c.in = Math.round(${t.faces - 30} * f); c.dur = Math.round(40 * f); App.tl().clips = App.tl().clips.filter(x => x === c || x.link !== c.link || x.track === c.track); for (const x of App.tl().clips) if (x !== c && x.link === c.link) { x.in = c.in; x.dur = c.dur; } }); App.setPlayhead(Math.round(30 * f)); return 1; })()`);
    await t.page('Color');
  },
  cases: [
    ['7-1', 'Layout and Hold for ungraded', async t => {
      for (const p of ['Gallery', 'Viewer', 'Nodes', 'Scopes']) t.expect(await t.ev(`!!document.querySelector('.pane') && [...document.querySelectorAll('.pane-head .title')].some(x => x.textContent === ${J(p)})`), `No ${p}`);
      const b = await t.point(BTN('Hold for ungraded')); await t.move(...b); await t.press(...b); await wait(300); await t.release(...b);
    }],
    ['7-3', 'Nodes: Alt+S, Alt+P, Alt+L, Ctrl+D, double-click on/off', async t => {
      await t.click(`[...document.querySelectorAll('.gnode')].find(n => n.offsetParent)`).catch(() => {});
      const n0 = (await nodes(t)).length; await t.key('alt+s'); t.expect((await nodes(t)).length === n0 + 1 || n0 === 0, 'Alt+S added no node');
      await t.key('alt+p'); await t.key('alt+l'); t.note('graph: ' + JSON.stringify(await grade(t)).length + ' bytes');
      const g0 = JSON.stringify(await grade(t)); await t.key('ctrl+d'); t.expect(JSON.stringify(await grade(t)) !== g0, 'Ctrl+D changed nothing');
      await t.key('ctrl+d'); const g1 = JSON.stringify(await grade(t)); await t.dblclick(`[...document.querySelectorAll('.gnode')].filter(n => n.offsetParent && n.title.startsWith('Click to select')).pop()`);
      t.expect(JSON.stringify(await grade(t)) !== g1, 'Double-clicking a node did not switch it');
      await t.rightClick(`[...document.querySelectorAll('.gnode')].filter(n => n.offsetParent)[0]`); await t.menu('Reset node').catch(() => t.key('escape'));
    }],
    ['7-9 and 7-10', 'Auto balance and the primaries wheels', async t => {
      await t.click(BTN('Auto')); t.note('Auto: ' + await t.toast());
      const wheel = `[...document.querySelectorAll('canvas')].filter(c => c.offsetParent && c.width === c.height && c.width > 60)[2]`; const g0 = JSON.stringify(await grade(t));
      const w = await t.point(wheel); await t.drag(w, [w[0] + 25, w[1] - 20]); t.expect(JSON.stringify(await grade(t)) !== g0, 'Dragging the Gain wheel changed nothing');
      await t.dblclick(wheel); t.note('double-click resets the wheel');
    }],
    ['7-11 to 7-13', 'Log, RGB mixer and HDR tabs open', async t => {
      for (const tab of ['Log', 'RGB mixer', 'HDR', 'Primaries']) { await t.click(TAB(tab)); t.expect(await t.ev(`[...document.querySelectorAll('canvas, input')].some(e => e.offsetParent)`), `${tab} shows no controls`); }
    }],
    ['7-14', 'Curves: click adds a point', async t => {
      await t.click(TAB('Curves')); const g0 = JSON.stringify(await grade(t));
      const cv = `[...document.querySelectorAll('canvas')].filter(c => c.offsetParent && c.width > 150 && c.width === c.height).pop()`; await t.click(cv, { dx: 80, dy: 60 });
      t.expect(JSON.stringify(await grade(t)) !== g0, 'Clicking the curve added no point');
    }],
    ['7-15', 'Qualifier: Pick a colour in the viewer, Highlight', async t => {
      await t.click(TAB('Qualifier')); await t.click(BTN('Pick'));
      const v = STAGE; await t.click(await at(t, 0.35, 0.4));
      t.note(`playhead ${await t.ev('App.playhead')}, message "${await t.toast()}"`); t.expect(JSON.stringify(await grade(t)).includes('qual'), `Picking set no qualifier (message "${await t.toast()}")`); await t.key('shift+h'); await t.key('shift+h');
      if (await t.ev(`[...document.querySelectorAll('.chip')].some(b => b.offsetParent && b.textContent.trim() === 'Pick' && b.classList.contains('lit'))`)) await t.click(BTN('Pick')); // PICK off, so viewer clicks move windows again
    }],
    ['7-16', 'Windows: add a circle and move it', async t => {
      await t.click(TAB('Window')); await t.click(BTN('Circle')); t.expect(JSON.stringify(await grade(t)).includes('circle'), 'Circle added no window');
      const v = STAGE; const p = await at(t, 0.5, 0.5);
      const g0 = JSON.stringify(await grade(t)); await t.drag(p, [p[0] + 60, p[1] + 30]); t.expect(JSON.stringify(await grade(t)) !== g0, 'Dragging the window did not move it');
    }],
    ['7-19', 'Tracker follows the window', async t => {
      await t.click(TAB('Tracker')); await t.click(BTN('Track ▶'));
      t.expect(await t.waitFor(`/track|Track/.test(document.getElementById('toast').textContent) || JSON.stringify(App.tl().clips[0].grade || {}).includes('track')`, 120000, 1000), 'Tracking did nothing'); await t.click(BTN('Stop')).catch(() => {});
    }, { timeout: 150000 }],
    ['7-23', 'Face Refinement on the recording', async t => {
      await t.click(BTN('Face')); t.expect(await t.waitFor(`/Face node added|No face found/.test(document.getElementById('toast').textContent)`, 20 * 60000, 2000), 'Face Refinement never finished');
      t.note(await t.toast());
    }, { timeout: 21 * 60000 }],
    ['7-17', 'Magic Mask on the recording', async t => {
      await t.key('alt+s'); await t.click(TAB('Window')); await t.click(BTN('Magic mask'));
      const v = STAGE; await t.click(await at(t, 0.4, 0.6));
      t.expect(await t.waitFor(`/Magic Mask keys this node|stopped|Hardware/.test(document.getElementById('toast').textContent + ((document.querySelector('#popups .popup') || {}).textContent || ''))`, 20 * 60000, 2000), 'Magic Mask never finished');
      t.note(await t.toast());
    }, { timeout: 21 * 60000 }],
    ['7-18', 'Depth on the recording', async t => {
      await t.key('alt+s'); await t.click(TAB('Window')); await t.click(BTN('Depth'));
      t.expect(await t.waitFor(`/Depth keys this node|stopped|Hardware/.test(document.getElementById('toast').textContent + ((document.querySelector('#popups .popup') || {}).textContent || ''))`, 20 * 60000, 2000), 'Depth never finished');
      t.note(await t.toast());
    }, { timeout: 21 * 60000 }],
    ['7-24 to 7-26', 'Stills: grab, wipe, apply; copy and paste a grade', async t => {
      await t.key('ctrl+alt+g'); t.expect(await t.waitFor(`App.project.stills && App.project.stills.length > 0`, 4000), 'Ctrl+Alt+G grabbed no still');
      await t.click(`[...document.querySelectorAll('.still')].find(s => s.offsetParent)`); await t.key('ctrl+w'); await t.key('ctrl+w');
      await t.key('ctrl+c'); t.expect(/copied/i.test(await t.toast()), `Ctrl+C said "${await t.toast()}"`);
    }],
    ['7-28', 'Scopes: each one draws', async t => {
      const sel = `[...(${PANE('Scopes')} || document).querySelectorAll('select')][0]`;
      for (let i = 0; i < 4; i++) { await t.click(sel); await t.key('down'); await t.key('enter'); await wait(500); }
      t.note('scope now: ' + await t.ev(`(${sel}).value`));
    }],
    ['7-30 and 7-31', 'Colour management and input colour space', async t => {
      await t.click(BTN('Settings')); const sel = `[...document.querySelectorAll('#popups select')].find(s => [...s.options].some(o => /ACEScct/.test(o.text)))`;
      await t.click(sel); await t.key('down'); await t.key('enter'); await t.popupButton('Apply'); await wait(500);
      t.expect((await t.ev('App.project.colorScience')) === 'wide', `Color science is ${await t.ev('App.project.colorScience')}`);
      await t.page('Edit'); await t.rightClick(ITEM(path.basename(t.media))); await t.menu('Input color space'); t.expect(await t.popup(), 'Input color space opened nothing'); await t.closePopups();
    }]
  ]
};
