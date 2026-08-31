import React, { useState, useRef, useEffect } from 'react';
import { motion, useMotionValue, useTransform, useAnimation, type PanInfo } from 'framer-motion';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import type { AppMediaItem } from '../hooks/useUniversalGallery';
import type { ProcessedMediaMeta } from '../workers/mediaProcessor.worker';
import { Share2, Volume2, VolumeX, Play, Pause, Info, Folder, ZoomIn, ZoomOut, Copy } from 'lucide-react';

interface SwipeCardProps {
  item: AppMediaItem;
  blobUrl: string;
  isFront: boolean;
  prediction?: 'TRASH' | 'KEEP';
  mediaMeta?: ProcessedMediaMeta;
  isMutedDefault: boolean;
  onSwipe: (item: AppMediaItem, direction: 'left' | 'right' | 'up' | 'down') => void;
  onShare: (item: AppMediaItem) => void;
}

export const SwipeCard: React.FC<SwipeCardProps> = ({
  item,
  blobUrl,
  isFront,
  prediction,
  mediaMeta,
  isMutedDefault,
  onSwipe,
  onShare,
}) => {
  const controls = useAnimation();
  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(isMutedDefault);
  const [showMeta, setShowMeta] = useState<boolean>(false);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const rotate = useTransform(x, [-300, 300], [-12, 12]);
  const opacityLeft = useTransform(x, [-120, -30], [1, 0]);
  const opacityRight = useTransform(x, [30, 120], [0, 1]);
  const opacityUp = useTransform(y, [-120, -30], [1, 0]);
  const opacityDown = useTransform(y, [30, 120], [0, 1]);

  useEffect(() => {
    setIsMuted(isMutedDefault);
  }, [isMutedDefault]);

  const handleDragEnd = async (_: unknown, info: PanInfo) => {
    if (zoomScale > 1) return;

    const threshold = 110;
    const velocityThreshold = 750;
    const throwTransition = { type: "spring" as const, stiffness: 400, damping: 30 };

    if (info.offset.x < -threshold || info.velocity.x < -velocityThreshold) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      controls.start({ x: -window.innerWidth * 1.5, opacity: 0, transition: throwTransition });
      return onSwipe(item, 'left');
    }
    if (info.offset.x > threshold || info.velocity.x > velocityThreshold) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      controls.start({ x: window.innerWidth * 1.5, opacity: 0, transition: throwTransition });
      return onSwipe(item, 'right');
    }
    if (info.offset.y < -threshold || info.velocity.y < -velocityThreshold) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      controls.start({ y: -window.innerHeight * 1.5, opacity: 0, transition: throwTransition });
      return onSwipe(item, 'up');
    }
    if (info.offset.y > threshold || info.velocity.y > velocityThreshold) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      controls.start({ y: window.innerHeight * 1.5, opacity: 0, transition: throwTransition });
      return onSwipe(item, 'down');
    }

    controls.start({ x: 0, y: 0, transition: { type: 'spring', stiffness: 320, damping: 22 } });
  };

  const handleDoubleTap = (e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    if (zoomScale > 1) {
      setZoomScale(1);
    } else {
      setZoomScale(2.5);
    }
  };

  const toggleVideoPlayback = (e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    if (!videoRef.current) return;
    if (isPlaying) { 
      videoRef.current.pause(); 
      setIsPlaying(false); 
    } else { 
      videoRef.current.play(); 
      setIsPlaying(true); 
    }
  };

  const toggleAudio = (e: React.MouseEvent | React.PointerEvent) => {
    e.stopPropagation();
    if (!videoRef.current) return;
    videoRef.current.muted = !isMuted;
    setIsMuted(!isMuted);
  };

  const formattedDate = new Date(item.lastModified).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const formattedTime = new Date(item.lastModified).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const formattedSize = `${(item.size / (1024 * 1024)).toFixed(2)} MB`;

  if (!isFront) {
    return (
      <div className="absolute inset-0 rounded-3xl overflow-hidden bg-bgCard border border-borderSubtle scale-[0.94] translate-y-3 shadow-xl z-0 pointer-events-none transition-transform duration-200">
        {item.type === 'video' ? <video src={blobUrl} className="w-full h-full object-cover opacity-40" /> : <img draggable={false} src={blobUrl} className="w-full h-full object-cover opacity-40" alt="" />}
      </div>
    );
  }

  return (
    <motion.div
      className="absolute inset-0 rounded-3xl overflow-hidden bg-black border border-borderSubtle shadow-2xl touch-none z-10 flex items-center justify-center select-none"
      style={{ x, y, rotate }}
      drag={zoomScale === 1}
      dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
      dragElastic={1}
      onDragEnd={handleDragEnd}
      animate={controls}
    >
      <img draggable={false} src={blobUrl} className="absolute inset-0 w-full h-full object-cover blur-3xl opacity-35 scale-125 -z-10" alt="" aria-hidden="true" />

      <motion.div
        className="w-full h-full flex items-center justify-center relative z-10"
        drag={zoomScale > 1}
        dragConstraints={{ left: -250, right: 250, top: -250, bottom: 250 }}
        animate={{ scale: zoomScale }}
        onDoubleClick={handleDoubleTap}
      >
        {item.type === 'video' ? (
          <video ref={videoRef} src={blobUrl} autoPlay loop muted={isMuted} playsInline className="w-full h-full object-contain pointer-events-none drop-shadow-md" />
        ) : (
          <img draggable={false} src={blobUrl} className="w-full h-full object-contain pointer-events-none drop-shadow-md" alt="" />
        )}
      </motion.div>

      <div className="absolute top-6 left-6 z-20 flex flex-col gap-2">
        {prediction === 'TRASH' && (
          <div className="px-3 py-1.5 rounded-full bg-red-500/90 backdrop-blur-md border border-red-300/40 text-[10px] font-black uppercase tracking-widest text-white shadow-lg">Suggested Trash</div>
        )}
        {(mediaMeta?.isDuplicate || mediaMeta?.isBurst) && (
          <div className="px-3 py-1.5 rounded-full bg-orange-500/90 backdrop-blur-md border border-orange-300/40 text-[10px] font-black uppercase tracking-widest text-white shadow-lg flex items-center gap-1">
            <Copy className="w-3 h-3" /> {mediaMeta.isBurst ? 'Burst Photo' : 'Duplicate Found'}
          </div>
        )}
      </div>

      <div id="side-actions" onPointerDownCapture={(e) => e.stopPropagation()} className="absolute right-4 top-1/2 -translate-y-1/2 flex flex-col gap-3 z-30">
        <button onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onShare(item); }} className="w-11 h-11 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center active:scale-90 transition-transform shadow-lg">
          <Share2 className="w-5 h-5" />
        </button>
        <button onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setZoomScale(z => z === 1 ? 2.2 : 1); }} className={`w-11 h-11 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center active:scale-90 transition-transform shadow-lg ${zoomScale > 1 ? 'border-accent text-accent' : ''}`}>
          {zoomScale > 1 ? <ZoomOut className="w-5 h-5" /> : <ZoomIn className="w-5 h-5" />}
        </button>
        {item.type === 'video' && (
          <>
            <button onPointerDown={(e) => e.stopPropagation()} onClick={toggleVideoPlayback} className="w-11 h-11 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center active:scale-90 transition-transform shadow-lg">
              {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
            </button>
            <button onPointerDown={(e) => e.stopPropagation()} onClick={toggleAudio} className="w-11 h-11 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center active:scale-90 transition-transform shadow-lg">
              {isMuted ? <VolumeX className="w-5 h-5 text-red-400" /> : <Volume2 className="w-5 h-5 text-emerald-400" />}
            </button>
          </>
        )}
        <button onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setShowMeta(!showMeta); }} className={`w-11 h-11 rounded-full bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center active:scale-90 transition-transform shadow-lg ${showMeta ? 'text-accent border-accent' : ''}`}>
          <Info className="w-5 h-5" />
        </button>
      </div>

      {showMeta && (
        <div className="absolute inset-x-4 bottom-24 bg-black/85 backdrop-blur-xl border border-white/15 p-4 rounded-2xl text-white text-xs z-30 flex flex-col gap-1.5 shadow-2xl">
          <div className="flex justify-between items-center pb-1 border-b border-white/10 font-black text-accent uppercase tracking-wider text-[10px]">
            <span>Media Details</span><span>ID: {item.id.slice(0, 8)}</span>
          </div>
          <div className="flex justify-between"><span className="text-white/60">Folder:</span><span className="font-bold">{item.album}</span></div>
          <div className="flex justify-between"><span className="text-white/60">Time:</span><span className="font-bold">{formattedDate} at {formattedTime}</span></div>
          <div className="flex justify-between"><span className="text-white/60">Size:</span><span className="font-bold">{formattedSize}</span></div>
          <div className="flex justify-between"><span className="text-white/60">Type:</span><span className="font-bold uppercase">{item.type}</span></div>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 pt-28 pb-[max(env(safe-area-inset-bottom),1.5rem)] px-6 bg-gradient-to-t from-black/95 via-black/50 to-transparent pointer-events-none text-white z-20 flex justify-between items-end">
        <div>
          <h2 className="text-xl font-black tracking-tight drop-shadow-sm">{formattedDate}</h2>
          <div className="flex items-center gap-1.5 mt-0.5 text-xs font-bold text-accent tracking-wider uppercase opacity-90 drop-shadow-sm">
            <Folder className="w-3.5 h-3.5" /><span>{item.album}</span><span>&bull;</span><span>{formattedSize}</span>
          </div>
        </div>
      </div>

      <motion.div style={{ opacity: opacityLeft }} className="absolute top-10 right-8 border-4 border-red-500 text-red-500 font-black text-3xl px-4 py-1.5 rounded-2xl rotate-12 z-30 pointer-events-none uppercase bg-black/40 backdrop-blur-md">NOPE</motion.div>
      <motion.div style={{ opacity: opacityRight }} className="absolute top-10 left-8 border-4 border-emerald-500 text-emerald-500 font-black text-3xl px-4 py-1.5 rounded-2xl -rotate-12 z-30 pointer-events-none uppercase bg-black/40 backdrop-blur-md">KEEP</motion.div>
      <motion.div style={{ opacity: opacityUp }} className="absolute bottom-[20%] left-1/2 -translate-x-1/2 border-4 border-blue-500 text-blue-500 font-black text-3xl px-5 py-1.5 rounded-2xl z-30 pointer-events-none uppercase bg-black/40 backdrop-blur-md">STAR</motion.div>
      <motion.div style={{ opacity: opacityDown }} className="absolute top-10 left-1/2 -translate-x-1/2 border-4 border-purple-500 text-purple-500 font-black text-3xl px-5 py-1.5 rounded-2xl z-30 pointer-events-none uppercase bg-black/40 backdrop-blur-md">VAULT</motion.div>
    </motion.div>
  );
};