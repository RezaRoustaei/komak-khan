// Question images and the site's few images, as files under one folder on the server's disk (the volume). Keys
// look like `sur-esrafil/p11/p11-003.jpg`; Telegram keeps its own copy after the first send of each.

import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, rmSync, createReadStream } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

export interface Stored { body: ReadableStream; arrayBuffer(): Promise<ArrayBuffer> }

export class Files {
  readonly root: string;
  constructor(root: string) { this.root = resolve(root); mkdirSync(this.root, { recursive: true }); }

  /** The file for a key, refusing anything that would land outside the folder. */
  private path(key: string): string {
    const p = resolve(this.root, key);
    if (!p.startsWith(this.root + sep) || !/^[A-Za-z0-9/_.-]+$/.test(key) || key.includes('..')) throw new Error(`bad key ${key}`);
    return p;
  }

  async get(key: string): Promise<Stored | null> {
    const p = this.path(key);
    if (!existsSync(p)) return null;
    return {
      body: Readable.toWeb(createReadStream(p)) as ReadableStream,
      arrayBuffer: async () => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; },
    };
  }

  async head(key: string): Promise<boolean> { return existsSync(this.path(key)); }

  /** Written to a temporary name first, so a half-finished upload is never served. */
  async put(key: string, data: ArrayBuffer): Promise<void> {
    const p = this.path(key);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(`${p}.part`, Buffer.from(data));
    renameSync(`${p}.part`, p);
  }

  async delete(key: string): Promise<void> { rmSync(this.path(key), { force: true }); }

  /** Removes every file under a project's folder (a takedown). */
  async deleteProject(project: string): Promise<boolean> {
    const p = this.path(project);
    const had = existsSync(p);
    rmSync(p, { recursive: true, force: true });
    return had;
  }
}

