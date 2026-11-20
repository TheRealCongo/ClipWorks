// Checks the MCP render tool's arguments, without the app (no Electron, no window):   node qa/render-args-check.mjs
// The real src/mcp.js and src/pages-deliver.js run in a sandbox with stand-ins for the page around them. The tool is called the way
// the app's MCP server calls it, and the ffmpeg arguments the exporter hands to the render job are read back. A preset or a setting
// that changes the file must change those arguments, and one the exporter does not know must be refused, never dropped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0; const check = (ok, what, more) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok || !more ? '' : `  (${more})`}`); if (!ok) failed++; };

const jobs = [], handlers = {};
const listeners = {};
const App = {
  project: { width: 1920, height: 1080, outputSpace: 'rec709', timelines: [], media: [] },
  registerPage: () => {}, fps: () => 30, tl: () => TL, tlEnd: () => 90, hdrSpec: () => null, timelineSpec: () => null, timelineSubs: () => [], renderPlan: () => [],
  hasStereo: () => false, ffPath: p => p, media: () => null, track: () => null,
  on: (k, f) => { (listeners[k] = listeners[k] || []).push(f); }, off: (k, f) => { listeners[k] = (listeners[k] || []).filter(x => x !== f); },
  emit: (k, d) => (listeners[k] || []).slice().forEach(f => f(d))
};
const TL = { id: 'tl_1', fps: 30, tracks: [], clips: [], transitions: [], markers: [], buses: [] };
const host = {
  tempDir: async () => 'T:\\render', removeDir: async () => {}, writeText: async (p, s) => { if (/graph\.txt$/.test(p)) host.graph = s; }, writeBinary: async () => {}, mkdir: async () => {},
  onMcpCall: fn => { handlers.call = fn; },
  mcpReply: (id, result) => { handlers.reply(id, result); },
  renderStart: (id, args, duration) => { jobs.push({ args, duration, graph: host.graph }); setTimeout(() => App.emit('render-progress', { id, done: true, ok: true }), 0); }
};
const window = {};
const sandbox = { window, App, host, Grade: { OUTPUTS: {} }, console, setTimeout, uid: p => p + Math.random().toString(36).slice(2, 8), clamp: (v, a, b) => Math.max(a, Math.min(b, v)), deepClone: x => JSON.parse(JSON.stringify(x)), fmtTC: () => '00:00:00:00', el: () => ({}), STT: {}, AFX: {}, FX: {}, Graphics: {} };
sandbox.globalThis = sandbox; sandbox.self = sandbox; window.window = window;
vm.createContext(sandbox);
// the sandbox's own globals and window are the same names, as in a page
for (const f of ['pages-deliver.js', 'mcp.js']) {
  const src = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
  try { vm.runInContext(src.replace(/\bwindow\./g, 'globalThis.'), sandbox, { filename: f }); } catch (e) { console.log(`FAIL  loading ${f}: ${e.message}`); process.exit(1); }
}
// pages-deliver.js ends in the page registration; Exporter and App.renderTimeline are what the tool uses
if (!sandbox.Exporter || !App.renderTimeline) { console.log('FAIL  Exporter or App.renderTimeline missing after load'); process.exit(1); }

let nextId = 0;
const render = args => new Promise(res => {
  const id = `c${nextId++}`; const before = jobs.length;
  handlers.reply = (rid, result) => { if (rid === id) res({ result, job: jobs[jobs.length - 1], ran: jobs.length > before }); };
  handlers.call(id, 'call', { name: 'render', arguments: args });
});
const text = r => (r.result && r.result.content && r.result.content[0] && r.result.content[0].text) || '';
const flag = (args, k) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1]; };
const graphOf = job => job.graph || '';
const refused = (r, re) => r.result && r.result.isError === true && !r.ran && re.test(text(r));

try {
  const base = await render({ path: 'D:\\out\\a.mp4', preset: 'yt1080' });
  check(base.ran && !base.result.isError, 'preset yt1080 renders', text(base));
  check(base.ran && flag(base.job.args, '-c:v') === 'libx264' && flag(base.job.args, '-crf') === '19' && graphOf(base.job).includes('s=1920x1080'), 'yt1080: libx264, crf 19, 1920x1080');

  // settings the exporter reads change the arguments
  const hevc = await render({ path: 'D:\\out\\b.mkv', preset: 'yt1080', settings: { container: 'mkv', vcodec: 'h265', res: '1280x720', quality: 'best' } });
  check(hevc.ran && flag(hevc.job.args, '-c:v') === 'libx265' && flag(hevc.job.args, '-crf') === '16' && graphOf(hevc.job).includes('s=1280x720'), 'vcodec, res and quality overrides reach ffmpeg', hevc.ran ? hevc.job.args.join(' ').slice(0, 200) : text(hevc));
  const low = await render({ path: 'D:\\out\\c.mp4', settings: { quality: 'low' } });
  check(low.ran && flag(low.job.args, '-crf') === '28', 'quality low: crf 28');
  const prores = await render({ path: 'D:\\out\\d.mov', preset: 'prores' });
  check(prores.ran && flag(prores.job.args, '-c:v') === 'prores_ks', 'preset prores: prores_ks');
  check(base.ran && hevc.ran && base.job.args.join(' ') !== hevc.job.args.join(' ') && flag(base.job.args, '-c:v') !== flag(hevc.job.args, '-c:v'), 'two different settings give different codec arguments');

  // settings given as JSON text (some clients send an object argument that way)
  const asText = await render({ path: 'D:\\out\\e.mp4', settings: JSON.stringify({ quality: 'low' }) });
  check(asText.ran && flag(asText.job.args, '-crf') === '28', 'settings sent as JSON text are read, not dropped', asText.ran ? `crf ${flag(asText.job.args, '-crf')}` : text(asText));

  // what the exporter has no setting for must be refused with the real names, not dropped
  for (const [name, settings, re] of [
    ['bitrate', { bitrate: '2M' }, /bitrate/i], ['videoBitrate', { videoBitrate: 2000 }, /videoBitrate/], ['codec', { codec: 'h265' }, /codec/],
    ['resolution', { resolution: '1280x720' }, /resolution/], ['a typo next to a good key', { vcodec: 'h265', qualty: 'low' }, /qualty/]]) {
    const r = await render({ path: 'D:\\out\\f.mp4', settings });
    check(refused(r, re), `unknown setting ${name} is refused by name`, r.ran ? `rendered with ${flag(r.job.args, '-c:v')} crf ${flag(r.job.args, '-crf')}` : text(r));
  }
  const badPreset = await render({ path: 'D:\\out\\g.mp4', preset: 'yt1080p' });
  check(refused(badPreset, /yt1080p/), 'unknown preset is refused by name', badPreset.ran ? 'rendered with the default settings' : text(badPreset));
  const badValue = await render({ path: 'D:\\out\\h.mp4', settings: { vcodec: 'h266' } });
  check(refused(badValue, /h266/), 'unknown codec value is refused by name', badValue.ran ? 'rendered' : text(badValue));
  const badRes = await render({ path: 'D:\\out\\i.mp4', settings: { res: '720p' } });
  check(refused(badRes, /720p/), 'res that is not WxH or timeline is refused', badRes.ran ? 'rendered' : text(badRes));
  const badQ = await render({ path: 'D:\\out\\j.mp4', settings: { quality: 'ultra' } });
  check(refused(badQ, /ultra/), 'unknown quality is refused by name', badQ.ran ? `rendered, crf ${flag(badQ.job.args, '-crf')}` : text(badQ));
  const notObj = await render({ path: 'D:\\out\\k.mp4', settings: 'low' });
  check(refused(notObj, /settings/i), 'settings that are not an object are refused', notObj.ran ? 'rendered' : text(notObj));

  // the file name's ending picks ffmpeg's muxer, so a container the name does not end in would be dropped
  const wrongExt = await render({ path: 'D:\\out\\l.mp4', settings: { container: 'mkv' } });
  check(refused(wrongExt, /\.mkv/), 'container mkv with a path ending .mp4 is refused', wrongExt.ran ? 'rendered into the .mp4 name' : text(wrongExt));
  const badPair = await render({ path: 'D:\\out\\m.webm', settings: { container: 'webm', vcodec: 'h264' } });
  check(refused(badPair, /webm/), 'h264 in webm is refused', badPair.ran ? 'rendered' : text(badPair));
  // every preset the Deliver page offers is accepted, with the file ending its own format gives
  for (const [id, , o] of sandbox.Exporter.PRESETS) {
    const m = { ...sandbox.Exporter.defaults(), ...o }, r = await render({ path: `D:\\out\\p.${sandbox.Exporter.ext(m)}`, preset: id });
    check(r.ran && !r.result.isError, `preset ${id} is accepted`, text(r));
  }
  // audio-only: each audio codec needs a file ending its muxer accepts (an Opus stream is not valid in a WAV file)
  const FFMPEG = path.join(ROOT, 'vendor', 'ffmpeg', 'bin', 'ffmpeg.exe'), haveFfmpeg = fs.existsSync(FFMPEG);
  const muxers = { pcm: ['pcm_s24le', 'wav'], mp3: ['libmp3lame', 'mp3'], aac: ['aac', 'm4a'], opus: ['libopus', 'opus'] };
  for (const acodec of Object.keys(muxers)) {
    const [lib, wantExt] = muxers[acodec], want = sandbox.Exporter.ext({ ...sandbox.Exporter.defaults(), video: false, acodec });
    check(want === wantExt, `audio-only ${acodec} is named .${wantExt}`, `Exporter.ext gives .${want}`);
    const ok = await render({ path: `D:\\out\\a.${wantExt}`, settings: { video: false, acodec } });
    check(ok.ran && !ok.result.isError && flag(ok.job.args, '-c:a') === lib && ok.job.args[ok.job.args.length - 1] === `D:\\out\\a.${wantExt}`, `audio-only ${acodec} renders to a .${wantExt} name`, text(ok));
    if (acodec !== 'pcm') {
      const wav = await render({ path: 'D:\\out\\a.wav', settings: { video: false, acodec } });
      check(refused(wav, new RegExp(`\\.${wantExt}`)), `audio-only ${acodec} into a .wav name is refused, naming .${wantExt}`, wav.ran ? `rendered into the .wav name with ${flag(wav.job.args, '-c:a')}` : text(wav));
    }
    if (haveFfmpeg) { // the real muxer accepts the codec under the name the exporter gives
      const o = path.join(os.tmpdir(), `args-check-${process.pid}.${want}`);
      const r = spawnSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=0.2', '-c:a', lib, '-y', o], { windowsHide: true, encoding: 'utf8' });
      const size = fs.existsSync(o) ? fs.statSync(o).size : 0; try { fs.unlinkSync(o); } catch (e) { /* not written */ }
      check(r.status === 0 && size > 100, `ffmpeg writes ${lib} into .${want}`, `${(r.stderr || '').split('\n')[0]}`);
    }
  }
  const noPath = await render({});
  check(noPath.result && noPath.result.isError === true && !noPath.ran, 'a render with no path is an error', noPath.ran ? 'rendered' : text(noPath));

  // long renders go in pieces cut on the edits; the sound is rendered once, at the join
  { const E = sandbox.Exporter, keep = { tlEnd: App.tlEnd, renderPlan: App.renderPlan, needsRate: App.needsRate, colorSpec: App.colorSpec, build: E.build };
    const track = { id: 'V1', enabled: true }, item = (s, e, o = {}) => ({ clip: { id: `c${s}`, type: 'media', start: s, dur: e - s, ...(o.clip || {}) }, track, s, e, fadeIn: o.fadeIn || 0, fadeOut: o.fadeOut || 0, transIn: o.transIn, transOut: o.transOut });
    let plan = [];
    App.renderPlan = () => plan; App.needsRate = c => !!c.slow; App.colorSpec = () => ({});
    const mp4 = { ...E.defaults(), container: 'mp4', vcodec: 'h264' }, at = end => { App.tlEnd = () => end; };
    const shots = n => Array.from({ length: n }, (_, i) => item(i * 90, i * 90 + 90)); // 3 s shots at 30 fps
    at(3600); plan = [...shots(40), item(0, 3600, { clip: { type: 'graphics' } })]; // two minutes of shots under a title over all of it
    let cuts = E.pieces(mp4, TL);
    const P = 15 * 30, gaps = cuts ? cuts.slice(1).map((b, k) => b - cuts[k]) : [];
    check(cuts && cuts[0] === 0 && cuts[cuts.length - 1] === 3600 && cuts.every(f => f % 90 === 0) && gaps.every(g => g >= P / 2 && g <= 2.5 * P), 'a 2-minute timeline of 3 s shots is cut on edits into pieces of about 15 s', JSON.stringify(cuts));
    plan = [...shots(40), item(0, 3600, { clip: { type: 'graphics' } }), item(400, 520, { fadeIn: 60 }), item(860, 1000, { transIn: { type: 'wipe', t0: 860, dur: 120 } })];
    cuts = E.pieces(mp4, TL);
    check(cuts && !cuts.some(f => (f > 400 && f < 460) || (f > 860 && f < 980)), 'no cut inside a fade or a transition', JSON.stringify(cuts));
    plan = [...shots(40), item(0, 3600, { clip: { slow: true } })];
    check(E.pieces(mp4, TL) === null, 'a clip that needs the frames either side of a cut (a speed change) under all of it: one job');
    const keepMedia = App.media; App.media = id => id === 'still' ? { kind: 'image', fps: 25 } : null;
    plan = [...shots(40), item(0, 3600, { clip: { slow: true, mediaId: 'still' } })]; // a picture with its own frame rate (a PNG reads as 25 fps)
    check(Array.isArray(E.pieces(mp4, TL)), 'a still picture under all of it (another frame rate, but one repeated picture) still cuts');
    App.media = keepMedia;
    plan = [item(0, 3600)];
    check(E.pieces(mp4, TL) === null, 'one long clip (every piece would hold it): one job');
    at(600); plan = shots(6);
    check(E.pieces(mp4, TL) === null, 'a 20 s render: one job');
    at(3600); plan = shots(40);
    check(E.pieces({ ...mp4, vcodec: 'png', container: 'png' }, TL) === null && E.pieces({ ...mp4, vcodec: 'dnxhr', container: 'mxf' }, TL) === null && E.pieces({ ...mp4, intermediate: true }, TL) === null,
      'image sequences, MXF and compound pre-renders: one job');
    // the jobs: pieces without sound or SRT, then one join with the sound
    const calls = []; E.build = async (st, t, o, tmp) => { calls.push({ st, o, tmp }); return { args: [o], duration: 1 }; };
    const pcts = []; await E.renderOne({ ...mp4, subs: 'both' }, TL, 'D:\\out\\p.mp4', 'T:\\render', async (args, d, part, pct) => { pcts.push(pct(0), pct(100)); });
    const pieces = calls.slice(0, -1), join = calls[calls.length - 1];
    check(pieces.length >= 4 && pieces.every(c => c.st.audio === false && c.st.subs === 'burn' && c.st.span && c.tmp !== 'T:\\render') && join.st.videoFrom && join.st.audio === true && join.st.subs === 'both' && join.o === 'D:\\out\\p.mp4',
      'pieces render without sound, each in its own folder; the join renders the sound and the SRT into the file', JSON.stringify(calls.map(c => [c.o, c.st.span, c.st.audio])));
    check(pcts[0] === 0 && pcts[pcts.length - 1] === 100 && pcts.every((p, i) => i === 0 || p >= pcts[i - 1]), 'the progress bar runs once from 0 to 100 across the pieces and the join', pcts.map(Math.round).join(' '));
    E.build = keep.build;
    plan = []; const j = await E.build({ ...mp4, videoFrom: 'T:\\render\\pieces.txt', audio: false }, TL, 'D:\\out\\p.mp4', 'T:\\render');
    check(flag(j.args, '-f') === 'concat' && flag(j.args, '-c:v') === 'copy' && !j.args.includes('-crf') && !j.args.includes('-/filter_complex') && flag(j.args, '-map') === '0:v:0', 'the join copies the pieces (no second encode)', j.args.join(' '));
    Object.assign(App, { tlEnd: keep.tlEnd, renderPlan: keep.renderPlan, needsRate: keep.needsRate, colorSpec: keep.colorSpec });
  }
} catch (e) { failed++; console.log(`FAIL  ${e.stack || e.message}`); }
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
