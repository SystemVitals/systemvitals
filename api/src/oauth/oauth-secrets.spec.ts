import { createHash } from 'crypto';
import { hashToken } from '../tokens/token.util';
import { newOAuthSecret, newRequestId, verifyPkceS256 } from './oauth-secrets';

const BASE64URL_32_BYTES = /^[A-Za-z0-9_-]{43}$/;

function s256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

describe('newOAuthSecret', () => {
  it.each([
    ['access', 'svo_'],
    ['refresh', 'svr_'],
    ['code', 'svc_'],
  ] as const)('prefixes %s secrets with %s', (kind, prefix) => {
    const { plaintext, hash } = newOAuthSecret(kind);
    expect(plaintext.startsWith(prefix)).toBe(true);
    expect(plaintext.slice(prefix.length)).toMatch(BASE64URL_32_BYTES);
    expect(hash).toBe(hashToken(plaintext));
  });

  it('gives binding secrets no prefix', () => {
    const { plaintext, hash } = newOAuthSecret('binding');
    expect(plaintext).toMatch(BASE64URL_32_BYTES);
    expect(hash).toBe(hashToken(plaintext));
  });

  it('never repeats a secret', () => {
    expect(newOAuthSecret('access').plaintext).not.toBe(
      newOAuthSecret('access').plaintext,
    );
  });
});

describe('newRequestId', () => {
  it('is 32 random bytes in base64url', () => {
    const id = newRequestId();
    expect(id).toMatch(BASE64URL_32_BYTES);
    expect(Buffer.from(id, 'base64url')).toHaveLength(32);
    expect(newRequestId()).not.toBe(id);
  });
});

describe('verifyPkceS256', () => {
  const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

  it('accepts the RFC 7636 Appendix B vector', () => {
    expect(verifyPkceS256(RFC_VERIFIER, RFC_CHALLENGE)).toBe(true);
  });

  it('accepts verifiers at both length limits', () => {
    const shortest = 'a'.repeat(43);
    const longest = '~'.repeat(128);
    expect(verifyPkceS256(shortest, s256(shortest))).toBe(true);
    expect(verifyPkceS256(longest, s256(longest))).toBe(true);
  });

  it('rejects a verifier shorter than 43 characters', () => {
    const verifier = RFC_VERIFIER.slice(0, 42);
    expect(verifyPkceS256(verifier, s256(verifier))).toBe(false);
  });

  it('rejects a verifier longer than 128 characters', () => {
    const verifier = 'a'.repeat(129);
    expect(verifyPkceS256(verifier, s256(verifier))).toBe(false);
  });

  it('rejects a verifier with characters outside the unreserved set', () => {
    const verifier = `${'a'.repeat(42)}+`;
    expect(verifyPkceS256(verifier, s256(verifier))).toBe(false);
  });

  it('rejects a wrong challenge', () => {
    expect(verifyPkceS256(RFC_VERIFIER, s256('x'.repeat(43)))).toBe(false);
    expect(verifyPkceS256(RFC_VERIFIER, '')).toBe(false);
    expect(verifyPkceS256(RFC_VERIFIER, `${RFC_CHALLENGE}=`)).toBe(false);
  });
});
