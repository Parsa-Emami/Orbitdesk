import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const CIPHER_VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const KEY_LENGTH_BYTES = 32;
const HKDF_SALT = Buffer.from('orbitdesk:invitation-outbox:v1', 'utf8');
const HKDF_INFO = Buffer.from('aes-256-gcm', 'utf8');

function deriveInvitationEncryptionKey(secret: string): Buffer {
  if (secret.length < 32) {
    throw new Error('Invitation token encryption secret must be at least 32 characters.');
  }
  const derived = hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    HKDF_SALT,
    HKDF_INFO,
    KEY_LENGTH_BYTES,
  );
  return Buffer.from(derived);
}

/**
 * Encrypts a raw invitation token for transient storage in outbox_events using AES-256-GCM.
 * Ciphertext is bound to workspaceId:invitationId via AAD and scrubbed on delivery.
 */
export function encryptInvitationToken(rawToken: string, secret: string, aad: string): string {
  const key = deriveInvitationEncryptionKey(secret);
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH_BYTES });
  cipher.setAAD(Buffer.from(aad, 'utf8'));

  const ciphertext = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    CIPHER_VERSION,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptInvitationToken(
  encryptedToken: string,
  secret: string,
  aad: string,
): string {
  const parts = encryptedToken.split('.');
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new Error('Failed to decrypt invitation token.');
  }

  const [, ivB64, authTagB64, ciphertextB64] = parts;
  if (ivB64 === undefined || authTagB64 === undefined || ciphertextB64 === undefined) {
    throw new Error('Failed to decrypt invitation token.');
  }

  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(authTagB64, 'base64url');
  const ciphertext = Buffer.from(ciphertextB64, 'base64url');

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Failed to decrypt invitation token.');
  }

  try {
    const key = deriveInvitationEncryptionKey(secret);
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString('utf8');
  } catch {
    throw new Error('Failed to decrypt invitation token.');
  }
}
