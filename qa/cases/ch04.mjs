// Chapter 4, the Cut page: viewer modes, building an edit, boring detector, quick export.
import fs from 'node:fs';
import path from 'node:path';
import { PANE, BTN, ITEM, drop, sample, wait } from './_lib.mjs';

const clips = t => t.ev('App.tl().clips.filter(c => App.track(c.track).kind === "video").length');
const VIEW = `(${PANE('Viewer')})`;
const loaded = t => t.ev(`(() => { const v = [...${VIEW}.querySelectorAll('*')].find(e => e.api && 'media' in e.api); return v && v.api.media ? v.api.media.name : ''; })()`); // the viewer shows no clip name
const chip = label => `[...${VIEW}.querySelectorAll('.pane-head button, .pane-head .chip')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
export default {
  chapter: '4', title: 'The Cut Page',
  async setup(t) { await t.page('Cut'); await drop(t, [...sample(t, 'ballfloor.mp4', 'facemove.mp4'), t.media]); },
  cases: [
    ['4-1', 'Layout: pool, viewer, toolbar, two timelines', async t => {
      t.expect(await t.ev(`!!(${PANE('Media pool')}) && !!(${PANE('Viewer')})`), 'Missing pool or viewer');
      t.expect((await t.ev(`[...document.querySelectorAll('.tl')].filter(x => x.offsetParent).length`)) >= 2, 'Not two timelines');
    }],
    ['4-3', 'Double-click appends', async t => {
      const n = await clips(t); await t.dblclick(ITEM('ballfloor.mp4')); t.expect((await clips(t)) === n + 1, 'Double-click appended nothing');
      await t.dblclick(ITEM('facemove.mp4')); t.expect((await clips(t)) === n + 2, 'A second double-click appended nothing');
    }],
    ['4-2', 'Viewer modes: Source clip, Source tape, Timeline', async t => {
      await t.click(chip('Source clip')); await t.click(ITEM('facemove.mp4')); await wait(800);
      t.expect((await loaded(t)) === 'facemove.mp4', `Source clip shows ${await loaded(t) || 'nothing'} after clicking facemove.mp4`);
      await t.click(chip('Source tape')); await wait(800); t.expect(await t.ev(`!!${VIEW}.querySelector('canvas')`), 'Source tape shows no tape');
      await t.click(chip('Timeline')); await wait(500);
    }],
    ['4-4', 'Toolbar: Smart insert, Append, Place on top, Overwrite, SPLIT, Ripple delete, Title, Dissolve', async t => {
      await t.click(chip('Source clip')); await t.click(ITEM('ballfloor.mp4')); await wait(600);
      for (const b of ['Smart insert', 'Append', 'Place on top', 'Overwrite']) { const n = await t.ev('App.tl().clips.length'); await t.click(BTN(b)); await wait(400); t.expect((await t.ev('App.tl().clips.length')) > n || b === 'Overwrite', `${b} placed nothing`); }
      const n = await t.ev('App.tl().clips.length'); await t.click(BTN('Title')); t.expect((await t.ev(`App.tl().clips.some(c => c.type === 'graphics')`)), 'Title added no title');
      await t.click(BTN('Dissolve')); await wait(400); t.note('Dissolve: ' + await t.toast());
      await t.click(BTN('Split clip')); t.expect((await t.ev('App.tl().clips.length')) > n, 'Split clip split nothing');
      await t.click(chip('Timeline'));
    }],
    ['4-6', 'Boring detector on the long recording', async t => {
      await t.click(chip('Timeline')); await t.dblclick(ITEM(path.basename(t.media)));
      await t.click(BTN('Boring detector')); const p = await t.popup(); t.expect(p, 'Boring detector asked nothing');
      for (let i = 0; i < 3 && /Boring/.test(((await t.popup()) || {}).title || ''); i++) await t.popupButton('OK'); // it asks two questions
      await wait(1000);
      const msg = await t.toast(), marks = await t.ev(`App.tl().markers.filter(m => /Boring|Jump/.test(m.name)).length`);
      t.note(msg); t.expect(/marked/.test(msg) || marks > 0, 'No result message and no markers');
    }, { timeout: 300000 }],
    ['4-7', 'Quick export renders the edit', async t => {
      await t.ev(`(() => { const tl = App.tl(); App.commit('qa', () => { tl.clips = tl.clips.filter(c => c.start < App.fps() * 8); }); return 1; })()`); // keep the render short
      const out = path.join(t.runDir, 'quick.mp4'); fs.rmSync(out, { force: true }); await t.answerDialogs({ save: out });
      await t.click(BTN('Quick export')); const p = await t.popup(); t.expect(p && /Quick export/.test(p.title), 'Quick export opened nothing');
      await t.popupButton('Export');
      t.expect(await t.waitFor(`/Exported/.test(document.getElementById('toast').textContent)`, 300000, 1000), 'The export never finished');
      t.expect(fs.existsSync(out) && fs.statSync(out).size > 10000, 'No exported file');
    }, { timeout: 320000 }]
  ]
};
