/**
 * Baseline TIFF writer (RGB, 8 bits per sample), uncompressed or LZW-compressed, with the resolution
 * (dots per inch) stored in the file so page-layout programs place the image at its true size.
 * Written by hand from the canvas pixels: no library needed.
 */

export type TiffCompression = "none" | "lzw";

/**
 * TIFF LZW (as in the TIFF 6.0 specification, section 13): codes are written most-significant bit first,
 * starting at 9 bits; the code width grows one code early, as TIFF readers expect ("early change"),
 * and a Clear code restarts the table before it reaches 4094 entries.
 */
export function lzwEncode(data: Uint8Array): Uint8Array {
  const CLEAR = 256;
  const EOI = 257;
  let out = new Uint8Array(Math.max(1024, data.length + (data.length >> 1) + 16));
  let pos = 0;
  let bitBuf = 0;
  let bitCount = 0;
  let width = 9;
  const put = (code: number) => {
    bitBuf = (bitBuf << width) | code;
    bitCount += width;
    while (bitCount >= 8) {
      if (pos >= out.length) {
        const bigger = new Uint8Array(out.length * 2);
        bigger.set(out);
        out = bigger;
      }
      out[pos++] = (bitBuf >>> (bitCount - 8)) & 0xff;
      bitCount -= 8;
    }
    bitBuf &= (1 << bitCount) - 1;
  };
  // string table: key = prefix code * 256 + byte → code
  let table = new Map<number, number>();
  let next = 258;
  put(CLEAR);
  if (!data.length) {
    put(EOI);
  } else {
    let w = data[0];
    for (let i = 1; i < data.length; i++) {
      const k = data[i];
      const key = w * 256 + k;
      const hit = table.get(key);
      if (hit !== undefined) {
        w = hit;
        continue;
      }
      put(w);
      table.set(key, next++);
      if (next === 512) width = 10;
      else if (next === 1024) width = 11;
      else if (next === 2048) width = 12;
      else if (next === 4093) {
        put(CLEAR);
        table = new Map();
        next = 258;
        width = 9;
      }
      w = k;
    }
    put(w);
    // the decoder adds a table entry for this code too, which may widen the EOI code
    next++;
    if (next === 512) width = 10;
    else if (next === 1024) width = 11;
    else if (next === 2048) width = 12;
    put(EOI);
  }
  if (bitCount > 0) {
    if (pos >= out.length) {
      const bigger = new Uint8Array(out.length + 1);
      bigger.set(out);
      out = bigger;
    }
    out[pos++] = (bitBuf << (8 - bitCount)) & 0xff;
  }
  return out.slice(0, pos);
}

/** Decoder for the codes lzwEncode writes (used by the tests to check the round trip). */
export function lzwDecode(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let bitPos = 0;
  let width = 9;
  const read = () => {
    let v = 0;
    for (let i = 0; i < width; i++) {
      const byte = src[(bitPos + i) >> 3] ?? 0;
      v = (v << 1) | ((byte >> (7 - ((bitPos + i) & 7))) & 1);
    }
    bitPos += width;
    return v;
  };
  let table: number[][] = [];
  const reset = () => {
    table = Array.from({ length: 258 }, (_, i) => [i]);
    width = 9;
  };
  reset();
  let prev: number[] | null = null;
  while (bitPos + width <= src.length * 8) {
    const code = read();
    if (code === 257) break;
    if (code === 256) {
      reset();
      prev = null;
      continue;
    }
    let entry: number[];
    if (code < table.length) entry = table[code];
    else if (prev) entry = [...prev, prev[0]];
    else throw new Error("bad LZW code");
    out.push(...entry);
    if (prev) table.push([...prev, entry[0]]);
    prev = entry;
    const n = table.length + 1;
    width = n >= 2048 ? 12 : n >= 1024 ? 11 : n >= 512 ? 10 : 9;
  }
  return Uint8Array.from(out);
}

/**
 * TIFF file from RGBA pixels (alpha is dropped: transparent areas become white). `dpi` is written as the
 * X and Y resolution in pixels per inch.
 */
export function encodeTiff(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, opts: { dpi: number; compression?: TiffCompression }): Uint8Array {
  const compression = opts.compression ?? "lzw";
  // RGB, composited over white
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < width * height * 4; i += 4, j += 3) {
    const a = rgba[i + 3] / 255;
    rgb[j] = Math.round(rgba[i] * a + 255 * (1 - a));
    rgb[j + 1] = Math.round(rgba[i + 1] * a + 255 * (1 - a));
    rgb[j + 2] = Math.round(rgba[i + 2] * a + 255 * (1 - a));
  }
  // strips of about 64 KB
  const rowBytes = width * 3;
  const rowsPerStrip = Math.max(1, Math.floor(65536 / Math.max(1, rowBytes)));
  const strips: Uint8Array[] = [];
  for (let r = 0; r < height; r += rowsPerStrip) {
    const raw = rgb.subarray(r * rowBytes, Math.min(height, r + rowsPerStrip) * rowBytes);
    strips.push(compression === "lzw" ? lzwEncode(raw) : raw);
  }
  type Entry = { tag: number; type: 3 | 4 | 5; values: number[] };
  const nStrips = strips.length;
  const entries: Entry[] = [
    { tag: 256, type: 4, values: [width] },
    { tag: 257, type: 4, values: [height] },
    { tag: 258, type: 3, values: [8, 8, 8] },
    { tag: 259, type: 3, values: [compression === "lzw" ? 5 : 1] },
    { tag: 262, type: 3, values: [2] }, // RGB
    { tag: 273, type: 4, values: new Array(nStrips).fill(0) }, // strip offsets (filled in below)
    { tag: 277, type: 3, values: [3] },
    { tag: 278, type: 4, values: [rowsPerStrip] },
    { tag: 279, type: 4, values: strips.map((s) => s.length) },
    { tag: 282, type: 5, values: [Math.round(opts.dpi * 100), 100] },
    { tag: 283, type: 5, values: [Math.round(opts.dpi * 100), 100] },
    { tag: 284, type: 3, values: [1] }, // chunky
    { tag: 296, type: 3, values: [2] }, // inches
  ];
  const size = (e: Entry) => (e.type === 3 ? 2 : e.type === 4 ? 4 : 8) * (e.type === 5 ? e.values.length / 2 : e.values.length);
  const ifdOffset = 8;
  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = ifdOffset + ifdSize; // values longer than 4 bytes go after the IFD
  const extraAt = new Map<Entry, number>();
  for (const e of entries)
    if (size(e) > 4) {
      extraAt.set(e, extra);
      extra += size(e) + (size(e) & 1);
    }
  let dataAt = extra;
  const stripOffsets = strips.map((s) => {
    const at = dataAt;
    dataAt += s.length + (s.length & 1);
    return at;
  });
  entries[5].values = stripOffsets;
  const out = new Uint8Array(dataAt);
  const dv = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]); // "II", 42: little-endian TIFF
  dv.setUint32(4, ifdOffset, true);
  dv.setUint16(ifdOffset, entries.length, true);
  const writeValues = (e: Entry, at: number) => {
    if (e.type === 3) e.values.forEach((v, i) => dv.setUint16(at + i * 2, v, true));
    else e.values.forEach((v, i) => dv.setUint32(at + i * 4, v, true));
  };
  entries.forEach((e, i) => {
    const at = ifdOffset + 2 + i * 12;
    dv.setUint16(at, e.tag, true);
    dv.setUint16(at + 2, e.type, true);
    dv.setUint32(at + 4, e.type === 5 ? e.values.length / 2 : e.values.length, true);
    const where = extraAt.get(e);
    if (where !== undefined) {
      dv.setUint32(at + 8, where, true);
      writeValues(e, where);
    } else writeValues(e, at + 8);
  });
  dv.setUint32(ifdOffset + 2 + entries.length * 12, 0, true); // no next IFD
  strips.forEach((s, i) => out.set(s, stripOffsets[i]));
  return out;
}
