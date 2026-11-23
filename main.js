// ClipWorks main process: window, file access, and every ffmpeg/ffprobe call.
// All child processes are spawned hidden (no console windows) and killed on quit.
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, clipboard } = require('electron');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const https = require('https');

// Settings, cache, models and agent.json live in %APPDATA%\ClipWorks, set here rather than taken from package.json's name
// (other programs, such as VoxWorks' Send to ClipWorks, read agent.json there). A --user-data-dir given on the command line
// (the QA driver's own folder) is left alone.
if (!process.argv.some(a => a.startsWith('--user-data-dir='))) app.setPath('userData', path.join(app.getPath('appData'), 'ClipWorks'));

// Media is served through bfmedia:// rather than file:// so that paths longer than 260 characters still load
// (Node opens them), seeking works (range requests), and CORS headers let WebGL and Web Audio read the frames.
protocol.registerSchemesAsPrivileged([{ scheme: 'bfmedia', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }]);
const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.cube': 'text/plain' };
function serveMedia(req) {
  const p = new URL(req.url).searchParams.get('p');
  let size; try { size = fs.statSync(p).size; } catch (e) { return new Response('Not found', { status: 404 }); }
  const head = { 'Content-Type': MIME[path.extname(p).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
  if (m && size > 0) {
    let start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
    let end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size) return new Response(null, { status: 416, headers: { ...head, 'Content-Range': `bytes */${size}` } });
    return new Response(Readable.toWeb(fs.createReadStream(p, { start, end })), { status: 206, headers: { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(p)), { status: 200, headers: { ...head, 'Content-Length': String(size) } });
}

// ffmpeg: the copy shipped with a packaged build (resources/bin), else bin/ beside main.js, else the one on PATH
const bundled = n => [path.join(process.resourcesPath || '', 'bin', n), path.join(__dirname, 'bin', n)].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const FFMPEG = process.env.WORKS_FFMPEG || bundled('ffmpeg.exe') || 'ffmpeg';
const FFPROBE = process.env.WORKS_FFPROBE || bundled('ffprobe.exe') || 'ffprobe';
const CACHE = path.join(app.getPath('userData'), 'cache');
fs.mkdirSync(CACHE, { recursive: true });
// render scratch folders (graph files, compound pre-renders) left by a render that was cut off by quitting; no render outlives the app
for (const d of fs.readdirSync(CACHE)) if (d.startsWith('render_')) fs.rmSync(path.join(CACHE, d), { recursive: true, force: true });

const children = new Set();
let win = null;

function run(cmd, args, { onStdout, onStderr, env } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) });
    children.add(p);
    const out = []; let err = '';
    p.stdout.on('data', d => { out.push(d); if (onStdout) onStdout(d); });
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-10000); if (onStderr) onStderr(d); });
    p.on('error', e => { children.delete(p); reject(e); });
    p.on('close', code => {
      children.delete(p);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${path.basename(cmd)} exited ${code}: ${err.split('\n').filter(Boolean).slice(-4).join(' | ')}`));
    });
    run.last = p;
  });
}

function hashKey(...parts) { return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16); }
function statKey(file) { const s = fs.statSync(file); return `${file}|${s.size}|${s.mtimeMs}`; }

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.tif', '.tiff', '.webp', '.gif', '.exr']);
const PREVIEWABLE_VCODECS = new Set(['h264', 'vp8', 'vp9', 'av1', 'mjpeg', 'theora']);

/* Camera RAW: decoded by Windows' imaging codecs (the Raw Image Extension from the Microsoft Store adds the camera formats),
   through Windows PowerShell's WPF imaging classes, hidden. The camera's orientation is applied; the result is a PNG in the cache
   that the viewer, thumbnails and renders read in place of the RAW file. */
const RAW_EXT = new Set(['.dng', '.cr2', '.cr3', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.raf', '.orf', '.rw2', '.rwl', '.pef', '.srw', '.x3f', '.3fr', '.iiq', '.erf', '.mef', '.mos', '.kdc', '.dcr', '.raw']);
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const RAW_PS = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$I = [System.Windows.Media.Imaging.BitmapCreateOptions]; $C = [System.Windows.Media.Imaging.BitmapCacheOption]
$d = [System.Windows.Media.Imaging.BitmapDecoder]::Create([Uri]::new($env:BF_IN), $I::PreservePixelFormat, $C::OnLoad)
$f = $d.Frames[0]; $o = 1; try { $q = $f.Metadata.GetQuery('System.Photo.Orientation'); if ($q) { $o = [int]$q } } catch {}
$src = $f; $deg = @{ 3 = 180; 6 = 90; 8 = 270 }[$o]
if ($deg) { $src = New-Object System.Windows.Media.Imaging.TransformedBitmap -ArgumentList $f, (New-Object System.Windows.Media.RotateTransform $deg) }
$fmt = if ($f.Format.BitsPerPixel -gt 32) { [System.Windows.Media.PixelFormats]::Rgb48 } else { [System.Windows.Media.PixelFormats]::Rgb24 }
$c = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap -ArgumentList $src, $fmt, $null, 0
$e = New-Object System.Windows.Media.Imaging.PngBitmapEncoder; $e.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($c))
$s = [System.IO.File]::Create($env:BF_OUT); try { $e.Save($s) } finally { $s.Close() }`;
const rawJobs = new Map();
async function rawDecode(file) {
  const out = path.join(CACHE, `raw_${hashKey(statKey(file))}.png`);
  if (fs.existsSync(out)) return out;
  if (rawJobs.has(out)) return rawJobs.get(out);
  const job = run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(RAW_PS, 'utf16le').toString('base64')], { env: { ...process.env, BF_IN: file, BF_OUT: out + '.part' } })
    .then(() => { fs.renameSync(out + '.part', out); rawJobs.delete(out); return out; })
    .catch(e => { rawJobs.delete(out); fs.rmSync(out + '.part', { force: true }); throw new Error(`Couldn't decode ${path.basename(file)}. Camera RAW needs Windows' Raw Image Extension (Microsoft Store). ${e.message}`); });
  rawJobs.set(out, job);
  return job;
}

async function probe(file) {
  const ext0 = path.extname(file).toLowerCase();
  if (RAW_EXT.has(ext0)) { // describe the decoded picture, but keep the RAW file as the media's own path
    const png = await rawDecode(file), r = await probe(png), st = fs.statSync(file);
    return { ...r, path: file, name: path.basename(file), ext: ext0, size: st.size, vcodec: 'raw', format: 'Camera RAW (decoded by Windows)', raw: true, proxy: png, created: st.mtime.toISOString() };
  }
  const buf = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(buf.toString());
  const v = (j.streams || []).find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = (j.streams || []).find(s => s.codec_type === 'audio');
  const ext = path.extname(file).toLowerCase();
  const isImage = IMAGE_EXT.has(ext) || (v && ['png', 'mjpeg', 'bmp', 'tiff', 'webp'].includes(v.codec_name) && !a && !(parseFloat(j.format.duration) > 0.5));
  let fps = 0;
  if (v) { const [n, d] = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number); fps = d ? n / d : 0; }
  const rotation = v ? Number((v.tags && v.tags.rotate) || ((v.side_data_list || []).find(s => s.rotation !== undefined) || {}).rotation || 0) : 0;
  return {
    path: file, name: path.basename(file), ext, size: Number(j.format.size || 0),
    kind: isImage ? 'image' : v ? 'video' : a ? 'audio' : 'unknown',
    duration: isImage ? 5 : Number(j.format.duration || (v && v.duration) || (a && a.duration) || 0),
    width: v ? v.width : 0, height: v ? v.height : 0, fps: fps || 0, rotation,
    vcodec: v ? v.codec_name : '', colorSpace: v && v.color_space || '', colorRange: v && v.color_range || '', colorPrimaries: v && v.color_primaries || '', colorTransfer: v && v.color_transfer || '', timecode: (j.format.tags && j.format.tags.timecode) || (v && v.tags && v.tags.timecode) || '', acodec: a ? a.codec_name : '',
    sampleRate: a ? Number(a.sample_rate) : 0, channels: a ? a.channels : 0,
    bitrate: Number(j.format.bit_rate || 0), format: j.format.format_long_name || j.format.format_name,
    previewable: isImage || !v || (PREVIEWABLE_VCODECS.has(v.codec_name) && !['yuv422p10le', 'yuv444p10le', 'yuv422p', 'yuv444p'].includes(v.pix_fmt)),
    hasVideo: !!v || isImage, hasAudio: !!a, created: j.format.tags && j.format.tags.creation_time || ''
  };
}

async function thumb(file, t, w = 320) {
  const out = path.join(CACHE, `th_${hashKey(statKey(file), t, w)}.jpg`);
  if (!fs.existsSync(out)) {
    await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, t || 0)), '-i', file, '-frames:v', '1', '-vf', `scale=${w}:-2`, '-pix_fmt', 'yuvj420p', '-q:v', '4', '-y', out]);
  }
  return out;
}

// Stills Chromium can't decode (TIFF, EXR, DNG) get a PNG stand-in for the viewer; export still reads the original.
async function stillProxy(file) {
  const out = path.join(CACHE, `sp_${hashKey(statKey(file))}.png`);
  if (!fs.existsSync(out)) await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-frames:v', '1', '-pix_fmt', 'rgba', '-y', out]);
  return out;
}

// A clip's thumbnail strip: count pictures side by side, each the frame in the middle of one of count equal stretches (what fps=count/duration
// picks). A clip of 30 s or more seeks to each picture (one single-threaded decoder per picture, so little memory) instead of decoding all of
// it (a 25-minute clip took minutes); if seeking fails, the whole clip is decoded as before. Callers asking at once share one job.
const stripJobs = new Map();
async function filmstrip(file, duration, count = 12, h = 54) {
  const out = path.join(CACHE, `fs_${hashKey(statKey(file), count, h)}.jpg`);
  if (fs.existsSync(out)) return out; if (stripJobs.has(out)) return stripJobs.get(out);
  const part = out + '.part.jpg', enc = ['-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '5', '-y', part], k = [...Array(count).keys()];
  const whole = () => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `fps=${Math.max(count / Math.max(duration, 0.1), 0.0001)},scale=-2:${h},tile=${count}x1`, ...enc]);
  const seek = () => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...k.flatMap(i => ['-threads', '1', '-ss', ((i + 0.5) * duration / count).toFixed(3), '-i', file]),
    '-filter_complex', `${k.map(i => `[${i}:V:0]trim=end_frame=1,setpts=PTS-STARTPTS,scale=-2:${h}[f${i}]`).join(';')};${k.map(i => `[f${i}]`).join('')}hstack=inputs=${count}`, ...enc])
    .then(() => { if (!fs.existsSync(part)) throw new Error('no pictures'); });
  const job = (duration >= 30 && count > 1 ? seek().catch(whole) : whole())
    .then(() => { fs.renameSync(part, out); stripJobs.delete(out); return out; })
    .catch(e => { stripJobs.delete(out); fs.rmSync(part, { force: true }); throw e; });
  stripJobs.set(out, job); return job;
}

async function waveform(file) {
  const out = path.join(CACHE, `wf_${hashKey(statKey(file))}.bin`);
  if (fs.existsSync(out)) return [...fs.readFileSync(out)];
  // 100 peaks per second, mono, as bytes 0..255
  const pcm = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '4000', '-f', 's16le', '-']);
  const samples = pcm.length >> 1, per = 40, peaks = Buffer.alloc(Math.ceil(samples / per));
  for (let i = 0, k = 0; i < samples; i += per, k++) {
    let m = 0; for (let j = i; j < Math.min(i + per, samples); j++) { const s = Math.abs(pcm.readInt16LE(j * 2)); if (s > m) m = s; }
    peaks[k] = Math.min(255, Math.round(Math.sqrt(m / 32768) * 255));
  }
  fs.writeFileSync(out, peaks);
  return [...peaks];
}

const proxyJobs = new Map();
// A preview copy of a file the browser would decode with a different matrix than the render (untagged SD: Chromium reads Rec.601, renders
// Rec.709): the same streams, not re-encoded, with the matrix and range written into the video stream, so the viewer decodes it exactly as
// the render does. Same container as the source (so its audio fits). For the previewable codecs whose streams carry the tags.
async function tagCopy(file, mx, full, vcodec) {
  const n = { bt709: 1, bt601: 6 }[mx], r = full ? 1 : 0; if (!n) throw new Error('Only Rec.709 and Rec.601 are written');
  const bsf = { h264: `h264_metadata=colour_primaries=${n}:transfer_characteristics=${n}:matrix_coefficients=${n}:video_full_range_flag=${r}`,
    av1: `av1_metadata=color_primaries=${n}:transfer_characteristics=${n}:matrix_coefficients=${n}:color_range=${r}`, vp9: `vp9_metadata=color_space=${mx === 'bt709' ? 2 : 1}:color_range=${r}` }[vcodec];
  if (!bsf) throw new Error(`No colour tags can be written into ${vcodec}`);
  const ext = path.extname(file) || '.mp4', out = path.join(CACHE, `tag_${hashKey(statKey(file) + mx + r)}${ext}`);
  if (fs.existsSync(out)) return out; if (proxyJobs.has(out)) return proxyJobs.get(out);
  const job = run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-bsf:v', bsf, ...(/\.(mp4|mov|m4v)$/i.test(ext) ? ['-movflags', '+faststart'] : []), '-y', out + '.part' + ext])
    .then(() => { fs.renameSync(out + '.part' + ext, out); proxyJobs.delete(out); return out; }).catch(e => { proxyJobs.delete(out); throw e; });
  proxyJobs.set(out, job); return job;
}
// Proxies are converted to Rec.709 from the source's own matrix (mx) and fully tagged, so the browser decodes them exactly.
async function proxy(file, mx = 'bt709') {
  if (!['bt709', 'bt601', 'bt2020'].includes(mx)) mx = 'bt709';
  const out = path.join(CACHE, `px2_${hashKey(statKey(file) + mx)}.mp4`);
  if (fs.existsSync(out)) return out;
  if (proxyJobs.has(out)) return proxyJobs.get(out);
  const job = run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:v:0', '-map', '0:a?', '-vf', `scale=-2:min(720\\,ih):in_color_matrix=${mx}:out_color_matrix=bt709:out_range=tv,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-y', out + '.part.mp4'])
    .then(() => { fs.renameSync(out + '.part.mp4', out); proxyJobs.delete(out); return out; })
    .catch(e => { proxyJobs.delete(out); throw e; });
  proxyJobs.set(out, job);
  return job;
}

// ---- render jobs: args are built by the renderer's Deliver page; main runs them and reports progress ----
const renders = new Map();
function startRender(id, args, durationSec) {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostats', '-progress', 'pipe:1', ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(p); renders.set(id, p);
    let err = '', buf = '', started = Date.now(), pct = null, last = 0;
    // ffmpeg writes progress blocks (each ending with progress=) only once its output has started, so a job still working on its
    // first frame (a slow graph, a long first piece) says nothing: a heartbeat then reports pct null and the seconds it has worked
    const report = () => { const elapsed = (Date.now() - started) / 1000; last = Date.now();
      send('render:progress', { id, pct, eta: pct > 1 ? elapsed * (100 - pct) / pct : null, secs: elapsed }); };
    const beat = setInterval(() => { if (Date.now() - last > 900) report(); }, 1000);
    p.stdout.on('data', d => {
      buf += d; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(l);
        if (m && durationSec > 0) pct = Math.max(0, Math.min(100, Number(m[1]) / 1e6 / durationSec * 100));
        if (l.startsWith('progress=')) report();
      }
    });
    p.stderr.on('data', d => { err += d; if (err.length > 30000) err = err.slice(-15000); });
    p.on('close', code => {
      clearInterval(beat); children.delete(p); renders.delete(id);
      const ok = code === 0;
      send('render:progress', { id, pct: ok ? 100 : null, done: true, ok, error: ok ? null : (p.killed ? 'Cancelled' : err.split('\n').filter(Boolean).slice(-6).join('\n')) });
      resolve(ok);
    });
    p.on('error', e => { clearInterval(beat); send('render:progress', { id, done: true, ok: false, error: e.message }); resolve(false); });
  });
}

function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

// ---- IPC ----
const h = (name, fn) => ipcMain.handle(name, async (_e, ...a) => fn(...a));
h('media:probe', probe);
h('media:thumb', thumb);
h('media:filmstrip', filmstrip);
h('media:waveform', waveform);
// Small grey frames for the window tracker: count frames from start (seconds) at the timeline rate, w x h, one byte per pixel.
// An encoder fed raw RGB frames (Super Scale writes its pictures through it): frames of w x h are resized to tw x th (Lanczos) and
// written as H.264 tagged Rec.709. It writes to <out>.part and renames when done, so a stopped run never leaves a usable-looking file.
const encoders = new Map(); let encoderN = 0;
h('media:encodeStart', (out, w, hh, fps, tw, th) => {
  const id = ++encoderN, part = out + '.part', p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${hh}`, '-r', String(fps), '-i', 'pipe:0',
    '-vf', `scale=${tw}:${th}:flags=lanczos+accurate_rnd+full_chroma_int:out_color_matrix=bt709:out_range=tv,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '12',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-f', 'mp4', part], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  children.add(p); let err = ''; p.stderr.on('data', d => { err = (err + d).slice(-2000); }); p.stdin.on('error', () => {});
  const done = new Promise((res, rej) => p.on('close', code => { children.delete(p); if (code === 0) { fs.renameSync(part, out); res(out); } else { fs.rmSync(part, { force: true }); rej(new Error(`ffmpeg exited ${code}: ${err.trim().split('\n').slice(-2).join(' | ')}`)); } }));
  encoders.set(id, { p, done }); return id;
});
h('media:encodeWrite', (id, buf) => new Promise((res, rej) => { const e = encoders.get(id); if (!e) return rej(new Error('The encoder has stopped')); e.p.stdin.write(Buffer.from(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength), er => er ? rej(er) : res(true)); }));
h('media:encodeEnd', async (id, cancel) => { const e = encoders.get(id); if (!e) throw new Error('The encoder has stopped'); encoders.delete(id); if (cancel) e.p.kill(); else e.p.stdin.end(); return e.done; });
// A stretch of a file's sound as 32-bit float samples (channels interleaved) at the given rate: input for the neural tools.
// Text to speech: the Piper engine (unpacked from its download into the models folder, then run as its own program like ffmpeg)
// speaks one line of text into a WAV: speaker is the voice's speaker number, speed shortens the phonemes (length_scale = 1 / speed).
// The engine's zip is the one in the models folder, unpacked only while it still matches the catalogue's checksum, so a damaged or
// replaced download never gets run. (The models folder itself is the user's own and trusted at use time: what is already unpacked
// there runs, as ffmpeg beside the app does.) The voice is main's own constant, not the page's.
const PIPER_ZIP = 'piper_windows_amd64.zip', PIPER_VOICE = 'en_US-libritts_r-medium.onnx';
h('ai:unpack', async () => {
  const zip = path.join(MODELS, PIPER_ZIP), want = CATALOGUE.get(PIPER_ZIP);
  if (!want || !fs.existsSync(zip)) throw new Error('The speech engine has not been downloaded');
  if (await sha256Of(zip) !== want.sha256) { fs.rmSync(zip, { force: true }); throw new Error('The speech engine download is not the one ClipWorks expects (its checksum differs), so it was removed; download it again'); }
  await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', MODELS]); return true;
});
h('ai:speak', (text, _voice, out, speaker, speed) => new Promise((res, rej) => {
  const dir = path.join(MODELS, 'piper'), exe = path.join(dir, 'piper.exe'); if (!fs.existsSync(exe)) return rej(new Error('The speech engine is not installed'));
  if (!fs.existsSync(path.join(MODELS, PIPER_VOICE))) return rej(new Error('The voice is not installed'));
  const p = spawn(exe, ['--model', path.join(MODELS, PIPER_VOICE), '--output_file', out, '--speaker', String(speaker | 0), '--length_scale', String(1 / speed), '--quiet'], { windowsHide: true, cwd: dir, stdio: ['pipe', 'ignore', 'pipe'] });
  children.add(p); let err = ''; p.stderr.on('data', d => { err = (err + d).slice(-2000); }); p.on('error', e => { children.delete(p); rej(e); });
  p.on('close', code => { children.delete(p); if (code === 0 && fs.existsSync(out)) res(out); else rej(new Error('The speech engine stopped: ' + (err.trim().split('\n').pop() || `exit ${code}`))); });
  p.stdin.end(String(text).replace(/\s+/g, ' ').trim() + '\n');
}));
// The system check's view of this computer: memory, processor and graphics adapters as Windows and Chromium report them. Read only:
// nothing is measured, run or sent anywhere. (Microsoft's Basic Render Driver, vendor 0x1414, is software, not a graphics card.)
h('sys:info', async () => { const g = await app.getGPUInfo('complete').catch(() => ({})), cpus = os.cpus();
  return { ramGB: +(os.totalmem() / 1073741824).toFixed(1), cpu: ((cpus[0] || {}).model || '').trim(), cores: cpus.length,
    gpus: (g.gpuDevice || []).filter(d => d.vendorId !== 0x1414).map(d => ({ name: d.deviceString || 'Graphics adapter', vendorId: d.vendorId, active: !!d.active })) }; });
h('media:pcm', (file, start, dur, rate, ch) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, start)), '-t', String(dur), '-i', file, '-vn', '-sn', '-ac', String(ch), '-ar', String(rate), '-f', 'f32le', 'pipe:1']));
// Frames of a file as RGB (w x h, 3 bytes a pixel), sampled at fps from start: analysis for the neural tools.
h('media:rgbFrames', (file, start, count, fps, w, h) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, start)), '-i', file, '-an', '-sn', '-frames:v', String(count),
  '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1']));
h('media:grayFrames', (file, start, count, fps, w, h) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, start)), '-i', file, '-an', '-sn', '-frames:v', String(count),
  '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1']));
h('media:proxy', proxy);
h('media:tagCopy', tagCopy);
h('media:stillProxy', stillProxy);
h('media:rawDecode', rawDecode);
// Peak level (dBFS) of a stretch of a file's sound, for Normalize audio levels.
h('media:audioPeak', async (file, start, dur) => { let log = ''; await run(FFMPEG, ['-hide_banner', '-nostats', '-ss', String(Math.max(0, start)), '-t', String(dur), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { onStderr: d => { log += d; } });
  const m = /max_volume:\s*(-?[\d.]+) dB/.exec(log); return m ? Number(m[1]) : null; });
// Untagged video is read as Rec.709, limited range (as the viewer reads HD). The tag alone (setparams) is lost when the
// YUV-to-RGB step comes later in a chain (ffmpeg 9 converted those frames as Rec.601); a YUV-to-YUV scale that states the matrix keeps it.
const UNTAGGED = 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709,scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt709:out_range=tv';
// A small RGB picture of one frame (shot match, auto balance), decoded as renders decode it: untagged video is read as Rec.709.
h('media:rgbFrame', (file, t, w, h, untagged) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, t || 0)), '-i', file, '-frames:v', '1', '-an', '-sn',
  '-vf', [untagged ? UNTAGGED : '', `scale=${w}:${h}:flags=area`, 'format=rgb24'].filter(Boolean).join(','), '-f', 'rawvideo', 'pipe:1']));
// One frame at its working size, decoded exactly as renders decode it (chroma interpolated), for temporal noise reduction.
h('media:rgbFrameExact', (file, t, w, h, untagged) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, t || 0)), '-i', file, '-frames:v', '1', '-an', '-sn',
  '-vf', [untagged ? UNTAGGED : '', `scale=${w}:${h}:flags=bilinear+full_chroma_int+full_chroma_inp+accurate_rnd`, 'format=rgb24'].filter(Boolean).join(','), '-f', 'rawvideo', 'pipe:1']));
// One frame of a speed-changed clip made as renders make it (frame blend / optical flow): source from t0, slowed by sp, resampled by rate, frame n.
/* HDR10+ analysis of a PQ (BT.2100) render: per scene, the max of each channel, the average maxRGB and maxRGB percentiles, in the
   0.1 cd/m2 units HDR10+ metadata uses, plus MaxCLL and MaxFALL. Frames are streamed and measured one at a time. scenes: [[first, end)]. */
h('media:hdrStats', (file, w, h, scenes) => new Promise((resolve, reject) => {
  const m1 = 2610 / 16384, m2 = 2523 / 4096 * 128, c1 = 3424 / 4096, c2 = 2413 / 4096 * 32, c3 = 2392 / 4096 * 32, nits = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) { const p = Math.pow(i / 65535, 1 / m2); nits[i] = 10000 * Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1); } // PQ EOTF
  const PX = w * h, FB = PX * 6, NB = 1024, buf = new Uint8Array(FB), px = new Uint16Array(buf.buffer), sc = scenes.map(() => ({ hist: new Float64Array(NB), max: [0, 0, 0], sum: 0, n: 0 }));
  let fill = 0, f = 0, si = 0, maxCLL = 0, maxFALL = 0;
  const frame = () => { while (si < scenes.length - 1 && f >= scenes[si][1]) si++; const S = sc[si]; let sum = 0;
    for (let i = 0; i < PX * 3; i += 3) { const r = px[i], g = px[i + 1], b = px[i + 2], mx = r > g ? (r > b ? r : b) : (g > b ? g : b), nm = nits[mx];
      if (nits[r] > S.max[0]) S.max[0] = nits[r]; if (nits[g] > S.max[1]) S.max[1] = nits[g]; if (nits[b] > S.max[2]) S.max[2] = nits[b]; S.hist[mx >> 6]++; sum += nm; if (nm > maxCLL) maxCLL = nm; }
    S.sum += sum; S.n += PX; maxFALL = Math.max(maxFALL, sum / PX); f++; };
  const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-an', '-sn', '-vf', `scale=${w}:${h}:in_color_matrix=bt2020:in_range=tv:flags=bilinear+full_chroma_int+accurate_rnd,format=rgb48le`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(p); let err = '';
  p.stdout.on('data', d => { let o = 0; while (o < d.length) { const k = Math.min(FB - fill, d.length - o); buf.set(d.subarray(o, o + k), fill); fill += k; o += k; if (fill === FB) { frame(); fill = 0; } } });
  p.stderr.on('data', d => { err = (err + d).slice(-4000); });
  p.on('error', e => { children.delete(p); reject(e); });
  p.on('close', code => { children.delete(p); if (code !== 0) return reject(new Error('HDR analysis failed: ' + err.trim().split('\n').pop()));
    const P = [1, 5, 10, 25, 50, 75, 90, 95, 99], u = x => Math.min(100000, Math.round(x * 10));
    resolve({ frames: f, maxCLL, maxFALL, pct: P, scenes: sc.map(S => { const tot = S.hist.reduce((a, b) => a + b, 0) || 1, vals = []; let acc = 0, k = 0;
      for (let b = 0; b < NB && k < P.length; b++) { acc += S.hist[b]; while (k < P.length && acc >= tot * P[k] / 100) { vals.push(u(nits[Math.min(65535, b * 64 + 32)])); k++; } }
      while (vals.length < P.length) vals.push(vals.length ? vals[vals.length - 1] : 0);
      return { maxScl: S.max.map(u), avg: u(S.n ? S.sum / S.n : 0), vals }; }) }); });
}));
// Whether an encoder works on this machine: two tiny frames through it, remembered for the session.
const encOk = new Map();
h('media:encoderWorks', name => { if (!encOk.has(name)) encOk.set(name, run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=256x144:d=0.08:r=25', '-c:v', name, '-f', 'null', '-']).then(() => true, () => false)); return encOk.get(name); });
h('media:retimeFrame', (file, t0, n, sp, rate, w, h, untagged) => run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, t0 || 0)), '-i', file, '-an', '-sn',
  '-vf', [untagged ? UNTAGGED : '', `setpts=(PTS-STARTPTS)/${sp}`, rate, `select=eq(n\\,${n})`, `scale=${w}:${h}:flags=bilinear+full_chroma_int+full_chroma_inp+accurate_rnd`, 'format=rgb24'].filter(Boolean).join(','), '-frames:v', '1', '-f', 'rawvideo', 'pipe:1']));
/* ---------- speech to text, models, sound analysis (for transcription and the assistant) ---------- */
const MODELS = process.env.WORKS_MODELS_DIR || path.join(app.getPath('userData'), 'models'); // (tests send models elsewhere)
const ffq = p => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`; // a file path inside a filter option
const sendAll = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };
h('models:dir', () => MODELS);
h('models:list', () => { try { return fs.readdirSync(MODELS).filter(f => !f.endsWith('.part')).map(f => ({ name: f, size: fs.statSync(path.join(MODELS, f)).size })); } catch (e) { return []; } });
// A model file from the web (redirects followed; kept as .part until whole); onp(bytes, total) as it comes. The app's downloads report
// models:progress (name, bytes, total); the installer's go to its own window. Every file is one the catalogue (src/models.js) names,
// fetched from the catalogue's own source and kept only when its SHA-256 matches the pinned one: the sources are public repositories
// whose files can change, and the speech engine is a program that is then run.
const BFM = require('./src/models.js'), modelsHere = () => { try { return new Set(fs.readdirSync(MODELS)); } catch (e) { return new Set(); } };
// file name -> { url, sha256 }, once; two models naming the same file would make the lookup ambiguous, so that is refused at start.
const CATALOGUE = new Map();
for (const m of BFM.MODELS) for (const [f, u, sha] of m.files) {
  if (CATALOGUE.has(f)) throw new Error(`src/models.js lists ${f} twice`);
  if (!/^https:\/\//.test(String(u)) || !/^[0-9a-f]{64}$/.test(String(sha))) throw new Error(`src/models.js: ${f} needs an https source and a 64-hex SHA-256`);
  CATALOGUE.set(f, { url: u, sha256: sha });
}
const sha256Of = file => new Promise((res, rej) => { const hs = crypto.createHash('sha256'); fs.createReadStream(file).on('data', d => hs.update(d)).on('end', () => res(hs.digest('hex'))).on('error', rej); });
// One download per file at a time: a second request for the same file joins the first (and gets its progress). Redirects are
// followed only to https; a line that goes quiet for a minute fails, so a retry is possible; any failure removes the part file.
const inflight = new Map();
const fetchModel = (name, onp = () => {}) => {
  const file = path.basename(String(name));
  const joined = inflight.get(file); if (joined) { joined.listeners.push(onp); return joined.promise; }
  const job = { listeners: [onp] }, progress = (got, total) => { for (const fn of job.listeners) fn(got, total); };
  job.promise = new Promise((resolve, reject) => {
    const known = CATALOGUE.get(file); if (!known) return reject(new Error(`${file} is not one of ClipWorks' models`));
    fs.mkdirSync(MODELS, { recursive: true }); const dest = path.join(MODELS, file), part = dest + '.part';
    let settled = false;
    const fail = (e, res, out) => { if (settled) return; settled = true; try { if (res) res.destroy(); } catch (e2) {} try { if (out) out.destroy(); } catch (e2) {} try { fs.rmSync(part, { force: true }); } catch (e2) {} reject(e); };
    const get = (u, hops) => {
      if (!/^https:\/\//i.test(u)) return fail(new Error(`Download refused: ${file} was redirected to an address that is not https`));
      const req = https.get(u, { headers: { 'User-Agent': 'ClipWorks' }, timeout: 60000 }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 8) { res.resume(); let next; try { next = new URL(res.headers.location, u).toString(); } catch (e) { return fail(new Error('Download failed: a bad redirect')); } return get(next, hops + 1); }
        if (res.statusCode !== 200) { res.resume(); return fail(new Error(`Download failed (HTTP ${res.statusCode})`)); }
        const total = Number(res.headers['content-length']) || 0, out = fs.createWriteStream(part), hash = crypto.createHash('sha256'); let got = 0, last = 0;
        res.on('data', d => { got += d.length; hash.update(d); const now = Date.now(); if (now - last > 250) { last = now; progress(got, total); } });
        res.on('error', e => fail(e, res, out)); out.on('error', e => fail(e, res, out)); res.pipe(out);
        out.on('finish', () => out.close(() => {
          if (settled) return;
          try {
            if (total && got !== total) throw new Error('Download incomplete');
            if (hash.digest('hex') !== known.sha256) throw new Error(`${file} is not the file ClipWorks expects (its checksum differs), so it was not kept`);
            fs.renameSync(part, dest); settled = true; progress(got, got); resolve({ path: dest, size: got });
          } catch (e) { fail(e); }
        }));
      });
      req.on('timeout', () => req.destroy(new Error(`The download of ${file} stopped answering`)));
      req.on('error', e => fail(e));
    };
    get(known.url, 0);
  }).finally(() => inflight.delete(file));
  inflight.set(file, job);
  return job.promise;
};
h('models:download', name => fetchModel(name, (got, total) => sendAll('models:progress', path.basename(String(name)), got, total)));
// The installer's model list (src/models.js, as the app uses it): each model, whether it is here already, and why this computer can't run
// its tool (the install window reports WebGPU; Windows reports memory). A model whose tool can't run here is not offered.
const modelList = gpu => { const have = modelsHere(), hw = { gpu, ramGB: +(os.totalmem() / 1073741824).toFixed(1) };
  return BFM.MODELS.map(m => ({ key: m.key, name: m.name, tools: m.tools, mb: m.mb, licence: m.licence, note: m.note || '', installed: m.files.every(([f]) => have.has(f)), why: BFM.why(BFM.NEEDS[m.need], hw) })); };
// The chosen models, after the copy. One that fails is left out (its tool offers the download later); returns their names.
async function installModels(keys, progress) {
  const have = modelsHere(), todo = BFM.MODELS.filter(m => keys.includes(m.key)).flatMap(m => m.files.filter(([f]) => !have.has(f)).map(([f]) => ({ m, f }))), failed = new Set();
  for (const [i, x] of todo.entries()) { if (failed.has(x.m.name)) continue;
    try { await fetchModel(x.f, (g, t) => progress(i + (t ? g / t : 0), todo.length, `Downloading ${x.m.name} (${i + 1} of ${todo.length}): ${(g / 1048576).toFixed(t < 10485760 ? 1 : 0)} / ${(t / 1048576).toFixed(t < 10485760 ? 1 : 0)} MB`)); }
    catch (e) { failed.add(x.m.name); } }
  return [...failed];
}
// A file's speech as text: whisper.cpp inside ffmpeg (the whisper filter). maxLen 1 gives one word per segment (text-based editing).
// Returns the filter's JSON segments; progress: transcribe:progress (file, seconds done).
h('media:transcribe', async (file, opts = {}) => {
  const model = path.join(MODELS, opts.model || ''); if (!opts.model || !fs.existsSync(model)) throw new Error('The speech model is not installed');
  const out = path.join(CACHE, `tr_${crypto.randomBytes(5).toString('hex')}.json`), vad = opts.vad && fs.existsSync(path.join(MODELS, opts.vad)) ? `:vad_model=${ffq(path.join(MODELS, opts.vad))}` : '';
  const af = `aformat=sample_fmts=flt:sample_rates=16000:channel_layouts=mono,whisper=model=${ffq(model)}:language=${opts.language || 'auto'}:queue=${opts.queue || 20}:max_len=${opts.maxLen ?? 1}:format=json:destination=${ffq(out)}${vad}`;
  const range = [...(opts.start ? ['-ss', String(opts.start)] : []), ...(opts.dur ? ['-t', String(opts.dur)] : [])];
  try {
    await run(FFMPEG, ['-hide_banner', ...range, '-i', file, '-vn', '-sn', '-dn', '-af', af, '-f', 'null', '-'], { onStderr: d => { const m = /time=(\d+):(\d+):([\d.]+)/.exec(String(d)); if (m) sendAll('transcribe:progress', file, +m[1] * 3600 + +m[2] * 60 + +m[3]); } });
    const text = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''; const segs = [];
    for (const line of text.split(/\r?\n/)) { const t = line.trim().replace(/,$/, ''); if (!t || t === '[' || t === ']') continue; try { const o = JSON.parse(t); (Array.isArray(o) ? o : [o]).forEach(x => segs.push(x)); } catch (e) { /* partial line */ } }
    return segs;
  } finally { fs.rmSync(out, { force: true }); }
});
// Loudness of a stretch of sound (EBU R128): integrated LUFS, range and true peak.
h('media:loudness', async (file, start, dur) => { let log = ''; await run(FFMPEG, ['-hide_banner', '-nostats', ...(start ? ['-ss', String(start)] : []), ...(dur ? ['-t', String(dur)] : []), '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'], { onStderr: d => { log += d; } });
  const tail = log.slice(log.lastIndexOf('Summary:')), num = re => { const m = re.exec(tail); return m ? Number(m[1]) : null; };
  return { lufs: num(/I:\s+(-?[\d.]+) LUFS/), range: num(/LRA:\s+(-?[\d.]+) LU/), truePeak: num(/Peak:\s+(-?[\d.]+) dBFS/) }; });
// The level of a file's sound over time: RMS dBFS per step seconds (who is talking, where the music swells).
h('media:envelope', async (file, start, dur, step = 0.5) => {
  const buf = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...(start ? ['-ss', String(start)] : []), ...(dur ? ['-t', String(dur)] : []), '-i', file, '-vn', '-ac', '1', '-ar', '4000', '-f', 'f32le', 'pipe:1']);
  const s = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4)), n = Math.max(1, Math.round(4000 * step)), out = [];
  for (let i = 0; i < s.length; i += n) { let a = 0, k = 0; for (let j = i; j < Math.min(s.length, i + n); j++) { a += s[j] * s[j]; k++; } out.push(+(10 * Math.log10(a / Math.max(1, k) + 1e-10)).toFixed(1)); }
  return out;
});
// Scene cut detection: ffmpeg's scene score on a small copy of the picture; returns cut times (seconds, relative to start).
h('media:scenes', async (file, threshold = 0.35, start = 0, dur = 0) => {
  let log = '';
  await run(FFMPEG, ['-hide_banner', '-nostats', ...(start ? ['-ss', String(start)] : []), ...(dur ? ['-t', String(dur)] : []), '-i', file, '-an', '-sn',
    '-vf', `scale=320:-2,select='gt(scene,${threshold})',metadata=print`, '-f', 'null', '-'], { onStderr: d => { log += d; } });
  return [...log.matchAll(/pts_time:([\d.]+)/g)].map(m => Number(m[1])).filter(t => t > 0.2);
});
h('render:start', (id, args, dur) => { startRender(id, args, dur); return true; });
h('render:cancel', id => { const p = renders.get(id); if (p) p.kill(); return !!p; });
h('tools:check', async () => {
  const v = async c => { try { return (await run(c, ['-version'])).toString().split('\n')[0]; } catch (e) { return null; } };
  return { ffmpeg: await v(FFMPEG), ffprobe: await v(FFPROBE) };
});
h('fs:drives', () => {
  const out = [];
  for (const c of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { const p = `${c}:\\`; try { fs.accessSync(p); out.push(p); } catch (e) {} }
  return out;
});
h('fs:list', dir => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => !d.name.startsWith('$') && !d.name.startsWith('.'))
      .map(d => { const p = path.join(dir, d.name); let size = 0; try { if (d.isFile()) size = fs.statSync(p).size; } catch (e) {} return { name: d.name, path: p, dir: d.isDirectory(), size, ext: path.extname(d.name).toLowerCase() }; })
      .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  } catch (e) { return []; }
});
h('fs:home', () => ({ home: os.homedir(), videos: app.getPath('videos'), desktop: app.getPath('desktop'), pictures: app.getPath('pictures'), music: app.getPath('music') }));
h('fs:exists', p => fs.existsSync(p));
// Relink: find files by name (case-insensitive) under a folder, breadth-first, bounded so a drive root can't hang the app.
h('fs:findFiles', (root, names) => {
  const want = new Set(names.map(n => n.toLowerCase())), found = {}; const queue = [[root, 0]]; let seen = 0;
  while (queue.length && Object.keys(found).length < want.size && seen < 60000) {
    const [dir, depth] = queue.shift(); let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const d of ents) {
      seen++; const p = path.join(dir, d.name);
      if (d.isDirectory()) { if (depth < 8 && !d.name.startsWith('$') && !d.name.startsWith('.')) queue.push([p, depth + 1]); }
      else { const k = d.name.toLowerCase(); if (want.has(k) && !found[k]) found[k] = p; }
    }
  }
  return found;
});
h('fs:writeText', (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; });
h('fs:readText', p => fs.readFileSync(p, 'utf8'));
h('fs:writeBinary', (p, bytes) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.from(bytes)); return p; });
h('fs:mkdir', p => { fs.mkdirSync(p, { recursive: true }); return p; });
h('fs:copyFile', async (src, dst) => { fs.mkdirSync(path.dirname(dst), { recursive: true }); await fs.promises.copyFile(src, dst); return dst; });
// Clone tool: copies a folder into a destination and checks every file's MD5 against its copy; writes the checksums beside the copy.
h('fs:clone', async (src, dst, id) => {
  const files = [], walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p); } }; walk(src);
  const root = path.join(dst, path.basename(src)), md5 = p => new Promise((res, rej) => { const hs = crypto.createHash('md5'); fs.createReadStream(p).on('data', d => hs.update(d)).on('end', () => res(hs.digest('hex'))).on('error', rej); });
  const failed = [], sums = []; let done = 0;
  for (const f of files) {
    const rel = path.relative(src, f), t = path.join(root, rel);
    try { fs.mkdirSync(path.dirname(t), { recursive: true }); const a = await md5(f); await fs.promises.copyFile(f, t); const b = await md5(t); if (a !== b) failed.push(rel); sums.push(a + '  ' + rel.replace(/\\/g, '/')); } catch (e) { failed.push(rel); }
    send('clone:progress', { id, done: ++done, total: files.length, file: rel });
  }
  fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, 'clipworks-clone.md5'), sums.join('\n') + '\n');
  return { root, total: files.length, verified: files.length - failed.length, failed };
});
h('fs:tempDir', prefix => fs.mkdtempSync(path.join(CACHE, (prefix || 'job') + '_')));
h('fs:removeDir', p => { if (p && p.startsWith(CACHE)) fs.rmSync(p, { recursive: true, force: true }); return true; });
h('shell:reveal', p => shell.showItemInFolder(p));
h('dialog:open', opts => dialog.showOpenDialog(win, opts).then(r => r.canceled ? [] : r.filePaths));
h('dialog:save', opts => dialog.showSaveDialog(win, opts).then(r => r.canceled ? null : r.filePath));
h('app:cacheDir', () => CACHE);
h('win:title', t => { if (win) win.setTitle(t); });

// the windows' icon: beside main.js in a packaged copy (package.js puts it there), in build/ when run from the project folder
const ICON = [path.join(__dirname, 'icon.ico'), path.join(__dirname, 'build', 'icon.ico')].find(p => fs.existsSync(p));

// The page is the app and nothing else may load in its place: a window.open or a navigation (a link in a clip's notes, a URL
// dropped on the window) would otherwise open a page with this window's preload, and so with the host bridge (file access,
// ffmpeg, the speech engine). A web link the page opens on purpose (window.open, a target=_blank link) goes to the browser; a
// navigation of the window itself, which the page never asks for (an accidental drop), is simply refused.
function lockNavigation(w) {
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url).catch(() => {}); return { action: 'deny' }; });
  w.webContents.on('will-navigate', e => e.preventDefault());
  w.webContents.on('will-attach-webview', e => e.preventDefault());
}

// QA runs only (qa/driver.mjs sets WORKS_QA_HIDDEN; any copy started from a QA copy inherits it): the window is shown without
// taking focus, off every monitor and with no taskbar button, so nothing appears on the desktop while it paints at full rate for
// DevTools input and screenshots. (A window that is never shown stops drawing when idle, and screenshots of it hang.) Sound still
// plays and is processed in the app, but none reaches the speakers.
const QA_HIDDEN = process.env.WORKS_QA_HIDDEN === '1';
if (QA_HIDDEN) for (const [k, v] of [['mute-audio'], ['disable-renderer-backgrounding'], ['disable-backgrounding-occluded-windows'], ['disable-features', 'CalculateNativeWinOcclusion']]) app.commandLine.appendSwitch(k, v);
function createWindow() {
  const qa = QA_HIDDEN ? { x: Math.min(...require('electron').screen.getAllDisplays().map(d => d.bounds.x)) - 4000, y: 0, skipTaskbar: true, type: 'toolbar' } : {}; // toolbar: a tool window, never on the taskbar or in Alt+Tab
  win = new BrowserWindow({
    width: 1680, height: 1000, minWidth: 1180, minHeight: 720, backgroundColor: '#F4F6F8', show: false,
    title: 'ClipWorks - Video editor', autoHideMenuBar: true, icon: ICON, ...qa,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, ...(QA_HIDDEN ? { backgroundThrottling: false } : {}) }
  });
  win.removeMenu();
  lockNavigation(win);
  win.once('ready-to-show', () => { if (QA_HIDDEN) return win.showInactive(); win.maximize(); win.show(); });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.on('close', e => {
    if (win.__allowClose) return;
    e.preventDefault();
    win.webContents.send('app:closeRequest');
  });
}
ipcMain.handle('app:confirmClose', () => { if (win) { win.__allowClose = true; win.close(); } });

function killAll() { for (const p of children) { try { p.kill(); } catch (e) {} } children.clear(); }
h('app:copy', text => { clipboard.writeText(String(text)); return true; });
// Every sound file under a folder (sound library), up to 20000.
h('fs:listAudio', dir => { const out = [], ext = /\.(wav|mp3|flac|aiff?|ogg|oga|opus|m4a|aac|webm|wma)$/i, walk = d => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
  for (const e of es) { if (out.length >= 20000) return; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (ext.test(e.name)) out.push({ path: p, name: e.name, dir: path.relative(dir, d) }); } }; walk(dir); return out; });
/* BaseWorks (the launcher for the Works apps) installs and updates this app (the app no longer updates itself) and writes
   install.json beside the exe. Its dataFolder is the user's work folder, ClipWorks in their "Works" folder,
   already made by the launcher: project dialogs start in its Projects folder, the tools' media go in Media, and a project's first
   render location is picked from Renders. A copy without a dataFolder (run from the project folder, installed by the setup program
   or an older launcher) keeps the places it always had. */
// (a copy run from the project folder has none; a QA check can hand it one with WORKS_QA_INSTALL)
const INSTALL_FILE = app.isPackaged ? path.join(path.dirname(process.execPath), 'install.json') : process.env.WORKS_QA_INSTALL || null;
const INSTALL = (() => { if (!INSTALL_FILE) return {}; try { return JSON.parse(fs.readFileSync(INSTALL_FILE, 'utf8')) || {}; } catch (e) { return {}; } })();
const DATA = typeof INSTALL.dataFolder === 'string' && path.isAbsolute(INSTALL.dataFolder) ? INSTALL.dataFolder : null;
// Works Connector, which BaseWorks installs: AI apps reach ClipWorks through it (see AI agents below)
const CONNECTOR = typeof INSTALL.connectorPath === 'string' && path.isAbsolute(INSTALL.connectorPath) && fs.existsSync(INSTALL.connectorPath) ? INSTALL.connectorPath : null;
// A folder for the media the tools make (stems, mattes, recordings, processed audio...), created on first use: Media in the
// BaseWorks work folder, else one kept with the app's settings.
h('app:dataDir', sub => { const d = path.join(DATA ? path.join(DATA, 'Media') : app.getPath('userData'), String(sub).replace(/[^\w-]/g, '')); fs.mkdirSync(d, { recursive: true }); return d; });
// A folder in the BaseWorks work folder (Projects, Renders), created when needed; null when BaseWorks didn't install this copy.
h('app:workDir', sub => { if (!DATA) return null; const d = path.join(DATA, String(sub).replace(/[^\w-]/g, '')); fs.mkdirSync(d, { recursive: true }); return d; });
// For the welcome tour and What's new (src/boot.js): this version, and the welcome text and changelog that ship beside main.js
// ('' when one is missing).
const shipped = f => { try { return fs.readFileSync(path.join(__dirname, f), 'utf8'); } catch (e) { return ''; } };
h('app:changelog', () => ({ version: app.getVersion(), text: shipped('CHANGELOG.md'), welcome: shipped('WELCOME.md') }));
// A file's sound through an ffmpeg audio filter chain into a FLAC (24-bit, 48 kHz stereo): clean-up passes are run once and kept as media.
h('media:processAudio', async (file, af, out) => { await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn', '-sn', '-af', `${af},aresample=48000,aformat=channel_layouts=stereo`, '-c:a', 'flac', '-sample_fmt', 's32', out]); return out; });
/* ---------- AI agents (MCP): any MCP client (Claude Code, Codex, Claude Desktop, Cursor, Gemini CLI, VS Code...) works on the open
   project while the app is open, through the local server in mcp-agent.js: 127.0.0.1 only, port 47811 (or BF_MCP_PORT; a free one
   when another program has it), a key on every MCP request, and agent.json in the settings folder naming the port and key (the
   connector or bridge and VoxWorks' Send to ClipWorks read it), with the tool list beside it in agent-tools.json. AI apps that
   start a command run Works Connector (with BaseWorks) or else the bridge, mcp-stdio.js, with this exe as Node; either opens
   ClipWorks only when an agent uses a tool, not when an AI app starts a session. BaseWorks connects the AI apps (its AI APPS page)
   (only entries it wrote itself); Settings > AI AGENTS shows which it connected, opens it to change that, and has the
   setup to copy into any other MCP client. Tools run in the page (src/mcp.js). ---------- */
const AG = require('./mcp-agent.js'), AGENT_FILE = path.join(app.getPath('userData'), 'agent.json');
const LAUNCH = app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()]; // how the bridge starts ClipWorks (no hidden mode: it opens as usual)
const agentEntry = () => CONNECTOR ? AG.connectorEntry({ connector: CONNECTOR, agentFile: AGENT_FILE, defaultTools: path.join(app.getAppPath(), AG.DEFAULT_TOOLS_FILE), exe: process.execPath })
  : AG.serverEntry({ exe: process.execPath, shim: path.join(app.getAppPath(), 'mcp-stdio.js'), agentFile: AGENT_FILE, launch: LAUNCH });
let agent = { note: 'The agent server is starting.' }; // { server, endpoint } once it listens, else { note } saying why not
const mcpWait = new Map();
ipcMain.on('mcp:reply', (_e, id, result) => { const r = mcpWait.get(id); if (r) { mcpWait.delete(id); r(result); } });
const mcpCall = (method, params) => new Promise(resolve => {
  if (!win || win.isDestroyed()) return resolve({ error: 'ClipWorks has no window open' });
  const id = crypto.randomBytes(6).toString('hex'); mcpWait.set(id, resolve); win.webContents.send('mcp:call', id, method, params);
  setTimeout(() => { if (mcpWait.has(id)) { mcpWait.delete(id); resolve({ error: 'The app did not answer in time' }); } }, 30 * 60 * 1000);
});
// Started once the page has run its scripts, so the first call from an agent that just opened the app finds the tools listening.
const startAgents = () => AG.startServer({ agentFile: AGENT_FILE, port: Number(process.env.BF_MCP_PORT) || 47811, version: app.getVersion(), launch: LAUNCH, call: mcpCall })
  .then(r => { agent = r; if (r.note) console.warn(r.note); }, e => { agent = { note: `The agent server could not start: ${e.message}` }; console.warn(agent.note); });
// Settings > AI AGENTS: where BaseWorks is and the AI apps it connected (install.json, read fresh: BaseWorks rewrites it
// while ClipWorks runs), whether BaseWorks installed this copy, and snippets for any other MCP client.
h('agent:status', () => ({ ...AG.suiteStatus(INSTALL_FILE), snippets: AG.snippets(agentEntry(), agent.endpoint), note: agent.endpoint ? '' : agent.note }));
// CONNECT IN BASEWORKS: BaseWorks on its AI APPS page, started on its own (the path is install.json's, never the page's; no shell).
h('agent:openSuite', () => new Promise(res => {
  const exe = AG.suiteStatus(INSTALL_FILE).suitePath; if (!exe) return res({ ok: false, message: 'BaseWorks was not found' });
  try { const p = spawn(exe, ['--ai-apps'], { detached: true, stdio: 'ignore' }); p.once('error', e => res({ ok: false, message: e.message })); p.once('spawn', () => { p.unref(); res({ ok: true }); }); }
  catch (e) { res({ ok: false, message: e.message }); }
}));
/* ---------- the Works switcher (the spine's app buttons) ----------
   works:open-app <id> opens or brings forward another Works app: its exe beside this app's folder when BaseWorks installed them
   together (the app's own single-instance guard brings a running window forward), else BaseWorks (the suitePath in install.json)
   asked to open it, else a message that the page shows as a toast (a copy run from the source, as in tests, has neither).
   works:apps says, per app, whether that would work, so the page can dim the buttons that can't open. No shell, no console. */
const WORKS_APPS = { baseworks: 'BaseWorks', clipworks: 'ClipWorks', roadworks: 'RoadWorks', voxworks: 'VoxWorks', capworks: 'CapWorks', leafworks: 'LeafWorks' };
const siblingExe = id => { const n = WORKS_APPS[id]; if (!n) return null; const p = path.join(path.dirname(path.dirname(process.execPath)), n, n + '.exe'); try { return fs.existsSync(p) ? p : null; } catch (e) { return null; } };
const suiteExe = () => AG.suiteStatus(INSTALL_FILE).suitePath;
h('works:apps', () => Object.fromEntries(Object.keys(WORKS_APPS).map(id => [id, id === 'clipworks' || !!(app.isPackaged && siblingExe(id)) || !!suiteExe()])));
h('works:open-app', id => new Promise(res => {
  if (!WORKS_APPS[id] || id === 'clipworks') return res({ ok: true });
  const exe = app.isPackaged ? siblingExe(id) : null, suite = exe ? null : suiteExe();
  const target = exe || suite, args = exe || id === 'baseworks' ? [] : ['--open', id];
  if (!target || QA_HIDDEN) return res({ ok: false, message: 'Install BaseWorks to switch apps' }); // a QA copy never starts another program
  try { const p = spawn(target, args, { cwd: path.dirname(target), detached: true, stdio: 'ignore' }); p.once('error', e => res({ ok: false, message: 'Could not open ' + WORKS_APPS[id] + ': ' + e.message })); p.once('spawn', () => { p.unref(); res({ ok: true }); }); }
  catch (e) { res({ ok: false, message: 'Could not open ' + WORKS_APPS[id] + ': ' + e.message }); }
}));
/* ---------- one copy per settings folder ----------
   A second start quits at once; the first copy comes forward and, when the second was given a project file (.clipworks, or the older .cutworks and
   .bfproj), opens it as it would at start. Electron's lock is per user-data folder, so a QA copy with its own --user-data-dir is
   its own copy. The lock is taken once the copy is past first-run setup (the installer window hands over to the installed copy,
   which must not find the installer holding the lock). */
const projectArg = (argv, cwd) => { for (const a of argv.slice(1)) { if (!/\.(clipworks|cutworks|bfproj)$/i.test(a)) continue; const p = path.resolve(cwd || process.cwd(), a.replace(/^"|"$/g, '')); try { if (fs.statSync(p).isFile()) return p; } catch (e) {} } return null; };
let startFile = projectArg(process.argv);
h('app:startFile', () => { const f = startFile; startFile = null; return f; });
app.on('second-instance', (_e, argv, cwd) => {
  if (!win || win.isDestroyed()) return;
  if (!QA_HIDDEN) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  const f = projectArg(argv, cwd); if (f) win.webContents.send('app:openFile', f);
});
/* ---------- first run of a shared copy: it installs itself ----------
   A packaged copy with no install.json beside its exe opens the install window (installer.html): a folder (default: the user's own
   Programs folder, so no administrator rights), Desktop and Start menu shortcuts as toggles. The app is copied there and the
   installed copy starts. Scripted: --install-to=<folder> [--no-shortcuts] installs without the window. A copy BaseWorks
   installed has the launcher's install.json, so it opens as the editor.
   Returns true when this copy should not go on to open the editor. */
const EXE_DIR = path.dirname(process.execPath), APP_ID = 'io.github.therealcongo.clipworks';
const inside = (a, b) => { const r = path.relative(path.resolve(b), path.resolve(a)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const installTarget = d => /^clipworks$/i.test(path.basename(String(d || '').replace(/[\\/]+$/, ''))) ? String(d).replace(/[\\/]+$/, '') : path.join(String(d || ''), 'ClipWorks');
async function installTo(dir, opt, progress = () => {}) {
  if (!dir || !path.isAbsolute(dir)) throw new Error('Choose a full folder path, such as C:\\Users\\you\\AppData\\Local\\Programs.');
  const target = installTarget(dir);
  if (inside(target, EXE_DIR) || inside(EXE_DIR, target)) throw new Error('Choose a folder outside the one this copy is running from.');
  try { fs.mkdirSync(target, { recursive: true }); const p = path.join(target, `.bf_${process.pid}`); fs.writeFileSync(p, ''); fs.rmSync(p); }
  catch (e) { throw new Error('ClipWorks cannot write there. Choose a folder of your own (such as the suggested one), or run it as administrator to install for everyone.'); }
  const files = []; const walk = (s, d) => { for (const e of fs.readdirSync(s, { withFileTypes: true })) { if (e.name === 'install.json') continue; const a2 = path.join(s, e.name), b2 = path.join(d, e.name); if (e.isDirectory()) walk(a2, b2); else files.push([a2, b2, fs.statSync(a2).size]); } };
  walk(EXE_DIR, target); const total = files.reduce((x, f) => x + f[2], 0); let done = 0, last = 0;
  for (const [s, d, n] of files) { await fs.promises.mkdir(path.dirname(d), { recursive: true }); await fs.promises.copyFile(s, d); done += n; if (Date.now() - last > 100) { last = Date.now(); progress(done, total, `Copying... ${Math.round(done / total * 100)}%`); } }
  progress(total, total, 'Making shortcuts...');
  const exe = path.join(target, path.basename(process.execPath)), links = process.env.WORKS_LINKS_DIR; // (tests send shortcuts elsewhere)
  const link = p => shell.writeShortcutLink(p, 'create', { target: exe, cwd: target, description: 'ClipWorks video editor', icon: exe, iconIndex: 0, appUserModelId: APP_ID });
  if (opt.desktop) link(path.join(links || app.getPath('desktop'), 'ClipWorks.lnk'));
  if (opt.startMenu) link(path.join(links || path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'), links ? 'ClipWorks (Start).lnk' : 'ClipWorks.lnk'));
  fs.writeFileSync(path.join(target, 'install.json'), JSON.stringify({ installed: new Date().toISOString(), version: app.getVersion(), desktop: !!opt.desktop, startMenu: !!opt.startMenu }, null, 2));
  return exe;
}
const launch = exe => spawn(exe, [], { cwd: path.dirname(exe), detached: true, stdio: 'ignore' }).unref(); // the installed copy takes over
async function firstRun() {
  if (!app.isPackaged || fs.existsSync(path.join(EXE_DIR, 'install.json'))) return false;
  const arg = process.argv.find(a => a.startsWith('--install-to='));
  if (arg) { // scripted
    const links = !process.argv.includes('--no-shortcuts'), ma = (process.argv.find(a => a.startsWith('--models=')) || '').slice(9), keys = ma === 'all' ? BFM.MODELS.map(m => m.key) : ma && ma !== 'none' ? ma.split(',') : [];
    try { const exe = await installTo(arg.slice('--install-to='.length).replace(/^"|"$/g, ''), { desktop: links, startMenu: links }), failed = await installModels(keys, () => {});
      if (failed.length) console.error('Models not downloaded:', failed.join(', ')); launch(exe); app.quit(); }
    catch (e) { console.error('Install failed:', e.message); app.exit(1); }
    return true;
  }
  const iw = new BrowserWindow({ width: 640, height: 520, resizable: false, maximizable: false, minimizable: true, frame: false, backgroundColor: '#0b0d10', title: 'Install ClipWorks', show: false, icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'installer-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  lockNavigation(iw);
  iw.once('ready-to-show', () => iw.show());
  ipcMain.handle('installer:defaults', () => ({ dir: path.join(process.env.LOCALAPPDATA || app.getPath('home'), 'Programs'), version: app.getVersion() }));
  ipcMain.handle('installer:browse', async (_e, from) => { const r = await dialog.showOpenDialog(iw, { title: 'Install ClipWorks in', buttonLabel: 'Choose folder', defaultPath: from || undefined, properties: ['openDirectory', 'createDirectory', 'promptToCreate'] }); return r.canceled ? null : r.filePaths[0]; });
  ipcMain.handle('installer:models', (_e, gpu) => modelList(gpu));
  ipcMain.handle('installer:install', async (_e, opt) => {
    const progress = (d, t, s) => { if (!iw.isDestroyed()) iw.webContents.send('installer:progress', d, t, s); };
    try { const exe = await installTo(opt.dir, opt, progress), failed = await installModels(opt.models || [], progress);
      launch(exe); setTimeout(() => app.quit(), failed.length ? 4000 : 300); return { ok: true, failed }; } /* a moment to read what didn't download */
    catch (e) { return { error: e.message }; }
  });
  ipcMain.on('installer:cancel', () => app.quit());
  iw.loadFile(path.join(__dirname, 'installer.html'));
  return true; // this copy only installs
}
if (process.platform === 'win32') app.setAppUserModelId(APP_ID); // the taskbar groups the running app with its shortcuts (and with a pin the user makes)
app.whenReady().then(async () => { if (await firstRun()) return; if (!app.requestSingleInstanceLock()) return app.quit(); protocol.handle('bfmedia', serveMedia); createWindow(); win.webContents.once('dom-ready', startAgents); });
app.on('before-quit', killAll);
app.on('window-all-closed', () => { killAll(); app.quit(); });
