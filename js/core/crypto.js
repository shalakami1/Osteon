/**
 * Osteon OS — Local Cryptography Module (Web Crypto API)
 * Path: js/core/crypto.js
 * Provides UUID generation, salted PBKDF2 PIN lock, and optional AES-GCM backup encryption.
 */

const PBKDF2_ITERATIONS = 150000;
const ENCRYPTED_ENVELOPE_VERSION = 1;

function assertWebCrypto() {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error(
      'Web Crypto API غير متاحة في هذا السياق. افتح التطبيق عبر HTTPS (مثل GitHub Pages) أو localhost.'
    );
  }
}

export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function deriveAesKey(passphrase, saltBytes, iterations = PBKDF2_ITERATIONS) {
  assertWebCrypto();
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function hashPin(pin) {
  assertWebCrypto();
  if (typeof pin !== 'string' || pin.trim().length < 4) {
    throw new Error('يجب أن يتكون رمز PIN من 4 خانات على الأقل.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    256
  );

  return {
    alg: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    hash: bytesToBase64(new Uint8Array(bits)),
  };
}

export async function verifyPin(pin, storedPinObj) {
  assertWebCrypto();
  if (!pin || !storedPinObj || !storedPinObj.salt || !storedPinObj.hash) {
    return false;
  }
  const salt = base64ToBytes(storedPinObj.salt);
  const expected = base64ToBytes(storedPinObj.hash);
  const iterations = storedPinObj.iterations || PBKDF2_ITERATIONS;

  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(pin).trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    256
  );

  return constantTimeEqual(new Uint8Array(bits), expected);
}

export function isEncryptedEnvelope(obj) {
  return Boolean(
    obj &&
      typeof obj === 'object' &&
      obj.osteon_encrypted === true &&
      typeof obj.ciphertext === 'string' &&
      typeof obj.iv === 'string' &&
      typeof obj.salt === 'string'
  );
}

export async function encryptPayload(payloadObj, passphrase) {
  assertWebCrypto();
  if (typeof passphrase !== 'string' || passphrase.length < 4) {
    throw new Error('كلمة مرور التشفير يجب أن لا تقل عن 4 أحرف.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);

  const plaintextBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintextBytes
  );

  return {
    app: 'osteon',
    osteon_encrypted: true,
    version: ENCRYPTED_ENVELOPE_VERSION,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    encrypted_at: new Date().toISOString(),
  };
}

export async function decryptPayload(envelope, passphrase) {
  assertWebCrypto();
  if (!isEncryptedEnvelope(envelope)) {
    throw new Error('الملف ليس نسخة احتياطية مشفرة صالحة من Osteon.');
  }
  if (!passphrase) {
    throw new Error('يرجى إدخال كلمة مرور فك التشفير.');
  }

  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const iterations = envelope.iterations || PBKDF2_ITERATIONS;

  const key = await deriveAesKey(passphrase, salt, iterations);

  let plainBuffer;
  try {
    plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
  } catch {
    throw new Error('كلمة المرور غير صحيحة أو تم العبث بملف النسخة الاحتياطية.');
  }

  const jsonText = new TextDecoder().decode(plainBuffer);
  return JSON.parse(jsonText);
}
