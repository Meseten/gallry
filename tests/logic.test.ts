import { describe, it, expect } from 'vitest';
import {
  encryptMedia, decryptMedia, encryptRecoveryData, decryptRecoveryData,
  hashPin, verifyPin, packPayload, unpackPayload,
} from '../src/lib/cryptoVault';
import { LocalRAGEngine } from '../src/lib/ragEngine';
import type { AppMediaItem } from '../src/hooks/useUniversalGallery';

const makeItem = (id: string, iso: string, album: string, size = 20 * 1024 * 1024): AppMediaItem => ({
  id,
  name: `${id}.jpg`,
  type: 'image',
  size,
  lastModified: new Date(iso).getTime(),
  album,
  path: `/x/${id}.jpg`,
});

describe('vault crypto', () => {
  it('encrypts and decrypts a file with the right PIN only', async () => {
    const file = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'image/jpeg' });
    const payload = await encryptMedia(file, '1234');
    expect(payload.mimeType).toBe('image/jpeg');

    const url = await decryptMedia(payload, '1234');
    const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
    expect([...data]).toEqual([1, 2, 3, 4, 5]);
    await expect(decryptMedia(payload, '9999')).rejects.toThrow();
  });

  it('protects the recovery PIN with the security answer', async () => {
    const payload = await encryptRecoveryData('1234', ' My Pet ');
    expect(await decryptRecoveryData(payload, 'my pet')).toBe('1234');
    await expect(decryptRecoveryData(payload, 'wrong')).rejects.toThrow();
  });

  it('hashes PINs with PBKDF2 and still accepts old SHA-256 hashes', async () => {
    const hash = await hashPin('1234');
    expect(hash).toMatch(/^pbkdf2\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(await verifyPin('1234', hash)).toBe(true);
    expect(await verifyPin('1235', hash)).toBe(false);

    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('1234'));
    const legacy = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    expect(await verifyPin('1234', legacy)).toBe(true);
    expect(await verifyPin('0000', legacy)).toBe(false);
  });

  it('packs and unpacks backup payloads', () => {
    return encryptMedia(new Blob([new Uint8Array([9, 8, 7])]), '4321').then(payload => {
      const unpacked = unpackPayload(packPayload(payload));
      expect(unpacked.ciphertext.byteLength).toBe(payload.ciphertext.byteLength);
      expect([...unpacked.iv]).toEqual([...payload.iv]);
      expect(unpacked.mimeType).toBe(payload.mimeType);
    });
  });
});

describe('Ragie search', () => {
  const items = [
    makeItem('a1', '2026-08-10T10:00:00', 'Beach Trip'),
    makeItem('a2', '2025-08-10T10:00:00', 'Beach Old'),
    makeItem('b1', '2026-07-01T10:00:00', 'Food'),
  ];
  const engine = new LocalRAGEngine();
  engine.indexLibrary(
    items,
    { b1: { id: 'b1', dHash: '', colors: ['red'], isDuplicate: false, isBurst: false } },
    { a1: ['seashore', 'sandbar'] }
  );

  it('filters by month and year together', () => {
    expect(engine.query('photos from august 2026').matches.map(m => m.id)).toEqual(['a1']);
    expect(engine.query('photos from august 2025').matches.map(m => m.id)).toEqual(['a2']);
  });

  it('searches colors, AI tags, and folders', () => {
    expect(engine.query('red photos').matches.map(m => m.id)).toEqual(['b1']);
    expect(engine.query('seashore').matches.map(m => m.id)).toEqual(['a1']);
    expect(engine.query('beach').matches.map(m => m.id).sort()).toEqual(['a1', 'a2']);
  });

  it('handles greetings, stats, size filters, and follow-up commands', () => {
    expect(engine.query('hello').matches).toHaveLength(0);
    expect(engine.query('hello').reply).toMatch(/Ragie/);
    expect(engine.query('how many photos').executableCommand?.type).toBe('STATS_INTENT');
    expect(engine.query('find heavy files').matches.map(m => m.id).sort()).toEqual(['a1', 'a2', 'b1']);

    const followUp = engine.query('trash these');
    expect(followUp.executableCommand?.type).toBe('TRASH_INTENT');
    expect(followUp.executableCommand?.targetItems).toHaveLength(3);

    expect(engine.query('Reset context').matches).toHaveLength(0);
  });
});
