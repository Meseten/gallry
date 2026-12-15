import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Share2, Play, Pause } from 'lucide-react';
import type { AppMediaItem } from '../hooks/useUniversalGallery';
import { useMediaUrl } from '../lib/useMediaUrl';
import { tapHaptic } from '../lib/haptics';

interface PreviewOverlayProps {
  items: AppMediaItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  onShare: (item: AppMediaItem) => void;
}

export const PreviewOverlay: React.FC<PreviewOverlayProps> = ({ items, index, onIndexChange, onClose, onShare }) => {
  const [zoomScale, setZoomScale] = useState(1);
  const [slideshow, setSlideshow] = useState(false);
  const item = items[index] ?? null;
  const url = useMediaUrl(item);

  useEffect(() => {
    setZoomScale(1);
  }, [index]);

  useEffect(() => {
    if (!slideshow || items.length < 2) return;
    const timer = window.setInterval(() => {
      onIndexChange((index + 1) % items.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [slideshow, items.length, index, onIndexChange]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft') onIndexChange(index > 0 ? index - 1 : items.length - 1);
      else if (e.key === 'ArrowRight') onIndexChange(index < items.length - 1 ? index + 1 : 0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, items.length, onClose, onIndexChange]);

  if (!item) return null;

  const go = (direction: 1 | -1) => {
    tapHaptic();
    const next = index + direction;
    if (next >= 0 && next < items.length) onIndexChange(next);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.name}`}
      className="fixed inset-0 bg-black/95 z-[300] flex flex-col justify-between p-4 backdrop-blur-xl select-none pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]"
    >
      <div className="flex justify-between items-center z-50 gap-2">
        <button
          onClick={onClose}
          aria-label="Close preview"
          className="px-4 py-2 bg-white/10 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform flex items-center gap-1.5 shadow-lg"
        >
          <ChevronLeft className="w-5 h-5" aria-hidden="true" /> Back
        </button>
        <div className="text-white text-xs font-bold opacity-80 truncate">
          {item.name} &bull; {item.album} &bull; {(item.size / (1024 * 1024)).toFixed(1)} MB
        </div>
        <div className="flex gap-2 shrink-0">
          {items.length > 1 && (
            <button
              onClick={() => setSlideshow(s => !s)}
              aria-label={slideshow ? 'Pause slideshow' : 'Start slideshow'}
              className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"
            >
              {slideshow ? <Pause className="w-5 h-5" aria-hidden="true" /> : <Play className="w-5 h-5" aria-hidden="true" />}
            </button>
          )}
          <button
            onClick={() => setZoomScale(prev => Math.max(1, prev - 0.5))}
            aria-label="Zoom out"
            className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"
          >
            <ZoomOut className="w-5 h-5" aria-hidden="true" />
          </button>
          <button
            onClick={() => setZoomScale(prev => Math.min(4, prev + 0.5))}
            aria-label="Zoom in"
            className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"
          >
            <ZoomIn className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center overflow-hidden relative">
        {zoomScale === 1 && items.length > 1 && (
          <>
            <button
              onClick={() => go(-1)}
              aria-label="Previous media"
              className="absolute left-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform"
            >
              <ChevronLeft className="w-6 h-6" aria-hidden="true" />
            </button>
            <button
              onClick={() => go(1)}
              aria-label="Next media"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform"
            >
              <ChevronRight className="w-6 h-6" aria-hidden="true" />
            </button>
          </>
        )}
        <motion.div
          drag={zoomScale > 1 ? true : 'x'}
          dragConstraints={zoomScale > 1 ? { left: -500, right: 500, top: -500, bottom: 500 } : { left: 0, right: 0 }}
          onDragEnd={(_, info) => {
            if (zoomScale > 1) return;
            if (info.offset.x < -100) go(1);
            else if (info.offset.x > 100) go(-1);
          }}
          className="w-full h-full flex items-center justify-center"
        >
          {url && item.type === 'video' ? (
            <video
              src={url}
              controls
              autoPlay
              playsInline
              className="max-w-full max-h-full object-contain"
              style={{ transform: `scale(${zoomScale})` }}
            />
          ) : url ? (
            <motion.img
              draggable={false}
              src={url}
              alt={item.name}
              animate={{ scale: zoomScale }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setZoomScale(z => (z === 1 ? 2.5 : 1));
              }}
              className="max-w-full max-h-full object-contain cursor-grab active:cursor-grabbing"
            />
          ) : null}
        </motion.div>
      </div>

      <div className="flex justify-center items-center gap-3 pb-2 z-50">
        <span className="text-white/70 text-xs font-bold">{index + 1} / {items.length}</span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onShare(item);
          }}
          className="px-5 py-2.5 rounded-full bg-accent text-white font-bold text-xs flex items-center gap-2 shadow-lg active:scale-90 transition-transform"
        >
          <Share2 className="w-4 h-4" aria-hidden="true" /> Share Media
        </button>
      </div>
    </div>
  );
};
