import { useState, useRef, useCallback, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { GallryMedia } from '../lib/GallryMedia';

export interface AppMediaItem {
  id: string;
  name: string;
  file?: File;
  nativeUri?: string;
  fallbackUrl?: string;
  path?: string;
  type: 'image' | 'video';
  size: number;
  lastModified: number;
  album: string;
  trashedAt?: number;
}

const fileBaseName = (path: string): string => {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
};

export const useUniversalGallery = () => {
  const [albums, setAlbums] = useState<Record<string, AppMediaItem[]>>({});
  const [isLoaded, setIsLoaded] = useState(false);
  const [isNative] = useState(Capacitor.isNativePlatform());
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const processAppMedia = useCallback((items: AppMediaItem[]) => {
    const sorted = [...items].sort((a, b) => b.lastModified - a.lastModified);
    const mappedAlbums: Record<string, AppMediaItem[]> = {};

    sorted.forEach(item => {
      if (!mappedAlbums[item.album]) mappedAlbums[item.album] = [];
      mappedAlbums[item.album].push(item);
    });

    setAlbums(mappedAlbums);
    setIsLoaded(true);
  }, []);

  const loadNativeMedia = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await GallryMedia.requestStoragePermissions();
      // Load in pages so big libraries do not block or use too much memory.
      const pageSize = 500;
      const media = [];
      for (let offset = 0; ; offset += pageSize) {
        const page = await GallryMedia.loadMedia({ limit: pageSize, offset });
        media.push(...page.media);
        if (page.media.length < pageSize) break;
      }

      const appMedia: AppMediaItem[] = media.map(m => ({
        id: m.id,
        name: fileBaseName(m.path || String(m.id)),
        nativeUri: m.nativeUri,
        fallbackUrl: m.path ? Capacitor.convertFileSrc(m.path) : undefined,
        path: m.path,
        type: m.type,
        size: m.size,
        lastModified: m.lastModified,
        album: m.album
      }));
      setPermissionError(null);
      processAppMedia(appMedia);
    } catch (error) {
      console.error("Native Media Load Failed:", error);
      setPermissionError("Storage permission was denied. Allow photo access in system settings, then tap Try Again.");
      setIsLoaded(true);
    }
  }, [processAppMedia]);

  useEffect(() => {
    if (!isNative) return;
    void loadNativeMedia();
  }, [isNative, loadNativeMedia]);

  const loadWebFiles = useCallback((e: Event) => {
    const target = e.target as HTMLInputElement;
    const files = target.files;
    if (!files || files.length === 0) return;

    const mediaItems: AppMediaItem[] = [];
    Array.from(files).forEach((file) => {
      if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
        const pathParts = file.webkitRelativePath ? file.webkitRelativePath.split('/') : [];
        const albumName = pathParts.length > 1 ? pathParts[pathParts.length - 2] : 'Web Uploads';
        const relativePath = file.webkitRelativePath || file.name;
        mediaItems.push({
          // Stable ID so re-importing the same folder does not create duplicates.
          id: `${albumName}/${relativePath}/${file.size}/${file.lastModified}`,
          name: file.name,
          file,
          type: file.type.startsWith('video/') ? 'video' : 'image',
          size: file.size,
          lastModified: file.lastModified,
          album: albumName,
        });
      }
    });

    processAppMedia(mediaItems);
    if (inputRef.current) inputRef.current.value = '';
  }, [processAppMedia]);

  const triggerWebFileSelection = useCallback(() => {
    if (isNative) return;
    if (!inputRef.current) {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = 'image/*,video/*';
      input.setAttribute('webkitdirectory', 'true');
      input.addEventListener('change', loadWebFiles);
      inputRef.current = input;
    }
    inputRef.current.click();
  }, [isNative, loadWebFiles]);

  const removeItems = useCallback((ids: Set<string>) => {
    setAlbums(prev => {
      const next: Record<string, AppMediaItem[]> = {};
      Object.entries(prev).forEach(([album, items]) => {
        const kept = items.filter(item => !ids.has(item.id));
        if (kept.length > 0) next[album] = kept;
      });
      return next;
    });
  }, []);

  return { albums, isLoaded, isNative, permissionError, triggerWebFileSelection, removeItems, retryLoad: loadNativeMedia };
};
