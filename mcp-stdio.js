// ClipWorks' MCP bridge for AI apps that start a command (Claude Code, Codex, Claude Desktop, Cursor...), in a copy without
// BaseWorks: the setup to copy in Settings > AI AGENTS runs it with ClipWorks' own exe acting as Node (no install needed):
//   ELECTRON_RUN_AS_NODE=1  "ClipWorks.exe"  "<app folder>\mcp-stdio.js"
// Each JSON-RPC line on stdin goes to the open app's local MCP server with the key from agent.json, and each answer comes back as
// one line on stdout. Only an AI using a tool opens ClipWorks: while ClipWorks is closed the bridge answers everything else itself, as
// ClipWorks' server would (initialize, ping, tools/list from agent-tools.json, which ClipWorks keeps beside agent.json, or the list this
// build ships with, empty prompt and resource lists, -32601 for anything else) and ignores notifications. A tools/call (alone or in
// a batch) opens ClipWorks (up to 30 seconds) and goes through. Problems are told on stderr (stdout carries only the protocol), and a
// request that fails gets an error answer. It ends when stdin closes. (With BaseWorks, Works Connector does this job.)
//   WORKS_STUDIO_AGENT_FILE  the app's agent.json ({ port, token, launch }); default: %APPDATA%\ClipWorks\agent.json
//   WORKS_STUDIO_LAUNCH      the command that starts ClipWorks, as a JSON array (exe first); default: agent.json's launch
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const AG = require('./mcp-agent.js'); // beside this file in the app folder
const FILE = process.env.WORKS_STUDIO_AGENT_FILE || path.join(process.env.APPDATA || '', 'ClipWorks', 'agent.json'), TOOLS = AG.toolsFileFor(FILE);
let VERSION = ''; try { VERSION = require('./package.json').version; } catch (e) {} // this install's version, until ClipWorks has kept a tool list
const log = s => process.stderr.write(`[clipworks-mcp] ${s}\n`);
const out = v => process.stdout.write((typeof v === 'string' ? v : JSON.stringify(v)) + '\n');
const readEndpoint = () => { try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return typeof j.port === 'number' && typeof j.token === 'string' ? j : null; } catch (e) { return null; } };
// GET (no body) or POST to the app; a timeout only for /health (a tool such as a render may run for many minutes)
const request = (port, p, headers, body, timeout) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: p, method: body ? 'POST' : 'GET', timeout,
    headers: { Host: `127.0.0.1:${port}`, ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, res => {
    let d = ''; res.setEncoding('utf8'); res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, text: d })); });
  req.on('timeout', () => req.destroy(new Error('timed out'))); req.on('error', reject); req.end(body || undefined);
});
const alive = async ep => { if (!ep) return false; try { const r = await request(ep.port, '/health', {}, null, 2000); return r.status === 200 && JSON.parse(r.text).app === 'clipworks'; } catch (e) { return false; } };

// The open app's port and key; starts ClipWorks first when it isn't open (one start for any number of waiting requests).
let starting = null;
function ensureApp() {
  return starting || (starting = (async () => {
    const ep0 = readEndpoint(); if (await alive(ep0)) return ep0;
    let launch = []; try { launch = JSON.parse(process.env.WORKS_STUDIO_LAUNCH || '[]'); } catch (e) {}
    if (!Array.isArray(launch) || !launch.length) launch = ep0 && Array.isArray(ep0.launch) ? ep0.launch : [];
    if (!launch.length) throw new Error('ClipWorks is not open, and this bridge does not know where it is installed. Open ClipWorks, or copy its setup into this AI app again (Settings > AI AGENTS).');
    log(`ClipWorks is not open; starting ${launch.join(' ')}`);
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; // the exe must start as the app, not as Node
    let failed = null;
    spawn(launch[0], launch.slice(1), { cwd: path.dirname(launch[0]), detached: true, stdio: 'ignore', windowsHide: true, env }).on('error', e => { failed = e; }).unref();
    for (const until = Date.now() + 30000; Date.now() < until;) {
      await new Promise(r => setTimeout(r, 500));
      if (failed) throw new Error(`ClipWorks could not be started (${failed.message}). Open it, or copy its setup into this AI app again (Settings > AI AGENTS).`);
      const ep = readEndpoint(); if (await alive(ep)) return ep;
    }
    throw new Error('ClipWorks did not start within 30 seconds. Open it, then try again.');
  })().finally(() => { starting = null; }));
}

// The bridge's own answer to one message while ClipWorks is closed (never for tools/call, which needs ClipWorks): null for nothing to say.
const hasId = m => m && typeof m === 'object' && m.id !== undefined && m.id !== null;
function local(msg) {
  if (!hasId(msg)) return null; // notifications (and anything without an id) get no answer
  const ok = result => ({ jsonrpc: '2.0', id: msg.id, result }), err = (code, message) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
  if (typeof msg.method !== 'string') return err(-32600, 'Invalid request');
  let kept = null; try { const j = JSON.parse(fs.readFileSync(TOOLS, 'utf8')); if (Array.isArray(j.tools)) kept = j; } catch (e) {}
  if (msg.method === 'initialize') return ok(AG.initializeResult(msg.params, kept && kept.version || VERSION));
  if (msg.method === 'ping') return ok({});
  if (msg.method === 'tools/list') return ok({ tools: (kept || AG.defaultTools(__dirname, VERSION)).tools }); // a fresh install: the list it ships with
  const empty = AG.emptyAnswer(msg.method); if (empty) return ok(empty);
  return err(-32601, `Method not found: ${msg.method}`);
}

async function forward(line) {
  let msg; try { msg = JSON.parse(line); } catch (e) { return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const list = Array.isArray(msg) ? msg : [msg];
  try {
    let ep = readEndpoint(); if (!(await alive(ep))) ep = null;
    if (!ep) {
      if (!list.some(m => m && m.method === 'tools/call')) { const a = list.map(local).filter(Boolean); if (a.length) out(Array.isArray(msg) ? a : a[0]); return; } // ClipWorks closed and not needed
      ep = await ensureApp(); // an AI using a tool: ClipWorks opens
    }
    const r = await request(ep.port, '/mcp', { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${ep.token}` }, line);
    if (r.status === 202) return;
    if (r.status !== 200) { let why = ''; try { why = JSON.parse(r.text).error || ''; } catch (e) {} throw new Error(`ClipWorks refused the request (HTTP ${r.status})${why ? ': ' + why : ''}`); }
    if (r.text.trim()) out(r.text.trim());
  } catch (e) {
    log(e.message);
    const errs = list.filter(hasId).map(m => ({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: e.message } }));
    if (errs.length) out(Array.isArray(msg) ? errs : errs[0]);
  }
}

// Requests run side by side (a long render doesn't hold up the rest); each answer carries its request's id.
let buf = '', pending = 0, ended = false;
const done = () => { if (ended && !pending) process.stdout.write('', () => process.exit(0)); };
const send = l => { pending++; forward(l).finally(() => { pending--; done(); }); };
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) send(l); } });
process.stdin.on('end', () => { ended = true; if (buf.trim()) send(buf.trim()); buf = ''; done(); });
