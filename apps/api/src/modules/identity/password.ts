import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;
const HEX_PATTERN = /^[0-9a-f]+$/i;

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err !== null) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export const DUMMY_PASSWORD_HASH = `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${'00'.repeat(SALT_BYTES)}$${'00'.repeat(SCRYPT_KEYLEN)}`;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });

  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6) {
    return false;
  }

  const [algo, nStr, rStr, pStr, saltHex, keyHex] = parts;
  if (
    algo !== 'scrypt' ||
    nStr === undefined ||
    rStr === undefined ||
    pStr === undefined ||
    saltHex === undefined ||
    keyHex === undefined
  ) {
    return false;
  }

  if (
    !POSITIVE_INT_PATTERN.test(nStr) ||
    !POSITIVE_INT_PATTERN.test(rStr) ||
    !POSITIVE_INT_PATTERN.test(pStr)
  ) {
    return false;
  }

  if (
    saltHex.length === 0 ||
    saltHex.length % 2 !== 0 ||
    !HEX_PATTERN.test(saltHex) ||
    keyHex.length === 0 ||
    keyHex.length % 2 !== 0 ||
    !HEX_PATTERN.test(keyHex)
  ) {
    return false;
  }

  const N = Number.parseInt(nStr, 10);
  const r = Number.parseInt(rStr, 10);
  const p = Number.parseInt(pStr, 10);
  const salt = Buffer.from(saltHex, 'hex');
  const expectedKey = Buffer.from(keyHex, 'hex');

  if (salt.length === 0 || expectedKey.length === 0) {
    return false;
  }

  try {
    const derived = await scryptAsync(password, salt, expectedKey.length, {
      N,
      r,
      p,
      maxmem: SCRYPT_MAXMEM,
    });
    return derived.length === expectedKey.length && timingSafeEqual(derived, expectedKey);
  } catch {
    return false;
  }
}
