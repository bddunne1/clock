// Minimal PE helpers: strip the Authenticode signature from node.exe before injecting the SEA blob.
// Injection would invalidate the signature anyway; stripping it gives a clean unsigned exe instead of
// one with a corrupted signature (which Windows shows as "signature invalid").
import { readFileSync, writeFileSync } from 'node:fs';

const SECURITY_DIR = 4; // IMAGE_DIRECTORY_ENTRY_SECURITY

function securityEntryOffset(buf) {
  if (buf.length < 0x40 || buf.toString('latin1', 0, 2) !== 'MZ') throw new Error('not a PE file (no MZ header)');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file (no PE signature)');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  const dirs = opt + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : NaN);
  if (Number.isNaN(dirs)) throw new Error(`unknown PE optional header magic 0x${magic.toString(16)}`);
  return dirs + SECURITY_DIR * 8;
}

/** { offset, size } of the certificate table (0/0 when unsigned). */
export function peSignature(buf) {
  const e = securityEntryOffset(buf);
  return { offset: buf.readUInt32LE(e), size: buf.readUInt32LE(e + 4) };
}

/** Remove the certificate table (must be at the end of the file, as Authenticode requires). Returns true if stripped. */
export function stripPeSignature(file) {
  const buf = readFileSync(file);
  const { offset, size } = peSignature(buf);
  if (!offset || !size) return false;
  if (offset + size !== buf.length) throw new Error('certificate table is not at the end of the file');
  const e = securityEntryOffset(buf);
  const out = Buffer.from(buf.subarray(0, offset));
  out.writeUInt32LE(0, e);
  out.writeUInt32LE(0, e + 4);
  writeFileSync(file, out);
  return true;
}
