import { registerPlugin } from '@capacitor/core';

export interface NativeMediaItem {
  id: string;
  nativeUri: string;
  path: string;
  size: number;
  lastModified: number;
  type: 'image' | 'video';
  album: string;
}

export interface GallryMediaPlugin {
  requestStoragePermissions(): Promise<void>;
  loadMedia(options?: { limit?: number; offset?: number }): Promise<{ media: NativeMediaItem[] }>;
  setSecureScreen(options: { secure: boolean }): Promise<void>;
  batchTrash(options: { uris: string[] }): Promise<void>;
  shareMedia(options: { path?: string; nativeUri?: string; mimeType?: string; title?: string }): Promise<void>;
}

export const GallryMedia = registerPlugin<GallryMediaPlugin>('GallryMedia');