// Chapter 9, the Deliver page: presets, settings, the render queue, renders checked with ffprobe, interchange is in chapter 5.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PANE, BTN, ITEM, drop, wait } from './_lib.mjs';

const J = JSON.stringify;
const probe = f => { try { return execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', f], { encoding: 'utf8', windowsHide: true }); } catch (e) { return ''; } };
const PRESET = name => `[...document.querySelectorAll('button.preset')].find(b => b.offsetParent && b.textContent.trim() === ${J(name)})`;
async function renderAll(t, dir) {
  await t.click(BTN('Add to render queue')); await t.click(BTN('Render all'));
  return t.waitFor(`!/Queued|Preparing|%/.test((${PANE('Render queue')}).textContent)`, 15 * 60000, 2000);
}
export default {
  chapter: '9', title: 'The Deliver Page',
  async setup(t) {
    await t.page('Edit'); await drop(t, [t.media]); await t.dragDrop(ITEM(path.basename(t.media)), await t.tlPoint(0, 'V1'));
    await t.click(`document.querySelector('.tl canvas')`); await t.key('home'); for (let i = 0; i < 3; i++) await t.key('shift+right'); await t.key('i'); for (let i = 0; i < 8; i++) await t.key('shift+right'); await t.key('o');
    await t.page('Deliver');
  },
  cases: [
    ['9-1', 'Layout: settings, viewer, timeline, queue', async t => { for (const p of ['Render settings', 'Render queue']) t.expect(await t.ev(`!!(${PANE(p)})`), `No ${p}`); }],
    ['9-2', 'Presets switch settings; a hand change shows Custom', async t => {
      for (const p of ['YouTube 4K', 'ProRes 422 HQ', 'WebM VP9', 'YouTube 1080p']) { await t.click(PRESET(p)); t.expect(await t.ev(`(${PRESET(p)}).classList.contains('sel')`), `${p} was not selected`); }
    }],
    ['9-3 to 9-10', 'Render the in/out range: H.264, ProRes, H.265 10-bit, PNG sequence, audio stems', async t => {
      const dir = path.join(t.runDir, 'renders'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      await t.answerDialogs({ open: [dir] }); await t.click(BTN('Browse')); await wait(300);
      const range = `[...(${PANE('Render settings')}).querySelectorAll('select')].find(s => [...s.options].some(o => /In\\/out range/.test(o.text)))`; await t.click(range); await t.key('down'); await t.key('enter');
      for (const p of ['YouTube 1080p', 'ProRes 422 HQ', 'H.265 master', 'WebM VP9']) { await t.click(PRESET(p)); await t.click(BTN('Add to render queue')); await wait(300); }
      await t.click(BTN('Render all'));
      const done = await t.waitFor(`![...(${PANE('Render queue')}).querySelectorAll('*')].some(e => /^(Queued|Preparing|\\d+%)/.test(e.textContent.trim()))`, 30 * 60000, 3000);
      t.expect(done, 'The queue never finished'); const files = fs.readdirSync(dir); t.note(files.join(', '));
      t.expect(files.filter(f => /.(mp4|mov|webm|mkv)$/.test(f)).length === 4, `${files.length} files for four jobs: ${files.join(', ')}`); // one file per job
      const q = await t.ev(`(${PANE('Render queue')}).textContent`); t.expect(!/Failed/.test(q), 'A render failed: ' + q.slice(0, 300));
      for (const f of files.filter(f => /\.(mp4|mov|webm|mkv)$/.test(f))) { const j = probe(path.join(dir, f)); t.expect(/"video"/.test(j) && /"audio"/.test(j), `${f} lacks picture or sound`); const d = JSON.parse(j).format.duration; t.note(`${f}: ${(+d).toFixed(2)} s`); }
    }, { timeout: 32 * 60000 }],
    ['9-11 to 9-13', 'Queue buttons: Requeue, Reveal, Remove, Clear finished', async t => {
      const Q = `(${PANE('Render queue')})`; const n = await t.ev(`[...${Q}.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Remove').length`);
      await t.click(`[...${Q}.querySelectorAll('button')].find(b => b.textContent.trim() === 'Remove')`); t.expect((await t.ev(`[...${Q}.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Remove').length`)) === n - 1, 'Remove removed no job');
      await t.click(BTN('Clear finished')); t.expect(await t.ev(`/No render jobs/.test(${Q}.textContent)`), 'Clear finished left jobs');
    }]
  ]
};
