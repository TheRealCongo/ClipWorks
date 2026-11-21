// Chapter 1, Getting Started: first start, the window, projects, settings, keyboard customization.
import fs from 'node:fs';
import path from 'node:path';
import { PANE, BTN, SEARCH, drop, sample, wait } from './_lib.mjs';
import { Driver } from '../driver.mjs';

const pageOf = t => t.ev('App.page');
export default {
  chapter: '1', title: 'Getting Started',
  cases: [
    ['1-1 to 1-8', 'Install: BaseWorks, the installer window without it, scripted install, remove', async t => t.skip('BaseWorks installs are covered by the launcher\'s own tests; Setup and the installer window by the Setup end-to-end tests on 14 October')],
    ['1-9', 'First start: Untitled Project on the Edit page', async t => {
      const s = await t.ev(`({ page: App.page, name: App.project.name })`);
      t.expect(s.page === 'edit', `Started on the ${s.page} page`); t.expect(/Untitled/.test(s.name), `The project is called ${s.name}`);
    }],
    ['1-10', 'System check on first start, and in Settings', async t => {
      t.expect((t.startPopups || []).some(x => /System check/.test(x)), `Popups at first start: ${JSON.stringify(t.startPopups)}`);
      await t.click(BTN('Settings')); const p = await t.popup();
      t.expect(p && /Settings/.test(p.title) && /System check/.test(p.text), 'Settings shows no System check section');
      await t.click(BTN('Check again')); await wait(2500);
      const txt = (await t.popup()).text; t.expect(/Graphics/.test(txt) && /Memory/.test(txt), 'Check again shows no report');
      await t.closePopups();
    }],
    ['1-11', 'ffmpeg missing message', async t => {
      // a second test copy told to use an ffmpeg that isn't there (its own port, agent port and settings)
      const d2 = new Driver(path.join(t.runDir, 'no-ffmpeg'), { port: 9454, env: { WORKS_FFMPEG: 'Z:/no-such-folder/ffmpeg.exe', WORKS_FFPROBE: 'Z:/no-such-folder/ffprobe.exe', BF_MCP_PORT: '47898' } });
      try { await d2.start(); t.expect((d2.startPopups || []).some(x => /FFmpeg not found/.test(x)), `Popups at start without ffmpeg: ${JSON.stringify(d2.startPopups)}`); }
      finally { await d2.stop(); }
    }, { timeout: 90000 }],
    ['1-12', 'Top bar readouts and the toolbar Panels toggles', async t => {
      const ro = await t.ev(`['ro-project', 'ro-timeline', 'ro-format', 'ro-tc'].map(i => (document.getElementById(i) || {}).textContent || '')`);
      t.expect(ro.every(Boolean), `Empty readouts: ${JSON.stringify(ro)}`);
      t.expect(/1920.*1080.*30/.test(ro[2]), `FORMAT reads ${ro[2]}`); t.expect(/01:00:00:00/.test(ro[3]), `Timecode reads ${ro[3]}`);
      await t.panel('Inspector'); t.expect(!(await t.ev(`!!(${PANE('Inspector')})`)), 'Clicking the Inspector tab did not hide it');
      await t.panel('Inspector'); t.expect(await t.ev(`!!(${PANE('Inspector')})`), 'Clicking the Inspector tab again did not show it');
    }],
    ['1-13', 'Top bar: page tabs by click and Shift+1 to Shift+8', async t => {
      const labels = ['Media', 'Photo', 'Cut', 'Edit', 'Graphics', 'Color', 'Audio', 'Deliver'], ids = ['media', 'photo', 'cut', 'edit', 'graphics', 'color', 'audio', 'deliver'];
      for (let i = 0; i < 8; i++) { await t.page(labels[i]); t.expect((await pageOf(t)) === ids[i], `Clicking ${labels[i]} shows ${await pageOf(t)}`); }
      for (let i = 0; i < 8; i++) { await t.key(`shift+${i + 1}`); await wait(300); t.expect((await pageOf(t)) === ids[i], `Shift+${i + 1} shows ${await pageOf(t)}`); }
      await t.page('Edit');
    }],
    ['1-14', 'Messages: Nothing to undo', async t => {
      await t.click(`document.querySelector('.tl canvas')`); await t.key('ctrl+z'); await wait(150);
      const msg = await t.toast(); t.expect(/Nothing to undo/i.test(msg), `The message was "${msg}"`);
    }],
    ['1-15', 'Undo and redo: Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y', async t => {
      const n = () => t.ev('App.tl().markers.length'), n0 = await n();
      await t.key('m'); t.expect((await n()) === n0 + 1, 'M added no marker');
      await t.key('ctrl+z'); t.expect((await n()) === n0, 'Ctrl+Z did not undo');
      await t.key('ctrl+shift+z'); t.expect((await n()) === n0 + 1, 'Ctrl+Shift+Z did not redo');
      await t.key('ctrl+z'); await t.key('ctrl+y'); t.expect((await n()) === n0 + 1, 'Ctrl+Y did not redo');
      await t.key('ctrl+z');
    }],
    ['1-16', 'Cinema viewer: P, Ctrl+F, Escape; not while typing', async t => {
      const on = () => t.ev(`!!document.querySelector('.viewer.cinema')`);
      await t.key('p'); t.expect(await on(), 'P did not open the cinema viewer'); await t.key('p'); t.expect(!(await on()), 'P did not close it');
      await t.key('ctrl+f'); t.expect(await on(), 'Ctrl+F did not open it'); await t.key('escape'); t.expect(!(await on()), 'Escape did not close it');
      await t.click(SEARCH); await t.key('p'); t.expect(!(await on()), 'Typing p in a text field opened the cinema viewer');
      await t.key('backspace'); await t.click(`document.querySelector('.tl canvas')`);
    }],
    ['1-17', 'Project Manager', async t => {
      await t.click(BTN('Project manager')); const p = await t.popup();
      t.expect(p && /Project manager/.test(p.title), 'The Project Manager did not open');
      for (const b of ['Connect AI agent...', 'Export archive...', 'Open...', 'New project']) t.expect(p.buttons.includes(b) || p.text.includes(b), `Missing ${b}`);
      await t.closePopups();
    }],
    ['1-18', 'New project asks about unsaved changes; defaults', async t => {
      await t.key('m'); await t.key('ctrl+n'); const p = await t.popup();
      t.expect(p && /Unsaved/.test(p.title), 'Ctrl+N with changes did not ask about saving');
      await t.popupButton("Don't save"); await wait(500);
      const s = await t.ev(`({ w: App.project.width, h: App.project.height, fps: App.fps(), name: App.project.name, tl: App.tl().name, tracks: App.tl().tracks.map(x => x.name), bins: App.project.bins.map(b => b.name), markers: App.tl().markers.length })`);
      t.expect(s.w === 1920 && s.h === 1080 && s.fps === 30, `Format ${s.w}x${s.h} ${s.fps}`);
      t.expect(s.tl === 'Timeline 1' && s.tracks.slice().sort().join() === 'Audio 1,Audio 2,Video 1,Video 2', `Timeline ${s.tl}: ${s.tracks}`); // stored top to bottom
      t.expect(s.bins.join() === 'Master' && s.markers === 0, `Bins ${s.bins}, markers ${s.markers}`);
    }],
    ['1-19', 'Save (Ctrl+S) and open (Ctrl+O)', async t => {
      const file = path.join(t.runDir, 'qa-save.clipworks'); fs.rmSync(file, { force: true });
      await t.key('m'); t.note('dialog answered: ' + await t.answerDialogs({ save: file }));
      await t.key('ctrl+s'); await wait(800);
      t.expect(fs.existsSync(file), 'Ctrl+S wrote no project file'); t.expect((await t.ev('App.project.name')) === 'qa-save', `The project took the name ${await t.ev('App.project.name')}`);
      await t.key('m', {}); await t.key('ctrl+n'); if (await t.popup()) await t.popupButton("Don't save"); await wait(500);
      await t.answerDialogs({ open: [file] }); await t.key('ctrl+o'); await wait(1200);
      const s = await t.ev(`({ name: App.project.name, markers: App.tl().markers.length })`);
      t.expect(s.name === 'qa-save' && s.markers === 1, `Opened ${s.name} with ${s.markers} markers`);
    }],
    ['1-20', 'Export archive', async t => {
      await t.page('Edit'); await drop(t, sample(t, 'ball.png'));
      const dir = path.join(t.runDir, 'archive'); fs.mkdirSync(dir, { recursive: true }); await t.answerDialogs({ open: [dir] });
      await t.click(BTN('Project manager')); await t.click(BTN('Export archive...')); await wait(3000);
      const made = fs.readdirSync(dir).find(f => f.endsWith('.clipworks-archive'));
      t.expect(made, 'No .clipworks-archive folder was made'); t.expect(fs.existsSync(path.join(dir, made, 'media')), 'The archive has no media folder');
      await t.closePopups();
    }],
    ['1-21', 'Closing with unsaved changes asks first', async t => {
      // M adds a marker only where there is none yet (an existing marker is returned with no change), so the playhead first moves
      // to a frame without one; the change is then real, and App.dirty is checked before the window is closed
      const onMarker = () => t.ev(`App.tl().markers.some(m => m.f === App.playhead)`);
      for (let i = 0; i < 100 && await onMarker(); i++) await t.key('right', { hold: 10, after: 60 });
      t.expect(!(await onMarker()), 'precondition: the playhead could not be moved to a frame without a marker');
      await t.key('m');
      t.expect(await t.ev('App.dirty === true'), 'precondition: the project has no unsaved change (App.dirty is false), so closing would not ask');
      await t.ev('window.close(), 1'); await wait(700); // the window's close button, which the page can't reach as input
      const p = await t.popup(); t.expect(p && /Unsaved/.test(p.title), 'Closing with changes did not ask about saving');
      await t.popupButton('Cancel'); await wait(400); t.expect(await t.ev('!!App.project'), 'The app went away after Cancel');
    }],
    ['1-22', 'Settings: accent colour and project format', async t => {
      await t.click(BTN('Settings'));
      const a0 = await t.ev(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`);
      await t.click(`[...document.querySelectorAll('#popups .popup .swatches button')].filter(b => !b.classList.contains('sel'))[3]`);
      const a1 = await t.ev(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`);
      t.expect(a1 && a1 !== a0, `The accent stayed ${a0}`);
      await t.click(`[...document.querySelectorAll('#popups select')].find(s => [...s.options].some(o => /3840/.test(o.text)))`); await t.key('down'); await t.key('enter');
      await t.popupButton('Apply'); await wait(500);
      const w = await t.ev('App.project.width'); t.expect(w !== 1920, `Resolution stayed ${w} after choosing another`);
    }],
    ['1-23', 'Keyboard customization: rebind, use, reset', async t => {
      await t.click(BTN('Keyboard customization')); const p = await t.popup();
      t.expect(p && /Keyboard customization/.test(p.title), 'Keyboard customization did not open');
      await t.click(`[...document.querySelectorAll('#popups .popup tr, #popups .popup .row, #popups .popup div')].filter(r => r.children.length && /^Add marker/.test(r.textContent.trim()))[0].querySelector('button')`);
      await t.key('shift+k'); await t.popupButton('Done');
      const n0 = await t.ev('App.tl().markers.length'); await t.click(`document.querySelector('.tl canvas')`); await t.key('shift+k');
      t.expect((await t.ev('App.tl().markers.length')) === n0 + 1, 'The new key Shift+K added no marker');
      await t.click(BTN('Keyboard customization')); await t.popupButton('Reset all'); await t.popupButton('Done');
      const n1 = await t.ev('App.tl().markers.length'); await t.key('right'); await t.key('m'); t.expect((await t.ev('App.tl().markers.length')) === n1 + 1, 'After Reset all, M added no marker'); // one marker per frame, so it moves on a frame first
    }],
    ['1-24', 'First open: the welcome tour, never the changelog; What\'s new once after an update; updates come from BaseWorks', async t => {
      t.expect((await t.ev(`typeof host.updateGet + typeof host.onUpdate`)) === 'undefinedundefined', 'The page can still reach an update check');
      // a second test copy with its own settings, whose start popups are left open for this check
      const d2 = new Driver(path.join(t.runDir, 'welcome'), { port: 9464, env: { BF_MCP_PORT: '47897' }, keepStartPopups: true });
      const titles = () => d2.ev(`[...document.querySelectorAll('#popups .popup .pane-head .title')].map(x => x.textContent)`), seen = () => d2.ev(`localStorage.getItem('bf.lastSeenVersion')`);
      const step = () => d2.ev(`(() => { const p = [...document.querySelectorAll('#popups .popup')].find(x => /Welcome/.test(x.querySelector('.pane-head .title').textContent)); if (!p) return null;
        return { count: p.querySelector('.body .mono').textContent, buttons: [...p.querySelectorAll('.acts button')].filter(b => b.style.display !== 'none').map(b => b.textContent) }; })()`);
      const reload = async () => { await d2.ev('window.__qaOld = 1'); await d2.send('Page.reload'); await d2.waitFor(`!window.__qaOld && typeof AI !== 'undefined' && !!AI.hw`, 20000); await wait(2000); };
      try {
        await d2.start(); await wait(500);
        const v = await d2.ev(`host.changelog().then(c => c.version)`), first = await titles(), s1 = await step();
        t.expect(first.some(x => /Welcome to ClipWorks/.test(x)) && !first.some(x => /What's new|System check/.test(x)) && (await seen()) === null, `First start: popups ${JSON.stringify(first)}, last seen ${await seen()}`);
        t.expect(s1 && /^1 of [5-7]$/.test(s1.count) && s1.buttons.join() === 'Skip tour,Next', `Tour step 1: ${JSON.stringify(s1)}`);
        t.note('tour step 1: ' + await d2.shot('welcome-tour-step-1'));
        await d2.popupButton('Next'); const s2 = await step(); t.expect(s2 && /^2 of /.test(s2.count) && s2.buttons.join() === 'Skip tour,Back,Next', `Tour step 2: ${JSON.stringify(s2)}`);
        await d2.popupButton('Back'); t.expect(/^1 of /.test(((await step()) || {}).count), 'Back did not go back to step 1');
        await d2.key('escape'); await wait(800); // Esc skips
        t.expect(!(await step()) && (await seen()) === v, `Esc skipped the tour and recorded ${v}: last seen ${await seen()}`);
        t.expect((await titles()).some(x => /System check/.test(x)), `The system check comes once the tour is closed: ${JSON.stringify(await titles())}`); await d2.closePopups();
        await reload(); let p = await titles(); t.expect(!p.some(x => /Welcome|What's new/.test(x)), `The next open shows nothing: ${JSON.stringify(p)}`);
        // finishing records the version as well: every step to Get started
        await d2.ev(`localStorage.removeItem('bf.lastSeenVersion'), 1`); await reload();
        for (let i = 0; i < 8 && !(((await step()) || { buttons: ['Get started'] }).buttons.includes('Get started')); i++) await d2.popupButton('Next');
        t.expect(((await step()) || { buttons: [] }).buttons.includes('Get started'), 'The last step has no Get started'); await d2.popupButton('Get started'); await wait(500);
        t.expect(!(await step()) && (await seen()) === v, `Get started recorded ${v}: last seen ${await seen()}`); await d2.closePopups();
        // an older recorded version: What's new once, not the tour
        await d2.ev(`localStorage.setItem('bf.lastSeenVersion', '0.1.4'), 1`); await reload();
        p = await d2.popup(); t.expect(p && /What's new in ClipWorks/.test(p.title) && p.text.length > 20 && !(await titles()).some(x => /Welcome/.test(x)), `After an update from 0.1.4: ${JSON.stringify(p)}`);
        await d2.popupButton('Got it'); t.expect((await seen()) === v, 'Got it did not record the version');
        await reload(); p = await titles(); t.expect(!p.some(x => /What's new|Welcome/.test(x)), `What's new showed twice for one version: ${JSON.stringify(p)}`);
      } finally { await d2.stop(); }
    }, { timeout: 150000 }],
    ['1-26', 'Single instance: a second start with the same settings folder quits at once; its project file opens in the first window', async t => {
      await t.ev('App.dirty = false'); await t.closePopups(); const proj = JSON.parse(await t.ev('JSON.stringify(App.project)')); proj.name = 'From a second start';
      const file = path.join(t.runDir, 'second-start.clipworks'); fs.writeFileSync(file, JSON.stringify(proj));
      const { spawn } = await import('node:child_process');
      const exe = path.join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe');
      const p2 = spawn(exe, ['.', `--user-data-dir=${path.join(t.runDir, 'userdata')}`, file], { cwd: process.cwd(), stdio: 'ignore', windowsHide: true, env: { ...process.env, WORKS_QA_HIDDEN: '1', BF_MCP_PORT: '47890' } });
      let code; p2.on('exit', c => { code = c; });
      for (let i = 0; i < 80 && code === undefined; i++) await wait(250);
      if (code === undefined) { try { p2.kill(); } catch (e) {} }
      t.expect(code !== undefined, 'The second copy did not quit');
      t.expect(await t.waitFor(`App.project.name === 'From a second start'`, 8000), 'The first window did not open the project file the second start was given');
      t.expect(await t.ev('!!App.project'), 'The first window stopped answering');
    }],
    ['1-27', 'Spine: switcher (no program started), Ctrl K command list, and the three themes', async t => {
      await t.ev(`App.Theme.apply('theme')`); const sw = await t.ev(`[...document.querySelectorAll('#switcher button')].map(b => b.title + ':' + b.textContent)`);
      t.expect(sw.join() === 'BaseWorks:Ba,ClipWorks:Cl,RoadWorks:Ro,VoxWorks:Vo,CapWorks:Ca,LeafWorks:Le', 'Switcher buttons: ' + sw.join());
      t.expect((await t.ev(`getComputedStyle(document.querySelector('.spine')).backgroundColor`)) === 'rgb(124, 77, 255)', 'The spine is not #7C4DFF');
      await t.click(BTN('RoadWorks')); // a test copy never starts another program: it says so
      t.expect(/Install BaseWorks/.test(await t.toast()), 'The switcher showed: ' + (await t.toast()));
      await t.key('ctrl+k'); t.expect(await t.waitFor(`!!document.querySelector('.popup.palette')`, 3000), 'Ctrl K opened no command list');
      await t.type('go to color'); await t.key('enter'); await wait(500);
      t.expect((await pageOf(t)) === 'color' && !(await t.ev(`!!document.querySelector('.popup.palette')`)), 'Go to Color from the command list did not show the Color page');
      await t.page('Edit'); await t.key('ctrl+k'); await wait(400); await t.key('escape'); await wait(300);
      t.expect(!(await t.ev(`!!document.querySelector('.popup.palette')`)), 'Esc did not close the command list');
      const surf = {};
      for (const m of ['light', 'dark', 'contrast']) { await t.ev(`App.Theme.setMode('${m}')`); surf[m] = await t.ev(`getComputedStyle(document.documentElement).getPropertyValue('--surface').trim().toUpperCase()`); }
      t.expect(surf.light === '#FFFFFF' && surf.dark === '#1C1E21' && surf.contrast === '#000000', 'Theme surfaces: ' + JSON.stringify(surf));
      t.expect((await t.ev(`App.Theme.apply('theme'), getComputedStyle(document.documentElement).getPropertyValue('--app').trim().toUpperCase()`)) === '#7C4DFF', 'App colour is not #7C4DFF');
      await t.ev(`App.Theme.setMode('light')`);
    }]
  ]
};
