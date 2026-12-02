// A plain zip file, written entry by entry to disk so a big one never sits in memory. Entries are stored, not
// compressed: they are JPEGs and a little text, which deflate would hardly shrink. Names are UTF-8. Without zip64,
// so at most 65,535 entries and 4 GB, which the open answers of a book stay well under (open.ts checks).

import { closeSync, openSync, renameSync, writeSync } from 'node:fs';
import { crc32 } from 'node:zlib';

export class ZipWriter {
  private fd: number;
  private at = 0;
  private central: Buffer[] = [];
  private count = 0;
  private file: string;
  private time: number; private date: number;

  /** Written as `file.part` and renamed on finish, so a half-written zip is never served. */
  constructor(file: string, now = new Date()) {
    this.file = file;
    this.fd = openSync(`${file}.part`, 'w');
    this.time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1);
    this.date = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
  }

  add(name: string, data: Uint8Array): void {
    if (this.count >= 0xffff || this.at + data.length > 0xfffffff0) throw new Error('zip too big for a plain zip');
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);   // UTF-8 names
    local.writeUInt16LE(0, 8); local.writeUInt16LE(this.time, 10); local.writeUInt16LE(this.date, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26); local.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(0, 10); c.writeUInt16LE(this.time, 12); c.writeUInt16LE(this.date, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(this.at, 42);
    this.central.push(c, n);
    this.write(local); this.write(n); this.write(data);
    this.count++;
  }

  finish(): void {
    const start = this.at;
    for (const b of this.central) this.write(b);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(this.count, 8); end.writeUInt16LE(this.count, 10);
    end.writeUInt32LE(this.at - start, 12); end.writeUInt32LE(start, 16);
    this.write(end);
    closeSync(this.fd);
    renameSync(`${this.file}.part`, this.file);
  }

  /** Gives up: the partial file is left as .part and never served. */
  abandon(): void { closeSync(this.fd); }

  private write(b: Uint8Array): void { writeSync(this.fd, b); this.at += b.length; }
}
