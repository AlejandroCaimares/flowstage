import { readFile } from 'node:fs/promises';
import { crc32, deflateRawSync } from 'node:zlib';

// Build the same small, deterministic ZIP on Windows, macOS and Linux.
// Only ship the development plugin, never a project or local configuration.
const files = ['manifest.json', 'code.js', 'ui.html', 'README.md'];

export async function figmaPackage() {
  const entries = [], directory = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from('figma-plugin/' + file);
    const bytes = await readFile(new URL('../figma-plugin/' + file, import.meta.url));
    const packed = deflateRawSync(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // DEFLATE
    local.writeUInt16LE(33, 12); // ZIP epoch, 1980-01-01
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    local.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    entries.push(local, name, packed);
    directory.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, index, end]);
}
