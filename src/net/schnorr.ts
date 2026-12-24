/**
 * BIP-340 Schnorr signatures on secp256k1 with plain BigInt arithmetic —
 * enough to publish valid Nostr events (relays verify id and sig).
 * Only point multiplication, tagged hashes and one signature path are
 * implemented: no point decompression, no verification.
 */
import { sha256Bytes } from './sha256';

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const Gx = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const Gy = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

function mod(a: bigint, m: bigint = P): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

// a^(m-2) mod m by square-and-multiply: some toolchains lower BigInt `**`
// to Math.pow, which throws "Cannot mix BigInt" — avoid the operator.
function inv(a: bigint, m: bigint = P): bigint {
  let base = mod(a, m);
  let e = m - 2n;
  let r = 1n;
  while (e > 0n) {
    if (e & 1n) r = r * base % m;
    base = base * base % m;
    e >>= 1n;
  }
  return r;
}

function ptAdd(p1: [bigint, bigint] | null, p2: [bigint, bigint] | null): [bigint, bigint] | null {
  if (!p1) return p2;
  if (!p2) return p1;
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  if (x1 === x2 && mod(y1 + y2) === 0n) return null;
  let lam: bigint;
  if (x1 === x2 && mod(y1) === mod(y2)) lam = mod(3n * x1 * x1 * inv(2n * y1));
  else lam = mod((y2 - y1) * inv(x2 - x1));
  const x3 = mod(lam * lam - x1 - x2);
  return [x3, mod(lam * (x1 - x3) - y1)];
}

function ptMul(k: bigint, p: [bigint, bigint] | null = [Gx, Gy]): [bigint, bigint] | null {
  let acc: [bigint, bigint] | null = null;
  let add = p;
  while (k > 0n) {
    if (k & 1n) acc = ptAdd(acc, add);
    add = ptAdd(add, add);
    k >>= 1n;
  }
  return acc;
}

function bytesToBigInt(b: Uint8Array): bigint {
  let r = 0n;
  for (const byte of b) r = (r << 8n) | BigInt(byte);
  return r;
}

function bigIntTo32(x: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = x;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function taggedHash(tag: string, ...msgs: Uint8Array[]): Uint8Array {
  const th = sha256Bytes(new TextEncoder().encode(tag));
  return sha256Bytes(new Uint8Array([...th, ...th, ...msgs.flatMap((m) => [...m])]));
}

export function schnorrPub(secret: Uint8Array): Uint8Array {
  let d = bytesToBigInt(secret) % N;
  const Pt = ptMul(d);
  if (!Pt) throw new Error('bad secret');
  if (Pt[1] & 1n) d = N - d; // lift x-only key to even-y
  return bigIntTo32(Pt[0]);
}

/** BIP-340 signature over a 32-byte message; returns 64 bytes (R.x || s). */
export function schnorrSign(msg32: Uint8Array, secret: Uint8Array, aux: Uint8Array): Uint8Array {
  let d = bytesToBigInt(secret) % N;
  const Pt = ptMul(d)!;
  if (Pt[1] & 1n) d = N - d;
  const t = new Uint8Array(32);
  const tBig = d ^ bytesToBigInt(taggedHash('BIP0340/aux', aux));
  t.set(bigIntTo32(tBig));
  const rand = taggedHash('BIP0340/nonce', t, bigIntTo32(Pt[0]), msg32);
  let k = bytesToBigInt(rand) % N;
  if (k === 0n) throw new Error('bad nonce');
  let R = ptMul(k)!;
  if (R[1] & 1n) k = N - k;
  R = ptMul(k)!;
  const e = mod(bytesToBigInt(taggedHash('BIP0340/challenge', bigIntTo32(R[0]), bigIntTo32(Pt[0]), msg32)), N);
  const s = mod(k + e * d, N);
  return new Uint8Array([...bigIntTo32(R[0]), ...bigIntTo32(s)]);
}

export const nostrSerialize = (pubHex: string, createdAt: number, kind: number, tags: string[][], content: string): string =>
  JSON.stringify([0, pubHex, createdAt, kind, tags, content]);
