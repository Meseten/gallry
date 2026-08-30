import { useState, useRef, useCallback, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { GallryMedia } from '../lib/GallryMedia';

export interface AppMediaItem {
  id: string;
  file?: File;         
  nativeUri?: string;  
  fallbackUrl?: string;
  type: 'image' | 'video';
  size: number;
  lastModified: number;
  album: string;
}

export const useUniversalGallery = () => {
  const [albums, setAlbums] = useState<Record<string, AppMediaItem[]>>({});
  const [isLoaded, setIsLoaded] = useState(false);
  const [isNative] = useState(Capacitor.isNativePlatform());
  const inputRef = useRef<HTMLInputElement | null>(null);

  const processAppMedia = useCallback((items: AppMediaItem[]) => {
    const sorted = items.sort((a, b) => b.lastModified - a.lastModified);
    const mappedAlbums: Record<string, AppMediaItem[]> = {};
    
    sorted.forEach(item => {
      if (!mappedAlbums[item.album]) mappedAlbums[item.album] = [];
      mappedAlbums[item.album].push(item);
    });

    setAlbums(mappedAlbums);
    setIsLoaded(true);
  }, []);

  // Android Native Auto-Load
  useEffect(() => {
    if (!isNative) return;
    
    const fetchNativeMedia = async () => {
      try {
        await GallryMedia.requestStoragePermissions();
        const { media } = await GallryMedia.loadMedia();
        
        const appMedia: AppMediaItem[] = media.map(m => ({
          id: m.id,
          nativeUri: m.nativeUri,
          fallbackUrl: Capacitor.convertFileSrc(m.path),
          type: m.type,
          size: m.size,
          lastModified: m.lastModified,
          album: m.album
        }));

        processAppMedia(appMedia);
      } catch (error) {
        console.error("Native Media Load Failed:", error);
      }
    };
    
    fetchNativeMedia();
  }, [isNative, processAppMedia]);

  // Web Browser Dev Fallback Loader
  const loadWebFiles = useCallback((e: Event) => {
    const target = e.target as HTMLInputElement;
    const files = target.files;
    if (!files || files.length === 0) return;

    const mediaItems: AppMediaItem[] = [];
    Array.from(files).forEach((file) => {
      if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
        const pathParts = file.webkitRelativePath ? file.webkitRelativePath.split('/') : [];
        const albumName = pathParts.length > 1 ? pathParts[pathParts.length - 2] : 'Web Uploads';

        mediaItems.push({
          id: `${file.name}-${file.lastModified}-${Math.random().toString(36).substring(7)}`,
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
      input.setAttribute('webkitdirectory', 'true'); // Allow entire folder selection
      input.addEventListener('change', loadWebFiles);
      inputRef.current = input;
    }
    inputRef.current.click();
  }, [isNative, loadWebFiles]);

  return { albums, isLoaded, isNative, triggerWebFileSelection };
};