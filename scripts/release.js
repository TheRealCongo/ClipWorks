// Builds a release for the setup program, in dist/release/<version>/:
//   clipworks-runtime-<electron>.zip   the Electron runtime (changes rarely)
//   clipworks-ffmpeg-<ffmpeg>.zip      resources/bin: ffmpeg, ffprobe and their libraries (changes rarely)
//   clipworks-app-<version>.zip        resources/app, with the readme and user guide in _root (every release)
//   manifest.json                     the three parts with their versions, sizes and SHA-256
//   ClipWorks-Setup.exe                the small installer that downloads the parts named in the newest manifest
// Every release carries all three parts, so GitHub's releases/latest/download/<file> always finds them. Installed copies no
// longer update themselves (BaseWorks, the launcher, updates ClipWorks). Publishing is a separate step (printed at the end).
// Run from the project folder: node scripts/release.js   (add --no-package to cut from the existing dist/ClipWorks)
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist'), OUT = path.join(DIST, 'ClipWorks');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')), V = pkg.version, REPO = pkg.works.updates;
const REL = path.join(DIST, 'release', V), SETUP = path.join(__dirname, 'setup');
const WIN = process.env.SystemRoot || 'C:\\Windows', TAR = path.join(WIN, 'System32', 'tar.exe'), CSC = path.join(WIN, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const hidden = { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };

if (!process.argv.includes('--no-package')) execFileSync(process.execPath, [path.join(__dirname, 'package.js')], { stdio: 'inherit', windowsHide: true }); // a fresh package to cut from (--no-package reuses dist)
fs.rmSync(REL, { recursive: true, force: true }); fs.mkdirSync(REL, { recursive: true });

const zip = (name, cwd, entries) => {
  execFileSync(TAR, ['-a', '-c', '-f', path.join(REL, name), ...entries], { cwd, ...hidden });
  const file = path.join(REL, name);
  return { file: name, size: fs.statSync(file).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
};
const DOCS = ['README.txt', 'ClipWorks User Guide.pdf'];
const electron = fs.readFileSync(path.join(OUT, 'resources', 'RUNTIME.txt'), 'utf8').trim(); // Electron's version and our exe icon (package.js)
const ffmpegV = fs.readFileSync(path.join(OUT, 'resources', 'bin', 'VERSION.txt'), 'utf8').trim();

const top = fs.readdirSync(OUT).filter(f => f !== 'resources' && !DOCS.includes(f));
const res = fs.readdirSync(path.join(OUT, 'resources')).filter(f => f !== 'app' && f !== 'bin').map(f => `resources/${f}`);
const runtime = zip(`clipworks-runtime-${electron}.zip`, OUT, [...top, ...res]);
const ffmpeg = zip(`clipworks-ffmpeg-${ffmpegV}.zip`, OUT, ['resources/bin']);
const stage = path.join(DIST, 'release', 'stage-app');
fs.rmSync(stage, { recursive: true, force: true }); fs.cpSync(path.join(OUT, 'resources', 'app'), stage, { recursive: true });
fs.mkdirSync(path.join(stage, '_root')); for (const d of DOCS) fs.copyFileSync(path.join(OUT, d), path.join(stage, '_root', d));
const app = zip(`clipworks-app-${V}.zip`, stage, fs.readdirSync(stage));
fs.rmSync(stage, { recursive: true, force: true });
const manifest = { version: V, runtime: { version: electron, ...runtime }, ffmpeg: { version: ffmpegV, ...ffmpeg }, app: { version: V, ...app } };
fs.writeFileSync(path.join(REL, 'manifest.json'), JSON.stringify(manifest, null, 2));

// the setup program, compiled by Windows' own C# compiler, with the app's icon (build/icon.ico, drawn by scripts/make-icon.js)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bfsetup-')), config = path.join(tmp, 'Config.g.cs');
// (its name and version first, as Explorer's Details tab shows them; assembly attributes must come before the class)
fs.writeFileSync(config,
  `[assembly: System.Reflection.AssemblyTitle("ClipWorks Setup")]\r\n[assembly: System.Reflection.AssemblyProduct("ClipWorks")]\r\n` +
  `[assembly: System.Reflection.AssemblyCompany("TheRealCongo")]\r\n[assembly: System.Reflection.AssemblyCopyright("Copyright 2026 TheRealCongo")]\r\n` +
  `[assembly: System.Reflection.AssemblyFileVersion(${JSON.stringify(V.split('-')[0])})]\r\n[assembly: System.Reflection.AssemblyInformationalVersion(${JSON.stringify(V)})]\r\n` +
  `static class Config { public const string Base = ${JSON.stringify(`https://github.com/${REPO}/releases/latest/download/`)}; }\r\n`);
const refs = ['System.Web.Extensions.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll', 'System.Windows.Forms.dll', 'System.Drawing.dll'].map(r => `/r:${r}`);
const ico = path.join(ROOT, 'build', 'icon.ico');
const csc = args => { try { execFileSync(CSC, ['/nologo', '/optimize', ...refs, ...args], hidden); } catch (e) { console.error(String(e.stdout || '') + String(e.stderr || '')); throw new Error('C# compile failed'); } };
csc(['/target:winexe', `/win32icon:${ico}`, `/out:${path.join(REL, 'ClipWorks-Setup.exe')}`, path.join(SETUP, 'Setup.cs'), config]);
fs.rmSync(tmp, { recursive: true, force: true });

const mb = n => (n / 1048576).toFixed(1) + ' MB';
console.log(`Release ${V} in ${REL}`);
for (const k of ['runtime', 'ffmpeg', 'app']) console.log(`  ${manifest[k].file}  ${mb(manifest[k].size)}`);
console.log(`  ClipWorks-Setup.exe  ${(fs.statSync(path.join(REL, 'ClipWorks-Setup.exe')).size / 1024).toFixed(0)} KB`);
console.log(`Publish (after review): gh release create v${V} "${REL}\\*" --repo ${REPO} --title "ClipWorks ${V}"`);
