export interface EncryptedPayload {
  ciphertext: ArrayBuffer;
  iv: Uint8Array;
  salt: Uint8Array;
  mimeType: string;
}

const PBKDF2_ITERATIONS = 150000;

const deriveKey = async (secret: string, salt: Uint8Array): Promise<CryptoKey> => {
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
};

export const encryptMedia = async (file: Blob, pin: string): Promise<EncryptedPayload> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(pin, salt);
  const rawBuffer = await file.arrayBuffer();
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as unknown as BufferSource }, key, rawBuffer);
  return { ciphertext, iv, salt, mimeType: file.type || 'image/jpeg' };
};

export const decryptMedia = async (payload: EncryptedPayload, pin: string): Promise<string> => {
  const key = await deriveKey(pin, payload.salt);
  const decryptedBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.iv as unknown as BufferSource }, key, payload.ciphertext);
  const blob = new Blob([decryptedBuffer], { type: payload.mimeType });
  return URL.createObjectURL(blob);
};

export const encryptRecoveryData = async (dataToProtect: string, securityAnswer: string): Promise<EncryptedPayload> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(securityAnswer.trim().toLowerCase(), salt);
  const rawBuffer = new TextEncoder().encode(dataToProtect);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as unknown as BufferSource }, key, rawBuffer);
  return { ciphertext, iv, salt, mimeType: 'text/plain' };
};

export const decryptRecoveryData = async (payload: EncryptedPayload, securityAnswer: string): Promise<string> => {
  const key = await deriveKey(securityAnswer.trim().toLowerCase(), payload.salt);
  const decryptedBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: payload.iv as unknown as BufferSource }, key, payload.ciphertext);
  return new TextDecoder().decode(decryptedBuffer);
};

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');

const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

const derivePinHash = async (pin: string, salt: Uint8Array): Promise<string> => {
  const keyMaterial = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), { name: 'PBKDF2' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
};

/** Strong PIN hash: PBKDF2 with a random salt per PIN. */
export const hashPin = async (pin: string): Promise<string> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt);
  return `pbkdf2$${bytesToHex(salt)}$${hash}`;
};

const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/** Verifies a PIN against the new PBKDF2 format and the old plain SHA-256 format. */
export const verifyPin = async (pin: string, stored: string | null): Promise<boolean> => {
  if (!stored) return false;

  if (stored.startsWith('pbkdf2$')) {
    const [, saltHex, hashHex] = stored.split('$');
    if (!saltHex || !hashHex) return false;
    const candidate = await derivePinHash(pin, hexToBytes(saltHex));
    return timingSafeEqual(candidate, hashHex);
  }

  // Legacy format: unsalted SHA-256 hex.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pin));
  return timingSafeEqual(bytesToHex(new Uint8Array(digest)), stored);
};

// --- Backup packing helpers (base64 for JSON export/import) ---

export interface PackedPayload {
  ciphertext: string;
  iv: string;
  salt: string;
  mimeType: string;
}

const bufferToBase64 = (buffer: ArrayBuffer | Uint8Array): string => {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
};

const base64ToBytes = (value: string): Uint8Array => {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

export const packPayload = (payload: EncryptedPayload): PackedPayload => ({
  ciphertext: bufferToBase64(payload.ciphertext),
  iv: bufferToBase64(payload.iv),
  salt: bufferToBase64(payload.salt),
  mimeType: payload.mimeType,
});

export const unpackPayload = (packed: PackedPayload): EncryptedPayload => {
  const ciphertext = base64ToBytes(packed.ciphertext);
  return {
    ciphertext: ciphertext.buffer as ArrayBuffer,
    iv: base64ToBytes(packed.iv),
    salt: base64ToBytes(packed.salt),
    mimeType: packed.mimeType,
  };
};
