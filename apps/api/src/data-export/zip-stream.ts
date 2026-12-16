// Streaming ZIP writer for Workers. Each entry is added whole -- stored as is, or already deflated
// by documents/deflate.ts -- so its CRC and sizes are known before the local header is written: no
// data descriptors, which keeps the archive readable by Windows Explorer and macOS Archive Utility.
//
// The writer never holds the archive in memory: it hands every chunk to a sink (R2 multipart
// upload in production, an array in tests) and keeps only the central directory.

const encoder = new TextEncoder();

export const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export const crc32 = (bytes: Uint8Array) => {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1)
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

// ZIP32 limits, kept well inside so a growing export fails cleanly instead of corrupting.
export const MAX_ZIP_ENTRIES = 60_000;
export const MAX_ZIP_BYTES = 3_900_000_000;

/**
 * Entry names are built by Habitta, but they include customer-provided file names, so every
 * component is reduced to a safe set: no absolute paths, no "..", no backslashes, no drive letters
 * and no control characters can reach the archive (zip-slip).
 */
export const safeZipComponent = (value: string, fallback = 'archivo') => {
  const cleaned = value
    .normalize('NFC')
    .split('')
    .filter((character) => character.charCodeAt(0) > 31 && character.charCodeAt(0) !== 127)
    .join('')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/^\.+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
};

export const safeZipPath = (...components: string[]) =>
  components.map((component) => safeZipComponent(component)).join('/');

const u16 = (value: number) => Uint8Array.of(value & 255, (value >>> 8) & 255);
const u32 = (value: number) =>
  Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, (value >>> 24) & 255);
const concat = (chunks: Uint8Array[]) => {
  const output = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
};

const dosDateTime = (date: Date) => {
  const year = Math.max(1980, date.getUTCFullYear());
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  };
};

type CentralEntry = {
  name: Uint8Array;
  crc: number;
  size: number;
  compressedSize: number;
  method: 0 | 8;
  offset: number;
};

/** Entry data whose CRC and sizes are final (see documents/deflate.ts). */
export type PreparedZipEntry = {
  method: 0 | 8;
  crc: number;
  size: number;
  compressedSize: number;
  chunks: Uint8Array[];
};

export class ZipStreamWriter {
  private readonly entries: CentralEntry[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private readonly stamp: { time: number; date: number };

  constructor(
    private readonly sink: (chunk: Uint8Array) => Promise<void>,
    modified = new Date(),
  ) {
    this.stamp = dosDateTime(modified);
  }

  get bytesWritten() {
    return this.offset;
  }

  get entryCount() {
    return this.entries.length;
  }

  async add(path: string, contents: Uint8Array | string) {
    const data = typeof contents === 'string' ? encoder.encode(contents) : contents;
    await this.addPrepared(path, {
      method: 0,
      crc: crc32(data),
      size: data.length,
      compressedSize: data.length,
      chunks: [data],
    });
  }

  /** Adds an entry whose data was prepared (and possibly deflated) beforehand. */
  async addPrepared(path: string, entry: PreparedZipEntry) {
    if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..' || !part))
      throw new Error('unsafe_zip_path');
    if (this.names.has(path)) throw new Error('duplicate_zip_path');
    if (this.entries.length >= MAX_ZIP_ENTRIES) throw new Error('zip_too_many_entries');
    const name = encoder.encode(path);
    if (
      entry.size > MAX_ZIP_BYTES ||
      this.offset + entry.compressedSize + 2 * name.length + 200 > MAX_ZIP_BYTES
    )
      throw new Error('zip_too_large');
    const header = concat([
      u32(0x04034b50),
      u16(20),
      u16(0x0800), // UTF-8 names
      u16(entry.method),
      u16(this.stamp.time),
      u16(this.stamp.date),
      u32(entry.crc),
      u32(entry.compressedSize),
      u32(entry.size),
      u16(name.length),
      u16(0),
      name,
    ]);
    this.entries.push({
      name,
      crc: entry.crc,
      size: entry.size,
      compressedSize: entry.compressedSize,
      method: entry.method,
      offset: this.offset,
    });
    this.names.add(path);
    await this.sink(header);
    for (const chunk of entry.chunks) if (chunk.length) await this.sink(chunk);
    this.offset += header.length + entry.compressedSize;
  }

  async finish() {
    const central = concat(
      this.entries.map((entry) =>
        concat([
          u32(0x02014b50),
          u16(20),
          u16(20),
          u16(0x0800),
          u16(entry.method),
          u16(this.stamp.time),
          u16(this.stamp.date),
          u32(entry.crc),
          u32(entry.compressedSize),
          u32(entry.size),
          u16(entry.name.length),
          u16(0),
          u16(0),
          u16(0),
          u16(0),
          u32(0),
          u32(entry.offset),
          entry.name,
        ]),
      ),
    );
    await this.sink(central);
    await this.sink(
      concat([
        u32(0x06054b50),
        u16(0),
        u16(0),
        u16(this.entries.length),
        u16(this.entries.length),
        u32(central.length),
        u32(this.offset),
        u16(0),
      ]),
    );
    this.offset += central.length + 22;
  }
}

// Incremental SHA-256, so the package checksum is computed while it streams to R2 instead of
// re-reading gigabytes afterwards. Workers' crypto.subtle has no incremental digest.
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export class Sha256 {
  private readonly state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  private readonly block = new Uint8Array(64);
  private blockLength = 0;
  private totalLength = 0;
  private readonly w = new Uint32Array(64);

  update(data: Uint8Array) {
    let index = 0;
    this.totalLength += data.length;
    if (this.blockLength) {
      const take = Math.min(64 - this.blockLength, data.length);
      this.block.set(data.subarray(0, take), this.blockLength);
      this.blockLength += take;
      index = take;
      if (this.blockLength === 64) {
        this.compress(this.block, 0);
        this.blockLength = 0;
      }
    }
    for (; index + 64 <= data.length; index += 64) this.compress(data, index);
    if (index < data.length) {
      this.block.set(data.subarray(index), 0);
      this.blockLength = data.length - index;
    }
    return this;
  }

  digestHex() {
    const bits = this.totalLength * 8;
    const padding = new Uint8Array(
      this.blockLength < 56 ? 64 - this.blockLength : 128 - this.blockLength,
    );
    padding[0] = 0x80;
    const view = new DataView(padding.buffer);
    view.setUint32(padding.length - 8, Math.floor(bits / 0x100000000));
    view.setUint32(padding.length - 4, bits >>> 0);
    this.update(padding);
    return Array.from(this.state, (word) => word.toString(16).padStart(8, '0')).join('');
  }

  private compress(data: Uint8Array, offset: number) {
    const w = this.w;
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4;
      w[i] = ((data[j]! << 24) | (data[j + 1]! << 16) | (data[j + 2]! << 8) | data[j + 3]!) >>> 0;
    }
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = this.state as unknown as number[];
    for (let i = 0; i < 64; i += 1) {
      const s1 = ((e! >>> 6) | (e! << 26)) ^ ((e! >>> 11) | (e! << 21)) ^ ((e! >>> 25) | (e! << 7));
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (h! + s1 + ch + K[i]! + w[i]!) >>> 0;
      const s0 =
        ((a! >>> 2) | (a! << 30)) ^ ((a! >>> 13) | (a! << 19)) ^ ((a! >>> 22) | (a! << 10));
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d! + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    const s = this.state;
    s[0] = (s[0]! + a!) >>> 0;
    s[1] = (s[1]! + b!) >>> 0;
    s[2] = (s[2]! + c!) >>> 0;
    s[3] = (s[3]! + d!) >>> 0;
    s[4] = (s[4]! + e!) >>> 0;
    s[5] = (s[5]! + f!) >>> 0;
    s[6] = (s[6]! + g!) >>> 0;
    s[7] = (s[7]! + h!) >>> 0;
  }
}

export const sha256Hex = (data: Uint8Array) => new Sha256().update(data).digestHex();
