// Shared pieces for the QA checks: element finders (as page expressions for the driver) and common setup done with real input.
import path from 'node:path';
import { wait } from '../driver.mjs';
export { wait };

const J = JSON.stringify;
export const PANE = title => `[...document.querySelectorAll('.pane')].find(p => p.offsetParent && (p.querySelector(':scope > .pane-head .title') || {}).textContent === ${J(title)})`;
export const IN = (title, css) => `(${PANE(title)} || document).querySelector(${J(css)})`;
export const ITEMS = `[...document.querySelectorAll('.pool .item')].filter(i => i.offsetParent)`;
export const ITEM = name => `${ITEMS}.find(i => (i.title || '').toLowerCase().endsWith(${J(name.toLowerCase())}) || (i.title || '').includes(${J(name)}))`;
export const BTN = text => `[...document.querySelectorAll('button')].find(b => b.offsetParent && (b.textContent.trim() === ${J(text)} || b.title === ${J(text)}))`;
export const BTN_IN = (title, text) => `[...((${PANE(title)}) || document).querySelectorAll('button')].find(b => b.offsetParent && (b.textContent.trim() === ${J(text)} || b.title === ${J(text)}))`;
// the media pool's clip grid (the Media page's storage browser is a .pool list too)
export const POOL = `[...document.querySelectorAll('.pool')].find(p => p.offsetParent && p.querySelector('.grid'))`;
export const SEARCH = `[...document.querySelectorAll('input')].find(i => i.offsetParent && i.placeholder === 'Search clips and metadata')`;
export const media = (t, name) => t.ev(`(App.project.media.find(m => m.name === ${J(name)}) || null)`);
export const mediaCount = t => t.ev(`App.project.media.length`);

// files dropped from Explorer onto the visible media pool, then wait until the app has read them
export async function drop(t, files) {
  const n0 = await mediaCount(t);
  await t.dropFiles(POOL, files);
  const ok = await t.waitFor(`App.project.media.length >= ${n0 + files.length}`, 30000);
  t.expect(ok, `Dropped ${files.length} files; the media pool holds ${await mediaCount(t)} (was ${n0})`);
  await t.waitFor(`App.project.media.every(m => m.duration !== undefined || m.kind === 'image')`, 20000);
}
export const sample = (t, ...names) => names.map(n => path.join(t.W, n));

// the long clip on the Edit page timeline from frame 0, dragged from the pool
export async function longOnTimeline(t) {
  await t.page('Edit');
  const name = path.basename(t.media);
  if (!(await media(t, name))) await drop(t, [t.media]);
  if (!(await t.ev(`App.tl().clips.some(c => App.media(c.mediaId) && App.media(c.mediaId).name === ${J(name)})`))) {
    await t.dragDrop(ITEM(name), await t.tlPoint(0, 'V1'));
    t.expect(await t.waitFor(`App.tl().clips.some(c => App.media(c.mediaId) && App.media(c.mediaId).name === ${J(name)})`, 5000), 'Dragging the long clip to the timeline placed nothing');
  }
}
export const clipsOf = (t, name) => t.ev(`App.tl().clips.filter(c => App.media(c.mediaId) && App.media(c.mediaId).name === ${J(name)}).map(c => ({ id: c.id, track: c.track, start: c.start, dur: c.dur, in: c.in }))`);
export const fps = t => t.ev(`App.fps()`);
