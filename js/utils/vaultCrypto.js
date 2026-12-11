/* ==========================================================================
   VAULT CRYPTOGRAPHY (PBKDF2 + AES-GCM via Web Crypto API)
   ========================================================================== */

const PBKDF2_ITERATIONS = 150000;

function toBase64(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary);
}

function fromBase64(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isEncryptedEnvelope(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const parsed = JSON.parse(raw);
    return Boolean(
      parsed &&
      parsed.__krono_encrypted__ === true &&
      typeof parsed.salt === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.ct === 'string'
    );
  } catch {
    return false;
  }
}

export function generateSaltB64() {
  const salt = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(salt);
  } else {
    for (let i = 0; i < salt.length; i++) {
      salt[i] = Math.floor(Math.random() * 256);
    }
  }
  return toBase64(salt);
}

async function importPinKey(pin) {
  const enc = new TextEncoder();
  return globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(String(pin)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits', 'deriveKey']
  );
}

export async function hashPinSalted(pin, saltB64) {
  const baseKey = await importPinKey(pin);
  const salt = fromBase64(saltB64);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${saltB64}$${toBase64(new Uint8Array(bits))}`;
}

async function deriveAesKey(pin, saltB64) {
  const baseKey = await importPinKey(pin);
  const salt = fromBase64(saltB64);
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultPayload(plaintext, pin, saltB64 = generateSaltB64()) {
  const key = await deriveAesKey(pin, saltB64);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return {
    __krono_encrypted__: true,
    v: 1,
    salt: saltB64,
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(cipherBuffer))
  };
}

export async function decryptVaultPayload(envelope, pin) {
  const key = await deriveAesKey(pin, envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ct = fromBase64(envelope.ct);
  const plainBuffer = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ct
  );
  return new TextDecoder().decode(plainBuffer);
}
