import { useState, useEffect, useRef } from 'react';
import type { AppMediaItem } from './useUniversalGallery';

const MAX_TEXTURE_SIZE = 1080;

const buildImageUrl = async (item: AppMediaItem): Promise<string | null> => {
  if (!item.file && !item.fallbackUrl) return null;

  try {
    let blobToProcess: Blob;
    if (item.file) {
      blobToProcess = item.file;
    } else {
      const res = await fetch(item.fallbackUrl as string);
      blobToProcess = await res.blob();
    }

    const bitmap = await createImageBitmap(blobToProcess);
    let width = bitmap.width;
    let height = bitmap.height;

    if (width > MAX_TEXTURE_SIZE || height > MAX_TEXTURE_SIZE) {
      const ratio = Math.min(MAX_TEXTURE_SIZE / width, MAX_TEXTURE_SIZE / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    let url: string;
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, width, height);
      const compressedBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      url = URL.createObjectURL(compressedBlob);
    } else if (item.file) {
      url = URL.createObjectURL(item.file);
    } else {
      url = item.fallbackUrl as string;
    }
    bitmap.close();
    return url;
  } catch {
    if (item.file) return URL.createObjectURL(item.file);
    return item.fallbackUrl || null;
  }
};

/**
 * Keeps decoded media for the previous, current and next card.
 * Revokes every object URL when it leaves the window or when the hook unmounts.
 */
export const useSlidingDeck = (deck: AppMediaItem[], currentIndex: number) => {
  const [activeBlobs, setActiveBlobs] = useState<Record<string, string>>({});
  const blobsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;

    const processWindow = async () => {
      const indices = [currentIndex - 1, currentIndex, currentIndex + 1].filter(
        idx => idx >= 0 && idx < deck.length
      );
      const next: Record<string, string> = {};

      for (const idx of indices) {
        const item = deck[idx];
        if (blobsRef.current[item.id]) next[item.id] = blobsRef.current[item.id];
      }

      for (const idx of indices) {
        const item = deck[idx];
        if (next[item.id]) continue;

        let url: string | null;
        if (item.type === 'image') {
          url = await buildImageUrl(item);
        } else {
          url = item.fallbackUrl || (item.file ? URL.createObjectURL(item.file) : null);
        }

        if (cancelled) {
          if (url && url.startsWith('blob:') && !blobsRef.current[item.id]) URL.revokeObjectURL(url);
          return;
        }
        if (url) {
          next[item.id] = url;
        }
      }

      if (cancelled) return;

      // Revoke URLs that left the window.
      for (const [id, url] of Object.entries(blobsRef.current)) {
        if (!next[id] && url.startsWith('blob:')) URL.revokeObjectURL(url);
      }

      blobsRef.current = next;
      setActiveBlobs(next);
    };

    processWindow();

    return () => {
      cancelled = true;
      // New URLs made during a cancelled run are removed by processWindow itself.
    };
  }, [deck, currentIndex]);

  // Release all URLs on unmount.
  useEffect(() => {
    return () => {
      for (const url of Object.values(blobsRef.current)) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      }
      blobsRef.current = {};
    };
  }, []);

  return activeBlobs;
};
