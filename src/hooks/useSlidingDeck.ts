import { useState, useEffect } from 'react';
import type { AppMediaItem } from './useUniversalGallery';

const MAX_TEXTURE_SIZE = 1080;

export const useSlidingDeck = (deck: AppMediaItem[], currentIndex: number) => {
  const [activeBlobs, setActiveBlobs] = useState<Record<string, string>>({});

  useEffect(() => {
    let isCancelled = false;

    const processWindow = async () => {
      if (deck.length === 0) {
        setActiveBlobs(prev => {
          Object.values(prev).forEach(url => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); });
          return {};
        });
        return;
      }

      const indicesToKeep = [currentIndex - 1, currentIndex, currentIndex + 1];
      const newBlobs: Record<string, string> = {};

      for (const idx of indicesToKeep) {
        if (idx >= 0 && idx < deck.length) {
          const item = deck[idx];
          
          setActiveBlobs(prev => {
            if (prev[item.id]) {
              newBlobs[item.id] = prev[item.id];
            }
            return prev;
          });

          if (!newBlobs[item.id]) {
            if (item.type === 'image' && (item.file || item.fallbackUrl)) {
              try {
                let blobToProcess: Blob | null = null;
                if (item.file) {
                  blobToProcess = item.file;
                } else if (item.fallbackUrl) {
                  const res = await fetch(item.fallbackUrl);
                  blobToProcess = await res.blob();
                }

                if (blobToProcess) {
                  const bitmap = await createImageBitmap(blobToProcess);
                  let width = bitmap.width;
                  let height = bitmap.height;

                  if (width > MAX_TEXTURE_SIZE || height > MAX_TEXTURE_SIZE) {
                    const ratio = Math.min(MAX_TEXTURE_SIZE / width, MAX_TEXTURE_SIZE / height);
                    width = width * ratio;
                    height = height * ratio;
                  }

                  const canvas = new OffscreenCanvas(width, height);
                  const ctx = canvas.getContext('2d');
                  if (ctx) {
                    ctx.drawImage(bitmap, 0, 0, width, height);
                    const compressedBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
                    newBlobs[item.id] = URL.createObjectURL(compressedBlob);
                  } else {
                    newBlobs[item.id] = URL.createObjectURL(blobToProcess);
                  }
                  bitmap.close();
                }
              } catch (e) {
                if (item.file) newBlobs[item.id] = URL.createObjectURL(item.file);
                else if (item.fallbackUrl) newBlobs[item.id] = item.fallbackUrl;
              }
            } else {
              newBlobs[item.id] = item.fallbackUrl || (item.file ? URL.createObjectURL(item.file) : '');
            }
          }
        }
      }

      if (isCancelled) return;

      setActiveBlobs(prev => {
        let hasChanges = false;
        Object.entries(prev).forEach(([id, url]) => {
          if (!newBlobs[id]) {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url);
            hasChanges = true;
          }
        });
        
        if (Object.keys(newBlobs).some(id => prev[id] !== newBlobs[id])) hasChanges = true;
        
        return hasChanges ? { ...newBlobs } : prev;
      });
    };

    processWindow();

    return () => { isCancelled = true; };
  }, [deck, currentIndex]);

  return activeBlobs;
};