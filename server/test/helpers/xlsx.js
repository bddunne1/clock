// Test-only XLSX reader: unzip (central directory + inflateRaw) and pull cells out of the sheet XML.
import { inflateRawSync, crc32 } from 'node:zlib';

/** ZIP Buffer → Map(name → Buffer). Verifies each entry's CRC-32. */
export function unzip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central header');
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    if (crc32(data) !== crc) throw new Error(`crc mismatch in ${name}`);
    out.set(name, data);
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** Sheet XML → Map(ref → { v: number|string|null, s: style index, f: formula|null }). */
export function cells(xml) {
  const map = new Map();
  for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, ref, attrs, inner = ''] = m;
    const s = Number((/ s="(\d+)"/.exec(attrs) || [0, 0])[1]);
    const f = (/<f>(.*?)<\/f>/.exec(inner) || [])[1] ?? null;
    let v = null;
    if (/t="inlineStr"/.test(attrs)) v = unxml((/<t[^>]*>([\s\S]*?)<\/t>/.exec(inner) || [, ''])[1]);
    else if (/<v>/.test(inner)) v = Number(/<v>(.*?)<\/v>/.exec(inner)[1]);
    map.set(ref, { v, s, f: f && unxml(f) });
  }
  return map;
}

/** Values of one row as an array from column A to the last written cell (missing → null). */
export function rowValues(map, row) {
  const cols = [...map.keys()].filter((r) => r.replace(/^[A-Z]+/, '') === String(row)).map((r) => r.replace(/\d+$/, ''));
  const n = (c) => [...c].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
  const width = Math.max(0, ...cols.map(n));
  const out = [];
  for (let i = 1; i <= width; i++) {
    let name = '';
    for (let k = i; k > 0; k = Math.floor((k - 1) / 26)) name = String.fromCharCode(65 + ((k - 1) % 26)) + name;
    out.push(map.get(`${name}${row}`)?.v ?? null);
  }
  return out;
}

/** xlsx Buffer → { files, sheet (xml), styles (xml), cells }. */
export function readXlsx(buf) {
  const files = unzip(buf);
  const sheet = files.get('xl/worksheets/sheet1.xml').toString('utf8');
  return { files, sheet, styles: files.get('xl/styles.xml').toString('utf8'), cells: cells(sheet) };
}
