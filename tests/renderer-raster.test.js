const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const rendererPath = path.join(root, 'index.html');
const electronPath = require('electron');

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

function checkerPng(width, height) {
  const palette = [
    [[240, 24, 24], [170, 16, 16]],
    [[20, 220, 32], [14, 150, 24]],
    [[24, 52, 240], [18, 38, 168]],
    [[240, 220, 20], [168, 150, 14]],
  ];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;

  const rowBytes = 1 + width * 4;
  const rows = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      const quadrant = (y >= height / 2 ? 2 : 0) + (x >= width / 2 ? 1 : 0);
      const shade = (Math.floor(x / 96) + Math.floor(y / 96)) % 2;
      const offset = row + 1 + x * 4;
      rows[offset] = palette[quadrant][shade][0];
      rows[offset + 1] = palette[quadrant][shade][1];
      rows[offset + 2] = palette[quadrant][shade][2];
      rows[offset + 3] = 255;
    }
  }

  return {
    width,
    height,
    palette,
    png: Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', header),
      pngChunk('IDAT', zlib.deflateSync(rows)),
      pngChunk('IEND', Buffer.alloc(0)),
    ]).toString('base64'),
  };
}

const rasterHook = String.raw`
async function withExifOrientation(pngBytes, orientation) {
  const url = URL.createObjectURL(new Blob([pngBytes], { type: 'image/png' }));
  const source = new Image();
  source.src = url;
  await source.decode();
  URL.revokeObjectURL(url);
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  canvas.getContext('2d').drawImage(source, 0, 0);
  const jpegBlob = await new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve(blob) : reject(new Error('Could not create JPEG fixture')),
    'image/jpeg',
    1,
  ));
  const jpeg = new Uint8Array(await jpegBlob.arrayBuffer());
  const exif = new Uint8Array([
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00,
    0x00, 0x00, orientation, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ]);
  return new Blob([jpeg.subarray(0, 2), exif, jpeg.subarray(2)], { type: 'image/jpeg' });
}

Object.defineProperty(window, '__artistStudioRasterTest', {
  value: async function(fixtures) {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 3 });
    cur = 'magnet';
    pages = [{ tpl: 'magnet', slots: [] }];
    pi = 0;
    slots = pages[0].slots;
    sel = 0;
    $('tpl').value = 'magnet';
    build();
    renderPages();

    const results = [];
    for (const fixture of fixtures) {
      const bytes = Uint8Array.from(atob(fixture.png), (character) => character.charCodeAt(0));
      const source = fixture.exifOrientation
        ? await withExifOrientation(bytes, fixture.exifOrientation)
        : new Blob([bytes], { type: 'image/png' });
      const image = makePhoto(source, null, { sourceName: fixture.name });
      await ensureImg(image);

      const slot = el(0);
      const canvas = slot.querySelector('canvas');
      const slotWidth = slot.clientWidth;
      const preview = image.prev ? [image.prev.width, image.prev.height] : null;
      const drawSources = [];
      const prototype = CanvasRenderingContext2D.prototype;
      const originalDrawImage = prototype.drawImage;
      prototype.drawImage = function(source, ...args) {
        if (this.canvas === canvas) drawSources.push(source === image.prev ? 'preview' : source === image ? 'source' : 'other');
        return originalDrawImage.call(this, source, ...args);
      };

      try {
        assign(0, image);
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      } finally {
        prototype.drawImage = originalDrawImage;
      }

      const state = slots[0];
      const crop = cropRect(state, image.naturalWidth, image.naturalHeight);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const rowSourcePixels = new Uint32Array(canvas.height);
      const shadeCounts = fixture.palette.map(() => [0, 0]);
      let transparentPixels = 0;

      const distanceSquared = (r, g, b, color) =>
        (r - color[0]) ** 2 + (g - color[1]) ** 2 + (b - color[2]) ** 2;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const offset = (y * canvas.width + x) * 4;
          const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2], a = pixels[offset + 3];
          if (a !== 255) transparentPixels++;

          let paletteDistance = Infinity;
          for (const colors of fixture.palette) {
            for (const color of colors) paletteDistance = Math.min(paletteDistance, distanceSquared(r, g, b, color));
          }
          if (paletteDistance <= 75 ** 2) {
            rowSourcePixels[y]++;
            const quadrant = (y >= canvas.height / 2 ? 2 : 0) + (x >= canvas.width / 2 ? 1 : 0);
            let quadrantDistance = Infinity;
            let quadrantShade = -1;
            for (let shade = 0; shade < 2; shade++) {
              const distance = distanceSquared(r, g, b, fixture.palette[quadrant][shade]);
              if (distance < quadrantDistance) { quadrantDistance = distance; quadrantShade = shade; }
            }
            if (quadrantDistance <= 75 ** 2) shadeCounts[quadrant][quadrantShade]++;
          }
        }
      }

      results.push({
        name: fixture.name,
        natural: [image.naturalWidth, image.naturalHeight],
        zoomCenter: [state.zoom, state.cx, state.cy],
        crop,
        preview,
        dpr: window.devicePixelRatio,
        slotWidth,
        canvas: [canvas.width, canvas.height],
        drawSources,
        transparentPixels,
        minimumSourcePixelsInRow: Math.min(...rowSourcePixels),
        checkerShadeCounts: shadeCounts,
      });
    }
    return results;
  },
});
`;

function makeInstrumentedPage() {
  const renderer = fs.readFileSync(rendererPath, 'utf8');
  const head = '<head>';
  assert.ok(renderer.includes(head), 'active renderer contains a head element');
  const withBase = renderer.replace(head, `${head}\n<base href="${pathToFileURL(root + path.sep).href}">`);
  const end = withBase.lastIndexOf('</script>');
  assert.notEqual(end, -1, 'active renderer has its inline application script');
  return withBase.slice(0, end) + rasterHook + '\n' + withBase.slice(end);
}

function runElectron(appDir, environment) {
  return new Promise((resolve, reject) => {
    const child = spawn(electronPath, ['--headless', '--no-sandbox', '--disable-gpu', appDir], {
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, 90000);
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timeout);
      if (timedOut) return reject(new Error(`Electron raster test timed out.\n${stdout}\n${stderr}`));
      resolve({ code, signal, stdout, stderr });
    });
  });
}

test('active renderer paints opaque square crops into real Chromium canvas pixels', async (t) => {
  assert.equal(typeof electronPath, 'string', 'Electron is available as a project dependency');

  const fixtures = [
    { ...checkerPng(1200, 900), name: '1200x900' },
    { ...checkerPng(1800, 1350), name: '1800x1350' },
    { ...checkerPng(1800, 1200), name: '1800x1200-exif6', exifOrientation: 6 },
  ];
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'artist-render-raster-'));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

  const appDir = path.join(temporary, 'app');
  fs.mkdirSync(appDir);
  const pagePath = path.join(temporary, 'renderer-raster.html');
  const fixturesPath = path.join(temporary, 'fixtures.json');
  fs.writeFileSync(pagePath, makeInstrumentedPage());
  fs.writeFileSync(fixturesPath, JSON.stringify(fixtures));
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
    name: 'artist-studio-render-raster-test',
    version: '1.0.0',
    main: 'main.js',
  }));
  fs.writeFileSync(path.join(appDir, 'main.js'), `
    const fs = require('node:fs');
    const path = require('node:path');
    const { app, BrowserWindow } = require('electron');
    app.disableHardwareAcceleration();
    app.setPath('userData', path.join(process.env.AS_RASTER_TEMP, 'user-data'));
    app.whenReady().then(async () => {
      const window = new BrowserWindow({
        width: 1320,
        height: 920,
        show: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      window.webContents.setBackgroundThrottling(false);
      await window.loadFile(process.env.AS_RASTER_PAGE);
      const fixtures = JSON.parse(fs.readFileSync(process.env.AS_RASTER_FIXTURES, 'utf8'));
      const result = await window.webContents.executeJavaScript(
        'window.__artistStudioRasterTest(' + JSON.stringify(fixtures) + ')',
        true,
      );
      process.stdout.write('RASTER_RESULT:' + JSON.stringify(result) + '\\n');
      app.exit(0);
    }).catch((error) => {
      process.stderr.write((error && error.stack) || String(error));
      app.exit(1);
    });
  `);

  const child = await runElectron(appDir, {
    ...process.env,
    AS_RASTER_PAGE: pagePath,
    AS_RASTER_FIXTURES: fixturesPath,
    AS_RASTER_TEMP: temporary,
  });
  assert.equal(child.code, 0, `Electron renderer failed.\n${child.stdout}\n${child.stderr}`);
  const resultLine = child.stdout.split(/\r?\n/).find((line) => line.startsWith('RASTER_RESULT:'));
  assert.ok(resultLine, `Electron returned no raster result.\n${child.stdout}\n${child.stderr}`);
  const results = JSON.parse(resultLine.slice('RASTER_RESULT:'.length));

  assert.equal(results.length, 3);
  for (const result of results) {
    assert.deepEqual(result.zoomCenter, [1, 0.5, 0.5], `${result.name} uses fresh-slot framing`);
    const side = Math.min(...result.natural);
    assert.deepEqual(result.crop, [(result.natural[0] - side) / 2, (result.natural[1] - side) / 2, side],
      `${result.name} uses a centered square crop`);
    assert.equal(result.dpr, 3);
    assert.equal(Math.min(420, Math.round(result.slotWidth * result.dpr) || 300), 420);
    assert.deepEqual(result.canvas, [420, 420], `${result.name} uses the renderer's capped square canvas`);
    assert.deepEqual(result.drawSources, [result.name === '1200x900' ? 'source' : 'preview'],
      `${result.name} takes the expected in-bounds image source through paint()`);
    assert.equal(result.transparentPixels, 0, `${result.name} leaves no unpainted transparent pixels: ${JSON.stringify(result)}`);
    assert.ok(result.minimumSourcePixelsInRow >= result.canvas[0] * 0.98,
      `${result.name} has source-color pixels through every row: ${JSON.stringify(result)}`);
    if (result.name === '1800x1200-exif6') continue;
    for (const [quadrant, counts] of result.checkerShadeCounts.entries()) {
      const minimumShadePixels = Math.floor(result.canvas[0] * result.canvas[1] / 4 * 0.05);
      assert.ok(counts.every((count) => count >= minimumShadePixels),
        `${result.name} preserves both checker shades in crop quadrant ${quadrant}: ${counts}`);
    }
  }
  assert.deepEqual(results[0].natural, [1200, 900]);
  assert.deepEqual(results[0].crop, [150, 0, 900]);
  assert.equal(results[0].preview, null, '1200×900 exercises the natural-image branch');
  assert.deepEqual(results[1].preview, [1400, 1050], '1800×1350 creates the 1400-pixel preview derivative');
  assert.deepEqual(results[2].natural, [1200, 1800], 'EXIF orientation determines the displayed dimensions');
  assert.deepEqual(results[2].preview, [933, 1400], 'EXIF-oriented preview follows displayed dimensions');
  assert.equal(results[2].drawSources[0], 'preview', 'EXIF-oriented JPEG uses the normalized preview');
});
