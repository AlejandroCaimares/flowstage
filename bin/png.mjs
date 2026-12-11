// PNG support for Chrome captures: 8-bit RGB or RGBA, non-interlaced.
import { deflateSync, inflateSync } from 'node:zlib';

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = byte & 1 ? (byte >>> 1) ^ 0xedb88320 : byte >>> 1;
  return byte;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_PIXELS = 25_000_000;

function paeth(left, up, corner) {
  const prediction = left + up - corner;
  const a = Math.abs(prediction - left), b = Math.abs(prediction - up), c = Math.abs(prediction - corner);
  if (a <= b && a <= c) return left;
  return b <= c ? up : corner;
}

export function decodePng(png) {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error('Expected a PNG picture.');
  let width, height, channels, ended = false;
  const chunks = [];
  for (let offset = 8; offset + 12 <= png.length;) {
    const size = png.readUInt32BE(offset);
    const end = offset + 8 + size;
    if (end + 4 > png.length) throw new Error('Truncated PNG chunk.');
    const name = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, end);
    if (crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) throw new Error('Invalid PNG checksum.');
    if (name === 'IHDR') {
      if (offset !== 8 || size !== 13) throw new Error('Invalid PNG header.');
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      channels = data[9] === 2 ? 3 : data[9] === 6 ? 4 : 0;
      if (!width || !height || width * height > MAX_PIXELS || !channels ||
          data[8] !== 8 || data[10] || data[11] || data[12]) {
        throw new Error('Expected an 8-bit, non-interlaced RGB or RGBA PNG within the capture size limit.');
      }
    } else if (name === 'IDAT') chunks.push(data);
    else if (name === 'IEND') { ended = true; break; }
    offset = end + 4;
  }
  if (!width || !chunks.length || !ended) throw new Error('Incomplete PNG picture.');
  const stride = width * channels;
  const length = (stride + 1) * height;
  const raw = inflateSync(Buffer.concat(chunks), { maxOutputLength: length });
  if (raw.length !== length) throw new Error('Unexpected PNG data length.');
  const pixels = new Uint8ClampedArray(width * height * 4);
  let dest = 0;
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1) + 1;
    const filter = raw[start - 1];
    if (filter > 4) throw new Error('Unknown PNG filter.');
    for (let x = 0; x < stride; x++) {
      const i = start + x;
      const left = x >= channels ? raw[i - channels] : 0;
      const up = y ? raw[i - stride - 1] : 0;
      const corner = y && x >= channels ? raw[i - stride - 1 - channels] : 0;
      if (filter === 1) raw[i] += left;
      else if (filter === 2) raw[i] += up;
      else if (filter === 3) raw[i] += (left + up) >> 1;
      else if (filter === 4) raw[i] += paeth(left, up, corner);
    }
    for (let x = 0; x < stride; x += channels) {
      pixels[dest++] = raw[start + x];
      pixels[dest++] = raw[start + x + 1];
      pixels[dest++] = raw[start + x + 2];
      pixels[dest++] = channels === 4 ? raw[start + x + 3] : 255;
    }
  }
  return { width, height, pixels };
}

function chunk(name, data) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4, 'ascii');
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

export function encodePng({ width, height, pixels }) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || width * height > MAX_PIXELS || pixels.length !== width * height * 4) {
    throw new Error('Invalid dimensions for PNG encoding.');
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    raw[start] = 1; // Sub filter keeps long flat runs small.
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      raw[start + x + 1] = pixels[i] - (x >= 4 ? pixels[i - 4] : 0);
    }
  }
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
