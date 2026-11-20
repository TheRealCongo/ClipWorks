// Appendix A, keyboard shortcuts not already exercised in the chapters: J/K/L, edit and marker stepping, zoom, import.
import { ITEM, drop, sample, wait } from './_lib.mjs';

const ph = t => t.ev('App.playhead');
export default {
  chapter: 'A', title: 'Keyboard Shortcuts',
  async setup(t) {
    await t.page('Edit'); await drop(t, sample(t, 'ballfloor.mp4', 'facemove.mp4'));
    await t.dragDrop(ITEM('ballfloor.mp4'), await t.tlPoint(0, 'V1')); const a = await t.ev('App.tl().clips[0].dur');
    await t.dragDrop(ITEM('facemove.mp4'), await t.tlPoint(a + 1, 'V1')); await t.click(`document.querySelector('.tl canvas')`); await t.key('shift+z');
  },
  cases: [
    ['A-1', 'L plays, K stops, J plays backwards', async t => {
      await t.key('home'); await t.key('l'); await wait(800); t.expect(await t.ev('Engine.playing'), 'L did not play'); await t.key('k'); t.expect(!(await t.ev('Engine.playing')), 'K did not stop');
      const p = await ph(t); await t.key('j'); await wait(600); await t.key('k'); t.expect((await ph(t)) <= p, `J moved the playhead from ${p} to ${await ph(t)}`);
    }],
    ['A-1b', 'Up and Down step between edits; Shift+Left and Shift+Right step a second', async t => {
      await t.key('home'); await t.key('down'); const e = await ph(t); t.expect(e > 0, 'Down did not move to the next edit');
      await t.key('up'); t.expect((await ph(t)) === 0, 'Up did not go back'); await t.key('shift+right'); t.expect((await ph(t)) === await t.ev('App.fps()'), 'Shift+Right did not move one second');
    }],
    ['A-1c', 'Shift+Up and Shift+Down step between markers', async t => {
      await t.key('home'); await t.key('shift+right'); await t.key('m'); await t.key('shift+right'); await t.key('m'); await t.key('home'); // markers at one and two seconds, playhead before both
      await t.key('shift+down'); const a = await ph(t); await t.key('shift+down'); const b = await ph(t); t.expect(b > a, `Shift+Down went ${a} then ${b}`);
      await t.key('shift+up'); t.expect((await ph(t)) === a, 'Shift+Up did not go back a marker');
    }],
    ['A-2', 'Zoom keys: =, -, Shift+Z', async t => {
      const z = () => t.ev(`[...document.querySelectorAll('.tl')].filter(e => e.offsetParent && e.geom).pop().geom().ppf`);
      const z0 = await z(); await t.key('='); t.expect((await z()) > z0, '= did not zoom in'); await t.key('-'); await t.key('-'); t.expect((await z()) < z0 * 1.01, '- did not zoom out'); await t.key('shift+z');
    }],
    ['A-4', 'Ctrl+I opens the import dialog', async t => {
      await t.unanswered(); await t.key('ctrl+i'); await wait(500); // no answer queued: the dialog is cancelled and recorded
      const asked = await t.unanswered(); t.expect(asked.some(x => /Import media/.test(x)), `Ctrl+I opened ${JSON.stringify(asked)}`);
    }]
  ]
};
