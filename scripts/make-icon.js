// Renders build/icon.svg into the app icon: build/icon.png (256) and build/icon.ico (16 to 256). package.js writes the .ico
// into ClipWorks.exe and ships it for the window; release.js gives it to the setup program.
// Uses npm's Electron, so the SVG renders exactly as Chromium draws it (the icon is drawn with strokes only, no font).
// Run from the project folder after changing the SVG: node_modules\electron\dist\electron.exe scripts\make-icon.js
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), BUILD = path.join(ROOT, 'build'), ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// an .ico whose frames are PNGs (Windows Vista and later)
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    head[e] = head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map(p => p.data)]);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  try {
    const svg = fs.readFileSync(path.join(BUILD, 'icon.svg'), 'utf8');
    const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
    await win.loadURL('about:blank');
    const sizes = ICO_SIZES;
    const out = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image();
      img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}';
      await img.decode();
      const result = {};
      for (const n of ${JSON.stringify(sizes)}) {
        const c = document.createElement('canvas');
        c.width = c.height = n;
        c.getContext('2d').drawImage(img, 0, 0, n, n);
        result[n] = c.toDataURL('image/png').split(',')[1];
      }
      return result;
    })()`);
    const png = n => Buffer.from(out[n], 'base64');
    fs.writeFileSync(path.join(BUILD, 'icon.png'), png(256));
    fs.writeFileSync(path.join(BUILD, 'icon.ico'), ico(ICO_SIZES.map(size => ({ size, data: png(size) }))));
    console.log('Wrote build/icon.png and build/icon.ico');
  } catch (e) { console.error(e); process.exitCode = 1; }
  app.quit();
});
