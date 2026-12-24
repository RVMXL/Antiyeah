import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/net/sha256';
import { schnorrPub, schnorrSign } from '../src/net/schnorr';

describe('sha256', () => {
  it('matches known digests', () => {
    expect(sha256Hex('')).toEqual('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toEqual('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('The quick brown fox jumps over the lazy dog')).toEqual(
      'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592',
    );
  });
});

describe('schnorr (BIP-340)', () => {
  // Official BIP-340 test vector 0: seckey 3, message 0, aux 0.
  const secret = new Uint8Array(32);
  secret[31] = 3;
  const msg = new Uint8Array(32);
  const aux = new Uint8Array(32);

  it('derives the BIP-340 public key', () => {
    const pub = [...schnorrPub(secret)].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(pub).toEqual('f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9');
  });

  it('reproduces the exact BIP-340 vector-0 signature', () => {
    // Golden value: verified independently (Python BIP-340 verifier) against
    // the vector-0 public key above, message 0, aux 0.
    const sig = [...schnorrSign(msg, secret, aux)].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(sig).toEqual(
      'e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0',
    );
  });

  it('keeps G for seckey 1', () => {
    const one = new Uint8Array(32);
    one[31] = 1;
    const pub = [...schnorrPub(one)].map((b) => b.toString(16).padStart(2, '0')).join('');
    expect(pub).toEqual('79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  });
});
