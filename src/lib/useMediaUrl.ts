import { useEffect, useMemo } from 'react';
import type { AppMediaItem } from '../hooks/useUniversalGallery';

/**
 * Builds a stable URL for an item and frees object URLs when the item changes.
 */
export const useMediaUrl = (item: AppMediaItem | null): string => {
  const url = useMemo(() => {
    if (!item) return '';
    if (item.fallbackUrl) return item.fallbackUrl;
    if (item.file) return URL.createObjectURL(item.file);
    return '';
  }, [item]);

  useEffect(() => {
    return () => {
      if (url.startsWith('blob:') && !item?.fallbackUrl) URL.revokeObjectURL(url);
    };
  }, [url, item]);

  return url;
};
