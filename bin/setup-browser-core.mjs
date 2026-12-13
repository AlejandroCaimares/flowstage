import path from 'node:path';
import zlib from 'node:zlib';

export const VERSION = /^\d+\.\d+\.\d+\.\d+$/;
export const METADATA = 'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json';
export const MAX_ARCHIVE = 512 * 1024 * 1024;

export function browserPlatform(platform, arch) {
  const formats = { 'darwin-arm64': 'mac-arm64', 'darwin-x64': 'mac-x64',
    'linux-x64': 'linux64', 'win32-x64': 'win64', 'win32-ia32': 'win32' };
  return formats[`${platform}-${arch}`];
}

export function shellExecutable(platform) {
  return `chrome-headless-shell-${platform}/chrome-headless-shell${platform.startsWith('win') ? '.exe' : ''}`;
}

export function selectDownload(json, channel, platform) {
  const entry = Object.values(json?.channels || {}).find((row) => row.channel?.toLowerCase() === channel.toLowerCase());
  const match = entry?.downloads?.['chrome-headless-shell']?.find((row) => row.platform === platform);
  if (!match || !VERSION.test(entry.version)) throw new Error(`Chrome for Testing has no ${channel} headless shell for ${platform}.`);
  const url = new URL(match.url);
  if (url.origin !== 'https://storage.googleapis.com' ||
      url.pathname !== `/chrome-for-testing-public/${entry.version}/${platform}/chrome-headless-shell-${platform}.zip` ||
      url.username || url.password || url.search || url.hash) throw new Error('Unexpected Chrome archive URL.');
  return { version: entry.version, url };
}

// Node 22.0 and 22.1 do not expose zlib.crc32.
const crcTable = zlib.crc32 ? null : Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});
const crc32 = zlib.crc32 || ((buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
});

function archivePath(name) {
  const parts = name.replace(/\/$/, '').split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' ||
    /[\\:\x00-\x1f]|[. ]$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) {
    throw new Error(`Unsafe ZIP path: ${JSON.stringify(name)}`);
  }
  return parts.join(path.sep);
}

/** Read ordinary, single-disk ZIPs. Validate the complete directory before extracting anything. */
export function zipEntries(zip) {
  if (zip.length < 22) throw new Error('Truncated ZIP archive.');
  let end = zip.length - 22;
  while (end >= Math.max(0, zip.length - 65557)) {
    if (zip.readUInt32LE(end) === 0x06054b50 && end + 22 + zip.readUInt16LE(end + 20) === zip.length) break;
    end--;
  }
  if (end < Math.max(0, zip.length - 65557)) throw new Error('Missing ZIP directory.');
  const count = zip.readUInt16LE(end + 10);
  const start = zip.readUInt32LE(end + 16);
  if (!count || count === 0xffff || zip.readUInt32LE(end + 4) || zip.readUInt16LE(end + 8) !== count ||
      start + zip.readUInt32LE(end + 12) !== end) throw new Error('Unsupported ZIP directory.');

  const entries = [];
  const seen = new Set();
  let expanded = 0;
  let pos = start;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('Invalid ZIP directory entry.');
    const flags = zip.readUInt16LE(pos + 8);
    const method = zip.readUInt16LE(pos + 10);
    const crc = zip.readUInt32LE(pos + 16);
    const packed = zip.readUInt32LE(pos + 20);
    const size = zip.readUInt32LE(pos + 24);
    const nameBytes = zip.readUInt16LE(pos + 28);
    const nameEnd = pos + 46 + nameBytes;
    const next = nameEnd + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
    const attributes = zip.readUInt32LE(pos + 38);
    const mode = attributes >>> 16;
    const type = mode & 0o170000;
    const offset = zip.readUInt32LE(pos + 42);
    expanded += size;
    if (next > end || zip.readUInt16LE(pos + 34) || flags & 1 || ![0, 8].includes(method) ||
        ![0, 0o100000, 0o040000].includes(type) || expanded > 2 * MAX_ARCHIVE) {
      throw new Error('Unsupported or unsafe ZIP entry.');
    }
    const rawName = zip.subarray(pos + 46, nameEnd);
    const name = new TextDecoder('utf-8', { fatal: true }).decode(rawName);
    const relative = archivePath(name);
    const key = relative.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate ZIP path.');
    seen.add(key);
    const dir = name.endsWith('/');
    if (dir ? size !== 0 : type === 0o040000) throw new Error('Invalid ZIP directory path.');
    if (offset + 30 > start || zip.readUInt32LE(offset) !== 0x04034b50) throw new Error('Invalid ZIP local entry.');
    const data = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    if (data + packed > start || zip.readUInt16LE(offset + 8) !== method ||
        zip.readUInt16LE(offset + 26) !== nameBytes || !zip.subarray(offset + 30, offset + 30 + nameBytes).equals(rawName)) {
      throw new Error('Invalid ZIP entry data.');
    }
    entries.push({ relative, dir, mode, read() {
      const input = zip.subarray(data, data + packed);
      const output = method === 0 ? input : zlib.inflateRawSync(input, { maxOutputLength: Math.max(1, size) });
      if (output.length !== size || crc32(output) !== crc) throw new Error('ZIP integrity check failed.');
      return output;
    } });
    pos = next;
  }
  if (pos !== end) throw new Error('Invalid ZIP directory size.');
  return entries;
}
