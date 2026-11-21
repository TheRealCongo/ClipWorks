// QA runner: works through the user guide, chapter by chapter, with real input (driver.mjs). Each check names the guide
// paragraph it covers. Results go to qa-runs/<time>/: results.json and report.md (written as it goes, so a crash keeps what
// was done), screenshots of failures in shots/, and the app's own log.
// Usage: node qa/run.mjs --media="<long video>" [--faces=<second where faces start, default 1470>] [--only=2,5] [--case=2-10,2-5] [--models=<models folder>] [--out=<run folder>]
import fs from 'node:fs';
import path from 'node:path';
import { Driver, wait } from './driver.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const arg = k => { const a = process.argv.find(x => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3).replace(/^"|"$/g, '') : null; };
const original = arg('media'), only = (arg('only') || '').split(',').filter(Boolean), cases = (arg('case') || '').split(',').filter(Boolean);
if (!original || !fs.existsSync(original)) { console.error('Give --media=<a long video file> that exists'); process.exit(2); }
// the checks only ever see a working copy, made once, so nothing they do can change the original file
const media = path.join(ROOT, 'qa-runs', '_media', path.basename(original));
if (!fs.existsSync(media) || fs.statSync(media).size !== fs.statSync(original).size) { fs.mkdirSync(path.dirname(media), { recursive: true }); console.log('copying the media to', media); fs.copyFileSync(original, media); }
const models = arg('models') || path.join(process.env.APPDATA || '', 'ClipWorks', 'models');
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const runDir = arg('out') || path.join(ROOT, 'qa-runs', stamp);

fs.mkdirSync(runDir, { recursive: true });

class Skip extends Error {} class NeedsYou extends Error {}
const results = [];
const save = () => {
  fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify(results, null, 1));
  const n = s => results.filter(r => r.status === s).length;
  const lines = [`# ClipWorks QA run ${stamp}`, '', `Media: a working copy of ${original}`, '',
    `**${n('pass')} passed, ${n('fail')} failed, ${n('needs-you')} need you, ${n('skip')} skipped** (${results.length} checks)`, ''];
  for (const ch of [...new Set(results.map(r => r.chapter))]) {
    lines.push(`## ${ch}`, '', '| Para | Check | Result | Notes |', '| --- | --- | --- | --- |');
    for (const r of results.filter(r => r.chapter === ch)) {
      const mark = { pass: 'pass', fail: '**FAIL**', 'needs-you': 'needs you', skip: 'skipped' }[r.status];
      const notes = [r.error, ...(r.notes || []), ...(r.events || []).map(e => `${e.kind}: ${e.text}`), ...(r.stray && r.stray.length ? [`stray text: ${r.stray.join(' / ')}`] : []), r.shot ? `shot: ${path.basename(r.shot)}` : '']
        .filter(Boolean).join('<br>').replace(/\|/g, '/');
      lines.push(`| ${r.id} | ${r.title} | ${mark} | ${notes} |`);
    }
    lines.push('');
  }
  fs.writeFileSync(path.join(runDir, 'report.md'), lines.join('\n'));
};

const files = fs.readdirSync(path.join(ROOT, 'qa', 'cases')).filter(f => f.endsWith('.mjs') && !f.startsWith('_')).sort(); // _lib.mjs is shared code
let d = null;
const fresh = async () => {
  if (d) await d.stop();
  d = new Driver(runDir, { models, port: Number(arg('port') || 9444) }); await d.start();
};
await fresh();
for (const f of files) {
  const mod = (await import('./cases/' + f)).default;
  if (only.length && !only.includes(String(mod.chapter))) continue;
  console.log(`== ${mod.chapter} ${mod.title}`);
  // a new project for each chapter: Ctrl+N, and don't keep the last chapter's work
  if (d.exited !== undefined || d.crashed || d.closed) await fresh();
  // (a busy machine can be slow to show the unsaved-changes question, so wait for it, and start over if the old project stays)
  const newProject = async () => {
    await d.closePopups(); await d.key('escape'); await d.key('ctrl+n');
    if (await d.waitFor(`[...document.querySelectorAll('#popups .popup .pane-head .title')].some(t => /UNSAVED/i.test(t.textContent))`, 3000)) await d.popupButton("Don't save");
    return d.waitFor(`App.project.media.length === 0 && App.tl().clips.length === 0`, 5000);
  };
  try { if (!(await newProject()) && !(await newProject())) await fresh(); await d.closePopups(); } catch (e) { await fresh(); }
  const t = Object.assign(d, { // the driver itself, so its own state (message ids, drag listeners) is never shadowed
    media, faces: Number(arg('faces') || 1470), W: path.join(ROOT, 'dist', 'wafx'), runDir,
    expect(cond, msg) { if (!cond) throw new Error(msg); },
    skip(why) { throw new Skip(why); }, needsYou(why) { throw new NeedsYou(why); },
    note(msg) { this.notes.push(msg); }, notes: []
  });
  try { if (mod.setup) await mod.setup(t); }
  catch (e) { let shot; try { shot = await d.shot(`setup-${mod.chapter}`); } catch (x) {} results.push({ chapter: `${mod.chapter} ${mod.title}`, id: 'setup', title: 'Chapter setup', status: 'fail', error: e.message, events: d.events.splice(0), shot }); save(); continue; }
  for (const [id, title, fn, opts = {}] of mod.cases) {
    if (cases.length && !cases.includes(id)) continue; // --case= runs only the named checks (with the chapter's setup)
    t.notes = []; d.events.splice(0);
    const r = { chapter: `${mod.chapter} ${mod.title}`, id, title, status: 'pass' }, t0 = Date.now();
    try {
      await Promise.race([fn(t), wait(opts.timeout || 120000).then(() => { throw new Error(`Timed out after ${(opts.timeout || 120000) / 1000} s`); })]);
    } catch (e) {
      r.status = e instanceof Skip ? 'skip' : e instanceof NeedsYou ? 'needs-you' : 'fail'; r.error = e.message;
    }
    r.ms = Date.now() - t0; r.notes = t.notes.slice();
    try { for (const u of await d.unanswered()) r.notes.push(`file dialog with no answer (cancelled): ${u}`); } catch (e) {}
    try { for (const l of await d.ev('(window.__qaLayout || []).splice(0)')) r.notes.push(`LAYOUT: ${l}`); } catch (e) {}
    r.events = d.events.splice(0).filter(e => !/favicon|DevTools/.test(e.text));
    if (r.status === 'pass' && r.events.some(e => e.kind === 'exception' || e.kind === 'crash')) { r.status = 'fail'; r.error = 'An error happened during the check'; }
    try { r.stray = await d.strayText(); if (r.stray.length && r.status === 'pass') { r.status = 'fail'; r.error = 'Stray text on screen'; } } catch (e) {}
    if (r.status === 'fail') { try { r.shot = await d.shot(`${id}-${title}`); } catch (e) {} }
    results.push(r); save();
    console.log(`  ${r.status.padEnd(9)} ${id} ${title}${r.error ? '  -- ' + r.error : ''}`);
    try { await d.closePopups(); await d.ev(`document.querySelector('.menu') && document.querySelector('.menu').remove(), 1`); } catch (e) {}
    if (d.exited !== undefined || d.crashed || d.closed) { results.push({ chapter: r.chapter, id: '!', title: 'The app stopped; restarted it', status: 'fail', error: `exit ${d.exited ?? ''}` }); save(); await fresh(); break; }
  }
}
await d.stop();
save();
const n = s => results.filter(r => r.status === s).length;
console.log(`\n${n('pass')} passed, ${n('fail')} failed, ${n('needs-you')} need you, ${n('skip')} skipped. Report: ${path.join(runDir, 'report.md')}`);
process.exit(0); // nothing left to wait for (an open inspector socket can keep Node running)
