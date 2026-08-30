export interface EncryptedPayload { 
  ciphertext: ArrayBuffer; 
  iv: Uint8Array; 
  salt: Uint8Array; 
  mimeType: string; 
}

const deriveKey = async (pin: string, salt: Uint8Array): Promise<CryptoKey> => {
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 100000, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
};

export const encryptMedia = async (file: File, pin: string): Promise<EncryptedPayload> => {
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

// --- NEW: ONE-WAY PIN HASHING FOR SECURE AUTHENTICATION ---
export const hashPin = async (pin: string): Promise<string> => {
  const data = new TextEncoder().encode(pin);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
};