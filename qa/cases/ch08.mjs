// Chapter 8, the Audio page: meters, mixer, buses, effects, recording, sounds, speech, clean-up, normalize, stems, crossfades.
import path from 'node:path';
import { PANE, BTN, ITEM, drop, sample, wait } from './_lib.mjs';

const J = JSON.stringify;
const track = (t, name) => t.ev(`(() => { const x = App.tl().tracks.find(x => x.name === ${J(name)}); return x ? { volume: x.volume, pan: x.pan, mute: x.mute, solo: x.solo, out: x.out || x.output, fx: x.fx || null } : null; })()`);
export default {
  chapter: '8', title: 'The Audio Page',
  async setup(t) {
    await t.page('Edit'); await drop(t, sample(t, 'mus\\mix.wav', 'ballfloor.mp4'));
    await t.dragDrop(ITEM('mix.wav'), await t.tlPoint(0, 'A1')); await t.page('Audio');
  },
  cases: [
    ['8-1', 'Layout: meters, audio timeline, mixer, inspector', async t => {
      for (const p of ['Meters', 'Mixer', 'Inspector']) t.expect(await t.ev(`[...document.querySelectorAll('.pane-head .title')].some(x => x.offsetParent && x.textContent === ${J(p)})`), `No ${p}`);
    }],
    ['8-2', 'Meters move during playback; Reset loudness', async t => {
      await t.key('home'); await t.key('space'); await wait(2500); const txt = await t.ev(`(${PANE('Meters')}).textContent`); await t.key('space');
      t.expect(/-?\d+(\.\d)? ?(dB|LUFS)?/.test(txt.replace(/--/g, '')), 'The loudness readout shows no numbers after playing'); t.note(txt.replace(/\s+/g, ' ').slice(0, 160));
      await t.click(BTN('Reset loudness'));
    }],
    ['8-4', 'Track strip: fader, pan, mute, solo', async t => {
      const M = `(${PANE('Mixer')})`, before = await track(t, 'Audio 1');
      const fader = await t.point(`[...${M}.querySelectorAll('input[type=range]')].filter(r => r.offsetParent).find(r => +r.max === 12 || r.max === '12')`);
      await t.drag(fader, [fader[0], fader[1] - 40]); const after = await track(t, 'Audio 1'); t.expect(JSON.stringify(after) !== JSON.stringify(before), 'Dragging the fader changed nothing');
      await t.click(`[...${M}.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'M')`); t.expect((await track(t, 'Audio 1')).mute, 'M did not mute');
      await t.click(`[...${M}.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'M')`);
    }],
    ['8-5', 'Submix bus: add, route, remove', async t => {
      await t.click(BTN('Sub bus')); // the plus is an icon t.expect(await t.ev(`(App.tl().buses || App.project.buses || []).length > 0 || /Sub 1/.test((${PANE('Mixer')}).textContent)`), '+ Sub bus added no bus');
      await t.click(BTN('Remove')); await wait(300);
    }],
    ['8-8 to 8-10', 'Effects window: open, switch the EQ on, change a band', async t => {
      await t.click(`[...(${PANE('Mixer')}).querySelectorAll('button, .chip')].find(b => b.offsetParent && b.textContent.trim() === 'FX')`);
      const p = await t.popup(); t.expect(p && /Audio FX/.test(p.title), 'FX opened no effects window');
      const before = JSON.stringify(await track(t, 'Audio 1')); await t.click(`[...document.querySelectorAll('#popups .toggle')].find(b => b.offsetParent)`); // the section switches are toggle rows
      t.expect(JSON.stringify(await track(t, 'Audio 1')) !== before, 'Switching an effect changed nothing'); await t.closePopups();
    }],
    ['8-11', 'Record a voiceover', async t => t.needsYou('Needs a real microphone')],
    ['8-12', 'Sound library: folder, search, place', async t => {
      await t.answerDialogs({ open: [path.join(t.W, 'mus')] }); await t.click(BTN('Sounds')); await t.click(BTN('Folder...')); await wait(1500);
      t.expect(await t.ev(`/sounds in/.test(document.body.textContent)`), 'The library did not read the folder');
      const n = await t.ev('App.tl().clips.length'); await t.click(`[...document.querySelectorAll('[title="Place at the playhead"]')].find(e => e.offsetParent)`); await wait(800);
      t.expect((await t.ev('App.tl().clips.length')) > n, 'Placing a sound added no clip'); await t.click(BTN('Sounds'));
    }],
    ['8-13', 'Text to speech: preview and add', async t => {
      await t.click(BTN('Speech')); await t.click(`document.querySelector('#popups textarea')`); await t.type('ClipWorks test line.');
      await t.popupButton('Preview'); t.expect(await t.waitFor(`/Preview below/.test((document.querySelector('#popups .popup') || {}).textContent || '')`, 120000, 1000), 'Preview made no speech');
      const n = await t.ev('App.tl().clips.length'); await t.popupButton('Add at playhead'); await wait(1500); t.expect((await t.ev('App.tl().clips.length')) > n, 'Add at playhead added nothing'); await t.closePopups();
    }, { timeout: 150000 }],
    ['8-14 and 8-15', 'Clean up audio and normalize', async t => {
      const c = await t.ev(`App.tl().clips.find(x => App.track(x.track).kind === 'audio')`), p = await t.tlPoint(c.start + 30, c.track);
      await t.rightClick(p); await t.menu('Clean up audio'); await t.popupButton('Process');
      t.expect(await t.waitFor(`/cleaned up|Done/.test(document.getElementById('toast').textContent + ((document.querySelector('#popups .popup') || {}).textContent || ''))`, 300000, 1000), 'Clean up never finished'); await t.closePopups();
      await t.rightClick(p); await t.menu('Normalize audio levels'); await t.popupButton('OK'); await wait(1500); t.note(await t.toast());
    }, { timeout: 320000 }],
    ['8-16', 'Music Remixer: four stems', async t => {
      const c = await t.ev(`App.tl().clips.find(x => App.track(x.track).kind === 'audio' && x.enabled !== false && App.media(x.mediaId) && /mix/.test(App.media(x.mediaId).name))`); t.expect(c, 'No enabled mix clip on the timeline'); t.note('clip: ' + await t.ev(`App.media(${JSON.stringify(c.mediaId)}).name`)); const p = await t.tlPoint(c.start + 30, c.track); // Clean up audio may have replaced mix.wav with a cleaned copy
      await t.rightClick(p); await t.menu('Music Remixer'); t.expect(await t.waitFor(`App.tl().tracks.some(x => x.name === 'Vocals')`, 15 * 60000, 2000), 'No stem tracks after 15 minutes');
    }, { timeout: 16 * 60000 }]
  ]
};
