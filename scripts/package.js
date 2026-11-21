// Builds a portable copy of ClipWorks to share: dist/ClipWorks/ (Electron runtime, the app, ffmpeg) and a zip of it.
// Run from the project folder: node scripts/package.js
// Needs: npm's electron in node_modules, and ffmpeg/ffprobe (with whisper) on PATH or named by WORKS_FFMPEG / WORKS_FFPROBE.
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist'), OUT = path.join(DIST, 'ClipWorks'), ZIP = path.join(DIST, 'ClipWorks.zip');
const which = n => fs.realpathSync(execFileSync('where', [n], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).find(Boolean).trim());
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
// the Electron runtime, renamed, without its default app (Electron runs resources/app instead)
fs.cpSync(path.join(ROOT, 'node_modules', 'electron', 'dist'), OUT, { recursive: true, filter: s => !s.endsWith('default_app.asar') });
fs.renameSync(path.join(OUT, 'electron.exe'), path.join(OUT, 'ClipWorks.exe'));
// our icon in place of Electron's (Explorer, shortcuts and pinned taskbar buttons show the exe's icon); build/icon.ico comes from build/icon.svg (scripts/make-icon.js)
// and ClipWorks' version in place of Electron's (the release workflow checks it), and its name (Task Manager shows the file description)
const ICON = path.join(ROOT, 'build', 'icon.ico'), VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
execFileSync(path.join(ROOT, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'), [path.join(OUT, 'ClipWorks.exe'), '--set-icon', ICON, '--set-file-version', VERSION, '--set-product-version', VERSION,
  '--set-version-string', 'FileDescription', 'ClipWorks', '--set-version-string', 'ProductName', 'ClipWorks',
  // and its maker and file name in place of Electron's (GitHub, Inc., electron.exe), as Explorer's Details tab shows them
  '--set-version-string', 'CompanyName', 'TheRealCongo', '--set-version-string', 'LegalCopyright', 'Copyright 2026 TheRealCongo',
  '--set-version-string', 'OriginalFilename', 'ClipWorks.exe', '--set-version-string', 'InternalName', 'ClipWorks'], { windowsHide: true });
// which runtime this is: Electron's version plus our icon in its exe, the runtime part's version in a release's manifest (scripts/release.js)
{ const electronV = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  const iconId = require('crypto').createHash('sha256').update(fs.readFileSync(ICON)).digest('hex').slice(0, 8);
  fs.mkdirSync(path.join(OUT, 'resources'), { recursive: true }); fs.writeFileSync(path.join(OUT, 'resources', 'RUNTIME.txt'), `${electronV}-icon-${iconId}\r\n`); }
// the app itself
const APP = path.join(OUT, 'resources', 'app'); fs.mkdirSync(APP, { recursive: true });
fs.copyFileSync(ICON, path.join(APP, 'icon.ico')); // the windows' own icon (main.js)
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); delete pkg.devDependencies; delete pkg.scripts;
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify(pkg, null, 2));
{ const od = path.join(APP, 'node_modules', 'onnxruntime-web', 'dist'); fs.mkdirSync(od, { recursive: true }); // the model runtime: its WebGPU build and the wasm it loads
  for (const f of ['ort.webgpu.min.js', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) fs.copyFileSync(path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist', f), path.join(od, f));
  // the npm package carries no licence file, so the full MIT notice of ONNX Runtime (github.com/microsoft/onnxruntime) is written here
  fs.writeFileSync(path.join(od, 'LICENSE.txt'), ['ONNX Runtime Web ' + require(path.join(ROOT, 'node_modules', 'onnxruntime-web', 'package.json')).version + ' (https://github.com/microsoft/onnxruntime)', '',
    'MIT License', '', 'Copyright (c) Microsoft Corporation', '',
    'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:', '',
    'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.', '',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.', ''].join('\r\n')); }
for (const f of ['main.js', 'preload.js', 'installer.html', 'installer-preload.js', 'mcp-agent.js', 'mcp-stdio.js', 'CHANGELOG.md', 'WELCOME.md', 'LICENSE']) fs.copyFileSync(path.join(ROOT, f), path.join(APP, f)); // the welcome tour and What's new (src/boot.js); ClipWorks' own MIT licence
fs.cpSync(path.join(ROOT, 'src'), path.join(APP, 'src'), { recursive: true });
// the fonts the page links from node_modules (src/index.html): each linked stylesheet, the font files it names, and its package's licence
for (const m of fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8').matchAll(/href="\.\.\/node_modules\/([^"]+\.css)"/g)) {
  const css = path.join(ROOT, 'node_modules', m[1]), dir = path.dirname(css), to = path.join(APP, 'node_modules', path.dirname(m[1]));
  fs.mkdirSync(path.join(to, 'files'), { recursive: true }); fs.copyFileSync(css, path.join(to, path.basename(css)));
  for (const u of fs.readFileSync(css, 'utf8').matchAll(/url\(\.\/(files\/[^)]+)\)/g)) fs.copyFileSync(path.join(dir, u[1]), path.join(to, u[1]));
  for (const l of fs.readdirSync(dir).filter(n => /^licen[cs]e/i.test(n))) fs.copyFileSync(path.join(dir, l), path.join(to, l));
}
// the tool list AI apps get before ClipWorks has run with agents (Works Connector's --default-tools), made from the page's own tools
{ const AG = require(path.join(ROOT, 'mcp-agent.js')); fs.writeFileSync(path.join(APP, AG.DEFAULT_TOOLS_FILE), JSON.stringify(AG.toolsFromSource(ROOT, VERSION))); }
// ffmpeg and ffprobe (GPL: their licence and readme travel with them). The shared build in vendor/ffmpeg is preferred: the two
// programs share one set of libraries (the DLLs beside them) instead of each carrying a copy, about 200 MB less.
const BIN = path.join(OUT, 'resources', 'bin'); fs.mkdirSync(BIN, { recursive: true });
const VENDOR = path.join(ROOT, 'vendor', 'ffmpeg', 'bin', 'ffmpeg.exe');
const ff = process.env.WORKS_FFMPEG || (fs.existsSync(VENDOR) ? VENDOR : which('ffmpeg')), fp = process.env.WORKS_FFPROBE || path.join(path.dirname(ff), 'ffprobe.exe');
fs.copyFileSync(ff, path.join(BIN, 'ffmpeg.exe')); fs.copyFileSync(fp, path.join(BIN, 'ffprobe.exe'));
for (const f of fs.readdirSync(path.dirname(ff))) if (/\.dll$/i.test(f)) fs.copyFileSync(path.join(path.dirname(ff), f), path.join(BIN, f));
// which ffmpeg this is, the ffmpeg part's version in a release's manifest (scripts/release.js)
fs.writeFileSync(path.join(BIN, 'VERSION.txt'), execFileSync(ff, ['-version'], { encoding: 'utf8', windowsHide: true }).split(/\s+/)[2] + (fs.readdirSync(BIN).some(f => /\.dll$/i.test(f)) ? '-shared' : '') + '\r\n');
for (const [n, to] of [['LICENSE', 'FFMPEG-LICENSE.txt'], ['README.txt', 'FFMPEG-README.txt']]) { const p = path.join(path.dirname(ff), '..', n); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(BIN, to)); }
// for whoever receives it
fs.copyFileSync(path.join(ROOT, 'README-SHARE.txt'), path.join(OUT, 'README.txt')); // quick start and licences
// the licences of the npm packages inside the app (ONNX Runtime Web and what its build bundles)
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'third-party-notices.mjs'), path.join(OUT, 'THIRD-PARTY-NOTICES.txt')], { stdio: 'inherit', windowsHide: true });
fs.copyFileSync(path.join(ROOT, 'docs', 'user-guide', 'ClipWorks User Guide.pdf'), path.join(OUT, 'ClipWorks User Guide.pdf')); // the how-to
// one zip (Windows' own tar writes zip files)
fs.rmSync(ZIP, { force: true });
execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', path.basename(ZIP), path.basename(OUT)], { cwd: DIST, windowsHide: true, stdio: 'inherit' }); // Windows' tar, not a Git or MSYS one
const size = p => fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((s, f) => s + size(path.join(p, f)), 0) : fs.statSync(p).size;
console.log(`Built ${OUT} (${(size(OUT) / 1048576).toFixed(0)} MB) and ${ZIP} (${(fs.statSync(ZIP).size / 1048576).toFixed(0)} MB)`);
