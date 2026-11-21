// Debug helper for the QA run: start a test copy, run page expressions given on the command line, print the results, stop.
// node qa/probe.mjs "<expr>" ["<expr>" ...]   (an expression may be "wait:<ms>")
import path from 'node:path';
import { Driver, wait } from './driver.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const d = new Driver(path.join(ROOT, 'qa-runs', 'probe-' + Date.now()), { port: 9474, models: path.join(process.env.APPDATA || '', 'ClipWorks', 'models') });
try {
  await d.start();
  console.log('startPopups', JSON.stringify(d.startPopups));
  const script = process.argv.find(a => a.startsWith('--script='));
  if (script) await (await import(new URL('file:///' + path.resolve(script.slice(9)).split(path.sep).join('/')).href)).default(d, { wait, ROOT });
  for (const x of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
    if (x.startsWith('wait:')) { await wait(+x.slice(5)); continue; }
    try { console.log('>', x.slice(0, 80), '\n ', JSON.stringify(await d.ev(x))); } catch (e) { console.log('>', x.slice(0, 80), '\n  ERR', e.message); }
  }
  console.log('events', JSON.stringify(d.events));
} catch (e) { console.log('PROBE Error', e.stack || e.message); } finally { await d.stop(); process.exit(0); }
