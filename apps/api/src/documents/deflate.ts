// Incremental compression for generated files. Text is encoded and deflated as it is produced, so
// a large sheet or CSV lives in memory only in compressed form (typically a tenth of its size).
// CompressionStream is native in Workers and in Node, so no dependency is needed.
import { CRC_TABLE, type PreparedZipEntry } from '../data-export/zip-stream';

const encoder = new TextEncoder();
const FLUSH_CHARS = 64 * 1024;

export class Crc32 {
  private crc = 0xffffffff;
  update(bytes: Uint8Array) {
    let crc = this.crc;
    for (let i = 0; i < bytes.length; i += 1)
      crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
    this.crc = crc;
    return this;
  }
  get value() {
    return (this.crc ^ 0xffffffff) >>> 0;
  }
}

/** A ZIP entry whose data is already final: CRC and sizes are those of the uncompressed bytes. */
export type PreparedEntry = PreparedZipEntry;

export const concatChunks = (chunks: Uint8Array[]) => {
  const output = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
};

/** Collects the output of a CompressionStream while the caller keeps writing into it. */
export class Deflater {
  private readonly writer: WritableStreamDefaultWriter<BufferSource>;
  private readonly drained: Promise<void>;
  private readonly chunks: Uint8Array[] = [];
  private pending: string[] = [];
  private pendingChars = 0;
  private compressedSize = 0;
  private size = 0;
  private readonly crc = new Crc32();

  /** `observe` sees every uncompressed byte (e.g. an incremental SHA-256 of the file). */
  constructor(
    format: 'deflate-raw' | 'deflate' = 'deflate-raw',
    private readonly observe?: (bytes: Uint8Array) => void,
  ) {
    const stream = new CompressionStream(format);
    this.writer = stream.writable.getWriter();
    const reader = stream.readable.getReader();
    this.drained = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        const chunk = value as Uint8Array;
        this.chunks.push(chunk);
        this.compressedSize += chunk.length;
      }
    })();
  }

  /** Buffers text and compresses it in blocks; bytes are compressed immediately. */
  async write(data: string | Uint8Array) {
    if (typeof data !== 'string') {
      await this.flushText();
      await this.push(data);
      return;
    }
    this.pending.push(data);
    this.pendingChars += data.length;
    if (this.pendingChars >= FLUSH_CHARS) await this.flushText();
  }

  private async flushText() {
    if (!this.pending.length) return;
    const bytes = encoder.encode(this.pending.join(''));
    this.pending = [];
    this.pendingChars = 0;
    await this.push(bytes);
  }

  private async push(bytes: Uint8Array) {
    if (!bytes.length) return;
    this.crc.update(bytes);
    this.observe?.(bytes);
    this.size += bytes.length;
    await this.writer.write(bytes as Uint8Array<ArrayBuffer>);
  }

  async close(): Promise<PreparedEntry> {
    await this.flushText();
    await this.writer.close();
    await this.drained;
    return {
      method: 8,
      crc: this.crc.value,
      size: this.size,
      compressedSize: this.compressedSize,
      chunks: this.chunks,
    };
  }
}

export async function deflateEntry(contents: string | Uint8Array) {
  const deflater = new Deflater();
  await deflater.write(contents);
  return deflater.close();
}

/** Already-compressed content (images, PDF, XLSX): stored as is, never recompressed. */
export function storedEntry(bytes: Uint8Array): PreparedEntry {
  return {
    method: 0,
    crc: new Crc32().update(bytes).value,
    size: bytes.length,
    compressedSize: bytes.length,
    chunks: [bytes],
  };
}

/** zlib-wrapped deflate of a whole buffer (PDF FlateDecode streams). */
export async function zlibDeflate(bytes: Uint8Array) {
  const entry = new Deflater('deflate');
  await entry.write(bytes);
  return concatChunks((await entry.close()).chunks);
}
