// Checks what ClipWorks shows when it opens, without the app:   node qa/welcome-check.mjs
// The rule and the two texts (src/opening.js, WELCOME.md, CHANGELOG.md), and someone's opens played through the rule with the
// version record as the page keeps it (closing the tour or What's new records the running version). The tour card itself is
// checked in the app by qa/cases/ch01.mjs (1-24).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), O = require(path.join(ROOT, 'src', 'opening.js'));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), V = JSON.parse(read('package.json')).version;
let failed = 0; const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };

// the rule
check(O.kind(null, V) === 'tour' && O.kind('', V) === 'tour', 'none recorded: the tour');
check(O.kind('0.1.4', V) === 'whatsnew' && O.kind('0.0.9', '0.1.0') === 'whatsnew', 'an older version recorded: What\'s new');
check(O.kind(V, V) === 'none' && O.kind('9.0.0', V) === 'none', 'the same (or a newer) version recorded: nothing');

// WELCOME.md
const steps = O.steps(read('WELCOME.md')), all = JSON.stringify(steps);
check(steps.length >= 5 && steps.length <= 7, `WELCOME.md: ${steps.length} steps (5 to 7)`);
check(steps.every(s => s.heading && s.lines.length >= 1 && s.lines.length <= 2), 'every step has a heading and one or two lines');
check(!/never shows|<!--|-->|\.js\b|\.json\b|\.md\b|localStorage|agent-tools/i.test(all), 'the writer\'s note and internal names never show');
check(['Media', 'Cut', 'Edit', 'Graphics', 'Color', 'Audio', 'Deliver', 'Photo', 'AI agents', 'BaseWorks'].every(w => all.includes(w)), 'it covers the pages, the AI tools, AI agents, the work folder and updates');
for (const [n, s] of steps.entries()) console.log(`      ${n + 1} of ${steps.length}  ${s.heading}: ${s.lines.join(' / ')}`);

// What's new
const notes = O.notes(read('CHANGELOG.md'), '0.1.4', V);
check(notes.length >= 1 && !notes.some(n => /<!--|never shows/.test(n)), `CHANGELOG.md: ${notes.length} notes for ${V} after 0.1.4, no writer's note`);
const log = '## 0.1.6\n\n- six\n\n## 0.1.5\n\n- five\n';
check(O.notes(log, '0.1.5', '0.1.6').join() === 'six' && O.notes(log, '0.1.4', '0.1.6').join() === 'six,five', 'What\'s new lists only the versions after the recorded one');

// someone's opens: the record starts empty; closing whichever shows records the running version
let record = null; const open = version => { const k = O.kind(record, version); if (k !== 'none') record = version; return k; };
check(open(V) === 'tour', `first open of ${V}: the tour, not the changelog`);
check(record === V, 'skipping or finishing the tour records the version');
check(open(V) === 'none', 'the next open: nothing');
const NEXT = V.replace(/\d+$/, n => +n + 1), nextLog = `## ${NEXT}\n\n- next\n\n## ${V}\n\n- this\n`; // the update after this version
check(open(NEXT) === 'whatsnew' && O.notes(nextLog, V, NEXT).join() === 'next', `the next update (${NEXT}): What's new, without the version the user was welcomed on`);
record = '0.1.4'; check(open(V) === 'whatsnew' && record === V && open(V) === 'none', 'an older version recorded: What\'s new once, not the tour');

// the page loads the rule before the code that uses it, and the package ships the welcome text
const html = read('src/index.html'), at = f => html.indexOf(`<script src="${f}">`);
check(at('opening.js') > 0 && at('opening.js') < at('core.js') && at('core.js') < at('boot.js'), 'index.html loads opening.js before core.js and boot.js');
check(/'CHANGELOG\.md', 'WELCOME\.md'/.test(read('scripts/package.js')), 'scripts/package.js ships WELCOME.md beside CHANGELOG.md');

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
