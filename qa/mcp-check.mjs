// Checks how AI agents reach ClipWorks, without the app (no Electron, no window):   node qa/mcp-check.mjs
// The real server (mcp-agent.js) with a stand-in for the page's tools, the real bridge (mcp-stdio.js) run by Node, ClipWorks' entry
// and the setup to copy, and install.json as BaseWorks writes it. Everything happens in a temp folder that is removed at the
// end: this computer's AI apps, ClipWorks' own settings and any running copy are never read or changed.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AG = require(path.join(ROOT, 'mcp-agent.js')), SHIM = path.join(ROOT, 'mcp-stdio.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bfs-mcp-check-')), AGENT = path.join(TMP, 'agent.json');
let failed = 0; const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failed++; };
const TOOLS = [{ name: 'project_overview', description: 'stand-in', inputSchema: { type: 'object', properties: {} } }];
const call = async (method, params) => method === 'list' ? { tools: TOOLS } : { content: [{ type: 'text', text: `ran ${params.name}` }] };
const opts = port => ({ agentFile: AGENT, port, version: '0.0.0-check', launch: [], call });
const readAgent = () => JSON.parse(fs.readFileSync(AGENT, 'utf8'));
const req = (port, p, { method = 'GET', headers = {}, body } = {}) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, s => { let d = ''; s.on('data', c => { d += c; }); s.on('end', () => res({ status: s.statusCode, text: d, headers: s.headers })); });
  r.on('error', rej); r.end(body);
});
const rpc = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params });
// The bridge as an AI app runs it: ask() sends lines and waits (up to 45 s) for the answers with those ids; end() closes stdin
// and gives the exit code.
function bridge(env, shim = SHIM) {
  const p = spawn(process.execPath, [shim], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const answers = [], exited = new Promise(r => p.on('exit', r)); let out = '', err = '';
  p.stdout.on('data', d => { out += d; let i; while ((i = out.indexOf('\n')) >= 0) { const l = out.slice(0, i); out = out.slice(i + 1); if (l.trim()) answers.push(JSON.parse(l)); } });
  p.stderr.on('data', d => { err += d; });
  return { answers, err: () => err, end: () => { p.stdin.end(); return exited; },
    async ask(msgs, ids) { for (const m of msgs) p.stdin.write(JSON.stringify(m) + '\n');
      for (const until = Date.now() + 45000; !ids.every(id => answers.some(a => a.id === id)) && Date.now() < until;) await new Promise(r => setTimeout(r, 50));
      return Object.fromEntries(ids.map(id => [id, answers.find(a => a.id === id) || {}])); } };
}
const closeServer = s => new Promise(r => { s.closeAllConnections(); s.close(() => r()); });
const TOOLS_FILE = AG.toolsFileFor(AGENT), readTools = () => { try { return JSON.parse(fs.readFileSync(TOOLS_FILE, 'utf8')); } catch (e) { return null; } };
const until = async (test, ms = 3000) => { for (const t = Date.now() + ms; !test() && Date.now() < t;) await new Promise(r => setTimeout(r, 50)); return test(); };
// The stand-in for ClipWorks that the bridge opens: it notes each start in launches.txt at once, and runs the real server 1.5 s later.
const LAUNCHES = path.join(TMP, 'launches.txt'), launches = () => { try { return fs.readFileSync(LAUNCHES, 'utf8').split('\n').filter(Boolean).map(Number); } catch (e) { return []; } };
const INIT = (id, v = '2025-06-18') => rpc(id, 'initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'check', version: '1' } });
const stopStandIns = async () => { for (const pid of launches()) { try { process.kill(pid); } catch (e) {} } await new Promise(r => setTimeout(r, 400)); };

const EMPTY_LISTS = [['prompts/list', { prompts: [] }], ['resources/list', { resources: [] }], ['resources/templates/list', { resourceTemplates: [] }], ['logging/setLevel', {}], ['completion/complete', { completion: { values: [] } }]];
try {
  /* ---- the tool list a build ships with ---- */
  const src = AG.toolsFromSource(ROOT, '9.9.9'), names = src.tools.map(x => x.name), pageTools = (fs.readFileSync(path.join(ROOT, 'src', 'mcp.js'), 'utf8').match(/\{ name: '[a-z_]+', description:/g) || []).length;
  check(src.version === '9.9.9' && src.name === 'clipworks' && /video editor/.test(src.instructions) && Object.keys(src).join() === 'version,name,instructions,tools', `the shipped list: { version, name, instructions, tools } (${Object.keys(src).join(', ')})`);
  check(src.tools.length >= 37 && src.tools.length === pageTools && ['project_overview', 'get_timeline', 'undo', 'render'].every(n => names.includes(n)), `made from the page's own tools: ${src.tools.length} (src/mcp.js defines ${pageTools})`);
  check(src.tools.every(x => Object.keys(x).join() === 'name,description,inputSchema' && x.inputSchema.type === 'object'), 'each tool as tools/list gives it: name, description, inputSchema (no code)');
  const shipped = path.join(TMP, 'shipped'); fs.mkdirSync(shipped); fs.writeFileSync(path.join(shipped, AG.DEFAULT_TOOLS_FILE), JSON.stringify({ version: '1.0', name: 'clipworks', instructions: 'x', tools: [{ name: 'shipped_tool' }] }));
  check(AG.defaultTools(shipped, '9.9.9').tools[0].name === 'shipped_tool' && AG.defaultTools(ROOT, '9.9.9').tools.length === src.tools.length, 'a build answers with its shipped file; a copy run from the project folder makes the list from src/mcp.js');

  /* ---- the server is stateless: Works Connector may have answered initialize itself while ClipWorks was closed ---- */
  { const sf = path.join(TMP, 'stateless', 'agent.json'), s = await AG.startServer({ agentFile: sf, port: 0, version: '0.0.0-check', launch: [], call }), e = s.endpoint;
    const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${e.token}`, 'X-Works-Client': 'Claude Code' }; // as the connector sends them, no Mcp-Session-Id
    let x = await req(e.port, '/mcp', { method: 'POST', headers: H, body: JSON.stringify(rpc(1, 'tools/call', { name: 'project_overview', arguments: {} })) });
    check(x.status === 200 && JSON.parse(x.text).result.content[0].text === 'ran project_overview' && !x.headers?.['mcp-session-id'], `stateless: the first request a fresh server gets is a tools/call (no initialize, no session id) and it works (${x.status})`);
    x = await req(e.port, '/mcp', { method: 'POST', headers: H, body: JSON.stringify(rpc(2, 'tools/list')) });
    check(x.status === 200 && JSON.parse(x.text).result.tools.map(t => t.name).join() === 'project_overview', 'stateless: tools/list with no initialize works');
    x = await req(e.port, '/health', { headers: { Authorization: H.Authorization, 'X-Works-Client': 'Codex' } });
    check(x.status === 200 && JSON.parse(x.text).app === 'clipworks', `/health with the key and X-Works-Client (as the connector asks): ${x.status}`);
    await closeServer(s.server); }

  /* ---- the server ---- */
  const busy = http.createServer(); await new Promise(r => busy.listen(0, '127.0.0.1', r)); const busyPort = busy.address().port; // another program on the preferred port
  const a = await AG.startServer(opts(busyPort)), ep = a.endpoint;
  check(!!a.server && ep.port !== busyPort, `port taken by another program: a free one is used (${ep && ep.port})`);
  const j = readAgent();
  check(j.port === ep.port && typeof j.token === 'string' && j.token.length >= 32 && j.pid === process.pid && j.version === '0.0.0-check' && Array.isArray(j.launch), 'agent.json written: port, token (>= 32 chars), pid, version, launch');
  let r = await req(ep.port, '/health');
  check(r.status === 200 && JSON.parse(r.text).app === 'clipworks', `/health answers without a key (${r.status} ${r.text})`);
  const init = JSON.stringify(rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } }));
  r = await req(ep.port, '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: init });
  check(r.status === 401, `/mcp without the key: ${r.status}`);
  r = await req(ep.port, '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + 'x'.repeat(43) }, body: init });
  check(r.status === 401, `/mcp with a wrong key: ${r.status}`);
  r = await req(ep.port, '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.token}` }, body: init });
  check(r.status === 200 && JSON.parse(r.text).result.serverInfo.name === 'clipworks', `/mcp with the key: ${r.status}`);
  r = await req(ep.port, '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.token}`, Origin: 'https://example.com' }, body: init });
  check(r.status === 403, `a browser (Origin header) is refused: ${r.status}`);
  r = await req(ep.port, '/health', { headers: { Host: `evil.example:${ep.port}` } });
  check(r.status === 403, `another host name is refused: ${r.status}`);
  const post = async body => JSON.parse((await req(ep.port, '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.token}` }, body: JSON.stringify(body) })).text);
  for (const [m, want] of EMPTY_LISTS) { const a = await post(rpc(11, m, m === 'logging/setLevel' ? { level: 'info' } : {})); check(JSON.stringify(a.result) === JSON.stringify(want), `ClipWorks open: ${m} -> ${JSON.stringify(a.result)}`); }
  let a2 = await post(rpc(12, 'server/discover')); check(a2.error && a2.error.code === -32601, `ClipWorks open: an unknown method -> ${JSON.stringify(a2.error)}`);
  a2 = await post([rpc(13, 'prompts/list'), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc(14, 'resources/list')]);
  check(Array.isArray(a2) && a2.length === 2 && a2[0].result.prompts && a2[1].result.resources, 'ClipWorks open: a batch gets one answer per request');
  check(await until(() => { const t = readTools(); return t && t.version === '0.0.0-check' && t.name === 'clipworks' && !!t.instructions && JSON.stringify(t.tools) === JSON.stringify(TOOLS); }), 'agent-tools.json written once listening: { version, name, instructions, tools as tools/list gives them }');
  const before = fs.readFileSync(AGENT, 'utf8'), b = await AG.startServer(opts(ep.port));
  check(!b.server && /Another copy/.test(b.note) && fs.readFileSync(AGENT, 'utf8') === before, `a second copy leaves the port and agent.json alone (${b.note})`);

  /* ---- the bridge, ClipWorks open: everything goes through ---- */
  fs.writeFileSync(TOOLS_FILE, JSON.stringify({ version: 'old', tools: [{ name: 'old_tool' }] })); // a kept list that is out of date
  let br = bridge({ WORKS_STUDIO_AGENT_FILE: AGENT, WORKS_STUDIO_LAUNCH: '[]' });
  let A = await br.ask([INIT(1), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc(2, 'tools/list'), rpc(3, 'tools/call', { name: 'project_overview', arguments: {} })], [1, 2, 3]);
  let code = await br.end();
  check(A[1].result && A[1].result.serverInfo.version === '0.0.0-check', 'ClipWorks open: initialize goes to ClipWorks');
  check(A[2].result && A[2].result.tools.map(x => x.name).join() === 'project_overview' && readTools().version === '0.0.0-check', 'ClipWorks open: tools/list is ClipWorks\'s (not the kept list), and the kept list is rewritten to match');
  check(A[3].result && A[3].result.content[0].text === 'ran project_overview', 'ClipWorks open: tools/call');
  check(br.answers.length === 3 && code === 0, `bridge: one answer per request, none for the notification, exits 0 when stdin closes (code ${code})`);
  TOOLS.push({ name: 'added_tool', description: 'stand-in', inputSchema: { type: 'object', properties: {} } });
  r = await req(ep.port, '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ep.token}` }, body: JSON.stringify(rpc(4, 'tools/list')) });
  check(r.status === 200 && readTools().tools.map(x => x.name).join() === 'project_overview,added_tool', 'agent-tools.json rewritten when the tool list changes');
  await closeServer(a.server); await closeServer(busy);
  const c = await AG.startServer(opts(0));
  check(c.endpoint.token === ep.token, 'the key is kept from agent.json when the app starts again');
  await closeServer(c.server);

  /* ---- the bridge, ClipWorks closed ---- */
  br = bridge({ WORKS_STUDIO_AGENT_FILE: AGENT, WORKS_STUDIO_LAUNCH: '[]' });
  A = await br.ask([rpc(7, 'tools/call', { name: 'project_overview', arguments: {} })], [7]); await br.end();
  check(A[7].error && /not open/.test(A[7].error.message) && /\[clipworks-mcp\].*not open/.test(br.err()), `a tool call with no way to start ClipWorks: a clear error (${A[7].error && A[7].error.message})`);
  const fake = path.join(TMP, 'stand-in-studio.cjs'), LAUNCH_ENV = { WORKS_STUDIO_AGENT_FILE: AGENT, WORKS_STUDIO_LAUNCH: JSON.stringify([process.execPath, fake]) };
  fs.writeFileSync(fake, `require('fs').appendFileSync(${JSON.stringify(LAUNCHES)}, process.pid + '\\n');
const AG = require(${JSON.stringify(path.join(ROOT, 'mcp-agent.js'))});
setTimeout(() => AG.startServer({ agentFile: process.env.WORKS_STUDIO_AGENT_FILE, port: 0, version: 'stand-in', launch: [],
  call: async (m, p) => m === 'list' ? { tools: [{ name: 'stand_in_tool', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: 'stand-in ran ' + p.name }] } }), 1500);
setTimeout(() => process.exit(0), 60000); // never outlives the check
`);
  // A tool list kept: an AI app starting a session opens nothing; its first tool call opens ClipWorks.
  const kept = readTools(), agentBefore = fs.readFileSync(AGENT, 'utf8');
  br = bridge(LAUNCH_ENV);
  A = await br.ask([INIT(1), { jsonrpc: '2.0', method: 'notifications/initialized' }, rpc(2, 'ping'), rpc(3, 'tools/list'), INIT(4, '1999-01-01'),
    ...EMPTY_LISTS.map(([m], i) => rpc(20 + i, m, m === 'logging/setLevel' ? { level: 'info' } : {})), rpc(30, 'server/discover'),
    [rpc(31, 'prompts/list'), { jsonrpc: '2.0', method: 'notifications/cancelled', params: {} }, rpc(32, 'resources/list'), rpc(33, 'tools/list')]], [1, 2, 3, 4, 20, 21, 22, 23, 24, 30]);
  await new Promise(r => setTimeout(r, 1500)); // time for a start to show, had there been one
  for (const [i, [m, want]] of EMPTY_LISTS.entries()) check(A[20 + i].result && JSON.stringify(A[20 + i].result) === JSON.stringify(want), `ClipWorks closed: ${m} answered by the bridge (${JSON.stringify(A[20 + i].result)}), nothing started`);
  check(A[30].error && A[30].error.code === -32601 && /server\/discover/.test(A[30].error.message), `ClipWorks closed: an unknown method (server/discover) gets -32601 (${JSON.stringify(A[30].error)}), nothing started`);
  const batch = br.answers.find(x => Array.isArray(x));
  check(batch && batch.map(x => x.id).join() === '31,32,33' && batch[0].result.prompts && batch[1].result.resources && batch[2].result.tools.length === TOOLS.length, `ClipWorks closed: a batch without tools/call is answered element by element, the notification not (${batch && batch.map(x => x.id).join()})`);
  check(A[1].result && A[1].result.protocolVersion === '2025-06-18' && A[1].result.serverInfo.name === 'clipworks' && A[1].result.serverInfo.version === kept.version && A[1].result.capabilities.tools && !!A[1].result.instructions,
    `ClipWorks closed: the bridge answers initialize (the version asked for; serverInfo ${JSON.stringify(A[1].result && A[1].result.serverInfo)})`);
  check(A[4].result && A[4].result.protocolVersion === '2025-11-25', `ClipWorks closed: a version ClipWorks doesn't speak gets its newest (${A[4].result && A[4].result.protocolVersion})`);
  check(A[2].result && Object.keys(A[2].result).length === 0, 'ClipWorks closed: the bridge answers ping');
  check(A[3].result && JSON.stringify(A[3].result.tools) === JSON.stringify(kept.tools), `ClipWorks closed: the bridge answers tools/list from agent-tools.json (${A[3].result && A[3].result.tools.map(x => x.name).join()})`);
  check(launches().length === 0 && !/starting/.test(br.err()) && fs.readFileSync(AGENT, 'utf8') === agentBefore && br.answers.length === 11, `ClipWorks closed: nothing was started by any of them, and notifications got no answer (${br.answers.length} answers, ${launches().length} starts)`);
  let t0 = Date.now();
  A = await br.ask([rpc(5, 'tools/call', { name: 'project_overview', arguments: {} })], [5]);
  check(A[5].result && A[5].result.content[0].text === 'stand-in ran project_overview' && launches().length === 1 && /starting/.test(br.err()), `the first tool call starts ClipWorks and gets its real answer (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  code = await br.end(); await stopStandIns();
  // No tool list kept yet (a fresh install, ClipWorks never ran with agents): tools/list is the list the build ships with; still nothing starts.
  fs.rmSync(TOOLS_FILE, { force: true });
  const appCopy = path.join(TMP, 'app'); fs.mkdirSync(appCopy); // a build's bridge with its shipped list beside it
  for (const f of ['mcp-stdio.js', 'mcp-agent.js', 'package.json']) fs.copyFileSync(path.join(ROOT, f), path.join(appCopy, f));
  fs.copyFileSync(path.join(shipped, AG.DEFAULT_TOOLS_FILE), path.join(appCopy, AG.DEFAULT_TOOLS_FILE));
  br = bridge(LAUNCH_ENV, path.join(appCopy, 'mcp-stdio.js'));
  A = await br.ask([INIT(1), rpc(2, 'tools/list')], [1, 2]); await new Promise(r => setTimeout(r, 1000)); code = await br.end();
  check(A[1].result && A[1].result.serverInfo.version === require(path.join(ROOT, 'package.json')).version, `fresh install: the bridge answers initialize (this install's version, ${A[1].result && A[1].result.serverInfo.version})`);
  check(A[2].result && A[2].result.tools.map(x => x.name).join() === 'shipped_tool' && launches().length === 1 && code === 0, `fresh install: tools/list is the shipped list, and nothing starts (${launches().length - 1} starts)`);
  br = bridge(LAUNCH_ENV); A = await br.ask([rpc(3, 'tools/list')], [3]); await new Promise(r => setTimeout(r, 1000)); code = await br.end();
  check(A[3].result && A[3].result.tools.length === src.tools.length && launches().length === 1, `fresh install run from the project folder: tools/list from src/mcp.js (${A[3].result && A[3].result.tools.length} tools), nothing starts`);
  // A batch holding a tools/call: ClipWorks starts and the whole batch goes through.
  t0 = Date.now(); br = bridge(LAUNCH_ENV);
  A = await br.ask([[rpc(5, 'tools/list'), rpc(6, 'tools/call', { name: 'stand_in_tool', arguments: {} })]], []);
  for (const until2 = Date.now() + 45000; !br.answers.some(x => Array.isArray(x)) && Date.now() < until2;) await new Promise(r => setTimeout(r, 100));
  code = await br.end(); const b2 = br.answers.find(x => Array.isArray(x));
  check(b2 && b2.map(x => x.id).join() === '5,6' && b2[1].result.content[0].text === 'stand-in ran stand_in_tool' && launches().length === 2 && code === 0, `a batch with a tools/call starts ClipWorks and goes through (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  check(await until(() => (readTools() || {}).version === 'stand-in'), 'the started ClipWorks keeps its tool list for next time');

  /* ---- ClipWorks' entry and the setup to copy into an AI app (BaseWorks connects the AI apps themselves) ---- */
  const S = 'C:\\Users\\Alex\\Works AppData\\ClipWorks', CONN = 'C:\\Users\\Alex\\Works AppData\\Works Connector\\WorksConnector.exe', AGF = 'C:\\Users\\Alex\\AppData\\Roaming\\ClipWorks\\agent.json';
  const centry = AG.connectorEntry({ connector: CONN, agentFile: AGF, defaultTools: `${S}\\resources\\app\\${AG.DEFAULT_TOOLS_FILE}`, exe: `${S}\\ClipWorks.exe` });
  check(centry.command === CONN && JSON.stringify(centry.args) === JSON.stringify(['--app', 'clipworks', '--agent-file', AGF, '--default-tools', `${S}\\resources\\app\\agent-tools.default.json`, '--launch', `${S}\\ClipWorks.exe`]) && !('env' in centry),
    'the connector entry: command connectorPath, args --app clipworks --agent-file --default-tools --launch, no env');
  const exe = 'C:\\dev\\electron.exe', bentry = AG.serverEntry({ exe, shim: 'Z:\\ClipWorksSource\\mcp-stdio.js', agentFile: AGF, launch: [exe, 'Z:\\ClipWorksSource'] });
  check(bentry.command === exe && bentry.args.join() === 'Z:\\ClipWorksSource\\mcp-stdio.js' && bentry.env.ELECTRON_RUN_AS_NODE === '1' && bentry.env.WORKS_STUDIO_AGENT_FILE === AGF && JSON.parse(bentry.env.WORKS_STUDIO_LAUNCH)[1] === 'Z:\\ClipWorksSource',
    'without connectorPath (run from the project folder): the bridge entry, ClipWorks\' exe run directly with the agent file and launch');
  // TOML basic strings, arrays and numbers read as JSON, so each "key = value" line of a snippet reads back with JSON.parse
  const tomlKeys = text => Object.fromEntries(text.split('\n').filter(l => / = /.test(l)).map(l => [l.slice(0, l.indexOf(' = ')), JSON.parse(l.slice(l.indexOf(' = ') + 3))]));
  const sn = AG.snippets(centry, { port: 47811, token: 't'.repeat(43) }), tk = tomlKeys(sn.toml);
  check(JSON.stringify(JSON.parse(sn.json)) === JSON.stringify({ mcpServers: { 'clipworks': centry } }), 'JSON snippet: { mcpServers: { "clipworks": the entry } }');
  check(sn.toml.split('\n')[0] === '[mcp_servers.clipworks]' && sn.toml.split('\n').length === 5 && tk.command === CONN && JSON.stringify(tk.args) === JSON.stringify(centry.args) && tk.startup_timeout_sec === 30 && tk.tool_timeout_sec === 1800,
    'TOML snippet (Codex): one table as BaseWorks writes it, Windows paths escaped and read back the same, startup_timeout_sec = 30, tool_timeout_sec = 1800');
  const bt = AG.snippets(bentry).toml, btk = tomlKeys(bt);
  check(bt.includes('\n[mcp_servers.clipworks.env]\n') && btk.command === exe && btk.ELECTRON_RUN_AS_NODE === '1' && btk.WORKS_STUDIO_LAUNCH === bentry.env.WORKS_STUDIO_LAUNCH, 'TOML snippet of the bridge entry: its env table, the launch read back the same');
  check(sn.http.includes('http://127.0.0.1:47811/mcp') && sn.http.includes('Bearer ' + 't'.repeat(43)) && /not running/.test(AG.snippets(centry).http), 'HTTP snippet: the URL with its key; with no server running, it says so');

  /* ---- install.json as BaseWorks writes it, read each time Settings > AI AGENTS opens ---- */
  const IJ = path.join(TMP, 'ClipWorks', 'install.json'), SUITE = path.join(TMP, 'BaseWorks', 'BaseWorks.exe');
  fs.mkdirSync(path.dirname(IJ)); fs.mkdirSync(path.dirname(SUITE)); fs.writeFileSync(SUITE, ''); // a stand-in file, never run
  const sees = o => { fs.writeFileSync(IJ, typeof o === 'string' ? o : JSON.stringify(o, null, 2)); return AG.suiteStatus(IJ); };
  const base = { installed: '2026-10-18T00:00:00Z', dataFolder: path.join(TMP, 'work'), connectorPath: CONN };
  let ss = sees({ ...base, suitePath: SUITE, aiApps: ['Claude Code', 'Hermes'] });
  check(ss.suitePath === SUITE && ss.connected.join() === 'Claude Code,Hermes' && ss.managed === true && Object.keys(ss).join() === 'suitePath,connected,managed', `BaseWorks: where it is, the AI apps it connected, managed (${JSON.stringify(ss.connected)})`);
  ss = sees({ ...base, suitePath: SUITE, aiApps: [] });
  check(ss.suitePath === SUITE && ss.connected.length === 0, 'rewritten while ClipWorks runs (none connected now): read again, nothing kept from before');
  ss = sees({ ...base, suitePath: path.join(TMP, 'gone', 'BaseWorks.exe'), aiApps: 'Codex' });
  check(ss.suitePath === null && ss.connected.length === 0 && ss.managed, 'a suitePath not on disk reads as none, and aiApps that is not a list as none connected');
  ss = sees({ ...base, suitePath: 'BaseWorks.exe', aiApps: ['Codex', 3, null, ''] });
  check(ss.suitePath === null && ss.connected.join() === 'Codex', 'a relative suitePath reads as none; only names are kept from aiApps');
  ss = sees(base);
  check(ss.suitePath === null && ss.managed && ss.connected.length === 0, 'connectorPath without suitePath: managed, nothing to open');
  ss = sees({ installed: '2026-10-18T00:00:00Z', version: '0.1.9', desktop: true, startMenu: true });
  check(ss.suitePath === null && !ss.managed, 'installed by the setup program (no connectorPath): not managed');
  check([sees('{ not json'), sees('null'), AG.suiteStatus(path.join(TMP, 'none.json')), AG.suiteStatus(null)].every(x => x.suitePath === null && !x.managed && x.connected.length === 0),
    'a broken or missing install.json, and none at all (a copy run from the project folder): nothing');
} catch (e) { failed++; console.log(`FAIL  ${e.stack || e.message}`); }
finally {
  await stopStandIns(); fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
