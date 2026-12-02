import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * The small part of ZIP that XLSX files need. Reading is defensive: no encryption, no ZIP64, a
 * bounded number of entries, and every entry inflated with a hard output limit, so a crafted file
 * (a "zip bomb") cannot exhaust memory.
 */

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipError';
  }
}

interface Entry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

const MAX_ENTRIES = 2000;
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export const isZip = (data: Buffer): boolean => data.length >= 4 && data.readUInt32LE(0) === LOCAL;

export class ZipReader {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly data: Buffer) {
    const end = this.findEnd();
    const count = data.readUInt16LE(end + 10);
    const size = data.readUInt32LE(end + 12);
    let at = data.readUInt32LE(end + 16);
    if (count > MAX_ENTRIES) throw new ZipError('Too many entries');
    if (at + size > data.length) throw new ZipError('Broken central directory');
    for (let i = 0; i < count; i++) {
      if (at + 46 > data.length || data.readUInt32LE(at) !== CENTRAL) {
        throw new ZipError('Broken central directory');
      }
      const flags = data.readUInt16LE(at + 8);
      const method = data.readUInt16LE(at + 10);
      const compressedSize = data.readUInt32LE(at + 20);
      const entrySize = data.readUInt32LE(at + 24);
      const nameLength = data.readUInt16LE(at + 28);
      const extra = data.readUInt16LE(at + 30);
      const comment = data.readUInt16LE(at + 32);
      const offset = data.readUInt32LE(at + 42);
      if (flags & 1) throw new ZipError('Encrypted files are not supported');
      if ([compressedSize, entrySize, offset].includes(0xffffffff)) {
        throw new ZipError('ZIP64 files are not supported');
      }
      const name = data.subarray(at + 46, at + 46 + nameLength).toString('utf8');
      this.entries.set(name.replace(/^\/+/, ''), {
        name,
        method,
        compressedSize,
        size: entrySize,
        offset,
      });
      at += 46 + nameLength + extra + comment;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  /** The entry as UTF-8 text, or null when it is missing. Refuses entries above `limit` bytes. */
  text(name: string, limit: number): string | null {
    const entry = this.entries.get(name);
    if (!entry) return null;
    if (entry.size > limit) throw new ZipError(`${name} is too large`);
    const at = entry.offset;
    const { data } = this;
    if (at + 30 > data.length || data.readUInt32LE(at) !== LOCAL) {
      throw new ZipError('Broken local header');
    }
    const start = at + 30 + data.readUInt16LE(at + 26) + data.readUInt16LE(at + 28);
    const raw = data.subarray(start, start + entry.compressedSize);
    if (raw.length !== entry.compressedSize) throw new ZipError('Truncated entry');
    let content: Buffer;
    if (entry.method === 0) content = raw;
    else if (entry.method === 8) {
      try {
        content = inflateRawSync(raw, { maxOutputLength: limit });
      } catch {
        throw new ZipError(`${name} cannot be read or is too large`);
      }
    } else throw new ZipError('Unsupported compression');
    return content.toString('utf8');
  }

  private findEnd(): number {
    const { data } = this;
    const from = Math.max(0, data.length - 22 - 0xffff);
    for (let at = data.length - 22; at >= from; at--) {
      if (data.readUInt32LE(at) === EOCD) return at;
    }
    throw new ZipError('Not a ZIP file');
  }
}

/** Writes a ZIP with deflated entries. For generated files only. */
export function writeZip(files: readonly { name: string; content: string }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const raw = Buffer.from(file.content, 'utf8');
    const packed = deflateRawSync(raw);
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
