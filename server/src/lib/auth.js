// Password hashing (scrypt), PIN HMAC, session tokens. Pure crypto, no DB.
import { scrypt, randomBytes, timingSafeEqual, createHmac, createHash } from 'node:crypto';

const N = 16384, R = 8, P = 1, KEYLEN = 64;

function scryptAsync(password, salt, keylen, opts) {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** → 'scrypt$N$r$p$saltB64$hashB64' */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(password), salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const key = await scryptAsync(String(password), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export const isValidPinFormat = (pin) => typeof pin === 'string' && /^\d{4,6}$/.test(pin);

export function hmacPin(secret, pin) {
  return createHmac('sha256', secret).update(String(pin)).digest('hex');
}

export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

export const newToken = () => randomBytes(32).toString('base64url');

export const newSecret = () => randomBytes(32).toString('hex');
