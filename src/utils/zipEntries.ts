// src/utils/zipEntries.ts
// Minimal synchronous zip reader over node:zlib. JSZip inflates in JavaScript
// and yields between entries, so six workbooks scanned in parallel each held
// their unpacked sheets at once; this reads one entry at a time, natively.
import { inflateRawSync } from 'node:zlib';

/** Entry name → reader that unpacks it. `null` = not a readable zip. */
export function zipEntries(buf: Buffer): Map<string, () => Buffer> | null {
  // End of central directory: 22 bytes plus a comment of at most 65,535.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) { return null; }
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  // shortcut: no zip64 (directory offset 0xFFFFFFFF); workbooks stay far below 4 GB.
  if (p === 0xffffffff) { return null; }
  const out = new Map<string, () => Buffer>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) { return null; }
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    out.set(name, () => {
      // The local header repeats name and extra field, with its own lengths.
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) { return data; }
      if (method === 8) { return inflateRawSync(data); }
      throw new Error(`zip method ${method}`);
    });
  }
  return out;
}
