// Regression checks for the bugs found by the overnight run of 15 October (B1 to B11). Each check reproduces the bug's steps
// with real input and passes only when the app now does what the guide says.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PANE, POOL, BTN, ITEM, ITEMS, drop, sample, media, wait } from './_lib.mjs';

const J = JSON.stringify;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..', '..');
const badge = (t, name) => t.ev(`(() => { const i = ${ITEM(name)}; return i ? i.querySelector('.kind').textContent : null; })()`);
const tlClick = t => t.click(`document.querySelector('.tl canvas')`);
const PRESET = n => `[...document.querySelectorAll('button.preset')].find(b => b.offsetParent && b.textContent.trim() === ${J(n)})`;
const onTl = name => `(App.tl().clips.find(c => App.media(c.mediaId) && App.media(c.mediaId).name === ${J(name)} && App.track(c.track).kind === 'video') || null)`;
// a picture file, or a video's frame n, as 320x180 grey levels (the app's own ffmpeg); how bright it is, and how far apart two are.
// Frames are picked by number, not seeked: -ss at a video's last frame, or -ss 0 on a picture, gives no frame at all
const FFMPEG = path.join(ROOT, 'vendor', 'ffmpeg', 'bin', 'ffmpeg.exe'), FFPROBE = path.join(ROOT, 'vendor', 'ffmpeg', 'bin', 'ffprobe.exe');
const grey = (file, n = 0) => execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),scale=320:180,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'], { windowsHide: true });
const level = a => a.reduce((s, x) => s + x, 0) / a.length, apart = (a, b) => a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / a.length;
// a tool call as an AI app makes it, on the test copy's agent server (port and key from its agent.json); returns the call's result
// (agentRaw: the result and the reply's text, an error included)
let rpcId = 0;
async function agentRaw(t, name, args) {
  const ag = JSON.parse(fs.readFileSync(path.join(t.runDir, 'userdata', 'agent.json'), 'utf8'));
  const r = await fetch(`http://127.0.0.1:${ag.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${ag.token}` },
    body: J({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }) });
  const txt = await r.text(), line = txt.split('\n').find(l => l.startsWith('data:')), res = (JSON.parse(line ? line.slice(5) : txt) || {}).result;
  return { res, txt, text: res && res.content && res.content[0] ? res.content[0].text || '' : '' };
}
async function agentCall(t, name, args) {
  const { res, txt } = await agentRaw(t, name, args);
  t.expect(res && res.content && !res.isError, `${name} failed: ${txt.slice(0, 300)}`); return res;
}
// get_frame: a one-frame render of the timeline
async function agentFrame(t, f, dir) {
  const res = await agentCall(t, 'get_frame', { frame: f });
  t.expect(res.content[0].type === 'image', `get_frame at ${f} gave no picture: ${J(res).slice(0, 200)}`);
  const file = path.join(dir, `frame_${f}.jpg`); fs.writeFileSync(file, Buffer.from(res.content[0].data, 'base64')); return grey(file);
}
export default {
  chapter: 'R', title: 'Regression Checks (overnight bugs)',
  async setup(t) { await t.page('Edit'); await drop(t, sample(t, 'ballfloor.mp4', 'facemove.mp4', 'r_plain.wav', 'mus\\mix.wav', 'ball.png')); },
  cases: [
    ['B1 B2 B4', 'Stereo pair: 3D badge, undo unpairs and the badge follows', async t => {
      await t.page('Edit');
      await t.click(ITEM('ballfloor.mp4')); await t.click(ITEM('facemove.mp4'), { mods: 'ctrl' });
      await t.rightClick(ITEM('ballfloor.mp4')); await t.menu('Create stereo 3D clip'); await wait(500);
      t.expect(/3D/.test(await badge(t, 'ballfloor.mp4')), `After pairing the badge reads ${await badge(t, 'ballfloor.mp4')}`);
      await tlClick(t); await t.key('ctrl+z'); await wait(400);
      t.expect(!(await t.ev(`!!App.project.media.find(m => m.name === 'ballfloor.mp4').stereoR`)), 'Ctrl+Z left the clips paired');
      t.expect(!/3D/.test(await badge(t, 'ballfloor.mp4')), `After Ctrl+Z the badge reads ${await badge(t, 'ballfloor.mp4')}`);
      await t.key('ctrl+shift+z'); await wait(400); t.expect(/3D/.test(await badge(t, 'ballfloor.mp4')), 'Redo did not pair again');
      await t.rightClick(ITEM('ballfloor.mp4')); await t.menu('Split stereo 3D clip'); await wait(400);
      t.expect(!/3D/.test(await badge(t, 'ballfloor.mp4')), `After Split the badge reads ${await badge(t, 'ballfloor.mp4')}`);
    }],
    ['B2', 'Undo brings back a cleared transcript', async t => {
      await t.page('Edit');
      await t.rightClick(ITEM('r_plain.wav')); await t.menu('Transcribe audio');
      t.expect(await t.waitFor(`!!App.project.media.find(m => m.name === 'r_plain.wav').transcript`, 180000, 1000), 'Transcription never finished'); await t.closePopups();
      await t.rightClick(ITEM('r_plain.wav')); await t.menu('Clear transcription'); await wait(300);
      await tlClick(t); await t.key('ctrl+z'); await wait(400);
      t.expect(await t.ev(`!!App.project.media.find(m => m.name === 'r_plain.wav').transcript`), 'Ctrl+Z did not bring the transcript back');
    }, { timeout: 200000 }],
    ['B15', 'The Transcription window fits its contents', async t => {
      await t.page('Edit'); await t.rightClick(ITEM('r_plain.wav')); await t.menu('Open transcription'); await wait(600);
      const fit = await t.ev(`(() => { const p = [...document.querySelectorAll('#popups .popup')].pop(); if (!p) return null; const b = p.querySelector('.body'); return { title: p.querySelector('.pane-head .title').textContent, sw: b.scrollWidth, cw: b.clientWidth }; })()`);
      t.expect(fit && /Transcription/.test(fit.title), 'Open transcription showed nothing');
      t.expect(fit.sw <= fit.cw + 2, `Transcription contents ${fit.sw} px in a ${fit.cw} px window`); await t.closePopups();
    }],
    ['B3', 'Undo and redo of Remove from media pool', async t => {
      await t.page('Edit');
      await t.dragDrop(ITEM('facemove.mp4'), await t.tlPoint(0, 'V1')); await wait(300);
      const id = await t.ev(`App.project.media.find(m => m.name === 'facemove.mp4').id`);
      await t.rightClick(ITEM('facemove.mp4')); await t.menu('Remove from media pool'); const p = await t.popup(); if (p && /Remove/.test(p.title)) await t.popupButton('Remove'); await wait(300);
      t.expect(!(await t.ev(`!!App.media(${J(id)})`)), 'The clip was not removed');
      await tlClick(t); await t.key('ctrl+z'); await wait(400);
      t.expect(await t.ev(`!!App.media(${J(id)})`), 'Ctrl+Z did not bring the clip back to the pool');
      t.expect(await t.ev(`App.tl().clips.filter(c => c.mediaId).every(c => !!App.media(c.mediaId))`), 'A timeline clip points at a missing pool clip');
      t.expect(!!(await badge(t, 'facemove.mp4')), 'The pool does not show the restored clip');
      await t.key('ctrl+shift+z'); await wait(400);
      t.expect(!(await t.ev(`!!App.media(${J(id)})`)) && (await t.ev(`App.tl().clips.filter(c => c.mediaId).every(c => !!App.media(c.mediaId))`)), 'Redo did not remove it cleanly');
      await t.key('ctrl+z'); await wait(300);
    }],
    ['B5', 'A rating is its own undo step; undoing it does not touch older work', async t => {
      await t.page('Media'); await t.click(ITEM('mix.wav')); await wait(400); const M = `(${PANE('Metadata')})`;
      await t.click(`[...${M}.querySelectorAll('.stars button')][2]`); await wait(300);
      t.expect((await t.ev(`App.project.media.find(m => m.name === 'mix.wav').rating`)) === 3, 'Clicking the third star did not rate 3');
      const markers = await t.ev('App.tl().markers.length');
      await t.key('ctrl+z'); await wait(400);
      t.expect(!(await t.ev(`App.project.media.find(m => m.name === 'mix.wav').rating`)), 'Ctrl+Z did not undo the rating');
      t.expect((await t.ev('App.tl().markers.length')) === markers, 'Ctrl+Z also undid something older');
      t.expect(!(await t.ev(`(${ITEM('mix.wav')}).textContent.includes('★')`)), 'The pool still shows the stars');
      // a new bin after an undoable step: Ctrl+Z removes the bin (the last step) and keeps the marker
      await t.page('Edit'); await tlClick(t); await t.key('right'); await t.key('m'); const mk = await t.ev('App.tl().markers.length');
      await t.click(`[...document.querySelectorAll('.bins .bin')].find(b => b.offsetParent && /New bin/.test(b.textContent))`); await t.typeIntoPopup('Selects'); await t.key('enter'); await wait(300);
      await tlClick(t); await t.key('ctrl+z'); await wait(400);
      t.expect(!(await t.ev(`App.project.bins.some(b => b.name === 'Selects')`)) && (await t.ev('App.tl().markers.length')) === mk, `Ctrl+Z after New bin: bins ${await t.ev('JSON.stringify(App.project.bins.map(b => b.name))')}, markers ${await t.ev('App.tl().markers.length')} (was ${mk})`);
      t.expect(!(await t.ev(`[...document.querySelectorAll('.bins .bin')].some(b => b.offsetParent && /Selects/.test(b.textContent))`)), 'The bin list still shows Selects');
    }],
    ['B6', 'New Graphics nodes do not cover each other', async t => {
      await t.page('Graphics'); if (await t.ev(`/No title or graphics clip/.test(document.body.textContent)`)) await t.click(BTN('Create title at playhead'));
      for (const b of ['Rectangle', 'Ellipse', 'Background', 'Transform', 'Blur', 'Particles', 'Transform3D', 'Polygon']) { await t.click(BTN(b)); await wait(150); }
      const overlaps = await t.ev(`(() => { const r = [...document.querySelectorAll('.node-graph .fnode')].filter(n => n.offsetParent).map(n => [n.textContent.trim(), n.getBoundingClientRect()]); const out = [];
        for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i][1], b = r[j][1]; const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (w > 4 && h > 4) out.push(r[i][0] + ' / ' + r[j][0]); } return out; })()`);
      t.expect(!overlaps.length, `Nodes on top of each other: ${overlaps.join(', ')}`);
      await t.page('Edit');
    }],
    ['B7 B8', 'Audio FX fits its window; a sub bus has Remove and no pan, mute or solo', async t => {
      await t.page('Edit');
      await t.dragDrop(ITEM('mix.wav'), await t.tlPoint(0, 'A1')); await t.page('Audio'); await wait(500);
      await t.click(`[...(${PANE('Mixer')}).querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === 'FX')`); await wait(500);
      const fit = await t.ev(`(() => { const p = [...document.querySelectorAll('#popups .popup')].pop(), b = p.querySelector('.body'); return { sw: b.scrollWidth, cw: b.clientWidth, cut: [...p.querySelectorAll('input, button, .toggle')].filter(e => e.getBoundingClientRect().right > p.getBoundingClientRect().right + 1).length }; })()`);
      t.expect(fit.sw <= fit.cw + 2 && fit.cut === 0, `Audio FX contents ${fit.sw} px in a ${fit.cw} px window, ${fit.cut} controls cut off`); await t.closePopups();
      await t.click(BTN('Sub bus')); await wait(400);
      const strip = `[...document.querySelectorAll('.strip')].find(s => s.offsetParent && /^Sub 1/.test(s.textContent.trim()))`;
      const has = await t.ev(`(() => { const s = ${strip}; return s && { pan: !!s.querySelector('.pan'), m: !!s.querySelector('button.m'), s: !!s.querySelector('button.s'), out: !!s.querySelector('select'), remove: [...s.querySelectorAll('button')].some(b => b.textContent.trim() === 'Remove') }; })()`);
      t.expect(has && !has.pan && !has.m && !has.s && !has.out && has.remove, `Sub 1 strip: ${J(has)}`);
      await t.click(`[...(${strip}).querySelectorAll('button')].find(b => b.textContent.trim() === 'Remove')`); await wait(300);
      t.expect(!(await t.ev(`(App.tl().buses || []).length`)), 'Remove left the bus'); await t.page('Edit');
    }],
    ['B9', 'Rebinding Zoom in leaves Apply grade from previous clip on =', async t => {
      const row = l => `[...document.querySelectorAll('#popups .prop')].find(r => r.firstChild && r.firstChild.textContent.trim() === ${J(l)})`;
      await t.click(BTN('Keyboard customization')); await t.click(`(${row('Zoom in')}).querySelector('button')`); await t.key('shift+q'); await wait(200);
      const z = await t.ev(`(${row('Zoom in')}).querySelector('button').textContent`), g = await t.ev(`(${row('Apply grade from previous clip')}).querySelector('button').textContent`);
      t.expect(z === 'Shift+Q' && g === '=', `Zoom in reads ${z}, Apply grade from previous clip reads ${g}`);
      await t.popupButton('Reset all'); await t.popupButton('Done');
    }],
    ['B10', 'Two queued renders of the same format both survive', async t => {
      const dir = path.join(t.runDir, 'regress-renders'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      await t.page('Edit'); await t.dragDrop(ITEM('ballfloor.mp4'), await t.tlPoint(0, 'V1')); await t.page('Deliver');
      await t.answerDialogs({ open: [dir] }); await t.click(BTN('Browse')); await wait(300);
      for (const p of ['YouTube 1080p', 'H.265 master']) { await t.click(PRESET(p)); await t.click(BTN('Add to render queue')); await wait(300); }
      await t.click(BTN('Render all'));
      t.expect(await t.waitFor(`App.project.renderQueue.every(j => ['done', 'failed', 'cancelled'].includes(j.status))`, 300000, 1000), 'The renders never finished');
      const files = fs.readdirSync(dir).filter(f => f.endsWith('.mp4')); t.note(files.join(', '));
      t.expect(files.length === 2, `${files.length} .mp4 files for two jobs`);
      await t.page('Edit');
    }, { timeout: 320000 }],
    // found by the suite showcase of 16 October: a picture on the timeline rendered only its first frame, black after it
    ['B16', 'A still shows for its whole length in a render and in get_frame; a freeze frame holds its frame', async t => {
      const dir = path.join(t.runDir, 'regress-still'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      await t.page('Edit'); await drop(t, sample(t, 'floor.png'));
      await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      t.expect((await t.ev('App.tl().clips.length')) === 0, 'Ctrl+A, Delete left clips on the timeline');
      await t.dragDrop(ITEM('floor.png'), await t.tlPoint(0, 'V1'));
      const c = await t.ev(onTl('floor.png')); t.expect(c, 'Dragging floor.png to the timeline placed nothing');
      const at = [c.start + 1, c.start + Math.floor(c.dur / 2), c.start + c.dur - 1]; // after the first frame, the middle, the last
      const a = await agentFrame(t, c.start, dir); t.expect(level(a) > 60, `get_frame at the still's first frame is dark (level ${level(a).toFixed(1)})`);
      for (const f of at) { const b = await agentFrame(t, f, dir); t.expect(apart(a, b) < 3, `get_frame at ${f} (the still is ${c.start} to ${c.start + c.dur - 1}) is ${apart(a, b).toFixed(1)} levels from its first frame (level ${level(b).toFixed(1)})`); }
      await t.page('Deliver'); await t.answerDialogs({ open: [dir] }); await t.click(BTN('Browse')); await wait(300);
      await t.click(PRESET('YouTube 1080p')); await t.click(BTN('Add to render queue')); await wait(300); await t.click(BTN('Render all'));
      t.expect(await t.waitFor(`App.project.renderQueue.every(j => ['done', 'failed', 'cancelled'].includes(j.status))`, 300000, 1000), 'The render never finished');
      const out = fs.readdirSync(dir).find(f => f.endsWith('.mp4')); t.expect(out, 'The render made no .mp4');
      const r0 = grey(path.join(dir, out), c.start); t.expect(level(r0) > 60, `The render's first frame of the still is dark (level ${level(r0).toFixed(1)})`); // the render starts at timeline frame 0
      for (const f of at) { const b = grey(path.join(dir, out), f); t.expect(apart(r0, b) < 3, `Rendered frame ${f} is ${apart(r0, b).toFixed(1)} levels from the still's first frame (level ${level(b).toFixed(1)})`); }
      // a frozen video clip after it: its middle is its first frame (stills and freezes share the render's input choice)
      await t.page('Edit'); await t.dragDrop(ITEM('ballfloor.mp4'), await t.tlPoint(c.start + c.dur, 'V1'));
      const v = await t.ev(onTl('ballfloor.mp4')); t.expect(v, 'Dragging ballfloor.mp4 after the still placed nothing');
      await t.rightClick(await t.tlPoint(v.start + 10, v.track)); await t.menu('Freeze frame');
      t.expect(await t.ev(`!!App.clip(${J(v.id)}).freeze`), 'Freeze frame did not freeze the clip');
      const z0 = await agentFrame(t, v.start, dir), z1 = await agentFrame(t, v.start + Math.floor(v.dur / 2), dir);
      t.expect(level(z0) > 60 && apart(z0, z1) < 3, `A frozen clip's middle is ${apart(z0, z1).toFixed(1)} levels from its start (levels ${level(z0).toFixed(1)}, ${level(z1).toFixed(1)})`);
    }, { timeout: 320000 }],
    // found by the suite showcase of 16 October: back-to-back clips flashed black for a frame at most cuts. A clip was placed by its start in seconds
    // rounded to 6 places, which falls on either side of a frame: its first frame was left out (black under it), or the whole clip landed a frame
    // early (its first source frame skipped, black on its last). Its sound was placed in whole milliseconds and lost the tail of its last packet.
    ['B17', 'Clips back to back: every rendered frame is its own source frame at cuts on frames 0, 1 and 2 mod 3, and the sound has no gap', async t => {
      const dir = path.join(t.runDir, 'regress-cuts'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      // a 30 fps source whose frame j is flat grey, its level stepping 12 up then down between 60 and 180 (so no frame is much darker than both
      // neighbours, and each frame differs from the next), with a steady half-scale stereo sound (lossless, so any change is the render's)
      const src = path.join(dir, 'cuts.mkv'), code = j => 60 + 12 * Math.abs((j + 10) % 20 - 10);
      execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', "color=c=gray:s=320x180:r=30:d=234,format=gray,geq=lum='60+12*abs(mod(N+10\\,20)-10)',format=yuv420p", '-f', 'lavfi', '-i', 'aevalsrc=0.5|0.5:s=48000:d=234',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '4', '-c:a', 'flac', '-y', src], { windowsHide: true });
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      t.expect((await t.ev('App.tl().clips.length')) === 0, 'Ctrl+A, Delete left clips on the timeline');
      await drop(t, [src]); const id = await t.ev(`App.project.media.find(m => m.name === 'cuts.mkv').id`);
      // cuts at 104 and 335 (2 mod 3: the start rounded up), 379 (1 mod 3: rounded down), 6744 and 7962 (0 mod 3, inexact in binary), placed as an AI app places them
      const cuts = [0, 104, 335, 379, 6744, 7962, 7975], end = cuts.at(-1), clips = [500, 1300, 2100, 300, 3000, 6900].map((i, k) => ({ start: cuts[k], dur: cuts[k + 1] - cuts[k], in: i }));
      await agentCall(t, 'place_clips', { items: clips.map(c => ({ mediaId: id, from: c.in / 30, to: (c.in + c.dur) / 30, mode: 'overwrite', frame: c.start })) });
      const placed = await t.ev(`App.tl().clips.filter(c => App.track(c.track).kind === 'video').map(c => [c.start, c.dur, c.in]).sort((a, b) => a[0] - b[0])`), fps = await t.ev('App.fps()');
      t.expect(fps === 30 && J(placed) === J(clips.map(c => [c.start, c.dur, c.in])), `Placed ${J(placed)} at ${fps} fps`);
      const out = path.join(dir, 'cuts_render.mov');
      await agentCall(t, 'render', { path: out, settings: { res: '320x180', container: 'mov', vcodec: 'h264', acodec: 'pcm' } });
      // each frame's level (the mean of a 16x9 scale: a 1x1 scale does not average) against its neighbours and against the source frame it should show
      const y = execFileSync(FFMPEG, ['-v', 'error', '-i', out, '-vf', 'scale=16:9:flags=area,format=gray', '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 26 });
      const lv = Array.from({ length: y.length / 144 }, (_, f) => y.subarray(f * 144, f * 144 + 144).reduce((s, x) => s + x, 0) / 144), bad = [];
      if (lv.length !== end) bad.push(`the render has ${lv.length} frames, the timeline ${end}`);
      const dark = lv.flatMap((l, f) => l < Math.min(lv[f - 1] ?? 255, lv[f + 1] ?? 255) - 20 ? [`${f} (${l.toFixed(0)})`] : []);
      if (dark.length) bad.push(`${dark.length} frames darker than their neighbours: ${dark.slice(0, 12).join(', ')}`);
      const want = f => { const c = clips.find(c => f >= c.start && f < c.start + c.dur); return c ? code(c.in + f - c.start) : 0; };
      const off = lv.flatMap((l, f) => Math.abs(l - want(f)) > 5 ? [`${f} (${l.toFixed(0)}, its own ${want(f)})`] : []);
      if (off.length) bad.push(`${off.length} frames show another source frame than their own: ${off.slice(0, 12).join(', ')}`);
      // the sound: every sample of the left channel at the source's level, no gap (0) or overlap (1) at a cut
      const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', out, '-map', '0:a', '-af', 'pan=mono|c0=c0', '-f', 'f32le', '-'], { windowsHide: true, maxBuffer: 1 << 27 }), n = raw.length / 4, runs = [];
      for (let i = 0; i < n; i++) if (Math.abs(raw.readFloatLE(i * 4) - 0.5) > 0.01) { const r = runs.at(-1); if (r && r[1] === i - 1) r[1] = i; else runs.push([i, i]); }
      if (n !== end * 1600) bad.push(`the render has ${n} samples, the timeline ${end * 1600}`);
      if (runs.length) bad.push(`sound off its level: ${runs.slice(0, 8).map(([i, j]) => `${j - i + 1} samples at frame ${(i / 1600).toFixed(2)}`).join(', ')}`);
      t.expect(!bad.length, bad.join('; '));
      fs.rmSync(dir, { recursive: true, force: true }); // passed: the source and render (about 60 MB) go
    }, { timeout: 320000 }],
    // found by the cut-fix session of 16 October: a hold keyframe switched a frame late in renders on the frames whose time in seconds rounds up
    // (2 mod 3 at 30 fps) or is inexact (6744), as the cuts did; and the viewer showed every hold key but the last a frame late
    ['B18', 'Hold keyframes switch on their own frame in a render, in get_frame and in the viewer', async t => {
      const dir = path.join(t.runDir, 'regress-hold'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      // a flat grey picture (level 200) for 6800 frames, placed as an AI app places it, with hold keys on opacity (drawn by geq), x (overlay),
      // zoom (scale) and rotation (rotate) that switch on such frames; the keys are set as the inspector stores them (no agent tool sets keys)
      const src = path.join(dir, 'hold.png'); execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xC8C8C8:s=320x180', '-frames:v', '1', '-y', src], { windowsHide: true });
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      t.expect((await t.ev('App.tl().clips.length')) === 0, 'Ctrl+A, Delete left clips on the timeline');
      await drop(t, [src]); const id = await t.ev(`App.project.media.find(m => m.name === 'hold.png').id`);
      const cid = JSON.parse((await agentCall(t, 'place_clips', { items: [{ mediaId: id, mode: 'overwrite', frame: 0 }] })).content[0].text).clips[0];
      await agentCall(t, 'update_clips', { clips: [{ id: cid, dur: 6800 }] });
      const keys = { opacity: [[0, 100, 'hold'], [104, 0, 'hold'], [110, 100, 'hold'], [6744, 0]], x: [[0, 0, 'hold'], [335, 2000, 'hold'], [341, 0]],
        zoom: [[0, 1, 'hold'], [380, 0.01, 'hold'], [386, 1]], rotation: [[0, 0, 'hold'], [6602, 45, 'hold'], [6608, 0]] };
      await t.ev(`(() => { App.commit('qa keys', () => { App.clip(${J(cid)}).vkeys = ${J(keys)}; }); return 1; })()`);
      // per frame: [opacity, x, zoom, rotation], and what the picture is then (hidden, moved off or shrunk: dark; turned 45 degrees: its corners black)
      const exp = f => [(f >= 104 && f < 110) || f >= 6744 ? 0 : 100, f >= 335 && f < 341 ? 2000 : 0, f >= 380 && f < 386 ? 0.01 : 1, f >= 6602 && f < 6608 ? 45 : 0];
      const want = f => { const [o, x, z, r] = exp(f); return !o || x || z < 1 ? 'dark' : r ? 'turned' : 'lit'; }, kind = l => l > 170 ? 'lit' : l < 30 ? 'dark' : 'turned';
      const at = [104, 110, 335, 341, 380, 386, 6602, 6608, 6744].flatMap(f => [f - 1, f]), bad = []; // each switch and the frame before it
      const vals = await t.ev(`(() => { const c = App.clip(${J(cid)}); return ${J(at)}.map(f => { const v = App.clipVideoAt(c, f); return [f, v.opacity, v.x, v.zoom, v.rotation]; }); })()`);
      const vOff = vals.filter(([f, ...v]) => J(v) !== J(exp(f))); if (vOff.length) bad.push(`the viewer's [opacity, x, zoom, rotation] at ${vOff.map(([f, ...v]) => `${f}: ${J(v)}, its own ${J(exp(f))}`).join('; ')}`);
      const gOff = []; for (const f of at) { const l = level(await agentFrame(t, f, dir)); if (kind(l) !== want(f)) gOff.push(`${f} ${kind(l)} (${l.toFixed(0)})`); }
      if (gOff.length) bad.push(`get_frame shows another state at ${gOff.join(', ')}`);
      const out = path.join(dir, 'hold_render.mov'); await agentCall(t, 'render', { path: out, settings: { res: '320x180', container: 'mov', vcodec: 'h264', audio: false } });
      const y = execFileSync(FFMPEG, ['-v', 'error', '-i', out, '-vf', 'scale=16:9:flags=area,format=gray', '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 1 << 26 });
      const lv = Array.from({ length: y.length / 144 }, (_, f) => y.subarray(f * 144, f * 144 + 144).reduce((s, x) => s + x, 0) / 144);
      if (lv.length !== 6800) bad.push(`the render has ${lv.length} frames, the timeline 6800`);
      const rOff = lv.flatMap((l, f) => kind(l) !== want(f) ? [`${f} ${kind(l)} (${l.toFixed(0)}), its own ${want(f)}`] : []);
      if (rOff.length) bad.push(`${rOff.length} rendered frames show another state: ${rOff.slice(0, 12).join(', ')}`);
      t.expect(!bad.length, bad.join('; '));
      fs.rmSync(dir, { recursive: true, force: true });
    }, { timeout: 600000 }],
    // found in the suite showcase of 16 October: a long caption was burned in as one line that ran off both edges of the picture
    ['B19', 'A long caption wraps inside the frame in a render and in the viewer; a typed line break still makes two lines', async t => {
      const dir = path.join(t.runDir, 'regress-caps'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      const src = path.join(dir, 'caps.png'); execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xC8C8C8:s=640x360', '-frames:v', '1', '-y', src], { windowsHide: true });
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      t.expect((await t.ev('App.tl().clips.length')) === 0, 'Ctrl+A, Delete left clips on the timeline');
      await drop(t, [src]); const id = await t.ev(`App.project.media.find(m => m.name === 'caps.png').id`);
      const cid = JSON.parse((await agentCall(t, 'place_clips', { items: [{ mediaId: id, mode: 'overwrite', frame: 0 }] })).content[0].text).clips[0];
      await agentCall(t, 'update_clips', { clips: [{ id: cid, dur: 180 }] });
      const LONG = 'This caption is far too long to fit on one line across the picture, so ClipWorks has to break it into several lines that stay inside the frame, with a margin on both sides, instead of running off the left and right edges where nobody can read it.';
      await agentCall(t, 'add_subtitles', { captions: [{ start: 0, end: 60, text: LONG }, { start: 60, end: 120, text: 'Two lines\nby hand' }, { start: 120, end: 180, text: 'One line' }] });
      // what a caption covers: the pixels off the picture's level (its box darkens the picture, its words are white), as a box
      const area = (px, W, H, off) => { let x0 = W, x1 = -1, y0 = H, y1 = -1; for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) if (off(px, yy * W + xx)) { x0 = Math.min(x0, xx); x1 = Math.max(x1, xx); y0 = Math.min(y0, yy); y1 = Math.max(y1, yy); } return { x0, x1, y0, y1, h: y1 - y0 + 1 }; };
      const full = (file, n = 0) => execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'], { windowsHide: true });
      const off = (px, i) => Math.abs(px[i] - 200) > 24, bad = [];
      // the long one inside a 3% margin on each side and above the bottom edge, in three lines or more; the typed break two lines, not more
      const judge = (where, [lg, two, one]) => {
        if ([lg, two, one].some(b => b.x1 < 0)) return bad.push(`${where} shows no caption at frame ${[30, 90, 150].filter((f, i) => [lg, two, one][i].x1 < 0).join(', ')}`);
        if (!(lg.x0 >= 0.03 * 640 && lg.x1 <= 0.97 * 640 && lg.y0 > 0 && lg.y1 < 357)) bad.push(`${where}: the long caption spans x ${lg.x0} to ${lg.x1}, y ${lg.y0} to ${lg.y1} of 640 x 360`);
        if (!(lg.h >= 2.5 * one.h)) bad.push(`${where}: the long caption is ${lg.h} px high, one line ${one.h} px (not wrapped)`);
        if (!(two.h >= 1.5 * one.h && two.h < 2.5 * one.h)) bad.push(`${where}: the caption with a line break is ${two.h} px high, one line ${one.h} px`); };
      const out = path.join(dir, 'caps_render.mov'); await agentCall(t, 'render', { path: out, settings: { res: '640x360', container: 'mov', vcodec: 'h264', audio: false, subs: 'burn' } });
      judge('render', [30, 90, 150].map(f => area(full(out, f), 640, 360, off)));
      // the viewer draws captions on a canvas of its own: where it is not clear (get_frame burns none in: its render has subtitles off)
      const vw = await t.ev(`[30, 90, 150].map(f => { const cv = App.subtitleCanvas(f, 640, 360); if (!cv) return null; const d = cv.getContext('2d').getImageData(0, 0, 640, 360).data; let x0 = 640, x1 = -1, y0 = 360, y1 = -1;
        for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) if (d[(y * 640 + x) * 4 + 3] > 24) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { x0, x1, y0, y1, h: y1 - y0 + 1 }; })`);
      if (vw.some(b => !b)) bad.push(`the viewer draws no caption at ${J(vw)}`); else judge('viewer', vw);
      t.expect(!bad.length, bad.join('; '));
      fs.rmSync(dir, { recursive: true, force: true });
    }, { timeout: 200000 }],
    // found in the suite showcase of 16 October: a 25-minute clip's thumbnail strip took over 7 minutes (ffmpeg decoded the whole clip for 12
    // pictures), and two identical jobs ran at once, writing the same strip
    ['B20', 'Thumbnail strips: a long clip\'s strip seeks to its pictures, callers share one job, and the strip looks as before', async t => {
      const dir = path.join(t.runDir, 'regress-strip'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      await t.page('Edit'); const name = path.basename(t.media), t0 = Date.now(); if (!(await media(t, name))) await drop(t, [t.media]);
      // (decoding all 25 minutes took 112 s on an idle machine and over 7 minutes on a busy one; seeking takes a second or two)
      t.expect(await t.waitFor(`!!(App.project.media.find(m => m.name === ${J(name)}) || {}).filmstrip`, 30000, 500), 'The long clip has no thumbnail strip 30 s after the drop');
      t.note(`the long clip's strip took ${((Date.now() - t0) / 1000).toFixed(1)} s from the drop`);
      // a 40-second piece of it: the app's strip against the old way's (the whole piece decoded, fps=12/duration picking the pictures)
      const piece = path.join(dir, 'strip_piece.mp4'); execFileSync(FFMPEG, ['-v', 'error', '-ss', '300', '-t', '40', '-i', t.media, '-map', '0:v:0', '-c', 'copy', '-y', piece], { windowsHide: true });
      await drop(t, [piece]); t.expect(await t.waitFor(`!!(App.project.media.find(m => m.name === 'strip_piece.mp4') || {}).filmstrip`, 60000, 300), 'The 40-second piece has no thumbnail strip');
      const m = await t.ev(`(() => { const m = App.project.media.find(m => m.name === 'strip_piece.mp4'); return { path: m.path, duration: m.duration, fps: m.fps, strip: m.filmstrip }; })()`), old = path.join(dir, 'old.jpg');
      execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', m.path, '-vf', `fps=${12 / m.duration},scale=-2:54,tile=12x1`, '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '5', '-y', old], { windowsHide: true });
      // the old way's strip, and the same with the picture clock moved by up to 2 frames either way: on fast 60 fps footage the app's picture may be the
      // old way's neighbour (the stretch's middle falls between two frames), and a neighbour looks 10 to 20 levels different. Each tile must match the old way at some shift.
      const ref = k => { const f = path.join(dir, `old${k}.jpg`);
        execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', m.path, '-vf', `setpts=PTS+${k / (m.fps || 30)}/TB,fps=${12 / m.duration},scale=-2:54,tile=12x1`, '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '5', '-y', f], { windowsHide: true }); return f; };
      const px = f => execFileSync(FFMPEG, ['-v', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true, maxBuffer: 1 << 24 }), a = px(old), b = px(m.strip);
      t.expect(a.length === b.length, `The strip is ${b.length} px against the old way's ${a.length}`);
      const w = a.length / 54 / 12, tile = (buf, i) => Buffer.concat(Array.from({ length: 54 }, (_, y) => buf.subarray(y * w * 12 + i * w, y * w * 12 + i * w + w)));
      const refs = [a, ...[-2, -1, 1, 2].map(k => px(ref(k)))], worst = Array.from({ length: 12 }, (_, i) => Math.min(...refs.map(r => apart(tile(r, i), tile(b, i)))));
      t.expect(worst.every(d => d < 4), `Tiles of the strip against the old way (within 2 frames), in levels: ${worst.map(d => d.toFixed(1)).join(' ')}`);
      // asked for twice at once (as when one file is prepared twice): both get the strip from one ffmpeg job (counted in the main process)
      const spy = await t.main(`(() => { const CP = (typeof require === 'function' ? require : process.mainModule.require)('child_process').ChildProcess, orig = CP.prototype.spawn; globalThis.__qaSpawns = [];
        CP.prototype.spawn = function (o) { globalThis.__qaSpawns.push(((o && o.args) || []).join(' ')); return orig.call(this, o); }; globalThis.__qaUnspy = () => { CP.prototype.spawn = orig; }; return 'spying'; })()`);
      t.expect(spy === 'spying', `Could not count the main process's jobs: ${spy}`);
      let both, jobs; try { both = await t.ev(`Promise.all([host.filmstrip(${J(m.path)}, ${m.duration}, 6, 40), host.filmstrip(${J(m.path)}, ${m.duration}, 6, 40)])`); }
      finally { jobs = await t.main(`(() => { globalThis.__qaUnspy(); return globalThis.__qaSpawns.filter(a => /fs_/.test(a)).length; })()`); }
      t.expect(both && both[0] === both[1] && fs.existsSync(both[0]), `Two callers got ${J(both)}`);
      t.expect(jobs === 1, `${jobs} ffmpeg jobs for one strip asked for twice at once`);
      fs.rmSync(dir, { recursive: true, force: true });
    }, { timeout: 300000 }],
    // found by the cut-fix session of 16 October: an AI app naming a track that isn't there (A3 with only A1 and A2) did not get that track
    ['B21', 'An AI app names a track: a missing V<n> or A<n> is added (with any missing below it), anything else is an error naming the tracks', async t => {
      await t.page('Edit'); const was = await t.ev('App.tl().id'); await agentCall(t, 'new_timeline', { name: 'Tracks' });
      const ids = () => t.ev(`App.tl().tracks.map(x => x.id).join(' ')`), on = id => t.ev(`(App.tl().clips.find(c => c.id === ${J(id)}) || {}).track || null`), n = () => t.ev('App.tl().clips.length');
      if (!(await media(t, 'face.png'))) await drop(t, sample(t, 'face.png')); // a picture of its own: Y1 deletes ball.png, which asks first once it is on a timeline
      const of = name => t.ev(`App.project.media.find(m => m.name === ${J(name)}).id`), wav = await of('r_plain.wav'), png = await of('face.png'), clips = r => JSON.parse(r.content[0].text).clips;
      t.expect((await ids()) === 'V2 V1 A1 A2', `A new timeline's tracks are ${await ids()}`);
      let c = clips(await agentCall(t, 'place_clips', { items: [{ mediaId: wav, mode: 'overwrite', frame: 0, track: 'A3' }] })); // A3 with A1 and A2: added
      t.expect((await ids()) === 'V2 V1 A1 A2 A3' && (await on(c[0])) === 'A3', `place_clips on A3: tracks ${await ids()}, the sound on ${await on(c[0])}`);
      c = clips(await agentCall(t, 'place_clips', { items: [{ mediaId: png, mode: 'overwrite', frame: 0, track: 'v4' }] })); // V3 and V4 added on top, as Add track adds them
      t.expect((await ids()) === 'V4 V3 V2 V1 A1 A2 A3' && (await on(c[0])) === 'V4', `place_clips on v4: tracks ${await ids()}, the picture on ${await on(c[0])}`);
      // a picture on a sound track, a name that is no track, a sound on a picture track: an error naming the tracks, and nothing placed or added
      for (const [m, tr] of [[png, 'A5'], [wav, 'Music'], [wav, 'V1']]) {
        const n0 = await n(), r = await agentRaw(t, 'place_clips', { items: [{ mediaId: m, mode: 'overwrite', frame: 0, track: tr }] });
        t.expect(r.res && r.res.isError && /V4, V3, V2, V1, A1, A2, A3/.test(r.text) && (await ids()) === 'V4 V3 V2 V1 A1 A2 A3' && (await n()) === n0, `place_clips on ${tr}: ${r.text || r.txt.slice(0, 200)}; tracks ${await ids()}`);
      }
      c = clips(await agentCall(t, 'add_sound', { path: path.join(t.W, 'mus', 'bass.wav'), frame: 0, track: 'A5' }));
      t.expect((await ids()) === 'V4 V3 V2 V1 A1 A2 A3 A4 A5' && (await on(c[0])) === 'A5', `add_sound on A5: tracks ${await ids()}, the sound on ${await on(c[0])}`);
      const sp = JSON.parse((await agentCall(t, 'generate_speech', { text: 'Track seven.', at: 0, track: 'A7' })).content[0].text);
      t.expect(sp.track === 'A7' && (await ids()) === 'V4 V3 V2 V1 A1 A2 A3 A4 A5 A6 A7' && (await on(sp.clip)) === 'A7', `generate_speech on A7: ${J(sp)}, tracks ${await ids()}`);
      await agentCall(t, 'undo', {}); t.expect((await ids()) === 'V4 V3 V2 V1 A1 A2 A3 A4 A5', `One undo after the speech leaves tracks ${await ids()}`); // the speech and its tracks are one step
      await agentCall(t, 'open_timeline', { timelineId: was });
    }, { timeout: 200000 }],
    // found by QA 2-14 on 16 October: a message (toast) at the bottom centre lay over context menu items, took the click and closed the menu
    ['B22', 'A context menu item under a message takes the click', async t => {
      await t.page('Edit'); const was = await t.ev('App.tl().id'); await agentCall(t, 'new_timeline', { name: 'Menus' });
      const cv = await t.ev(`(() => { const r = [...document.querySelectorAll('.tl canvas')].filter(c => c.offsetParent).pop().getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()`), tracks = () => t.ev('App.tl().tracks.length');
      // the empty timeline's menu: where its last item (Add audio track) sits in it (opened at the right, once no message shows)
      await t.waitFor(`document.getElementById('toast').hidden`, 5000); await t.rightClick([cv[2] - 60, cv[3] - 20]);
      const off = await t.ev(`(() => { const m = document.querySelector('.menu'), b = m && [...m.querySelectorAll('button')].pop(); return b && [b.textContent.trim(), b.getBoundingClientRect().top - m.getBoundingClientRect().top, b.getBoundingClientRect().height]; })()`);
      t.expect(off && off[0] === 'Add audio track', `The empty timeline's menu ends with ${off && off[0]}`); await t.click([cv[0] + 60, cv[1] + 60]); // a click beside it closes it
      // a message: N twice (snapping off and on again) shows one at the bottom centre for 2.6 s; then the menu opened so that its last item
      // lies across the message's middle, and a click where both are
      await tlClick(t); await t.key('n'); await t.key('n');
      const tb = await t.ev(`(() => { const e = document.getElementById('toast'), r = e.getBoundingClientRect(); return e.hidden ? null : [r.left, r.top, r.right, r.bottom]; })()`); t.expect(tb, 'N showed no message');
      const at = [(tb[0] + tb[2]) / 2 - 40, (tb[1] + tb[3]) / 2 - off[1] - off[2] / 2]; t.expect(at[1] > cv[1] + 30 && at[1] < cv[3], `The spot ${at.map(Math.round)} for the menu is off the timeline ${cv.map(Math.round)}`);
      const n0 = await tracks(); await t.rightClick(at, { after: 100 });
      const pt = await t.ev(`(() => { const e = document.getElementById('toast'), b = [...document.querySelectorAll('.menu button')].pop(); if (!b || e.hidden) return null; const r = b.getBoundingClientRect(), q = e.getBoundingClientRect();
        const x0 = Math.max(r.left, q.left), x1 = Math.min(r.right, q.right), y0 = Math.max(r.top, q.top), y1 = Math.min(r.bottom, q.bottom); return x1 > x0 && y1 > y0 ? [(x0 + x1) / 2, (y0 + y1) / 2] : null; })()`);
      t.expect(pt, 'The menu\'s Add audio track does not lie under the message, or the message has gone');
      await t.click(pt); await wait(300);
      t.expect((await tracks()) === n0 + 1, `Add audio track, clicked where the message is: ${await tracks()} tracks (were ${n0}), the menu ${(await t.ev(`!!document.querySelector('.menu')`)) ? 'still open' : 'closed'}`);
      await agentCall(t, 'undo', {}); await agentCall(t, 'open_timeline', { timelineId: was });
    }],
    // a title's stepped settings (a colour, a text: no in-between) showed a key's value a frame late at every key but the last, in the
    // viewer, the inspector and renders (one function for all three), as hold keys did (B18)
    ['B23', 'A title\'s stepped keys (colour) change on their own frame in the viewer and in renders', async t => {
      await t.page('Edit'); const was = await t.ev('App.tl().id'); await agentCall(t, 'new_timeline', { name: 'Title keys' });
      await t.rightClick(await t.tlPoint(5, 'V1')); await t.menu('Add title here');
      const c = await t.ev(`(App.tl().clips.find(c => c.type === 'graphics') || null)`); t.expect(c, 'Add title here made no title');
      // red, green from clip frame 30, blue from 60, set as the inspector stores them
      await t.ev(`(() => { App.commit('qa keys', () => { Graphics.comp(${J(c.compId)}).nodes.find(n => n.type === 'Text').params.color = { k: [[0, '#ff0000'], [30, '#00ff00'], [60, '#0000ff']] }; }); Graphics.bump(${J(c.compId)}); return 1; })()`);
      const want = f => f < 30 ? 'red' : f < 60 ? 'green' : 'blue', at = [29, 30, 59, 60], bad = [];
      const vals = await t.ev(`${J(at)}.map(f => Graphics.val(Graphics.comp(${J(c.compId)}).nodes.find(n => n.type === 'Text').params.color, f))`), name = { '#ff0000': 'red', '#00ff00': 'green', '#0000ff': 'blue' };
      at.forEach((f, i) => { if (name[vals[i]] !== want(f)) bad.push(`the viewer's colour at clip frame ${f}: ${vals[i]}, its own ${want(f)}`); });
      // a rendered frame (get_frame): the colour of the title's bright pixels
      const dir = path.join(t.runDir, 'regress-titlekeys'); fs.mkdirSync(dir, { recursive: true });
      for (const f of at) { const r = await agentCall(t, 'get_frame', { frame: c.start + f }), p = path.join(dir, `t_${f}.jpg`); fs.writeFileSync(p, Buffer.from(r.content[0].data, 'base64'));
        const px = execFileSync(FFMPEG, ['-v', 'error', '-i', p, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, maxBuffer: 1 << 24 }), s = [0, 0, 0];
        for (let i = 0; i < px.length; i += 3) if (Math.max(px[i], px[i + 1], px[i + 2]) > 120) for (let k = 0; k < 3; k++) s[k] += px[i + k];
        const got = ['red', 'green', 'blue'][s.indexOf(Math.max(...s))]; if (got !== want(f) || !Math.max(...s)) bad.push(`rendered clip frame ${f}: ${Math.max(...s) ? got : 'no title'}, its own ${want(f)}`); }
      t.expect(!bad.length, bad.join('; '));
      fs.rmSync(dir, { recursive: true, force: true }); await agentCall(t, 'open_timeline', { timelineId: was });
    }],
    // found on 16 October: add_sound with a file already in the media pool failed ("Could not read"), since importing it again adds nothing
    ['B24', 'add_sound with a sound already in the media pool places that pool item again', async t => {
      await t.page('Edit'); const p = path.join(t.W, 'mus', 'drums.wav'), pool = () => t.ev('App.project.media.length');
      await agentCall(t, 'add_sound', { path: p, frame: 0 }); const n = await pool(), id = await t.ev(`App.project.media.find(m => m.path === ${J(p)}).id`);
      for (const [q, f] of [[p, 300], [p.replace(/\\/g, '/'), 600]]) { // the same path again, and written with forward slashes
        const r = await agentRaw(t, 'add_sound', { path: q, frame: f }), o = r.res && !r.res.isError ? JSON.parse(r.text) : {};
        t.expect(o.mediaId === id && o.clips && o.clips.length && (await pool()) === n, `add_sound with ${q} in the pool: ${r.text || r.txt.slice(0, 200)}; the pool holds ${await pool()} (was ${n})`);
      }
    }],
    // found on 17 October: the Audio page's sound library placed nothing, and said nothing, for a sound already in the media pool
    ['B25', 'The sound library places a sound that is already in the media pool, each time + is pressed', async t => {
      const was = await t.ev('App.tl().id'); await agentCall(t, 'new_timeline', { name: 'Sounds' }); await t.page('Audio');
      const id = await t.ev(`App.project.media.find(m => m.name === 'mix.wav').id`), pool = () => t.ev('App.project.media.length'), placed = () => t.ev(`App.tl().clips.filter(c => c.mediaId === ${J(id)}).length`);
      if (await t.ev('!!App._lib')) await t.click(BTN('Sounds')); // a library left open from before closes; the next press opens it
      await t.answerDialogs({ open: [path.join(t.W, 'mus')] }); await t.click(BTN('Sounds')); await t.click(BTN('Folder...'));
      t.expect(await t.waitFor(`/sounds in/.test(document.body.textContent)`, 8000), 'The library did not read the folder');
      await t.click(`[...document.querySelectorAll('input')].find(i => i.offsetParent && i.placeholder === 'Search sounds (words in any order)')`); await t.type('mix'); await wait(300);
      const plus = `[...document.querySelectorAll('[title="Place at the playhead"]')].find(b => b.offsetParent && /[\\\\/]mix\\.wav$/i.test((b.parentElement.querySelector('span[title]') || {}).title || ''))`, n = await pool();
      for (const k of [1, 2]) { await t.click(plus); await t.waitFor(`App.tl().clips.filter(c => c.mediaId === ${J(id)}).length >= ${k}`, 3000);
        t.expect((await placed()) === k && (await pool()) === n, `After + number ${k} on mix.wav (in the pool): ${await placed()} clips of it, the pool holds ${await pool()} (was ${n})`); }
      await t.click(BTN('Sounds')); await t.page('Edit'); await agentCall(t, 'open_timeline', { timelineId: was });
    }],
    // found on 19 October: the render tool took preset and settings but two calls with different ones gave the same file
    ['B36', 'The render tool: a preset and settings change the file, and a name it does not know is refused', async t => {
      const dir = path.join(t.runDir, 'regress-render-args'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      const id = await t.ev(`App.project.media.find(m => m.name === 'ballfloor.mp4').id`);
      await agentCall(t, 'place_clips', { items: [{ mediaId: id, from: 0, to: 2, mode: 'overwrite', frame: 0 }] });
      const probe = f => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-show_entries', 'format=size', '-of', 'json', f], { windowsHide: true, encoding: 'utf8' }));
      const calls = [['a.mp4', { preset: 'yt1080', settings: { res: '640x360', quality: 'low' } }], ['b.mp4', { preset: 'yt1080', settings: { vcodec: 'h265', res: '320x180', quality: 'best' } }],
        ['c.mkv', { preset: 'yt1080', settings: JSON.stringify({ container: 'mkv', vcodec: 'av1', res: '480x270' }) }]], got = [];
      for (const [name, a] of calls) { const out = path.join(dir, name); await agentCall(t, 'render', { path: out, ...a }); const p = probe(out); got.push([p.streams[0].codec_name, p.streams[0].width, p.streams[0].height, Number(p.format.size)]); }
      t.note(`rendered: ${J(got)}`);
      t.expect(J(got.map(g => g.slice(0, 3))) === J([['h264', 640, 360], ['hevc', 320, 180], ['av1', 480, 270]]), `The renders came out as ${J(got)}, not h264 640x360, hevc 320x180 and av1 480x270`);
      t.expect(new Set(got.map(g => g[3])).size === 3, `Three different settings gave sizes ${got.map(g => g[3]).join(', ')}`);
      for (const [what, a, re] of [['a bitrate', { settings: { bitrate: '2M' } }, /bitrate/], ['a preset it has no name for', { preset: 'yt1080p' }, /yt1080p/], ['a container the file name does not end in', { settings: { container: 'mkv' } }, /\.mkv/]]) {
        const out = path.join(dir, 'refused.mp4'), r = await agentRaw(t, 'render', { path: out, ...a });
        t.expect(r.res && r.res.isError && re.test(r.text) && !fs.existsSync(out), `render with ${what} should be refused by name; it answered: ${r.text || r.txt.slice(0, 200)}${fs.existsSync(out) ? ' (and wrote a file)' : ''}`);
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }, { timeout: 240000 }],
    // found in the sweep of 20 October (same kind as B36): edit tools took settings they have no field for, said "done" and changed nothing
    ['B37', 'Edit tools refuse a setting, key, track or mode they have no field for, by name, and change nothing', async t => {
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      const mid = await t.ev(`App.project.media.find(m => m.name === 'ballfloor.mp4').id`);
      const placed = JSON.parse((await agentCall(t, 'place_clips', { items: [{ mediaId: mid, from: 0, to: 2, mode: 'overwrite', frame: 0 }] })).content[0].text);
      const cid = await t.ev(`App.tl().clips.find(c => App.track(c.track).kind === 'video').id`); t.expect(placed.clips.length && cid, 'place_clips placed nothing');
      const snap = () => t.ev(`JSON.stringify([App.tl().clips.map(c => [c.id, c.track, c.start, c.dur, c.in, c.enabled, c.name, c.audio, c.video, c.grade]), App.tl().markers.length, App.tl().tracks.map(x => [x.id, x.volume, x.pan, x.mute, x.fx]), App.tl().master])`);
      const before = await snap(), bad = [];
      const tries = [
        ['grade_clips', { ids: [cid], set: { saturation: 80 } }, /saturation/, 'grade_clips set.saturation (the field is sat)'],
        ['grade_clips', { ids: [cid], set: { sat: 'high' } }, /sat/, 'grade_clips set.sat with a word'],
        ['grade_clips', { ids: [cid], set: { gain: [1, 1] } }, /gain/, 'grade_clips set.gain with 2 numbers'],
        ['update_clips', { clips: [{ id: cid, track: 'V9' }] }, /V9/, 'update_clips track that does not exist'],
        ['update_clips', { clips: [{ id: cid, volume: 6 }] }, /volume/, 'update_clips volume (the field is gainDb)'],
        ['update_clips', { clips: [{ id: cid, video: { brightness: 2 } }] }, /brightness/, 'update_clips video.brightness'],
        ['update_clips', { clips: [{ id: cid, text: 'hello' }] }, /text/, 'update_clips text on a clip that is not a subtitle'],
        ['set_tracks', { tracks: [{ id: 'A1', volume: -6 }] }, /volume/, 'set_tracks volume (the field is volumeDb)'],
        ['set_tracks', { tracks: [{ id: 'A1', fx: { compressor: { on: true } } }] }, /compressor/, 'set_tracks fx.compressor (the group is comp)'],
        ['set_tracks', { tracks: [{ id: 'A1', fx: { comp: { on: true, ratoi: 4 } } }] }, /ratoi/, 'set_tracks fx.comp.ratoi (a typo)'],
        ['add_markers', { markers: [{ frame: 10, label: 'x' }] }, /label/, 'add_markers label (the field is name)'],
        ['place_clips', { items: [{ mediaId: mid, at: 100 }] }, /\bat\b/, 'place_clips at (the field is frame)'],
        ['place_clips', { items: [{ mediaId: mid, mode: 'replace' }] }, /replace/, 'place_clips mode replace (append, insert, overwrite)'],
        ['add_subtitles', { captions: [{ start: 0, end: 30, text: 'a', speaker: 'x' }] }, /speaker/, 'add_subtitles speaker']];
      for (const [tool, args, re, what] of tries) {
        const r = await agentRaw(t, tool, args);
        if (!(r.res && r.res.isError && re.test(r.text))) bad.push(`${what}: ${r.res && r.res.isError ? 'refused without naming it: ' : 'accepted: '}${(r.text || r.txt).slice(0, 120)}`);
      }
      const after = await snap(); if (after !== before) bad.push('a refused call changed the project');
      t.expect(!bad.length, bad.join('; '));
    }, { timeout: 240000 }],
    // follow-up sweep of 20 October (same kind as B37): multicam_cuts, get_frame and set_tracks took what they could not use and answered done
    ['B38', 'multicam_cuts refuses an unknown which, an angle that does not exist and a frame with no multicam clip, by name, and changes nothing', async t => {
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      const ids = await t.ev(`['ballfloor.mp4', 'facemove.mp4'].map(n => App.project.media.find(m => m.name === n).id)`);
      const mcId = await t.ev(`(async () => { const mc = await App.createMulticam(${J(ids)}, 'in'); const made = App.placeMulticam(mc, { mode: 'overwrite', frame: 0 }); return made.length ? mc.id : null; })()`);
      t.expect(mcId, 'Could not build and place a two-angle multicam clip');
      const snap = () => t.ev(`JSON.stringify(App.tl().clips.map(c => [c.id, c.track, c.start, c.dur, c.in, c.mediaId, c.mc]))`);
      const before = await snap(), bad = [];
      const tries = [
        [[{ frame: 10, angle: 2, which: 'picture' }], /picture/, 'which "picture" (video, audio or both)'],
        [[{ frame: 10, angle: 3 }], /angle 3/i, 'angle 3 on a two-angle multicam clip'],
        [[{ frame: 10, angle: 0 }], /angle/i, 'angle 0 (angles count from 1)'],
        [[{ frame: 10, angle: 'second' }], /angle/i, 'angle "second"'],
        [[{ frame: 100000, angle: 2 }], /100000/, 'a frame far past the multicam clip'],
        [[{ frame: 10, angle: 2, time: 1.5 }], /time/, 'a field the cut does not have (time)'],
        [[], /cuts/i, 'an empty list'],
        [[{ frame: 10, angle: 2 }, { frame: 20, angle: 9 }], /angle 9/i, 'a good cut followed by angle 9']];
      for (const [cuts, re, what] of tries) {
        const r = await agentRaw(t, 'multicam_cuts', { cuts });
        if (!(r.res && r.res.isError && re.test(r.text))) bad.push(`${what}: ${r.res && r.res.isError ? 'refused without naming it: ' : 'accepted: '}${(r.text || r.txt).slice(0, 100)}`);
      }
      if ((await snap()) !== before) bad.push('a refused call changed the timeline');
      t.expect(!bad.length, bad.join('; '));
      // the same tool still cuts when the arguments are right
      await agentCall(t, 'multicam_cuts', { cuts: [{ frame: 10, angle: 2, which: 'video' }] });
      t.expect(await t.ev(`App.tl().clips.some(c => c.mc && c.mc.angle === 1 && c.start === 10)`), 'A valid cut to angle 2 at frame 10 made no angle-2 clip');
      await t.ev(`(() => { App.commit('qa', () => { App.tl().clips = []; }); App.project.media = App.project.media.filter(m => m.id !== ${J(mcId)}); App.emit('media'); return 1; })()`);
    }, { timeout: 240000 }],
    ['B39', 'get_frame refuses frame with mediaId, seconds without it, and a name it does not have, and still answers a good call', async t => {
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      const mid = await t.ev(`App.project.media.find(m => m.name === 'ballfloor.mp4').id`);
      await agentCall(t, 'place_clips', { items: [{ mediaId: mid, from: 0, to: 2, mode: 'overwrite', frame: 0 }] });
      const bad = [];
      for (const [args, re, what] of [
        [{ mediaId: mid, frame: 5 }, /frame/, 'frame together with mediaId (a media clip takes seconds)'],
        [{ mediaId: mid, frame: 5, seconds: 1 }, /frame/, 'frame and seconds together with mediaId'],
        [{ seconds: 1 }, /seconds/, 'seconds without mediaId (the timeline takes frame)'],
        [{ frame: 5, seconds: 1 }, /seconds/, 'frame and seconds, no mediaId'],
        [{ mediaId: mid, secs: 1 }, /secs/, 'a name get_frame does not have (secs)']]) {
        const r = await agentRaw(t, 'get_frame', args);
        if (!(r.res && r.res.isError && re.test(r.text))) bad.push(`${what}: ${r.res && r.res.isError ? 'refused without naming it: ' : 'answered: '}${(r.text || r.txt).slice(0, 100)}`);
        else if (/frame/.test(what) && /mediaId/.test(J(args)) && !/seconds/.test(r.text)) bad.push(`${what}: the refusal does not name seconds as the argument to use`);
      }
      t.expect(!bad.length, bad.join('; '));
      for (const args of [{ mediaId: mid, seconds: 0.5 }, { frame: 5 }]) {
        const r = await agentRaw(t, 'get_frame', args);
        t.expect(r.res && !r.res.isError && r.res.content[0].type === 'image', `get_frame ${J(args)} gave no picture: ${(r.text || r.txt).slice(0, 150)}`);
      }
    }, { timeout: 240000 }],
    ['B40', 'set_tracks eq.bands takes exactly the 7 bands (fields left out keep their values) and refuses any other list', async t => {
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      const mid = await t.ev(`App.project.media.find(m => m.name === 'ballfloor.mp4').id`);
      await agentCall(t, 'place_clips', { items: [{ mediaId: mid, from: 0, to: 2, mode: 'overwrite', frame: 0 }] });
      const fx = () => t.ev(`JSON.stringify(AFX.of(App.track('A1')).eq)`), before = await fx(), bad = [];
      const slot = (i, o) => Array.from({ length: 7 }, (_, k) => k === i ? o : {});
      for (const [bands, re, what] of [
        [[{ g: 3 }, { g: 2 }], /7 bands/, 'a list of 2 bands (it would land on the high pass and low shelf)'],
        [[{ on: true, f: 1000, g: 4 }], /7 bands/, 'a list of 1 band with no type'],
        [[...slot(0, {}), {}], /7 bands/, 'a list of 8 bands'],
        [slot(2, { type: 'highpass' }), /type/, 'highpass in the third slot, which is a peaking band'],
        [slot(3, { g: 'loud' }), /\bg\b/, 'g that is not a number'],
        [slot(3, { gain: 4 }), /gain/, 'a band field that does not exist (gain)']]) {
        const r = await agentRaw(t, 'set_tracks', { tracks: [{ id: 'A1', fx: { eq: { on: true, bands } } }] });
        if (!(r.res && r.res.isError && re.test(r.text))) bad.push(`${what}: ${r.res && r.res.isError ? 'refused without naming it: ' : 'accepted: '}${(r.text || r.txt).slice(0, 100)}`);
      }
      const after = await fx();
      if (after !== before) {
        const crash = await t.ev(`(async () => { try { await AFX.graph([], 'in', App.track('A1').fx, () => 'x', 'T', 'g'); return null; } catch (e) { return e.message; } })()`);
        bad.push(`a refused call changed the track's EQ${crash ? ` and the render's EQ filter then fails: ${crash}` : ''}`);
        await t.ev(`(() => { App.track('A1').fx = undefined; return 1; })()`);
      }
      t.expect(!bad.length, bad.join('; '));
      // 7 bands, only the third one named: that band changes, the other six and all types stay
      await agentCall(t, 'set_tracks', { tracks: [{ id: 'A1', fx: { eq: { on: true, bands: slot(3, { g: 4, on: true }) } } }] });
      const eq = JSON.parse(await fx()), def = JSON.parse(before);
      t.expect(eq.bands.length === 7 && eq.on && eq.bands[3].g === 4 && eq.bands[3].on && eq.bands.every((b, i) => b.type === def.bands[i].type && (i === 3 || (b.g === def.bands[i].g && b.f === def.bands[i].f))), `A 7-band list naming one band left ${JSON.stringify(eq.bands)}`);
      await t.ev(`(() => { App.track('A1').fx = undefined; return 1; })()`);
    }, { timeout: 240000 }],
    ['B41', 'An audio-only render is named for what ffmpeg wrote: .opus for Opus (a .wav name is refused), .m4a, .mp3, .wav; each file plays back as its codec', async t => {
      const dir = path.join(t.runDir, 'regress-audio-names'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
      await t.page('Edit'); await tlClick(t); await t.key('ctrl+a'); await t.key('delete'); await wait(300);
      const wid = await t.ev(`App.project.media.find(m => m.name === 'r_plain.wav').id`);
      await agentCall(t, 'place_clips', { items: [{ mediaId: wid, from: 0, to: 2, mode: 'overwrite', frame: 0 }] });
      const probe = f => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-show_entries', 'format=duration', '-of', 'json', f], { windowsHide: true, encoding: 'utf8' }));
      const bad = [];
      for (const [acodec, ext, codec] of [['opus', 'opus', 'opus'], ['aac', 'm4a', 'aac'], ['mp3', 'mp3', 'mp3'], ['pcm', 'wav', 'pcm_s24le']]) {
        const out = path.join(dir, `a.${ext}`), r = await agentRaw(t, 'render', { path: out, settings: { video: false, acodec } });
        if (r.res && r.res.isError) { bad.push(`${acodec} into .${ext}: ${r.text.slice(0, 160)}`); continue; }
        try { const p = probe(out); if (p.streams[0].codec_name !== codec || !(Number(p.format.duration) > 1)) bad.push(`${acodec} into .${ext} came out as ${p.streams[0].codec_name}, ${p.format.duration} s`); } catch (e) { bad.push(`${acodec} into .${ext} is not a readable file: ${String(e.message).split('\n')[0].slice(0, 120)}`); }
      }
      const wav = path.join(dir, 'opus.wav'), r = await agentRaw(t, 'render', { path: wav, settings: { video: false, acodec: 'opus' } });
      if (!(r.res && r.res.isError && /\.opus/.test(r.text)) || fs.existsSync(wav)) bad.push(`opus into a .wav name should be refused naming .opus; it answered: ${(r.text || r.txt).slice(0, 120)}${fs.existsSync(wav) ? ' (and wrote a file)' : ''}`);
      fs.rmSync(dir, { recursive: true, force: true });
      t.expect(!bad.length, bad.join('; '));
    }, { timeout: 240000 }],
    ['B12','Viewer transport buttons stay on screen in a 1280-wide window, In and Out marked', async t => {
      await t.page('Edit'); await t.dblclick(ITEM('facemove.mp4')); await wait(500);
      const SRC = `(${PANE('Source')})`, inSrc = l => `[...${SRC}.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === ${J(l)})`;
      await t.click(`${SRC}.querySelector('.scrub')`, { dx: 30 }); await t.click(inSrc('In')); await t.click(`${SRC}.querySelector('.scrub')`, { dx: 200 }); await t.click(inSrc('Out'));
      const bad = [];
      for (const [w, h] of [[1280, 800], [1600, 900]]) {
        await t.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await wait(300);
        for (const pg of ['Media', 'Cut', 'Edit', 'Deliver']) {
          await t.page(pg); await wait(400);
          bad.push(...(await t.ev(`[...document.querySelectorAll('.transport')].filter(x => x.offsetParent).flatMap(x => { const r = x.getBoundingClientRect(), p = x.closest('.pane'), pr = p ? p.getBoundingClientRect() : r;
            return [...x.querySelectorAll('button')].filter(b => b.offsetParent && b.getBoundingClientRect().right > Math.min(r.right, pr.right) + 1).map(b => ${J(`${w}x${h} `)} + ${J(pg)} + ' ' + (b.textContent.trim() || b.title)); })`)));
        }
      }
      await t.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await t.page('Edit');
      t.expect(!bad.length, 'Cut off: ' + bad.join(', '));
    }],
    ['Y1', 'Delete acts on the panel clicked last (Edit and Cut pages)', async t => {
      for (const pg of ['Edit', 'Cut']) {
        await t.page(pg); await t.dragDrop(ITEM('ballfloor.mp4'), await t.tlPoint(0, 'V1')); await wait(300); // a timeline clip, selected
        const tlClips = () => t.ev(`App.tl().clips.length`), pool = () => t.ev(`App.project.media.length`);
        const c0 = await tlClips(), p0 = await pool();
        await t.click(ITEM('ball.png')); await t.key('delete'); await wait(400); // the pool was clicked last: the pool clip goes, the timeline stays
        t.expect((await pool()) === p0 - 1 && !(await t.ev(`App.project.media.some(m => m.name === 'ball.png')`)), `${pg}: Delete after clicking ball.png in the pool left the pool at ${await pool()} (was ${p0})`);
        t.expect((await tlClips()) === c0, `${pg}: Delete after clicking the pool changed the timeline (${c0} -> ${await tlClips()})`);
        const c = await t.ev(`(() => { const x = App.tl().clips.find(c => App.track(c.track).kind === 'video'); return { start: x.start, dur: x.dur, track: x.track }; })()`);
        await t.click(await t.tlPoint(c.start + c.dur / 2, c.track)); await t.key('delete'); await wait(400); // the timeline was clicked last: the timeline clip goes
        t.expect((await tlClips()) < c0 && (await pool()) === p0 - 1, `${pg}: Delete after clicking the timeline: timeline ${c0} -> ${await tlClips()}, pool ${p0 - 1} -> ${await pool()}`);
        await t.key('ctrl+z'); await t.key('ctrl+z'); await wait(400); // back as it was: ball.png in the pool again
        t.expect(await t.ev(`App.project.media.some(m => m.name === 'ball.png')`), `${pg}: Ctrl+Z did not bring ball.png back`);
        await t.ev(`(() => { const tl = App.tl(); App.commit('qa', () => { tl.clips = []; }); return 1; })()`);
      }
      await t.page('Edit');
    }],
    ['Y1b', 'Delete on a pool clip that is on the timeline asks, then takes it off the timeline too', async t => {
      await t.page('Edit'); await t.dragDrop(ITEM('ballfloor.mp4'), await t.tlPoint(0, 'V1')); await wait(300);
      await t.click(ITEM('ballfloor.mp4')); await t.key('delete'); await wait(400);
      const p = await t.popup(); t.expect(p && /Remove media/.test(p.title), `Delete on a clip used on the timeline asked nothing (${p && p.title})`);
      await t.popupButton('Remove'); await wait(400);
      t.expect(!(await t.ev(`App.project.media.some(m => m.name === 'ballfloor.mp4')`)) && !(await t.ev(`App.tl().clips.some(c => App.media(c.mediaId) && App.media(c.mediaId).name === 'ballfloor.mp4')`)) && (await t.ev(`App.tl().clips.every(c => !c.mediaId || !!App.media(c.mediaId))`)), 'ballfloor.mp4 is still in the pool or on the timeline');
      await t.key('ctrl+z'); await wait(400); t.expect(await t.ev(`App.project.media.some(m => m.name === 'ballfloor.mp4')`), 'Ctrl+Z did not bring it back');
      await t.ev(`(() => { const tl = App.tl(); App.commit('qa', () => { tl.clips = []; }); return 1; })()`);
    }],
    ['B13', 'Top bar: nothing sits on the page tabs from 1180 to 1600 px wide', async t => {
      const bad = [];
      for (const w of [1180, 1280, 1366, 1440, 1600]) {
        await t.send('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: false }); await wait(300);
        bad.push(...(await t.ev(`(() => { const bar = document.getElementById('page-tabs').parentElement, r = e => e.getBoundingClientRect(), out = [];
          const b = [...bar.querySelectorAll('button, .tab')].filter(e => e.offsetParent);
          for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const x = r(b[i]), y = r(b[j]); if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1) out.push(${w} + ': ' + (b[i].textContent.trim() || b[i].title) + ' over ' + (b[j].textContent.trim() || b[j].title)); }
          return out; })()`)));
      }
      await t.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
      t.expect(!bad.length, bad.join('; '));
    }],
    ['B14', 'No button, chip or tab is cut off by its pane on any page, 1180 to 1920 px wide', async t => {
      const bad = [];
      for (const [w, h] of [[1180, 720], [1366, 768], [1680, 1000], [1920, 1080]]) {
        await t.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await wait(300);
        for (const pg of ['Media', 'Photo', 'Cut', 'Edit', 'Graphics', 'Color', 'Audio', 'Deliver']) {
          await t.page(pg); await wait(400);
          bad.push(...(await t.ev(`(() => { const out = [];
            for (const b of document.querySelectorAll('button, .chip, .tab')) { if (!b.offsetParent || b.closest('#popups') || b.closest('.menu')) continue;
              const box = b.closest('.pane-head') || b.closest('.pane') || b.closest('.topbar, .fbar, .statusbar, .spine') || document.body, br = b.getBoundingClientRect(), cr = box.getBoundingClientRect();
              let e = b.parentElement, scrolls = false; while (e && e !== box) { const s = getComputedStyle(e); if (/(auto|scroll)/.test(s.overflowX + s.overflowY)) { scrolls = true; break; } e = e.parentElement; }
              if (!scrolls && (br.right > cr.right + 1 || br.left < cr.left - 1)) out.push(${J(`${w}x${h} `)} + ${J(pg)} + ' ' + (b.textContent.trim() || b.title).slice(0, 20)); }
            return [...new Set(out)]; })()`)));
        }
      }
      await t.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await t.page('Edit');
      t.expect(!bad.length, 'Cut off: ' + bad.join(', '));
    }],
    ['B11', 'Every viewer shows the whole picture at three window sizes', async t => {
      await t.page('Edit'); await t.key('home'); await t.key('right');
      const bad = [];
      for (const [w, h] of [[1600, 900], [1680, 1000], [1920, 1080]]) {
        await t.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await wait(300);
        for (const pg of ['Media', 'Photo', 'Cut', 'Edit', 'Graphics', 'Color', 'Audio', 'Deliver']) {
          await t.page(pg); await wait(500);
          bad.push(...(await t.ev(`[...document.querySelectorAll('.viewer-stage')].filter(s => s.offsetParent).flatMap(s => { const sr = s.getBoundingClientRect();
            return [...s.querySelectorAll('canvas, video, img')].filter(e => e.offsetParent && !e.hidden && getComputedStyle(e).position !== 'absolute').map(e => { const r = e.getBoundingClientRect();
              const cut = Math.max(0, r.bottom - sr.bottom) + Math.max(0, sr.top - r.top) + Math.max(0, r.right - sr.right) + Math.max(0, sr.left - r.left); return cut > 1 ? ${J(`${w}x${h} `)} + ${J(pg)} + ' cut ' + Math.round(cut) + ' px' : null; }).filter(Boolean); })`)));
        }
      }
      await t.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await t.page('Edit');
      t.expect(!bad.length, bad.join('; '));
    }]
  ]
};
