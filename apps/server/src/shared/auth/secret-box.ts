import crypto from 'crypto';
import { config } from '@config';

/**
 * Encrypts small secrets at rest (TOTP secrets) with AES-256-GCM. The key is derived with HKDF
 * from ARGON2_PEPPER, which can't be rotated anyway without breaking every password, so this
 * adds no new key to manage. Format: `v1.<iv>.<tag>.<ciphertext>` (base64url).
 */
const VERSION = 'v1';

function key(purpose: string, pepper = config.ARGON2_PEPPER): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', pepper, 'apexmonitor-secret-box', `${purpose}:${VERSION}`, 32));
}

export function sealSecret(plaintext: string, purpose: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(purpose), iv);
  cipher.setAAD(Buffer.from(purpose));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** Throws if the value was tampered with, sealed for another purpose, or with another key. */
export function openSecret(sealed: string, purpose: string): string {
  const [version, iv, tag, ct] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || ct === undefined) throw new Error('INVALID_SEALED_SECRET');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(purpose), Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
