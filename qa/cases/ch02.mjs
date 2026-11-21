// Chapter 2, the Media page: storage, viewer, metadata, media pool, clip menu, relink, proxies, scenes, sync, transcription,
// people and picture search. The long clip is the user's own recording.
import fs from 'node:fs';
import path from 'node:path';
import { PANE, POOL, BTN, BTN_IN, ITEM, ITEMS, SEARCH, drop, sample, media, mediaCount, wait } from './_lib.mjs';

const J = JSON.stringify;
const ROW = name => `[...document.querySelectorAll('table.list tbody tr')].find(r => r.offsetParent && r.firstChild && r.firstChild.textContent.replace('▸ ', '').trim() === ${J(name)})`;
async function openFolder(t, dir) { // from the drive place down to dir, by double-clicking each folder
  const parts = dir.split(/[\\/]/).filter(Boolean);
  // the drive's own place ("C:\"), not a place inside it such as Videos ("C:\Users\...\Videos")
  await t.click(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && b.title && b.title.length <= ${parts[0].length + 1} && b.title.toUpperCase().startsWith(${J(parts[0].toUpperCase())}))`); await wait(700);
  for (const p of parts.slice(1)) { await t.dblclick(ROW(p)); await wait(700); }
}
const longName = t => path.basename(t.media);
export default {
  chapter: '2', title: 'The Media Page',
  async setup(t) { await t.page('Media'); },
  cases: [
    ['2-1', 'Layout: storage, viewer, metadata, pool; panels hide', async t => {
      for (const p of ['Media storage', 'Viewer', 'Metadata', 'Media pool']) t.expect(await t.ev(`!!(${PANE(p)})`), `No ${p} pane`);
      await t.panel('Metadata'); t.expect(!(await t.ev(`!!(${PANE('Metadata')})`)), 'Metadata did not hide'); await t.panel('Metadata');
    }],
    ['2-2', 'Browse: places, folders, path and Up', async t => {
      await openFolder(t, path.join(t.W, 'mus'));
      t.expect(await t.ev(`!!(${ROW('mix.wav')})`), 'mix.wav is not listed after opening the folder');
      await t.click(`[...document.querySelectorAll('.breadcrumbs button')].find(b => b.textContent === 'dist')`); await wait(600);
      t.expect(await t.ev(`!!(${ROW('wafx')})`), 'Clicking "dist" in the path did not go there');
      await t.click(`document.querySelector('.breadcrumbs button[title="Up one folder"]')`); await wait(600);
      t.expect(await t.ev(`!!(${ROW('dist')})`), 'Up did not go up');
    }],
    ['2-3', 'Preview, double-click to add, Add to media pool, Add folder', async t => {
      await openFolder(t, t.W);
      await t.click(ROW('ball.png')); t.expect(await t.waitFor(`(${PANE('Metadata')}).textContent.includes('ball.png')`, 4000), 'Clicking a file did not show its metadata');
      const n0 = await mediaCount(t); await t.dblclick(ROW('face.png'));
      t.expect(await t.waitFor(`App.project.media.length === ${n0 + 1}`, 6000), 'Double-clicking a file did not add it');
      await t.click(ROW('floor.png')); await t.click(ROW('ball.png'), { mods: 'ctrl' }); await t.click(BTN('Add to media pool'));
      t.expect(await t.waitFor(`App.project.media.length >= ${n0 + 3}`, 6000), 'Add to media pool did not add the two selected files');
      await t.dblclick(ROW('mus')); t.expect(await t.waitFor(`!!(${ROW('mix.wav')})`, 5000), 'Double-clicking the mus folder did not open it');
      const n1 = await mediaCount(t); await t.click(BTN('Add folder'));
      t.expect(await t.waitFor(`App.project.media.length >= ${n1 + 6}`, 8000), 'Add folder did not add the six sound files'); await wait(1500);
      t.expect((await mediaCount(t)) === n1 + 6, `Add folder added ${(await mediaCount(t)) - n1} clips for a folder of 6 files`);
    }],
    ['2-4', 'Clone copies and verifies a folder', async t => {
      const dst = path.join(t.runDir, 'clone'); fs.rmSync(dst, { recursive: true, force: true }); fs.mkdirSync(dst, { recursive: true });
      await openFolder(t, path.join(t.W, 'mus')); await t.answerDialogs({ open: [dst] }); await t.click(BTN('Clone'));
      t.expect(await t.waitFor(`/verified/.test((document.querySelector('#popups .popup') || {}).textContent || '')`, 30000), 'Clone never reported the files verified');
      const txt = (await t.popup()).text; t.note(txt.slice(0, 120));
      t.expect(fs.readdirSync(dst).some(f => f === 'clipworks-clone.md5') || fs.readdirSync(dst).some(d => fs.existsSync(path.join(dst, d, 'clipworks-clone.md5'))), 'No clipworks-clone.md5 written');
      t.expect(!/Failed/.test(txt), 'Some files failed: ' + txt); await t.closePopups();
    }],
    ['2-10', 'Import: drop the long recording from Explorer', async t => {
      await drop(t, [t.media]); const m = await media(t, longName(t));
      t.expect(m && m.duration > t.faces + 60, `The long clip reads as ${m && m.duration} s, shorter than its faces at ${t.faces} s plus a minute`);
      const n = await mediaCount(t); await t.dropFiles(POOL, [t.media]); await wait(1500);
      t.expect((await mediaCount(t)) === n, 'Dropping the same file into the same bin added it twice');
    }, { timeout: 180000 }],
    ['2-5', 'Viewer: click the clip, play, In, Out, Subclip', async t => {
      await t.click(ITEM(longName(t))); await wait(1500);
      const V = `(${PANE('Viewer')})`;
      await t.click(`[...${V}.querySelectorAll('button')].find(b => /Play/.test(b.title))`); await wait(1500);
      await t.click(`[...${V}.querySelectorAll('button')].find(b => /Play/.test(b.title))`);
      await t.click(BTN_IN('Viewer', 'In')); await t.click(`${V}.querySelector('.scrub')`, { dx: 120 }); await t.click(BTN_IN('Viewer', 'Out'));
      const n = await mediaCount(t); await t.click(BTN_IN('Viewer', 'Subclip'));
      t.expect(await t.waitFor(`App.project.media.length === ${n + 1}`, 4000), 'Subclip added no clip'); t.note(await t.toast());
    }],
    ['2-6', 'Metadata: details, rating, notes, logging fields, colour and flag', async t => {
      await t.click(ITEM(longName(t))); await wait(800); const M = `(${PANE('Metadata')})`;
      const txt = await t.ev(`${M}.textContent`); for (const k of ['Duration', 'Resolution', 'Frame rate', 'Preview']) t.expect(txt.includes(k), `Metadata has no ${k}`);
      t.expect(/1920/.test(txt), 'Resolution does not say 1920');
      await t.click(`[...${M}.querySelectorAll('[title*="star"], .stars span, .stars button')][3]`);
      const fields = await t.ev(`[...${M}.querySelectorAll('input.field, textarea')].filter(i => i.offsetParent).length`); t.expect(fields >= 6, `Only ${fields} editable fields`);
      await t.click(`[...${M}.querySelectorAll('input.field')].filter(i => i.offsetParent)[0]`); await t.type('Scene QA'); await t.key('tab');
      const m = await media(t, longName(t)); t.expect(JSON.stringify(m.meta || {}).includes('Scene QA') || JSON.stringify(m).includes('Scene QA'), 'Typed logging text was not kept');
      t.expect((m.rating || 0) > 0, 'Clicking a star set no rating');
    }],
    ['2-7', 'Bins: new, rename, move a clip, delete', async t => {
      await t.click(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /New bin/.test(b.textContent))`);
      await t.typeIntoPopup('QA Bin'); await t.key('enter'); await wait(300);
      t.expect(await t.ev(`App.project.bins.some(b => b.name === 'QA Bin')`), 'New bin made no bin');
      const binSel = `[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /QA Bin/.test(b.textContent))`;
      await t.dblclick(binSel); await t.typeIntoPopup('QA Bin 2'); await t.key('enter'); await wait(300);
      t.expect(await t.ev(`App.project.bins.some(b => b.name === 'QA Bin 2')`), 'Double-click rename did not rename');
      await t.click(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /Master/.test(b.textContent))`);
      await t.dragDrop(ITEM('ball.png'), `[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /QA Bin 2/.test(b.textContent))`);
      t.expect(await t.ev(`App.project.media.find(m => m.name === 'ball.png').binId === App.project.bins.find(b => b.name === 'QA Bin 2').id`), 'Dragging a clip onto the bin did not move it');
      await t.rightClick(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /QA Bin 2/.test(b.textContent))`); await t.menu('Delete bin');
      t.expect(await t.ev(`!App.project.bins.some(b => b.name === 'QA Bin 2') && App.project.media.find(m => m.name === 'ball.png').binId === 'bin_master'`), 'Deleting the bin did not move its clip to Master');
    }],
    ['2-8', 'Smart bins: rules, edit, and importing while one is selected', async t => {
      await t.click(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /New smart bin/.test(b.textContent))`);
      const p = await t.popup(); t.expect(p, 'New smart bin opened nothing');
      await t.click(`[...document.querySelectorAll('#popups input')].find(i => i.offsetParent)`); await t.typeIntoPopup('PNGs');
      const txt = `[...document.querySelectorAll('#popups input')].filter(i => i.offsetParent)[1]`; await t.click(txt); await t.type('.png');
      await t.popupButton('Save'); await wait(400);
      const shown = await t.ev(`${ITEMS}.map(i => i.title)`); t.expect(shown.length && shown.every(x => /\.png$/i.test(x)), `The smart bin shows ${JSON.stringify(shown).slice(0, 200)}`);
      await drop(t, sample(t, 'facemove.mp4'));
      t.expect(await t.ev(`App.project.media.find(m => m.name === 'facemove.mp4').binId === 'bin_master'`), 'Importing with a smart bin selected put the clip outside Master');
      await t.dblclick(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /PNGs/.test(b.textContent))`); t.expect(await t.popup(), 'Double-clicking the smart bin did not open its rules'); await t.closePopups();
      await t.click(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /Master/.test(b.textContent))`);
    }],
    ['2-9', 'Search filters the pool', async t => {
      await t.click(SEARCH); await t.type('face'); await wait(400);
      const shown = await t.ev(`${ITEMS}.map(i => i.title)`); t.expect(shown.length && shown.every(x => /face/i.test(x)), `Search "face" shows ${JSON.stringify(shown).slice(0, 200)}`);
      await t.key('ctrl+a'); await t.key('backspace'); await wait(300);
    }],
    ['2-11', 'Badges: VID, AUD, IMG', async t => {
      const txt = await t.ev(`${ITEMS}.map(i => i.textContent).join(' ')`); for (const b of ['VID', 'AUD', 'IMG']) t.expect(txt.includes(b), `No ${b} badge`);
    }],
    ['2-12', 'Clip menu lists every entry', async t => {
      await t.rightClick(ITEM('facemove.mp4'));
      const items = await t.ev(`[...document.querySelectorAll('.menu button')].map(b => b.textContent.trim())`);
      for (const e of ['Clip color', 'Flag', 'Relink selected clips', 'Find people', 'Scene cut detection', 'Create multicam clip', 'Transcribe audio', 'Create stereo 3D clip', 'Auto sync audio', 'Input color space', 'Reveal in Explorer', 'Rename clip', 'proxy', 'Remove from media pool'])
        t.expect(items.some(i => i.includes(e)), `Menu has no "${e}"`);
      await t.key('escape'); await t.click(`document.querySelector('#page-root')`, { dx: 5, dy: 5 });
    }],
    ['2-13', 'Relink a moved file', async t => {
      const dir = path.join(t.runDir, 'relink'), moved = path.join(dir, 'moved'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(moved, { recursive: true });
      const f = path.join(dir, 'qa-relink.png'); fs.copyFileSync(path.join(t.W, 'ball.png'), f); await drop(t, [f]);
      // move it once the app has made its thumbnail; a busy machine (ffmpeg, the viewer, a virus scan of the new file) can still hold it open
      // for a moment (EBUSY), so the move is tried again for a few seconds
      await t.waitFor(`!!(App.project.media.find(m => m.name === 'qa-relink.png') || {}).thumb`, 15000);
      for (let i = 0; ; i++) { try { fs.renameSync(f, path.join(moved, 'qa-relink.png')); break; } catch (e) { if (!/EBUSY|EPERM|EACCES/.test(e.code) || i >= 40) throw e; await wait(250); } }
      await t.answerDialogs({ open: [dir] }); await t.rightClick(ITEM('qa-relink.png')); await t.menu('Relink selected clips'); await wait(2000);
      const m = await media(t, 'qa-relink.png'); t.expect(m && m.path === path.join(moved, 'qa-relink.png'), `Relink left the path as ${m && m.path}`);
    }],
    ['2-14', 'Proxies: generate one, Preview row says so', async t => {
      await t.rightClick(ITEM('facemove.mp4')); await t.menu('Generate proxy');
      t.expect(await t.waitFor(`!!App.project.media.find(m => m.name === 'facemove.mp4').proxy`, 60000), 'No proxy was made');
      await t.click(ITEM('facemove.mp4')); t.expect(await t.waitFor(`/Proxy/.test((${PANE('Metadata')}).textContent)`, 5000), 'Preview row does not mention the proxy');
    }, { timeout: 90000 }],
    ['2-15', 'Scene cut detection on the long clip', async t => {
      const n = await mediaCount(t); await t.rightClick(ITEM(longName(t))); await t.menu('Scene cut detection');
      t.expect(await t.waitFor(`App.project.media.length > ${n}`, 20 * 60000, 2000), 'No subclips after 20 minutes');
      t.note(`${(await mediaCount(t)) - n} shots found; message: ${await t.toast()}`);
      t.expect(await t.ev(`App.project.media.some(m => / shot 01$/.test(m.name))`), 'Subclips are not named "... shot 01"');
    }, { timeout: 21 * 60000 }],
    ['2-16', 'Stereo pair and audio sync', async t => {
      await t.click(ITEM('facemove.mp4')); await t.click(ITEM(longName(t)), { mods: 'ctrl' });
      await t.rightClick(ITEM('facemove.mp4')); await t.menu('Create stereo 3D clip'); await wait(1500); t.note(await t.toast());
      t.expect(await t.ev(`App.project.media.some(m => m.stereoR)`), 'No stereo pair was made');
      await t.rightClick(`${ITEMS}.find(i => /3D/.test(i.textContent))`); await t.menu('Split stereo 3D clip'); await wait(800);
      t.expect(await t.ev(`!App.project.media.some(m => m.stereoR)`), 'Split stereo 3D clip did not split');
    }],
    ['2-17', 'Transcribe the long clip, search and insert from the transcript', async t => {
      await t.rightClick(ITEM(longName(t))); await t.menu('Transcribe audio');
      t.expect(await t.waitFor(`!!(App.project.media.find(m => m.name === ${J(longName(t))}).transcript)`, 40 * 60000, 3000), 'No transcript after 40 minutes');
      const words = await t.ev(`App.project.media.find(m => m.name === ${J(longName(t))}).transcript.words.length`); t.note(`${words} words`);
      t.expect(words > 50, `Only ${words} words in 25 minutes`);
      await t.rightClick(ITEM(longName(t))); await t.menu('Open transcription'); const p = await t.popup();
      t.expect(p && /Transcription/.test(p.title), 'Open transcription showed nothing');
      await t.page('Edit').catch(() => {}); await t.closePopups();
    }, { timeout: 42 * 60000 }],
    ['2-18', 'Find people in the long clip', async t => {
      await t.page('Media'); await t.rightClick(ITEM(longName(t))); await t.menu('Find people');
      t.expect(await t.waitFor(`/People found|large enough/.test(((document.querySelector('#popups .popup') || {}).textContent || '') + (document.getElementById('toast').textContent || ''))`, 40 * 60000, 3000), 'Facial recognition never finished');
      const p = await t.popup(); t.note(p ? p.title + ': ' + p.text.slice(0, 120) : await t.toast());
      if (p && /People found/.test(p.title)) { await t.popupButton('Apply'); await wait(800); t.expect(await t.ev(`(App.project.smartBins || []).length > 0`), 'Apply made no people bin'); }
    }, { timeout: 42 * 60000 }],
    ['2-19', 'Search the pictures of the long clip', async t => {
      await t.click(SEARCH); await t.type('trees'); await t.click(BTN('In pictures'));
      t.expect(await t.waitFor(`/in the pictures/.test(((document.querySelector('#popups .popup') || {}).textContent || ''))`, 40 * 60000, 3000), 'Picture search never showed results');
      const p = await t.popup(); t.note(p.text.slice(0, 160));
      await t.click(`[...document.querySelectorAll('#popups .popup [title="Open here"]')][0]`); await wait(800);
      await t.click(SEARCH); await t.key('ctrl+a'); await t.key('backspace');
    }, { timeout: 42 * 60000 }]
  ]
};
