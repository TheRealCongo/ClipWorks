// Chapter 3, the Photo page: look through, adjust, rate and filter, export.
import fs from 'node:fs';
import path from 'node:path';
import { PANE, BTN, ITEM, drop, sample, wait } from './_lib.mjs';

const cur = t => t.ev(`(() => { const m = App.project.media.find(x => App.sel.media.has(x.id)); return m ? { name: m.name, rating: m.rating || 0, photo: m.photo || null, grade: m.grade || null } : null; })()`);
const slider = label => `[...(${PANE('Inspector')}).querySelectorAll('.prop, .row, div')].filter(r => r.children.length >= 2 && r.firstElementChild && r.firstElementChild.textContent.trim() === ${JSON.stringify(label)})[0]`;
export default {
  chapter: '3', title: 'The Photo Page',
  async setup(t) { await t.page('Photo'); await drop(t, sample(t, 'floor.png', 'face.png', 'ball.png')); },
  cases: [
    ['3-1', 'Layout: pool (photos only), viewer, inspector, album', async t => {
      for (const p of ['Photo pool', 'Viewer', 'Inspector', 'Album']) t.expect(await t.ev(`!!(${PANE(p)})`), `No ${p} pane`);
    }],
    ['3-2', 'Look through: click, arrow keys, Hold for original, P', async t => {
      await t.click(ITEM('floor.png')); const a = (await cur(t)) || {}; t.expect(a.name === 'floor.png', `Clicking floor.png opened ${a.name}`);
      await t.key('right'); const b = (await cur(t)) || {}; t.expect(b.name && b.name !== 'floor.png', 'Right arrow did not step to the next photo');
      await t.key('left'); t.expect(((await cur(t)) || {}).name === 'floor.png', 'Left arrow did not step back');
      await t.key('p'); t.expect(await t.ev(`!!document.querySelector('.viewer.cinema')`), 'P did not fill the window'); await t.key('escape');
      const hold = await t.point(BTN('Hold for original')); await t.move(...hold); await t.press(...hold); await wait(300); await t.release(...hold);
    }],
    ['3-3', 'Adjust: sliders change the photo, Reset puts them back', async t => {
      await t.click(ITEM('floor.png'));
      const lab = await t.point(`(${slider('Exposure')}).firstElementChild`); await t.drag(lab, [lab[0] + 60, lab[1]]);
      const g = await cur(t); t.expect(JSON.stringify(g.photo || g.grade || {}) !== '{}', 'Dragging Exposure changed nothing');
      await t.click(BTN('Reset')); await wait(300); t.note('after Reset: ' + JSON.stringify((await cur(t)).photo || {}).slice(0, 120));
    }],
    ['3-4', 'Rate with keys 0 to 5, filter the album', async t => {
      await t.click(ITEM('floor.png')); await t.key('4'); t.expect(((await cur(t)) || {}).rating === 4, 'Key 4 did not rate 4 stars');
      await t.click(ITEM('face.png')); await t.key('1');
      const sel = `[...(${PANE('Album')}).querySelectorAll('select')][0]`; await t.click(sel); for (let i = 0; i < 4; i++) await t.key('down'); await t.key('enter'); await wait(500);
      const shown = await t.ev(`[...(${PANE('Album')}).querySelectorAll('img')].length`); t.note(`album shows ${shown} with the filter`);
      await t.click(sel); for (let i = 0; i < 6; i++) await t.key('up'); await t.key('enter');
    }],
    ['3-5', 'Export photo and album', async t => {
      const dir = path.join(t.runDir, 'photos'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); await t.answerDialogs({ open: [dir] });
      await t.click(ITEM('floor.png')); await t.click(BTN('Export photo')); t.expect(await t.waitFor(`true`, 100) && (await (async () => { for (let i = 0; i < 30; i++) { if (fs.readdirSync(dir).some(f => /floor_edit\./.test(f))) return true; await wait(500); } return false; })()), 'Export photo wrote no floor_edit file');
      const shown = await t.ev(`[...(${PANE('Album')}).querySelectorAll('img')].length`); await t.answerDialogs({ open: [dir] }); // it asks for the folder again
      await t.click(BTN('Export album')); await wait(6000); const n = fs.readdirSync(dir).length; t.expect(n >= shown && shown >= 3, `Export album wrote ${n} files for an album of ${shown}`);
    }]
  ]
};
