import { describe, expect, it } from 'vitest';
import { decryptInvitationToken, encryptInvitationToken } from './invitation-token-cipher.js';

const SECRET_A = 'secret-a-must-be-at-least-32-bytes-long-for-hkdf';
const SECRET_B = 'secret-b-must-be-at-least-32-bytes-long-for-hkdf';

describe('invitation token AEAD cipher', () => {
  it('encrypts and decrypts a raw token bound to workspaceId:invitationId AAD', () => {
    const rawToken = 'inv_raw_token_example_1234567890abcdef';
    const aad = 'ws-1:inv-1';

    const encrypted = encryptInvitationToken(rawToken, SECRET_A, aad);
    expect(encrypted).not.toContain(rawToken);
    expect(encrypted.startsWith('v1.')).toBe(true);

    expect(decryptInvitationToken(encrypted, SECRET_A, aad)).toBe(rawToken);
  });

  it('produces unique ciphertexts for identical tokens (random IV)', () => {
    const rawToken = 'inv_raw_token_same_plaintext_value';
    const aad = 'ws-1:inv-1';

    const c1 = encryptInvitationToken(rawToken, SECRET_A, aad);
    const c2 = encryptInvitationToken(rawToken, SECRET_A, aad);
    expect(c1).not.toBe(c2);
    expect(decryptInvitationToken(c1, SECRET_A, aad)).toBe(rawToken);
    expect(decryptInvitationToken(c2, SECRET_A, aad)).toBe(rawToken);
  });

  it('rejects wrong secret, wrong AAD, or tampered ciphertext', () => {
    const rawToken = 'inv_raw_token_sensitive_value';
    const aad = 'ws-1:inv-1';
    const encrypted = encryptInvitationToken(rawToken, SECRET_A, aad);

    expect(() => decryptInvitationToken(encrypted, SECRET_B, aad)).toThrow(
      'Failed to decrypt invitation token.',
    );
    expect(() => decryptInvitationToken(encrypted, SECRET_A, 'ws-2:inv-1')).toThrow(
      'Failed to decrypt invitation token.',
    );

    const parts = encrypted.split('.');
    const tampered = [parts[0], parts[1], parts[2], `${parts[3]}A`].join('.');
    expect(() => decryptInvitationToken(tampered, SECRET_A, aad)).toThrow(
      'Failed to decrypt invitation token.',
    );
  });
});
