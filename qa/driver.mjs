// QA driver: starts a test copy of ClipWorks from the source and drives it through the Chrome DevTools Protocol with real
// input only: mouse presses and releases at screen positions, wheel, key events, typed text and file drops. It never calls the
// app's functions to act; it reads the app's state to check results. It also watches for exceptions, console errors, crashes
// and stray "null" / "undefined" / "NaN" text.
// The copy runs with its own settings folder, its own agent port and the user's existing models folder (read-only use), so the
// user's settings, projects and installed copy are untouched.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
export const wait = ms => new Promise(r => setTimeout(r, ms));

// key name -> [key, code, windows virtual key]
const NAMED = {
  space: [' ', 'Space', 32], enter: ['Enter', 'Enter', 13], escape: ['Escape', 'Escape', 27], tab: ['Tab', 'Tab', 9],
  backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], home: ['Home', 'Home', 36], end: ['End', 'End', 35],
  left: ['ArrowLeft', 'ArrowLeft', 37], up: ['ArrowUp', 'ArrowUp', 38], right: ['ArrowRight', 'ArrowRight', 39], down: ['ArrowDown', 'ArrowDown', 40],
  f9: ['F9', 'F9', 120], f10: ['F10', 'F10', 121], f11: ['F11', 'F11', 122], f12: ['F12', 'F12', 123],
  ',': [',', 'Comma', 188], '.': ['.', 'Period', 190], '=': ['=', 'Equal', 187], '-': ['-', 'Minus', 189], '\\': ['\\', 'Backslash', 220]
};
const SHIFTED_DIGIT = ')!@#$%^&*(';
const MOD_BITS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };

export class Driver {
  constructor(runDir, { port = 9444, models, env = {}, keepStartPopups = false } = {}) {
    this.runDir = runDir; this.port = port; this.models = models; this.env = env; this.keepStartPopups = keepStartPopups; // keepStartPopups: a check looks at them itself
    this.events = []; this.crashed = false; this.id = 0; this.pend = new Map(); this.listeners = [];
    fs.mkdirSync(path.join(runDir, 'shots'), { recursive: true });
  }

  /* ---------- start and stop ---------- */
  async start() { try { await this.boot(); } catch (e) { await this.stop(); throw e; } } // a failed start leaves no process behind
  async boot() {
    const ud = path.join(this.runDir, 'userdata'); fs.mkdirSync(ud, { recursive: true });
    const log = fs.openSync(path.join(this.runDir, 'app.log'), 'a');
    // WORKS_QA_HIDDEN (main.js): the window opens off screen, unfocused, with no taskbar button, painting at full rate, and muted
    this.proc = spawn(ELECTRON, [`--inspect=${this.port + 1}`, '.', `--remote-debugging-port=${this.port}`, `--user-data-dir=${ud}`], {
      cwd: ROOT, stdio: ['ignore', log, log], windowsHide: true,
      env: { ...process.env, WORKS_QA_HIDDEN: '1', WORKS_MODELS_DIR: this.models || '', BF_MCP_PORT: String(47899 + this.port - 9444), ...this.env }
    });
    this.proc.on('exit', code => { this.exited = code; });
    let page;
    for (let i = 0; i < 80 && !page; i++) {
      await wait(500);
      if (this.exited !== undefined) throw new Error(`The app exited at start (code ${this.exited}); see app.log`);
      try { page = (await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json()).find(t => t.type === 'page' && /index\.html/.test(t.url)); } catch (e) {}
    }
    if (!page) throw new Error('The app window never appeared');
    await this.connect(page.webSocketDebuggerUrl);
    await this.send('Runtime.enable'); await this.send('Log.enable'); await this.send('Page.enable'); await this.send('Inspector.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); // the same layout every run
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }); // the window never takes focus: the page acts as if it had it
    await this.waitFor(`typeof App !== 'undefined' && !!App.project`, 20000);
    await this.connectMain();
    await this.waitFor(`typeof AI !== 'undefined' && !!AI.hw`, 20000); await wait(1500); // the system check's notice comes once the check is done
    await this.watchLayout();
    // What a first start opens: the welcome tour, then (once it is closed) the system check, or the ffmpeg message. Both rounds are noted.
    const titles = () => this.ev(`[...document.querySelectorAll('#popups .popup .pane-head .title')].map(t => t.textContent)`);
    this.startPopups = await titles(); if (this.keepStartPopups) return;
    // only the first round's popups: the next round opens as soon as the tour closes, and would be closed unseen
    await this.closePopups(this.startPopups.length); await wait(1000); this.startPopups.push(...await titles()); await this.closePopups();
  }
  // every popup that opens is measured once it has drawn: contents wider than the window (cut off on the right) are noted
  watchLayout() {
    return this.ev(`(() => { window.__qaLayout = []; const host = document.getElementById('popups'); if (!host) return 0;
      new MutationObserver(ms => { for (const m of ms) for (const p of m.addedNodes) if (p.nodeType === 1) setTimeout(() => { const box = p.classList.contains('popup') ? p : p.querySelector('.popup'); if (!box || !box.isConnected) return;
        const b = box.querySelector('.body') || box, title = (box.querySelector('.pane-head .title') || {}).textContent || '?';
        if (b.scrollWidth > b.clientWidth + 2) window.__qaLayout.push(title + ': contents ' + b.scrollWidth + ' px wide in a ' + b.clientWidth + ' px window'); }, 500); }).observe(host, { childList: true, subtree: true });
      return 1; })()`);
  }
  connect(url) {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(url);
      this.ws.onopen = () => res();
      this.ws.onerror = e => rej(new Error('DevTools connection failed'));
      this.ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.id && this.pend.has(m.id)) { this.pend.get(m.id)(m); this.pend.delete(m.id); return; }
        if (m.method === 'Runtime.exceptionThrown') this.events.push({ kind: 'exception', text: (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text || '').split('\n').slice(0, 3).join(' | ') });
        else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.events.push({ kind: 'console.error', text: m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
        else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') this.events.push({ kind: 'log.error', text: (m.params.entry.text + ' ' + (m.params.entry.url || '')).slice(0, 300) });
        else if (m.method === 'Inspector.targetCrashed') { this.crashed = true; this.events.push({ kind: 'crash', text: 'The page crashed' }); }
        for (const l of this.listeners) l(m);
      };
      this.ws.onclose = () => { this.closed = true; for (const [, r] of this.pend) r({ error: { message: 'connection closed' } }); this.pend.clear(); };
    });
  }
  // the main process, through its Node inspector: only to answer native file dialogs, which no page input can reach. Every open and
  // save dialog takes the next queued answer; with none queued it is cancelled and noted (no dialog is ever left on screen). Reveal in
  // Explorer and web links are noted in __qa.revealed and __qa.opened instead of opening Explorer or the browser.
  async connectMain() {
    let t; for (let i = 0; i < 20 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${this.port + 1}/json/list`)).json())[0]; } catch (e) { await wait(300); } }
    if (!t) throw new Error('No main-process inspector');
    this.mws = new WebSocket(t.webSocketDebuggerUrl); this.mpend = new Map(); this.mid = 0;
    await new Promise((res, rej) => { this.mws.onopen = res; this.mws.onerror = () => rej(new Error('Main inspector connection failed')); });
    this.mws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && this.mpend.has(m.id)) { this.mpend.get(m.id)(m); this.mpend.delete(m.id); } };
    const r = await this.main(`(() => { const { dialog, shell } = (typeof require === 'function' ? require : process.mainModule.require)('electron'); const q = globalThis.__qa = { open: [], save: [], unanswered: [], revealed: [], opened: [] };
      shell.showItemInFolder = p => { q.revealed.push(p); }; shell.openExternal = async u => { q.opened.push(u); };
      dialog.showOpenDialog = async (w, o) => { o = o || w || {}; const a = q.open.shift(); if (!a) { q.unanswered.push('open: ' + (o.title || '')); return { canceled: true, filePaths: [] }; } return { canceled: false, filePaths: a }; };
      dialog.showSaveDialog = async (w, o) => { o = o || w || {}; const a = q.save.shift(); if (!a) { q.unanswered.push('save: ' + (o.title || '')); return { canceled: true }; } return { canceled: false, filePath: a }; };
      return 'ready'; })()`);
    if (r !== 'ready') throw new Error('Could not take over the file dialogs: ' + r);
  }
  async main(expr) {
    const m = await new Promise(r => { const i = ++this.mid; this.mpend.set(i, r); this.mws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true, includeCommandLineAPI: true } })); });
    if (m.error) return 'ERR ' + m.error.message;
    if (m.result.exceptionDetails) return 'ERR ' + ((m.result.exceptionDetails.exception || {}).description || m.result.exceptionDetails.text);
    return m.result.result.value;
  }
  send(method, params = {}) {
    if (this.closed) return Promise.resolve({ error: { message: 'connection closed' } });
    return new Promise(r => { const i = ++this.id; this.pend.set(i, r); this.ws.send(JSON.stringify({ id: i, method, params })); });
  }
  async stop() {
    try { this.ws && this.ws.close(); } catch (e) {} try { this.mws && this.mws.close(); } catch (e) {}
    if (this.proc && this.exited === undefined) { try { execFileSync('taskkill', ['/PID', String(this.proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (e) {} }
    await wait(800);
  }

  /* ---------- reading state ---------- */
  async ev(expr) {
    const m = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (m.error) throw new Error('Lost the app: ' + m.error.message);
    if (m.result.exceptionDetails) throw new Error('Check failed to run: ' + ((m.result.exceptionDetails.exception || {}).description || m.result.exceptionDetails.text || '').split('\n')[0]);
    return m.result.result.value;
  }
  async waitFor(expr, ms = 8000, step = 150) {
    const t0 = Date.now(); let v;
    while (Date.now() - t0 < ms) { try { v = await this.ev(`!!(${expr})`); } catch (e) { v = false; } if (v) return true; await wait(step); }
    return false;
  }
  async strayText() {
    return this.ev(`(() => { const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { const p = n.parentElement; if (!p || p.offsetParent === null || /^(TEXTAREA|INPUT|SCRIPT|STYLE|OPTION)$/.test(p.tagName)) continue;
        if (/(^|\\W)(null|undefined|NaN)(\\W|$)/.test(n.textContent)) out.push(n.textContent.trim().slice(0, 60)); } return out; })()`);
  }
  popup() { return this.ev(`(() => { const ps = [...document.querySelectorAll('#popups .popup')]; const p = ps[ps.length - 1]; if (!p) return null;
    return { title: (p.querySelector('.pane-head .title') || {}).textContent || '', text: (p.querySelector('.body') || {}).textContent || '', buttons: [...p.querySelectorAll('.acts button')].map(b => b.textContent.trim()) }; })()`); }
  toast() { return this.ev(`(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; })()`); }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    if (!r.result) return null;
    const file = path.join(this.runDir, 'shots', name.replace(/[^\w.-]+/g, '_') + '.png');
    fs.writeFileSync(file, Buffer.from(r.result.data, 'base64')); return file;
  }

  /* ---------- aiming ---------- */
  // sel is a JavaScript expression that yields an element (or [x, y] in page pixels)
  async point(sel, { dx, dy } = {}) {
    const p = await this.ev(`(() => { const e = (${sel}); if (!e) return null; if (Array.isArray(e)) return e;
      if (e.scrollIntoView) e.scrollIntoView({ block: 'center', inline: 'nearest' }); const q = e.getBoundingClientRect(); if (!q.width || !q.height) return null;
      return [q.left + (${dx ?? 'null'} ?? q.width / 2), q.top + (${dy ?? 'null'} ?? q.height / 2)]; })()`);
    if (!p) throw new Error('Not on screen: ' + sel.slice(0, 120));
    return p;
  }
  // a frame on a track of the visible timeline (the one in the given pane title, or the first visible one)
  async tlPoint(frame, trackId, { pane } = {}) {
    return this.ev(`(() => { const tls = [...document.querySelectorAll('.tl')].filter(t => t.offsetParent && t.geom); const tl = ${pane ? `tls.find(t => (t.closest('.pane') || {}).textContent.startsWith(${JSON.stringify(pane)}))` : 'null'} || tls[tls.length - 1];
      if (!tl) return null; const g = tl.geom(), c = tl.querySelector('canvas').getBoundingClientRect(), row = g.rows.find(r => r.id === ${JSON.stringify(trackId)});
      if (!row) return null; return [c.left + (${frame} - g.scrollF) * g.ppf, c.top + row.y + row.h / 2]; })()`);
  }

  /* ---------- real input ---------- */
  mods(m = '') { return m.split('+').filter(Boolean).reduce((s, k) => s | (MOD_BITS[k] || 0), 0); }
  async move(x, y, buttons = 0, modifiers = 0) { await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons, modifiers, button: buttons & 2 ? 'right' : buttons & 1 ? 'left' : 'none' }); } // a held button must be named, or no drag starts
  async press(x, y, { button = 'left', mods = '', clickCount = 1 } = {}) {
    const modifiers = this.mods(mods), buttons = button === 'right' ? 2 : 1;
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons, clickCount, modifiers });
  }
  async release(x, y, { button = 'left', mods = '', clickCount = 1 } = {}) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount, modifiers: this.mods(mods) });
  }
  async click(sel, o = {}) {
    const [x, y] = Array.isArray(sel) ? sel : await this.point(sel, o);
    await this.move(x, y, 0, this.mods(o.mods)); await this.press(x, y, o); await wait(o.hold ?? 60); await this.release(x, y, o); await wait(o.after ?? 250);
  }
  async dblclick(sel, o = {}) {
    const [x, y] = Array.isArray(sel) ? sel : await this.point(sel, o);
    await this.move(x, y);
    for (const n of [1, 2]) { await this.press(x, y, { ...o, clickCount: n }); await wait(40); await this.release(x, y, { ...o, clickCount: n }); await wait(70); }
    await wait(o.after ?? 300);
  }
  rightClick(sel, o = {}) { return this.click(sel, { ...o, button: 'right' }); }
  async drag(from, to, o = {}) {
    const a = Array.isArray(from) ? from : await this.point(from), b = Array.isArray(to) ? to : await this.point(to), steps = o.steps ?? 12, m = this.mods(o.mods);
    await this.move(a[0], a[1], 0, m); await this.press(a[0], a[1], o); await wait(60);
    for (let i = 1; i <= steps; i++) { await this.move(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps, 1, m); await wait(o.stepMs ?? 16); }
    await wait(60); await this.release(b[0], b[1], o); await wait(o.after ?? 300);
  }
  async wheel(sel, deltaY, o = {}) {
    const [x, y] = Array.isArray(sel) ? sel : await this.point(sel);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: o.deltaX || 0, deltaY, modifiers: this.mods(o.mods) }); await wait(o.after ?? 250);
  }
  async key(combo, o = {}) {
    const parts = combo.toLowerCase().split('+'), name = combo.endsWith('++') ? '+' : parts.pop(), mods = parts.filter(p => MOD_BITS[p]);
    const shift = mods.includes('shift'), modifiers = mods.reduce((s, k) => s | MOD_BITS[k], 0);
    let key, code, vk;
    if (NAMED[name]) [key, code, vk] = NAMED[name];
    else if (/^[a-z]$/.test(name)) { key = shift ? name.toUpperCase() : name; code = 'Key' + name.toUpperCase(); vk = name.toUpperCase().charCodeAt(0); }
    else if (/^[0-9]$/.test(name)) { key = shift ? SHIFTED_DIGIT[+name] : name; code = 'Digit' + name; vk = 48 + +name; }
    else throw new Error('Unknown key ' + combo);
    const printable = key.length === 1 && !mods.includes('ctrl') && !mods.includes('alt');
    await this.send('Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, text: printable ? key : undefined, unmodifiedText: printable ? key : undefined });
    await wait(o.hold ?? 30);
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
    await wait(o.after ?? 200);
  }
  async type(text) { await this.send('Input.insertText', { text }); await wait(150); }
  // a popup focuses its first field on a short timer, which lags when the machine is busy: wait for it before typing over the text
  async typeIntoPopup(text) {
    await this.waitFor(`document.activeElement && document.activeElement.closest('#popups') && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)`, 4000, 50);
    await this.key('ctrl+a'); await this.type(text);
  }
  async focusField(sel) { await this.click(sel); await this.key('ctrl+a'); }
  // drag and drop inside the page (an HTML drag, such as a media pool clip onto the timeline): the browser hands over the drag's
  // data when the mouse starts dragging, and the drop is delivered at the target, as Chromium's own test tools do it
  async dragDrop(from, to, o = {}) {
    try { return await this.dragDropOnce(from, to, o); }
    catch (e) { if (!/did not start/.test(e.message)) throw e; this.events.push({ kind: 'note', text: 'a drag did not start on the first try; it was tried again' }); await wait(800); return this.dragDropOnce(from, to, o); }
  }
  async dragDropOnce(from, to, { mods = '' } = {}) {
    const a = Array.isArray(from) ? from : await this.point(from), b = Array.isArray(to) ? to : await this.point(to);
    await this.send('Input.setInterceptDrags', { enabled: true });
    let data = null; const grab = m => { if (m.method === 'Input.dragIntercepted') data = m.params.data; }; this.listeners.push(grab);
    await this.ev(`(() => { window.__qaSrc = document.elementFromPoint(${a[0]}, ${a[1]}); window.__qaDs = 0; if (!window.__qaDsOn) { window.__qaDsOn = 1; addEventListener('dragstart', () => window.__qaDs++, true); } return 1; })()`).catch(() => {});
    await this.move(a[0], a[1]); await this.press(a[0], a[1]); await wait(60);
    for (let i = 1; i <= 8 && !data; i++) { await this.move(a[0] + i * 4, a[1] + i * 3, 1); await wait(40); }
    { const k = this.listeners.indexOf(grab); if (k >= 0) this.listeners.splice(k, 1); }
    if (!data) { await this.release(a[0], a[1]); await this.send('Input.setInterceptDrags', { enabled: false }); const under = await this.ev(`(() => { const e = document.elementFromPoint(${a[0]}, ${a[1]}); return (e ? e.tagName + '.' + e.className + ' ' + (e.textContent || '').trim().slice(0, 30) : 'nothing') + '; the pressed element ' + (window.__qaSrc && window.__qaSrc.isConnected ? 'stayed' : 'was replaced') + '; dragstart events ' + window.__qaDs; })()`).catch(() => '?'); throw new Error(`The drag did not start (at ${a.map(Math.round)}: ${under})`); }
    const modifiers = this.mods(mods);
    for (const type of ['dragEnter', 'dragOver', 'drop']) { await this.send('Input.dispatchDragEvent', { type, x: b[0], y: b[1], data, modifiers }); await wait(80); }
    await this.release(b[0], b[1]); await this.send('Input.setInterceptDrags', { enabled: false }); await wait(400);
  }
  // files dropped from Explorer onto an element
  async dropFiles(sel, files) {
    const [x, y] = await this.point(sel), data = { items: [], files, dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) { await this.send('Input.dispatchDragEvent', { type, x, y, data, modifiers: 0 }); await wait(80); }
    await wait(500);
  }

  /* ---------- app furniture ---------- */
  async page(label) { await this.click(`[...document.querySelectorAll('#page-tabs .tab')].find(t => t.textContent.trim() === ${JSON.stringify(label)})`); await wait(500); }
  async panel(label) { await this.click(`[...document.querySelectorAll('#panel-tabs .pt')].find(t => t.textContent.trim() === ${JSON.stringify(label)})`); }
  button(text, scope = 'document') { return `[...${scope}.querySelectorAll('button')].find(b => b.offsetParent && (b.textContent.trim() === ${JSON.stringify(text)} || b.title === ${JSON.stringify(text)}))`; }
  async menu(label) {
    const ok = await this.ev(`!!document.querySelector('.menu')`);
    if (!ok) throw new Error('No menu is open');
    await this.click(`[...document.querySelectorAll('.menu button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)}))`);
  }
  async popupButton(label) { await this.click(`(() => { const ps = [...document.querySelectorAll('#popups .popup')]; const p = ps[ps.length - 1]; return p && [...p.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); })()`); }
  async closePopups(n = 6) { for (let i = 0; i < n; i++) { const p = await this.popup(); if (!p) return; await this.click(`(() => { const ps = [...document.querySelectorAll('#popups .popup')]; return ps[ps.length - 1].querySelector('.pane-head button'); })()`); } }
  // native file dialogs can't be driven from inside the page, so a test sets their answers (marked "dialog answered" in the report)
  // queues the answer for the next open dialog (a list of paths) and/or the next save dialog (a path)
  async answerDialogs({ open, save } = {}) {
    return this.main(`(() => { const q = globalThis.__qa; ${open ? `q.open.push(${JSON.stringify(open)});` : ''} ${save ? `q.save.push(${JSON.stringify(save)});` : ''} return 'queued'; })()`);
  }
  // dialogs that came up with no answer queued since the last call (they were cancelled). Always an array: a failed read or no
  // reply within 5 s comes back as one 'ERR ...' entry, not as the characters of a message or as a hang
  async unanswered() {
    try {
      const r = await Promise.race([this.main(`globalThis.__qa ? globalThis.__qa.unanswered.splice(0) : []`),
        wait(5000).then(() => 'ERR no reply from the main process within 5 s')]);
      if (Array.isArray(r)) return r;
      return typeof r === 'string' && r ? [r] : [];
    } catch (e) { return [`ERR ${e.message}`]; }
  }
}
