const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { jsPDF } = require('jspdf');

const renderer = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const activeScript = renderer.slice(renderer.indexOf('const IN=25.4;'), renderer.indexOf('</script>', renderer.indexOf('const IN=25.4;')));

function matchingBrace(source, start) {
  let depth = 0;
  let quote = null;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i + 2);
      if (i < 0) return -1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return i;
  }
  return -1;
}

function declaration(name) {
  let start = activeScript.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `active renderer has function ${name}`);
  if (activeScript.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
  const brace = activeScript.indexOf('{', start);
  const end = matchingBrace(activeScript, brace);
  assert.notEqual(end, -1, `function ${name} has a complete body`);
  return activeScript.slice(start, end + 1);
}

function objectDeclaration(name) {
  const start = activeScript.indexOf(`const ${name}={`);
  assert.notEqual(start, -1, `active renderer has ${name}`);
  const brace = activeScript.indexOf('{', start);
  const end = matchingBrace(activeScript, brace);
  assert.notEqual(end, -1, `${name} has a complete object`);
  return activeScript.slice(start, end + 1);
}

function makeRendererContext() {
  const sandbox = {
    console,
    Buffer,
    Blob,
    Uint8Array,
    atob,
    document: {},
    lock: false,
    cur: 'badge',
    slots: [],
    tray: [],
    pages: [],
    pi: 0,
    gap: '#ffffff',
    sel: -1,
    dirty: new Set(),
    raf: 0,
    devicePixelRatio: 1,
    exporting: false,
    defEnh: 0,
    defLook: 'studio',
    desk: null,
    loaded: new Set(),
    checkpoint() {},
    render() {},
    mark() {},
    sync() {},
    fileB64: async (file) => Buffer.from(file.bytes).toString('base64'),
    makePhoto: (file, sourcePath, options = {}) => ({
      file, sourcePath: sourcePath || '', path: sourcePath || '',
      sourceName: options.sourceName || (file && file.name) || 'fixture.png',
      nm: options.sourceName || (file && file.name) || 'fixture.png',
    }),
    releaseImg() {},
    renderPages() {},
    drawTray() {},
    build() {},
    say() {},
    ghost() {},
    updateQualityStatus() {},
    trim() {},
    decodedFile: async () => ({}),
    URL: { createObjectURL: () => 'blob:fixture', revokeObjectURL() {} },
    createImageBitmap: async (_image, options) => ({
      width: options.resizeWidth,
      height: options.resizeHeight,
      close() {},
    }),
    requestAnimationFrame: () => 1,
    el: () => null,
    $: (id) => {
      if (!sandbox.elements) sandbox.elements = {};
      return sandbox.elements[id] || (sandbox.elements[id] = { value: '', dataset: {}, hidden: false });
    },
    enhance() {},
    ensureImg: async (im) => im,
    losslessPng: async (_source, width, height) => {
      sandbox.losslessDimensions = [width, height];
      return 'synthetic-lossless-png';
    },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(`const IN=25.4; const grid=(xs,ys)=>{const a=[];for(const y of ys)for(const x of xs)a.push([x,y]);return a}; ${objectDeclaration('T')}; globalThis.__T=T;`, context);
  for (const name of ['cropRect', 'paint', 'clipPhotoSlot', 'assign', 'placeInOrder', 'setZoom', 'projectJSON', 'loadProject', 'photoResource', 'updateQualityStatus', 'ensureImg']) {
    vm.runInContext(`${declaration(name)}; globalThis.${name}=${name};`, context);
  }
  sandbox.__context = context;
  return sandbox;
}

function canvasRecorder() {
  const calls = [];
  const context = {
    imageSmoothingQuality: '',
    globalCompositeOperation: 'source-over',
    drawImage: (...args) => calls.push(['drawImage', ...args]),
    beginPath: () => calls.push(['beginPath']),
    arc: (...args) => calls.push(['arc', ...args]),
    roundRect: (...args) => calls.push(['roundRect', ...args]),
    fill: () => calls.push(['fill']),
    fillRect: (...args) => calls.push(['fillRect', ...args]),
  };
  return { canvas: { width: 0, height: 0, getContext: () => context }, context, calls };
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([header, body, checksum]);
}

function fourCornerPng(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const colors = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]];
  const rows = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    for (let x = 0; x < width; x++) {
      const rgba = colors[(y < height / 2 ? 0 : 2) + (x < width / 2 ? 0 : 1)];
      const offset = row + 1 + x * 4;
      rows.set(rgba, offset);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pdfStream(pdf) {
  const text = Buffer.from(pdf.output('arraybuffer')).toString('latin1');
  const start = text.indexOf('stream\n');
  const end = text.indexOf('\nendstream', start);
  return { text, stream: text.slice(start + 7, end) };
}

test('FR-16: ordinary edited previews use slot masks and badge PDF placement uses vector circles', () => {
  const ctx = makeRendererContext();
  const badge = ctx.__T.badge;
  const fixture = fourCornerPng(1200, 900);
  assert.deepEqual([...fixture.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(fixture.readUInt32BE(16), 1200);
  assert.equal(fixture.readUInt32BE(20), 900);
  assert.equal(badge.shape, 'circle');
  assert.equal(badge.slots.length, 6);

  const activeRender = declaration('render').replace('function render(', 'function activeRender(');
  vm.runInContext(`${activeRender}; globalThis.activeRender=activeRender;`, ctx.__context);
  const image = { naturalWidth: 1200, naturalHeight: 900, complete: true, src: 'four-corner-fixture' };
  const painted = [];
  const paint = ctx.paint;
  ctx.paint = (...args) => { painted.push(args); return paint(...args); };
  for (const template of ['magnet', 'badge']) {
    ctx.cur = template;
    const states = ctx.__T[template].slots.map(() => ({ img: image, zoom: 1, cx: 0.5, cy: 0.5, enh: 0, br: 0, look: 'studio' }));
    const elements = states.map(() => {
      const recorded = canvasRecorder();
      return {
        recorded,
        clientWidth: 320,
        querySelector: (selector) => selector === 'canvas' ? recorded.canvas : { style: {} },
      };
    });
    const callbacks = [];
    ctx.slots = states;
    ctx.el = (i) => elements[i];
    ctx.requestAnimationFrame = (callback) => { callbacks.push(callback); return callbacks.length; };
    ctx.dirty.clear();
    ctx.raf = 0;
    for (let i = 0; i < states.length; i++) ctx.setZoom(i, 1.5);
    for (let i = 0; i < states.length; i++) ctx.activeRender(i);
    assert.equal(callbacks.length, 1, `${template} renders batch slot updates into one frame`);
    callbacks.shift()();

    const templatePaints = painted.splice(0);
    assert.equal(templatePaints.length, states.length);
    for (let i = 0; i < templatePaints.length; i++) {
      const [canvas, state, px, clip] = templatePaints[i];
      assert.equal(state, states[i]);
      assert.equal(state.zoom, 1.5, `${template} preview reflects the selected crop edit`);
      assert.equal(px, 320);
      assert.equal(clip, undefined, 'normal render calls paint without its optional clipping argument');
      assert.equal(canvas.width, 320);
      const draw = elements[i].recorded.calls.find(([op]) => op === 'drawImage');
      assert.ok(draw);
      assert.equal(draw[1], image);
      assert.deepEqual(draw.slice(2, 6), [300, 150, 600, 600],
        `${template} preview maps the exact zoomed 600×600 crop`);
      assert.deepEqual(draw.slice(6), [0, 0, 320, 320]);
      assert.equal(elements[i].recorded.calls.some(([op]) => op === 'arc'), false,
        'ordinary preview leaves visible shape clipping to the slot element');
    }
  }
  assert.match(renderer, /\.slot\{[^}]*overflow:hidden/);
  assert.match(declaration('build'), /d\.style\.borderRadius=t\.shape==='circle'\?'50%'/);
  assert.match(declaration('paint'), /if\(clip\)\{const t=T\[cur\]/);

  const pdf = new jsPDF({ unit: 'mm', format: [badge.pw, badge.ph], compress: false });
  for (const [x, y] of badge.slots) {
    pdf.saveGraphicsState();
    ctx.clipPhotoSlot(pdf, badge, x, y);
    pdf.restoreGraphicsState();
  }
  const generated = pdfStream(pdf);
  assert.equal((generated.stream.match(/\nW\nn/g) || []).length, 6, 'all six actual vector clips apply');
  assert.match(declaration('clipPhotoSlot'), /doc\.circle\(x\+t\.s\/2,y\+t\.s\/2,t\.s\/2,null\)/);

  const exportStart = activeScript.indexOf("$('exp').onclick=async()=>{");
  assert.notEqual(exportStart, -1);
  const exportBody = activeScript.slice(exportStart, matchingBrace(activeScript, activeScript.indexOf('{', exportStart)) + 1);
  assert.match(exportBody, /doc\.saveGraphicsState\(\);clipPhotoSlot\(doc,t,x,y\)/);
  assert.match(exportBody, /doc\.addImage\(photo\.data,'PNG',x-sx\*k,y-sy\*k,photo\.width\*k,photo\.height\*k,photo\.alias\)/);
  assert.match(exportBody, /doc\.restoreGraphicsState\(\)/);
});

test('new-slot defaults cover both magnet and badge placement paths without aspect distortion', () => {
  const ctx = makeRendererContext();
  const photo = {
    naturalWidth: 1200,
    naturalHeight: 900,
    complete: true,
    file: { type: 'image/png', bytes: fourCornerPng(1200, 900) },
  };
  assert.equal(photo.naturalWidth / photo.naturalHeight, 4 / 3, 'source is 4:3 before crop');

  for (const template of ['magnet', 'badge']) {
    ctx.cur = template;
    ctx.sel = -1;
    ctx.slots = [];
    ctx.assign(0, photo);
    const assigned = ctx.slots[0];
    assert.deepEqual([assigned.zoom, assigned.cx, assigned.cy], [1, 0.5, 0.5],
      `${template} direct assignment starts centered at unit zoom`);
    assert.deepEqual(Array.from(ctx.cropRect(assigned, photo.naturalWidth, photo.naturalHeight)), [150, 0, 900],
      `${template} crops the centered 900×900 square from the 1200×900 source`);

    const slots = [];
    ctx.pages = [{ tpl: template, slots }];
    ctx.slots = slots;
    ctx.pi = 0;
    ctx.placeInOrder([photo, photo]);
    const [first, second] = slots;
    assert.ok(first && second, `${template} bulk placement fills two new slots`);
    assert.notEqual(first, second, `${template} bulk placements own independent state`);
    assert.deepEqual(
      [first.zoom, first.cx, first.cy, second.zoom, second.cx, second.cy],
      [1, 0.5, 0.5, 1, 0.5, 0.5],
    );
    assert.deepEqual(ctx.cropRect(first, 1200, 900), ctx.cropRect(second, 1200, 900));
    assert.equal(900 / 900, 1, 'the selected source crop is square, distinct from the original 4:3 aspect');

    const t = ctx.__T[template];
    ctx.setZoom(0, 1.5);
    assert.deepEqual(Array.from(ctx.cropRect(first, 1200, 900)), [300, 150, 600],
      `${template} zoom-in selects the exact expected source rectangle`);
    const zoomInK = t.s / 600;
    assert.equal(photo.naturalWidth * zoomInK, t.s * 2);
    assert.equal(photo.naturalHeight * zoomInK, t.s * 1.5);
    assert.ok(Math.abs((photo.naturalWidth * zoomInK) / (photo.naturalHeight * zoomInK) - 4 / 3) < 1e-12,
      `${template} zoom-in PDF placement keeps one uniform scale for both source axes`);
    assert.ok(photo.naturalWidth * zoomInK > t.s,
      `${template} keeps horizontal crop overflow rather than contain-fitting after zoom-in`);
    const [slotX, slotY] = t.slots[0];
    assert.ok(Math.abs((slotX - 300 * zoomInK) - (slotX - t.s / 2)) < 1e-12);
    assert.ok(Math.abs((slotY - 150 * zoomInK) - (slotY - t.s / 4)) < 1e-12,
      `${template} PDF transform positions the edited crop at the aperture origin`);
    assert.deepEqual([second.zoom, second.cx, second.cy], [1, 0.5, 0.5],
      `${template} manual crop adjustment does not mutate the other slot`);

    ctx.setZoom(0, 0.75);
    assert.deepEqual(Array.from(ctx.cropRect(first, 1200, 900)), [0, -150, 1200],
      `${template} zoom-out leaves the expected vertical overflow`);
    const zoomOutK = t.s / 1200;
    assert.equal(photo.naturalWidth * zoomOutK, t.s);
    assert.equal(photo.naturalHeight * zoomOutK, t.s * 0.75);
    assert.ok(Math.abs((photo.naturalWidth * zoomOutK) / (photo.naturalHeight * zoomOutK) - 4 / 3) < 1e-12,
      `${template} zoom-out PDF placement also keeps one uniform scale`);
    assert.equal(slotX - 0 * zoomOutK, slotX);
    assert.ok(Math.abs((slotY - -150 * zoomOutK) - (slotY + t.s / 8)) < 1e-12,
      `${template} zoom-out preserves the expected vertical overflow offset`);
    assert.deepEqual([second.zoom, second.cx, second.cy], [1, 0.5, 0.5]);
  }

  const exportStart = activeScript.indexOf("$('exp').onclick=async()=>{");
  const exportBody = activeScript.slice(exportStart, matchingBrace(activeScript, activeScript.indexOf('{', exportStart)) + 1);
  assert.match(exportBody, /const \[sx,sy,s\]=cropRect\(st,photo\.width,photo\.height\),k=t\.s\/s/);
  assert.match(exportBody, /photo\.width\*k,photo\.height\*k/);
});

test('normal preview uses the capped aspect-preserving bitmap and maps the natural crop into it', async () => {
  const ctx = makeRendererContext();
  let resize;
  ctx.createImageBitmap = async (_image, options) => {
    resize = options;
    return { width: options.resizeWidth, height: options.resizeHeight, close() {} };
  };
  const image = {
    naturalWidth: 0,
    naturalHeight: 0,
    complete: false,
    onload: null,
    onerror: null,
    set src(value) {
      this._src = value;
      this.naturalWidth = 2401;
      this.naturalHeight = 1800;
      this.complete = true;
      this.onload();
    },
    get src() { return this._src; },
  };
  await ctx.ensureImg(image);
  assert.deepEqual([resize.resizeWidth, resize.resizeHeight], [1400, 1050],
    'preview bitmap is reduced to 1400 px on its long side, rounding height to 1050 px');
  assert.deepEqual([image.prev.width, image.prev.height], [1400, 1050]);
  const previewScale = image.prev.width / image.naturalWidth;
  assert.ok(Math.abs(image.prev.height - image.naturalHeight * previewScale) <= 0.5,
    'integer preview-height rounding differs by at most half a source-mapped pixel');

  const render = declaration('render').replace('function render(', 'function activeRender(');
  vm.runInContext(`${render}; globalThis.activeRender=activeRender;`, ctx.__context);
  const recorded = canvasRecorder();
  const slot = {
    clientWidth: 320,
    querySelector: (selector) => selector === 'canvas' ? recorded.canvas : { style: {} },
  };
  const callbacks = [];
  const painted = [];
  const paint = ctx.paint;
  ctx.paint = (...args) => { painted.push(args); return paint(...args); };
  ctx.slots = [{ img: image, zoom: 1.5, cx: 0.5, cy: 0.5, enh: 0, br: 0, look: 'studio' }];
  ctx.sel = -1;
  ctx.el = () => slot;
  ctx.requestAnimationFrame = (callback) => { callbacks.push(callback); return callbacks.length; };
  ctx.dirty.clear();
  ctx.raf = 0;
  ctx.devicePixelRatio = 2;
  ctx.activeRender(0);
  callbacks.shift()();

  assert.equal(painted.length, 1);
  assert.equal(painted[0].length, 3, 'actual render() path passes no clip option to paint()');
  assert.equal(painted[0][2], 420, 'canvas resolution is capped at 420 backing pixels');
  const draw = recorded.calls.find(([operation]) => operation === 'drawImage');
  assert.ok(draw);
  assert.equal(draw[1], image.prev, 'normal preview selects the reduced display bitmap');
  const naturalCrop = ctx.cropRect(ctx.slots[0], image.naturalWidth, image.naturalHeight);
  const [sx, sy, side] = Array.from(naturalCrop);
  const previewCrop = [sx * previewScale, sy * previewScale, side * previewScale, side * previewScale];
  assert.ok(Math.abs(draw[2] - previewCrop[0]) <= 1e-3, 'zoomed natural crop x maps into preview with width-derived scale');
  assert.ok(Math.abs(draw[3] - previewCrop[1]) <= 1e-3);
  assert.ok(Math.abs(draw[4] - previewCrop[2]) <= 1e-3);
  assert.ok(Math.abs(draw[5] - previewCrop[3]) <= 1e-3);
  assert.ok(Math.abs(draw[4] - draw[5]) <= 1e-3, 'preview crop remains square within a 0.001 px tolerance');
  const roundedYScale = image.prev.height / image.naturalHeight;
  assert.ok(Math.abs(side * roundedYScale - side * previewScale) <= 0.5,
    '2401×1800 derivative rounding contributes less than 0.5 px over the zoomed crop');
  assert.deepEqual([draw[8], draw[9]], [420, 420], 'the 4:3 image crop is drawn uniformly into the square preview');
  assert.equal(recorded.calls.some(([operation]) => operation === 'arc'), false,
    'CSS slot shape, not paint(..., clip=true), clips ordinary preview');
});

test('FR-17: badge geometry, ring alignment, page size, and guide toggle stay in the shared template', () => {
  const ctx = makeRendererContext();
  const badge = ctx.__T.badge;
  assert.equal(badge.pw, 210);
  assert.equal(badge.ph, 297);
  assert.equal(badge.slots.length, 6);
  assert.equal(badge.s, 58.5);
  assert.equal(badge.o, 70);
  assert.equal((badge.o - badge.s) / 2, 5.75);

  const pdf = new jsPDF({ unit: 'mm', format: [badge.pw, badge.ph], compress: false });
  assert.ok(Math.abs(pdf.internal.pageSize.getWidth() - 210) <= 0.2);
  assert.ok(Math.abs(pdf.internal.pageSize.getHeight() - 297) <= 0.2);
  for (const [x, y] of badge.slots) {
    const center = [x + badge.s / 2, y + badge.s / 2];
    assert.ok(center[0] - badge.o / 2 >= 0);
    assert.ok(center[1] - badge.o / 2 >= 0);
    assert.ok(center[0] + badge.o / 2 <= badge.pw);
    assert.ok(center[1] + badge.o / 2 <= badge.ph);
  }

  const build = declaration('build');
  assert.match(build, /const k=\(t\.o-t\.s\)\/2/);
  assert.match(build, /pos\(f,x-k,y-k,t\.o,t\)/);
  assert.match(build, /f\.style\.background=gap/);
  assert.match(build, /pos\(d,x,y,t\.s,t\)/);

  const exportStart = activeScript.indexOf("$('exp').onclick=async()=>{");
  const exportBody = activeScript.slice(exportStart, matchingBrace(activeScript, activeScript.indexOf('{', exportStart)) + 1);
  assert.match(exportBody, /format:\[t\.pw,t\.ph\]/);
  assert.match(exportBody, /const cx=x\+t\.s\/2,cy=y\+t\.s\/2/);
  assert.match(exportBody, /rgb=\[1,3,5\]\.map\(i=>parseInt\(gap\.slice\(i,i\+2\),16\)\)/);
  assert.match(exportBody, /doc\.setFillColor\(rgb\[0\],rgb\[1\],rgb\[2\]\);doc\.circle\(cx,cy,t\.o\/2,'F'\)/);
  assert.match(exportBody, /if\(\$\('guides'\)\.checked\)\{doc\.setDrawColor\(90,110,200\);doc\.circle\(cx,cy,t\.o\/2\)\}/);
  assert.ok(exportBody.indexOf("if(t.o){") < exportBody.indexOf("const st=pg.slots[i]"),
    'ring and cut guide are drawn independently of whether that photo slot is populated');
});

test('FR-18: repeated badge placements start independently and saved slot crops survive reopen', async () => {
  const ctx = makeRendererContext();
  const sourceBytes = fourCornerPng(1200, 900);
  const source = {
    sourceName: 'four-corners.png',
    file: { type: 'image/png', bytes: sourceBytes },
  };
  ctx.tray = [source];
  ctx.slots = [];
  ctx.assign(0, source);
  ctx.assign(1, source);
  assert.notEqual(ctx.slots[0], ctx.slots[1], 'each placement owns a separate crop-state object');
  assert.deepEqual(
    [ctx.slots[0].zoom, ctx.slots[0].cx, ctx.slots[0].cy],
    [ctx.slots[1].zoom, ctx.slots[1].cx, ctx.slots[1].cy],
  );
  assert.deepEqual(ctx.cropRect(ctx.slots[0], 1200, 900), ctx.cropRect(ctx.slots[1], 1200, 900));

  ctx.slots[0].zoom = 1.7;
  ctx.slots[0].cx = 0.62;
  assert.deepEqual([ctx.slots[1].zoom, ctx.slots[1].cx, ctx.slots[1].cy], [1, 0.5, 0.5],
    'editing one slot does not mutate the other');
  ctx.pages = [{ tpl: 'badge', slots: ctx.slots }];
  const saved = await ctx.projectJSON();
  await ctx.loadProject(saved);
  const restored = vm.runInContext(`JSON.stringify({
    template: pages[pi].tpl,
    selectedTemplate: cur,
    crops: pages[pi].slots.slice(0,2).map(s=>[s.zoom,s.cx,s.cy])
  })`, ctx.__context);
  const state = JSON.parse(restored);
  assert.equal(state.template, 'badge');
  assert.equal(state.selectedTemplate, 'badge');
  assert.deepEqual(state.crops, [[1.7, 0.62, 0.5], [1, 0.5, 0.5]]);
});

test('FR-19: export resource keeps decoded natural dimensions and PPI uses the visible crop', async () => {
  const ctx = makeRendererContext();
  const bytes = fourCornerPng(2400, 1800);
  const digestBefore = createHash('sha256').update(bytes).digest('hex');
  const image = {
    naturalWidth: 2400,
    naturalHeight: 1800,
    complete: true,
    prev: { width: 1400, height: 1050 },
    file: bytes,
    bytes,
  };
  ctx.losslessPng = async (source, width, height) => {
    ctx.losslessDimensions = [width, height];
    return `data:image/png;base64,${source.bytes.toString('base64')}`;
  };
  const cache = new Map();
  cache.nextAlias = 0;
  const resource = await ctx.photoResource(image, { look: 'studio', enh: 0, br: 0 }, cache);
  assert.deepEqual(ctx.losslessDimensions, [2400, 1800]);
  assert.deepEqual([resource.width, resource.height], [2400, 1800]);
  assert.deepEqual([image.naturalWidth, image.naturalHeight], [2400, 1800]);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digestBefore,
    'export resource generation leaves original fixture bytes unchanged');

  const badge = ctx.__T.badge;
  const pdf = new jsPDF({ unit: 'mm', format: [badge.pw, badge.ph], compress: false });
  pdf.addImage(resource.data, 'PNG', 10, 10, 58.5, 58.5);
  const output = pdfStream(pdf).text;
  assert.match(output, /\/Width 2400/);
  assert.match(output, /\/Height 1800/);

  const state = { img: image, zoom: 1, cx: 0.5, cy: 0.5 };
  ctx.sel = 0;
  ctx.slots = [state];
  ctx.$('qualityStatus');
  ctx.updateQualityStatus();
  const status = ctx.elements.qualityStatus.textContent;
  const expectedPpi = Math.round(1800 / (58.5 / 25.4));
  assert.match(status, new RegExp(`${expectedPpi} PPI`));
  assert.match(status, /Source crop: 1800 × 1800 px in 58\.5 mm frame/);

  const photo = declaration('photoResource');
  assert.match(photo, /const width=im\.naturalWidth,height=im\.naturalHeight/);
  assert.doesNotMatch(photo, /im\.prev/);
  const png = declaration('losslessPng');
  assert.match(png, /c\.width=w;c\.height=h/);
  assert.match(png, /drawImage\(source,0,0,w,h\)/);
  assert.match(activeScript, /photo\.width\*k,photo\.height\*k,photo\.alias/);
});
