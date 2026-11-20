// Chapter 10, AI tools and agents: Smart Reframe and Super Scale on the recording, and a real MCP agent session against the
// test copy's agent server (its port and key from agent.json in the copy's own settings folder).
import fs from 'node:fs';
import path from 'node:path';
import { BTN, ITEM, drop, wait } from './_lib.mjs';

let MCP = 'http://127.0.0.1:47899/mcp', KEY = ''; // set from the test copy's agent.json in the check
async function rpc(method, params, sid) {
  const r = await fetch(MCP, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${KEY}`, ...(sid ? { 'Mcp-Session-Id': sid } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }) });
  const txt = await r.text(), line = txt.split('\n').find(l => l.startsWith('data:')); const body = JSON.parse(line ? line.slice(5) : txt);
  return { body, sid: r.headers.get('mcp-session-id') || sid };
}
export default {
  chapter: '10', title: 'AI Tools and AI Agents',
  async setup(t) {
    await t.page('Edit'); await drop(t, [t.media]); await t.dragDrop(ITEM(path.basename(t.media)), await t.tlPoint(0, 'V1'));
    await t.ev(`(() => { const c = App.tl().clips.find(x => App.track(x.track).kind === 'video'), f = App.fps(); App.commit('qa', () => { for (const x of App.tl().clips) { x.in = Math.round(${t.faces} * f); x.dur = Math.round(8 * f); } /* the deploy-screen portrait is at about 1470 to 1481 s */ }); return 1; })()`);
  },
  cases: [
    ['10-6a', 'Smart Reframe follows faces (vertical project)', async t => {
      await t.ev(`(() => { App.project.width = 1080; App.project.height = 1920; App.emit('project'); return 1; })()`);
      const c = await t.ev(`App.tl().clips.find(x => App.track(x.track).kind === 'video')`); await t.rightClick(await t.tlPoint(c.start + 10, c.track)); await t.menu('Smart Reframe');
      t.expect(await t.waitFor(`/Reframed|No faces/.test(document.getElementById('toast').textContent)`, 10 * 60000, 2000), 'Smart Reframe never finished'); t.note(await t.toast());
      await t.ev(`(() => { App.project.width = 1920; App.project.height = 1080; App.emit('project'); return 1; })()`);
    }, { timeout: 11 * 60000 }],
    ['10-6b', 'Super Scale 2x on two seconds', async t => {
      await t.ev(`(() => { const f = App.fps(); App.commit('qa', () => { for (const x of App.tl().clips) x.dur = Math.round(2 * f); }); return 1; })()`); // about a percent a minute on eight seconds, so two
      const c = await t.ev(`App.tl().clips.find(x => App.track(x.track).kind === 'video')`); await t.rightClick(await t.tlPoint(c.start + 10, c.track)); await t.menu('Super Scale');
      const p = await t.popup(); t.expect(p && /Super scale/.test(p.title), 'No Super Scale dialog'); await t.popupButton(p.buttons.find(b => /2/.test(b)) || p.buttons[0]);
      t.expect(await t.waitFor(`/Super Scale|stopped|Hardware/.test(document.getElementById('toast').textContent + ((document.querySelector('#popups .popup') || {}).textContent || ''))`, 40 * 60000, 3000), 'Super Scale never finished'); t.note(await t.toast());
    }, { timeout: 41 * 60000 }],
    ['10-9 to 10-15', 'An AI agent: connect, read the project, add a marker, undo', async t => {
      const ag = JSON.parse(fs.readFileSync(path.join(t.runDir, 'userdata', 'agent.json'), 'utf8')); MCP = `http://127.0.0.1:${ag.port}/mcp`; KEY = ag.token;
      t.expect((await fetch(MCP, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status === 401, 'The agent server answered without its key');
      let s = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'qa', version: '1' } });
      t.expect(s.body.result, 'The agent port did not answer initialize');
      const list = await rpc('tools/list', {}, s.sid); const tools = list.body.result.tools.map(x => x.name); t.note(`${tools.length} tools`);
      t.expect(tools.length >= 37 && tools.includes('get_timeline') && tools.includes('undo'), `Tools: ${tools.join(',')}`);
      const ov = await rpc('tools/call', { name: 'project_overview', arguments: {} }, s.sid); t.expect(JSON.stringify(ov.body).includes('fps'), 'project_overview gave nothing');
      const n = await t.ev('App.tl().markers.length'); await rpc('tools/call', { name: 'add_markers', arguments: { markers: [{ frame: 30, name: 'From the agent' }] } }, s.sid); await wait(500);
      t.expect((await t.ev('App.tl().markers.length')) === n + 1, 'add_markers added no marker');
      await rpc('tools/call', { name: 'undo', arguments: {} }, s.sid); await wait(500); t.expect((await t.ev('App.tl().markers.length')) === n, 'The agent undo did not undo');
      await t.click(BTN('Project manager')); await t.click(BTN('Connect AI agent...')); const p = await t.popup(); t.expect(p && /Connect an AI agent/.test(p.title), 'The connect window did not open'); await t.closePopups(); await t.closePopups();
    }]
  ]
};
