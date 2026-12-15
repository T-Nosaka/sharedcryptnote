// Client-side (browser) encryption for .chi files: end-to-end encryption.
// The password and plaintext never leave the browser; the server only
// stores/transfers ciphertext (base64) and git data.
//
// Formats are unchanged from the server-side era, so existing files and
// the Android app (SharedKeyMemo) stay compatible:
//   SNC1: magic "SNC1" | ver 0x01 | kdfId 0x01=scrypt | N u32BE | r u32BE
//         | p u32BE | salt(16B) | nonce(12B) | ciphertext | GCM tag(16B)
//         AAD = header (46B). AES-256-GCM via WebCrypto, scrypt via
//         @noble/hashes (WebCrypto has no scrypt).
//   BF01: legacy Tombo Blowfish format, read/write via TomboCrypt.

import { scrypt } from '@noble/hashes/scrypt.js';
import { TomboCrypt } from './tombo_crypto';
import {
  getDefaultWriteMode,
  getPasswordMinLength,
  isAsciiPassword,
  type SncWriteMode,
} from '@/app/utils/constants';

const SNC_N = 16384;
const SNC_R = 8;
const SNC_P = 1;
const SNC_SALT_LEN = 16;
const SNC_NONCE_LEN = 12;
const SNC_TAG_LEN = 16;
const SNC_HEADER_LEN = 46;

export type EncFormat = 'snc1' | 'bf01';

export function isSnc1Data(data: Uint8Array): boolean {
  return (
    data.length >= 4 &&
    data[0] === 0x53 && // S
    data[1] === 0x4e && // N
    data[2] === 0x43 && // C
    data[3] === 0x31    // 1
  );
}

// Same password rules the server used to enforce; now checked in the browser.
export function validatePassword(password: string): string | null {
  const minPw = getPasswordMinLength();
  if (!password || password.length < minPw) {
    return `password is required. need password length ${minPw} characters or more.`;
  }
  if (!isAsciiPassword(password)) {
    return `password must be ASCII printable characters (${minPw} or more).`;
  }
  return null;
}

function sncHeader(salt: Uint8Array, nonce: Uint8Array): Uint8Array {
  const header = new Uint8Array(SNC_HEADER_LEN);
  header.set(new TextEncoder().encode('SNC1'), 0);
  header[4] = 0x01; // version
  header[5] = 0x01; // kdfId = scrypt
  const view = new DataView(header.buffer);
  view.setUint32(6, SNC_N, false);
  view.setUint32(10, SNC_R, false);
  view.setUint32(14, SNC_P, false);
  header.set(salt, 18);
  header.set(nonce, 34);
  return header;
}

async function sncKey(password: string, salt: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  const keyBytes = scrypt(new TextEncoder().encode(password), salt, {
    N: SNC_N, r: SNC_R, p: SNC_P, dkLen: 32,
  });
  try {
    return await crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'AES-GCM' }, false, [usage]);
  } finally {
    keyBytes.fill(0);
  }
}

async function sncEncrypt(password: string, plaintext: Uint8Array): Promise<Uint8Array> {
  const salt = crypto.getRandomValues(new Uint8Array(SNC_SALT_LEN));
  const nonce = crypto.getRandomValues(new Uint8Array(SNC_NONCE_LEN));
  const header = sncHeader(salt, nonce);
  const key = await sncKey(password, salt, 'encrypt');
  const ctWithTag = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: header as BufferSource, tagLength: SNC_TAG_LEN * 8 },
    key,
    plaintext as BufferSource,
  ));
  const out = new Uint8Array(header.length + ctWithTag.length);
  out.set(header, 0);
  out.set(ctWithTag, header.length);
  return out;
}

async function sncDecrypt(password: string, input: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (!isSnc1Data(input) || input.length < SNC_HEADER_LEN + SNC_TAG_LEN) return null;
    const header = input.subarray(0, SNC_HEADER_LEN);
    if (header[4] !== 0x01 || header[5] !== 0x01) return null;
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    if (
      view.getUint32(6, false) !== SNC_N ||
      view.getUint32(10, false) !== SNC_R ||
      view.getUint32(14, false) !== SNC_P
    ) {
      return null;
    }
    const salt = header.subarray(18, 34);
    const nonce = header.subarray(34, 46);
    const key = await sncKey(password, salt, 'decrypt');
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: header as BufferSource, tagLength: SNC_TAG_LEN * 8 },
      key,
      input.subarray(SNC_HEADER_LEN) as BufferSource,
    );
    return new Uint8Array(pt);
  } catch {
    return null;
  }
}

export async function encryptChi(
  password: string,
  plaintext: Uint8Array,
  mode: SncWriteMode = getDefaultWriteMode(),
): Promise<Uint8Array> {
  if (mode === 'bf01') {
    const crypto_ = new TomboCrypt();
    const passcode = TomboCrypt.passcode(new TextEncoder().encode(password));
    return crypto_.encode(passcode, plaintext);
  }
  return sncEncrypt(password, plaintext);
}

export async function decryptChi(
  password: string,
  input: Uint8Array,
): Promise<{ plaintext: Uint8Array; enc: EncFormat } | null> {
  if (isSnc1Data(input)) {
    const plaintext = await sncDecrypt(password, input);
    return plaintext ? { plaintext, enc: 'snc1' } : null;
  }
  const crypto_ = new TomboCrypt();
  const passcode = TomboCrypt.passcode(new TextEncoder().encode(password));
  const plaintext = crypto_.decode(passcode, input);
  return plaintext ? { plaintext, enc: 'bf01' } : null;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
