// How AI agents reach ClipWorks, with no Electron in it so qa/mcp-check.mjs can run it under plain Node:
// - the local MCP server: 127.0.0.1 only, a key (Bearer token) on every MCP request, and agent.json in the app's settings folder
//   telling Works Connector (or the bridge, mcp-stdio.js) and VoxWorks the port and the key; beside it, agent-tools.json
//   keeps the tool list so an AI app that is only starting a session is answered without opening ClipWorks. A fresh install has the
//   list it ships with, agent-tools.default.json (made from the page's tools by scripts/package.js);
// - ClipWorks' entry for an AI app's MCP settings, for the setup to copy in Settings > AI AGENTS. With BaseWorks it starts Works
//   Connector (install.json's connectorPath), which opens ClipWorks only when an AI uses a tool; without it, ClipWorks' own exe runs the
//   bridge as Node. Connecting AI apps is BaseWorks' job (its AI APPS page): it writes this same entry for
//   every AI app it connects. install.json says where BaseWorks is and which AI
//   apps it connected ClipWorks to (suiteStatus).
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), vm = require('vm');
const NAME = 'clipworks';
const INSTRUCTIONS = 'Tools for the project open in ClipWorks (a video editor): read media, timelines, transcripts, frames and sound levels; edit, grade, mix, subtitle and render. Frames are timeline frames unless a tool says seconds. Every edit can be undone (undo tool or Ctrl+Z).';
// ClipWorks has no prompts, resources or completions: these are answered the same by its server and, while it is closed, by the bridge
const EMPTY = { 'prompts/list': { prompts: [] }, 'resources/list': { resources: [] }, 'resources/templates/list': { resourceTemplates: [] }, 'logging/setLevel': {}, 'completion/complete': { completion: { values: [] } } };
const emptyAnswer = method => Object.prototype.hasOwnProperty.call(EMPTY, method) ? EMPTY[method] : null;

const readText = p => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };
// written beside, then renamed over, so a reader never sees half a file
function writeAtomic(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true }); const tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, text);
  try { fs.renameSync(tmp, p); } catch (e) { fs.writeFileSync(p, text); fs.rmSync(tmp, { force: true }); }
}

/* ---------- the MCP server ---------- */
// The MCP versions ClipWorks speaks: a client asking for one of them gets it, else the newest. The bridge answers initialize the same way.
const PROTOCOLS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const initializeResult = (params, version) => ({ protocolVersion: PROTOCOLS.includes(params && params.protocolVersion) ? params.protocolVersion : PROTOCOLS[PROTOCOLS.length - 1],
  capabilities: { tools: {} }, serverInfo: { name: NAME, version }, instructions: INSTRUCTIONS });
// The tool list kept beside agent.json, and the one a build ships with: { version, name, instructions, tools } (tools exactly as
// tools/list gives them).
const toolsFileFor = agentFile => path.join(path.dirname(agentFile), 'agent-tools.json');
const DEFAULT_TOOLS_FILE = 'agent-tools.default.json'; // beside main.js in a build (resources/app)
const toolList = (version, tools) => ({ version, name: NAME, instructions: INSTRUCTIONS, tools });
// The list from the page's own tool definitions (src/mcp.js run without the app: it only defines its tools until a call comes), as
// its tools/list answer gives it.
function toolsFromSource(appDir, version) {
  let onCall = null, reply = null; const ctx = { host: { onMcpCall: f => { onCall = f; }, mcpReply: (id, r) => { reply = r; } } }; ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(appDir, 'src', 'mcp.js'), 'utf8'), ctx, { filename: 'src/mcp.js' }); onCall('list', 'list');
  if (!reply || !Array.isArray(reply.tools) || !reply.tools.length) throw new Error('src/mcp.js gave no tool list');
  return toolList(version, JSON.parse(JSON.stringify(reply.tools)));
}
// The list a fresh install answers with: the shipped file, else (a copy run from the project folder) made from the page's tools
function defaultTools(appDir, version) {
  try { const j = JSON.parse(readText(path.join(appDir, DEFAULT_TOOLS_FILE))); if (j && Array.isArray(j.tools)) return j; } catch (e) {}
  try { return toolsFromSource(appDir, version); } catch (e) { return toolList(version, []); }
}
const sameKey = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// Whether the copy of ClipWorks that agent.json names (its port and process) is still open and serving.
const serving = prev => !prev || typeof prev.port !== 'number' ? Promise.resolve(false) : new Promise(res => {
  const req = http.get({ host: '127.0.0.1', port: prev.port, path: '/health', timeout: 1500 }, r => { let d = ''; r.on('data', c => { d += c; });
    r.on('end', () => { try { const j = JSON.parse(d); res(j.app === NAME && j.pid === prev.pid); } catch (e) { res(false); } }); });
  req.on('timeout', () => req.destroy()); req.on('error', () => res(false));
});
/* Starts the server. o: { agentFile, port (preferred), version, launch (the command that starts ClipWorks), call(method, params) (the
   page's answer: 'list' gives { tools }, 'call' a tool result; { error } when it can't) }. If another copy of ClipWorks is
   already serving agents (agent.json names it and it answers), this copy serves nothing and leaves agent.json to it. The key is
   kept from agent.json (so a key pasted into an HTTP client survives restarts), else made new. If another program has the port, a
   free one is used. Once listening, the tool list is written to agent-tools.json, and again whenever tools/list gives a different
   one. Returns { server, endpoint } or { note } when nothing was started. */
async function startServer(o) {
  let prev = null; try { prev = JSON.parse(readText(o.agentFile)); } catch (e) {}
  if (await serving(prev)) return { note: 'Another copy of ClipWorks is serving AI agents.' };
  const token = prev && typeof prev.token === 'string' && prev.token.length >= 32 ? prev.token : crypto.randomBytes(32).toString('base64url');
  const toolsFile = toolsFileFor(o.agentFile), saveTools = tools => { const text = JSON.stringify(toolList(o.version, tools));
    if (text !== readText(toolsFile)) try { writeAtomic(toolsFile, text); } catch (e) { console.warn('agent-tools.json:', e.message); } }; // only when it differs
  const handle = async m => {
    const ok = result => ({ jsonrpc: '2.0', id: m.id, result }), err = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    if (m.method === 'initialize') return ok(initializeResult(m.params, o.version));
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') { const r = await o.call('list'); if (r.error) return err(-32603, r.error); saveTools(r.tools); return ok({ tools: r.tools }); }
    if (m.method === 'tools/call') { const r = await o.call('call', m.params || {}); return r.error ? ok({ content: [{ type: 'text', text: r.error }], isError: true }) : ok(r); }
    const empty = emptyAnswer(m.method); if (empty) return ok(empty);
    return err(-32601, `Method not found: ${m.method}`);
  };
  let port = 0;
  // Only programs on this computer: the Host must be this server's own address and a browser (any Origin header) is refused,
  // which keeps web pages out (DNS rebinding included). /health needs no key; /mcp does.
  const server = http.createServer(async (req, res) => {
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    const host = String(req.headers.host || '').toLowerCase();
    if ((host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) || req.headers.origin) return send(403, { error: 'Only programs on this computer may call ClipWorks' });
    const url = (req.url || '').split('?')[0];
    if (url === '/health') return send(200, { ok: true, app: NAME, version: o.version, pid: process.pid });
    if (url !== '/mcp') return send(404, { error: 'Not found' });
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ') || !sameKey(auth.slice(7).trim(), token)) return send(401, { error: 'Missing or wrong key: use the token in ClipWorks\'s agent.json' });
    if (req.method !== 'POST') return send(405, { error: 'POST only' }, { Allow: 'POST' });
    let body = ''; for await (const c of req) { body += c; if (body.length > 20e6) return send(413, { error: 'Too large' }); }
    let msg; try { msg = JSON.parse(body); } catch (e) { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const list = Array.isArray(msg) ? msg : [msg], out = [];
    for (const m of list) if (m && m.id !== undefined && m.id !== null && m.method) out.push(await handle(m)); // notifications get no answer
    if (!out.length) { res.writeHead(202); return res.end(); }
    send(200, Array.isArray(msg) ? out : out[0]);
  });
  const listen = p => new Promise((res, rej) => { server.once('error', rej); server.listen(p, '127.0.0.1', () => { server.off('error', rej); res(server.address().port); }); });
  try { port = await listen(o.port); }
  catch (e) { if (e.code !== 'EADDRINUSE') return { note: `The agent server could not start: ${e.message}` }; port = await listen(0); }
  server.on('error', e => console.warn('MCP server:', e.message));
  const endpoint = { port, token, pid: process.pid, version: o.version, launch: o.launch };
  writeAtomic(o.agentFile, JSON.stringify(endpoint, null, 2));
  Promise.resolve(o.call('list')).then(r => { if (r && !r.error) saveTools(r.tools); }, () => {}); // not waited for: the page answers when it can
  return { server, endpoint };
}

/* ---------- ClipWorks' entry in an AI app's MCP settings ---------- */
// The entry with BaseWorks: Works Connector, told where ClipWorks' agent.json, shipped tool list and exe are (no env). BaseWorks
// writes the same one when it connects an AI app.
const connectorEntry = ({ connector, agentFile, defaultTools, exe }) => ({ command: connector, args: ['--app', 'clipworks', '--agent-file', agentFile, '--default-tools', defaultTools, '--launch', exe] });
// Without it (a copy run from the project folder): ClipWorks' exe runs the bridge as Node; the bridge finds the app through agent.json
// and starts it with launch.
const serverEntry = ({ exe, shim, agentFile, launch }) => ({ command: exe, args: [shim], env: { ELECTRON_RUN_AS_NODE: '1', WORKS_STUDIO_AGENT_FILE: agentFile, WORKS_STUDIO_LAUNCH: JSON.stringify(launch) } });
const tq = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"'; // a TOML basic string (Windows paths keep their backslashes)
// Codex's table. The connector (or bridge) starts in moments: 30 s to start, as Works Connector expects. Long tools (renders,
// Super Scale) may take many minutes. (Only Codex's entry carries the timeouts.)
const tomlBlock = e => { const env = Object.entries(e.env || {}); return [`[mcp_servers.${NAME}]`, `command = ${tq(e.command)}`, `args = [${e.args.map(tq).join(', ')}]`, 'startup_timeout_sec = 30', 'tool_timeout_sec = 1800',
  ...(env.length ? [`[mcp_servers.${NAME}.env]`, ...env.map(([k, v]) => `${k} = ${tq(v)}`)] : [])].join('\n'); };
// Copy-paste settings for any MCP client: JSON (most apps), TOML (Codex), or the URL with its key.
const snippets = (entry, ep) => ({ json: JSON.stringify({ mcpServers: { [NAME]: entry } }, null, 2), toml: tomlBlock(entry),
  http: ep ? `URL: http://127.0.0.1:${ep.port}/mcp (Streamable HTTP)\nHeader: Authorization: Bearer ${ep.token}\nOnly while ClipWorks is open; the bridge above also opens it.` : 'The agent server is not running in this copy of ClipWorks.' });

/* ---------- BaseWorks, as install.json beside the exe tells it ----------
   BaseWorks keeps suitePath (BaseWorks.exe; --ai-apps opens it on its AI APPS page) and aiApps (the AI apps
   ClipWorks is connected to, as BaseWorks last saw them) in the file, and rewrites it while ClipWorks runs, so it is read each time.
   file: null for a copy run from the project folder. Returns { suitePath (null when missing or not on disk), connected (names),
   managed (BaseWorks installed this copy: connectorPath is set) }. */
function suiteStatus(file) {
  let j = null; try { j = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null; } catch (e) {}
  if (typeof j !== 'object' || j === null) j = {};
  const abs = v => typeof v === 'string' && path.isAbsolute(v);
  return { suitePath: abs(j.suitePath) && fs.existsSync(j.suitePath) ? j.suitePath : null,
    connected: Array.isArray(j.aiApps) ? j.aiApps.filter(n => typeof n === 'string' && n) : [], managed: abs(j.connectorPath) };
}

module.exports = { NAME, initializeResult, emptyAnswer, toolsFileFor, DEFAULT_TOOLS_FILE, toolsFromSource, defaultTools, startServer, connectorEntry, serverEntry, snippets, suiteStatus };
