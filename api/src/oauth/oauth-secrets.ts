import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { hashToken } from '../tokens/token.util';

const SECRET_BYTES = 32;

const SECRET_PREFIX = {
  access: 'svo_',
  refresh: 'svr_',
  code: 'svc_',
  binding: '',
} as const;

export type OAuthSecretKind = keyof typeof SECRET_PREFIX;

/** RFC 7636 §4.1: 43-128 unreserved characters. */
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/**
 * A fresh random secret and the SHA-256 hash that is the only form stored.
 * Binding secrets (browser cookie) carry no prefix.
 */
export function newOAuthSecret(kind: OAuthSecretKind): {
  plaintext: string;
  hash: string;
} {
  const plaintext = `${SECRET_PREFIX[kind]}${randomBytes(SECRET_BYTES).toString('base64url')}`;
  return { plaintext, hash: hashToken(plaintext) };
}

/** Opaque, unguessable id for a pending authorization request. */
export function newRequestId(): string {
  return randomBytes(SECRET_BYTES).toString('base64url');
}

/** RFC 7636 S256: BASE64URL(SHA256(ASCII(code_verifier))) == code_challenge. */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (typeof verifier !== 'string' || !PKCE_VERIFIER.test(verifier)) {
    return false;
  }
  if (typeof challenge !== 'string') return false;
  const expected = Buffer.from(
    createHash('sha256').update(verifier, 'ascii').digest('base64url'),
  );
  const actual = Buffer.from(challenge);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
