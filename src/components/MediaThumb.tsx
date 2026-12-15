import React, { useEffect, useState } from 'react';
import type { AppMediaItem } from '../hooks/useUniversalGallery';

interface MediaThumbProps {
  item: AppMediaItem;
  alt?: string;
  showPlayBadge?: boolean;
}

// Small worker pool so a big grid does not decode hundreds of full-size images at once.
const MAX_JOBS = 4;
let activeJobs = 0;
const jobQueue: Array<() => void> = [];

const acquireSlot = () => new Promise<void>(resolve => {
  const start = () => {
    activeJobs += 1;
    resolve();
  };
  if (activeJobs < MAX_JOBS) start();
  else jobQueue.push(start);
});

const releaseSlot = () => {
  activeJobs = Math.max(0, activeJobs - 1);
  const next = jobQueue.shift();
  if (next) next();
};

const THUMB_SIZE = 256;

const makeThumb = async (item: AppMediaItem): Promise<{ url: string; revoke: boolean }> => {
  try {
    let blob: Blob;
    if (item.file) {
      blob = item.file;
    } else if (item.fallbackUrl) {
      const res = await fetch(item.fallbackUrl);
      if (!res.ok) throw new Error('fetch failed');
      blob = await res.blob();
    } else {
      return { url: '', revoke: false };
    }

    if (item.type === 'video') {
      if (item.fallbackUrl) return { url: item.fallbackUrl, revoke: false };
      return { url: URL.createObjectURL(blob), revoke: true };
    }

    const bitmap = await createImageBitmap(blob);
    const ratio = Math.min(THUMB_SIZE / bitmap.width, THUMB_SIZE / bitmap.height, 1);
    const width = Math.max(1, Math.round(bitmap.width * ratio));
    const height = Math.max(1, Math.round(bitmap.height * ratio));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      if (item.fallbackUrl) return { url: item.fallbackUrl, revoke: false };
      return { url: URL.createObjectURL(blob), revoke: true };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const thumbBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
    return { url: URL.createObjectURL(thumbBlob), revoke: true };
  } catch {
    if (item.fallbackUrl) return { url: item.fallbackUrl, revoke: false };
    if (item.file) return { url: URL.createObjectURL(item.file), revoke: true };
    return { url: '', revoke: false };
  }
};

/** Small thumbnail that owns and frees its object URL. Keeps grid memory low. */
export const MediaThumb: React.FC<MediaThumbProps> = ({ item, alt, showPlayBadge }) => {
  const [url, setUrl] = useState('');

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    const run = async () => {
      await acquireSlot();
      try {
        if (cancelled) return;
        const result = await makeThumb(item);
        if (cancelled) {
          if (result.revoke) URL.revokeObjectURL(result.url);
          return;
        }
        if (result.revoke) objectUrl = result.url;
        setUrl(result.url);
      } finally {
        releaseSlot();
      }
    };
    run();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item]);

  return (
    <div className="relative w-full h-full bg-bgCard">
      {url && item.type === 'video' && (
        <video src={url} muted playsInline preload="metadata" className="w-full h-full object-cover" />
      )}
      {url && item.type === 'image' && (
        <img
          src={url}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="w-full h-full object-cover"
          alt={alt ?? item.name}
        />
      )}
      {showPlayBadge && item.type === 'video' && (
        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
          Video
        </span>
      )}
    </div>
  );
};
