const assert = require('node:assert/strict');
const test = require('node:test');
const zlib = require('node:zlib');
const { jsPDF } = require('jspdf');
const { registerSrgbIcc } = require('../pdf-icc.js');

function pngChunk(type, data) {
  const name = Buffer.from(type);
  const body = Buffer.concat([name, data]);
  const crc = zlib.crc32 ? zlib.crc32(body) : crc32(body);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc >>> 0);
  return Buffer.concat([length, body, checksum]);
}

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function rgbaPng() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', zlib.deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function testProfile() {
  const bytes = new Uint8Array(128);
  new DataView(bytes.buffer).setUint32(0, bytes.length);
  bytes.set(Buffer.from('RGB '), 16);
  bytes.set(Buffer.from('acsp'), 36);
  return bytes;
}

test('embeds RGB PNGs with an ICCBased color space and leaves alpha masks gray', () => {
  const doc = new jsPDF({ compress: true });
  const restore = registerSrgbIcc(doc, testProfile());
  doc.addImage(`data:image/png;base64,${rgbaPng().toString('base64')}`, 'PNG', 10, 10, 20, 20);
  const pdf = Buffer.from(doc.output('arraybuffer')).toString('latin1');
  restore();

  assert.match(pdf, /\/ColorSpace \[\/ICCBased \d+ 0 R\]/);
  assert.match(pdf, /\/ColorSpace \/DeviceGray/);
  assert.match(pdf, /\/N 3/);
  assert.match(pdf, /\/Alternate \/DeviceRGB/);
  assert.match(pdf, /\/Filter \/FlateDecode/);
});

test('rejects non-RGB or malformed ICC profile data', () => {
  const profile = testProfile();
  profile[16] = 'G'.charCodeAt(0);
  assert.throws(() => registerSrgbIcc(new jsPDF(), profile), /valid RGB profile/);
});
