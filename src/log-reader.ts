import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { LogIndex } from './log-index.ts';

/**
 * Keeps a `LogIndex` of an append-only audit log file up to date. Each
 * `refresh` reads only the bytes after the last complete line it consumed. A
 * partial last line (a writer is mid-append) waits for its newline. If the file
 * shrank, was replaced (another inode) or vanished, the index starts over.
 */
export class LogReader {
  /** Total bytes read from the file so far, for tests and diagnostics. */
  bytesRead = 0;
  private readonly path: string;
  private index = new LogIndex();
  private offset = 0;
  private inode: number | undefined;

  constructor(path: string) {
    this.path = path;
  }

  refresh(): LogIndex {
    let fd: number;
    try {
      fd = openSync(this.path, 'r');
    } catch {
      this.reset();
      return this.index;
    }
    try {
      const { size, ino } = fstatSync(fd);
      if (
        size < this.offset ||
        (this.inode !== undefined && ino !== this.inode)
      )
        this.reset();
      this.inode = ino;
      if (size > this.offset) this.consume(fd, size);
    } finally {
      closeSync(fd);
    }
    return this.index;
  }

  private consume(fd: number, size: number): void {
    const buffer = Buffer.alloc(size - this.offset);
    const read = readSync(fd, buffer, 0, buffer.length, this.offset);
    this.bytesRead += read;
    const end = buffer.subarray(0, read).lastIndexOf(0x0a);
    if (end === -1) return;
    for (const line of buffer.toString('utf8', 0, end).split('\n'))
      this.index.push(line);
    this.offset += end + 1;
  }

  private reset(): void {
    this.index = new LogIndex();
    this.offset = 0;
    this.inode = undefined;
  }
}
