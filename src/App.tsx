import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import localforage from 'localforage';
import { App as CapacitorApp } from '@capacitor/app';
import { motion, AnimatePresence } from 'framer-motion';
import { SwipeCard, type SwipeSensitivity } from './components/SwipeCard';
import { MediaThumb } from './components/MediaThumb';
import { PreviewOverlay } from './components/PreviewOverlay';
import { useUniversalGallery, type AppMediaItem } from './hooks/useUniversalGallery';
import { useSlidingDeck } from './hooks/useSlidingDeck';
import {
  encryptMedia, decryptMedia, encryptRecoveryData, decryptRecoveryData,
  hashPin, verifyPin, packPayload, unpackPayload, type EncryptedPayload
} from './lib/cryptoVault';
import { LocalRAGEngine } from './lib/ragEngine';
import type { ProcessedMediaMeta } from './workers/mediaProcessor.worker';
import { GallryMedia } from './lib/GallryMedia';
import { GallryAI } from './lib/GallryAI';
import { initOnboarding, resetOnboarding } from './lib/driverConfig';
import { tapHaptic } from './lib/haptics';
import {
  Grid, Layers, Trash2, X, Heart, RotateCcw, Redo2, Lock, Settings, Moon, Sun, Monitor,
  ShieldCheck, Upload, Star, FolderOpen, ChevronLeft, HelpCircle,
  BarChart3, VolumeX, Volume2, Unlock, Share2, ShieldAlert, CheckCircle2, MessageSquare,
  Play, ZoomIn, ZoomOut, CheckSquare, Square, Delete, Shield, ChevronRight, KeyRound,
  Camera, Film, HardDrive, Cpu, Search, SkipForward, Download, Vibrate, Images, Sparkles
} from 'lucide-react';

interface UndoAction { direction: 'left' | 'right' | 'up' | 'down'; item: AppMediaItem; albumId: string; }
interface VaultEntry { id: string; name: string; payload: EncryptedPayload; timestamp: number; album: string; }
interface AppStats { swipesCount: number; trashedCount: number; keptCount: number; starredCount: number; freedBytes: number; }
interface ToastNotif { id: string; text: string; type: 'success' | 'error' | 'info'; }
type ThemeMode = 'dark' | 'light' | 'system';
type VaultState = 'SETUP_PIN' | 'SETUP_RECOVERY' | 'UNLOCK' | 'RECOVER' | 'UNLOCKED' | 'CHANGE_AUTH';

const EMPTY_DECK: AppMediaItem[] = [];
const EMPTY_STATS: AppStats = { swipesCount: 0, trashedCount: 0, keptCount: 0, starredCount: 0, freedBytes: 0 };
const ragEngineInstance = new LocalRAGEngine();
const AUTO_LOCK_MS = 3 * 60 * 1000;
const VAULT_EMPTY_MESSAGE = 'Vault is empty. Swipe a photo down to lock it away.';

const ChatbotRAG = React.lazy(() => import('./components/ChatbotRAG').then(m => ({ default: m.ChatbotRAG })));

const readSwiped = (): Record<string, string[]> => {
  try {
    const raw = localStorage.getItem('gallry_swiped_v1');
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

const downloadJson = (filename: string, data: unknown) => {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function App() {
  const { albums, isLoaded, isNative, permissionError, triggerWebFileSelection, removeItems, retryLoad } = useUniversalGallery();

  const [activeTab, setActiveTab] = useState<'albums' | 'swipe' | 'favorites' | 'assistant' | 'bin'>('swipe');
  const [activeAlbumId, setActiveAlbumId] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [swipedByAlbum, setSwipedByAlbum] = useState<Record<string, string[]>>(readSwiped);
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());
  const [albumSearch, setAlbumSearch] = useState('');
  const [favSearch, setFavSearch] = useState('');
  const [favSort, setFavSort] = useState<'newest' | 'oldest' | 'largest'>('newest');
  const [smartView, setSmartView] = useState<{ title: string; items: AppMediaItem[] } | null>(null);

  const currentSwipeDeck = useMemo(() => {
    if (!activeAlbumId || !albums[activeAlbumId]) return EMPTY_DECK;
    const swipedSet = new Set(swipedByAlbum[activeAlbumId] ?? []);
    const fresh = albums[activeAlbumId].filter(item => !swipedSet.has(item.id));
    // Skipped items move to the end of the deck.
    return [...fresh.filter(item => !skippedIds.has(item.id)), ...fresh.filter(item => skippedIds.has(item.id))];
  }, [albums, activeAlbumId, swipedByAlbum, skippedIds]);

  const activeBlobs = useSlidingDeck(currentSwipeDeck, currentIndex);

  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [redoStack, setRedoStack] = useState<UndoAction[]>([]);
  const [trashBin, setTrashBin] = useState<AppMediaItem[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<AppMediaItem[]>([]);
  const trashLoadedRef = useRef(false);
  const favoritesLoadedRef = useRef(false);
  const statsLoadedRef = useRef(false);
  const vaultLoadedRef = useRef(false);

  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [toasts, setToasts] = useState<ToastNotif[]>([]);
  const toastTimersRef = useRef<number[]>([]);

  // Preferences
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const stored = localStorage.getItem('gallry_theme');
    if (stored === 'dark' || stored === 'light' || stored === 'system') return stored;
    return localStorage.getItem('gallry_mode') === 'light' ? 'light' : 'dark';
  });
  const [isDarkMode, setIsDarkMode] = useState<boolean>(themeMode !== 'light');
  const [accentColor, setAccentColor] = useState<string>(() => localStorage.getItem('gallry_accent') || '#10b981');
  const [muteVideosDefault, setMuteVideosDefault] = useState<boolean>(() => localStorage.getItem('gallry_mute_default') !== 'false');
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() => localStorage.getItem('gallry_haptics') !== 'false');
  const [swipeSensitivity, setSwipeSensitivity] = useState<SwipeSensitivity>(() => {
    const value = localStorage.getItem('gallry_swipe_sensitivity');
    return value === 'low' || value === 'high' ? value : 'normal';
  });
  const [showSettings, setShowSettings] = useState(false);
  const [showVaultUI, setShowVaultUI] = useState(false);

  const [stats, setStats] = useState<AppStats>(EMPTY_STATS);

  // Vault
  const [vaultState, setVaultState] = useState<VaultState>('UNLOCK');
  const [vaultEntries, setVaultEntries] = useState<VaultEntry[]>([]);
  const [activeDecryptedItem, setActiveDecryptedItem] = useState<{ id: string; url: string; entry: VaultEntry } | null>(null);
  const [isVaultSelectMode, setIsVaultSelectMode] = useState(false);
  const [vaultSelectedIds, setVaultSelectedIds] = useState<Set<string>>(new Set());

  const [pinDigits, setPinDigits] = useState<string>('');
  const [savedPinHash, setSavedPinHash] = useState<string | null>(null);
  const [activeRawPin, setActiveRawPin] = useState<string | null>(null);
  const [vaultFails, setVaultFails] = useState<number>(() => Number(localStorage.getItem('gallry_vault_fails') || '0'));
  const [lockUntil, setLockUntil] = useState<number>(() => {
    const stored = Number(localStorage.getItem('gallry_vault_lock_until') || '0');
    return stored > Date.now() ? stored : 0;
  });
  const [lockTick, setLockTick] = useState(0);
  const [vaultPromptItem, setVaultPromptItem] = useState<AppMediaItem | null>(null);

  const [recoveryQuestion, setRecoveryQuestion] = useState('What was the name of your first pet?');
  const [recoveryAnswer, setRecoveryAnswer] = useState('');
  const [encryptedPinPayload, setEncryptedPinPayload] = useState<EncryptedPayload | null>(null);

  const [newPinInput, setNewPinInput] = useState('');
  const [newRecoveryQ, setNewRecoveryQ] = useState('');
  const [newRecoveryA, setNewRecoveryA] = useState('');
  const [isProcessingVault, setIsProcessingVault] = useState(false);

  const [preview, setPreview] = useState<{ list: AppMediaItem[]; index: number } | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);

  const [predictions, setPredictions] = useState<Record<string, 'TRASH' | 'KEEP'>>({});
  const [mediaMetadata, setMediaMetadata] = useState<Record<string, ProcessedMediaMeta>>({});
  const [aiTags, setAiTags] = useState<Record<string, string[]>>({});
  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiTaggingEnabled, setAiTaggingEnabled] = useState<boolean>(() => localStorage.getItem('gallry_ai_tagging') !== 'false');
  const aiTagsLoadedRef = useRef(false);
  const taggedCountRef = useRef(0);

  const pressTimer = useRef<number | null>(null);
  const mlWorkerRef = useRef<Worker | null>(null);
  const mediaWorkerRef = useRef<Worker | null>(null);
  const processedIdsRef = useRef<Set<string>>(new Set());
  const lastVaultActivityRef = useRef<number>(Date.now());
  const backupImportRef = useRef<HTMLInputElement | null>(null);
  const settingsImportRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts(prev => [...prev, { id, text, type }]);
    const timer = window.setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
      toastTimersRef.current = toastTimersRef.current.filter(t => t !== timer);
    }, 3200);
    toastTimersRef.current.push(timer);
  }, []);

  // --- Persistence effects (guarded so initial empty state never overwrites saved data) ---

  useEffect(() => {
    localStorage.setItem('gallry_swiped_v1', JSON.stringify(swipedByAlbum));
  }, [swipedByAlbum]);

  useEffect(() => {
    if (!favoritesLoadedRef.current) return;
    localforage.setItem('gallry_favorites', favoriteItems).catch(() => {});
  }, [favoriteItems]);

  useEffect(() => {
    if (!trashLoadedRef.current) return;
    localforage.setItem('gallry_trash', trashBin).catch(() => {});
  }, [trashBin]);

  useEffect(() => {
    if (!aiTagsLoadedRef.current) return;
    localforage.setItem('gallry_ai_tags', aiTags).catch(() => {});
  }, [aiTags]);

  useEffect(() => {
    if (!statsLoadedRef.current) return;
    localforage.setItem('gallry_app_stats', stats).catch(() => {});
  }, [stats]);

  useEffect(() => {
    if (!vaultLoadedRef.current) return;
    localforage.setItem('gallry_secure_vault', vaultEntries).catch(() => {});
  }, [vaultEntries]);

  // --- Theme ---

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = themeMode === 'system' ? mq.matches : themeMode === 'dark';
      setIsDarkMode(dark);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--accent-primary', accentColor);
    localStorage.setItem('gallry_theme', themeMode);
    localStorage.setItem('gallry_accent', accentColor);
    localStorage.setItem('gallry_mute_default', muteVideosDefault ? 'true' : 'false');
    localStorage.setItem('gallry_haptics', hapticsEnabled ? 'true' : 'false');
    localStorage.setItem('gallry_swipe_sensitivity', swipeSensitivity);
    localStorage.setItem('gallry_ai_tagging', aiTaggingEnabled ? 'true' : 'false');
  }, [themeMode, accentColor, muteVideosDefault, hapticsEnabled, swipeSensitivity, aiTaggingEnabled]);

  // --- Vault lock helpers (only use stable setters so timers keep valid closures) ---

  function closeVaultedMedia() {
    setActiveDecryptedItem(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    setZoomScale(1);
  }

  function lockVault() {
    setActiveRawPin(null);
    setVaultState('UNLOCK');
    setPinDigits('');
    closeVaultedMedia();
  }

  function openVault() {
    setShowVaultUI(true);
    setVaultState(savedPinHash ? 'UNLOCK' : 'SETUP_PIN');
    setPinDigits('');
    setRecoveryAnswer('');
    lastVaultActivityRef.current = Date.now();
    tapHaptic();
  }

  function closeVaultUI() {
    lockVault();
    setIsVaultSelectMode(false);
    setVaultSelectedIds(new Set());
    setShowVaultUI(false);
  }

  // --- Worker and data bootstrap ---

  useEffect(() => {
    processedIdsRef.current = new Set();
    mediaWorkerRef.current = new Worker(new URL('./workers/mediaProcessor.worker.ts', import.meta.url), { type: 'module' });
    mediaWorkerRef.current.postMessage({ type: 'RESET_HASHES' });
    mlWorkerRef.current = new Worker(new URL('./workers/predictive.worker.ts', import.meta.url), { type: 'module' });

    localforage.getItem('gallry_ml_dataset').then(data => mlWorkerRef.current?.postMessage({ type: 'INIT', payload: data }));

    mlWorkerRef.current.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'PREDICTION_RESULT') setPredictions(prev => ({ ...prev, [e.data.id]: e.data.prediction }));
      else if (e.data.type === 'SYNC_DATASET') localforage.setItem('gallry_ml_dataset', e.data.payload);
    };

    mediaWorkerRef.current.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'BATCH_COMPLETED') {
        const results = e.data.payload as ProcessedMediaMeta[];
        if (results.length === 0) return;
        setMediaMetadata(prev => {
          const next = { ...prev };
          results.forEach(res => { next[res.id] = res; });
          return next;
        });
      }
    };

    localforage.getItem<VaultEntry[]>('gallry_secure_vault').then(stored => {
      if (stored) setVaultEntries(stored);
      vaultLoadedRef.current = true;
    });
    localforage.getItem<EncryptedPayload>('gallry_recovery_payload').then(payload => { if (payload) setEncryptedPinPayload(payload); });
    localforage.getItem<AppMediaItem[]>('gallry_favorites').then(favs => {
      if (favs) setFavoriteItems(favs);
      favoritesLoadedRef.current = true;
    });
    localforage.getItem<AppMediaItem[]>('gallry_trash').then(items => {
      if (items) {
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const kept = items.filter(item => !item.trashedAt || item.trashedAt >= cutoff);
        setTrashBin(kept);
      }
      trashLoadedRef.current = true;
    });
    localforage.getItem<AppStats>('gallry_app_stats').then(st => {
      if (st) setStats(st);
      statsLoadedRef.current = true;
    });
    localforage.getItem<Record<string, string[]>>('gallry_ai_tags').then(tags => {
      if (tags) setAiTags(tags);
      aiTagsLoadedRef.current = true;
    });

    const pinHash = localStorage.getItem('gallry_vault_pin_hash');
    const question = localStorage.getItem('gallry_recovery_q');
    if (question) setRecoveryQuestion(question);
    if (pinHash) {
      setSavedPinHash(pinHash);
      setVaultState('UNLOCK');
    } else {
      setVaultState('SETUP_PIN');
    }

    return () => {
      mlWorkerRef.current?.terminate();
      mediaWorkerRef.current?.terminate();
      toastTimersRef.current.forEach(t => window.clearTimeout(t));
      toastTimersRef.current = [];
    };
  }, []);

  // Index library for Ragie (no worker call here, so metadata updates cannot loop).
  useEffect(() => {
    if (!isLoaded) return;
    const allFiles = Object.values(albums).flat();
    ragEngineInstance.indexLibrary(allFiles, mediaMetadata, aiTags);
  }, [isLoaded, albums, mediaMetadata, aiTags]);

  // Check if the native on-device TensorFlow Lite model is ready.
  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    GallryAI.isAvailable()
      .then(result => { if (!cancelled) setAiAvailable(!!result.available); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isNative]);

  // Tag images with the on-device model in small batches to keep the UI responsive.
  useEffect(() => {
    if (!isNative || !aiAvailable || !aiTaggingEnabled || !isLoaded) return;
    if (taggedCountRef.current >= 400) return;
    const pending = Object.values(albums).flat().filter(item => item.type === 'image' && item.path && !(item.id in aiTags));
    if (pending.length === 0) return;
    let cancelled = false;
    const batch = pending.slice(0, 8);
    (async () => {
      const updates: Record<string, string[]> = {};
      let gotResponse = false;
      for (const item of batch) {
        if (cancelled) break;
        try {
          const res = await GallryAI.classifyImage({ path: item.path as string });
          if (!res.available) break;
          updates[item.id] = res.labels.filter(l => l.confidence >= 0.15).slice(0, 3).map(l => l.label);
          gotResponse = true;
          taggedCountRef.current += 1;
        } catch {
          break;
        }
        await new Promise(resolve => window.setTimeout(resolve, 250));
      }
      if (!cancelled && gotResponse) setAiTags(prev => ({ ...prev, ...updates }));
    })();
    return () => { cancelled = true; };
  }, [isNative, aiAvailable, aiTaggingEnabled, isLoaded, albums, aiTags]);

  // Block screenshots and recent-app previews while the vault is open.
  useEffect(() => {
    if (!isNative) return;
    GallryMedia.setSecureScreen({ secure: showVaultUI || !!activeDecryptedItem }).catch(() => {});
  }, [isNative, showVaultUI, activeDecryptedItem]);

  // Send new images to the metadata worker once.
  useEffect(() => {
    if (!isLoaded) return;
    const allFiles = Object.values(albums).flat();
    const pending = allFiles.filter(item => item.type === 'image' && !processedIdsRef.current.has(item.id));
    if (pending.length === 0) return;
    pending.forEach(item => processedIdsRef.current.add(item.id));
    for (let i = 0; i < pending.length; i += 50) {
      mediaWorkerRef.current?.postMessage({ type: 'PROCESS_BATCH', payload: { items: pending.slice(i, i + 50) } });
    }
  }, [isLoaded, albums]);

  // Pick the last album on first load.
  useEffect(() => {
    if (isLoaded && Object.keys(albums).length > 0 && !activeAlbumId) {
      const savedAlbum = localStorage.getItem('gallry_last_album');
      setActiveAlbumId(savedAlbum && albums[savedAlbum] ? savedAlbum : Object.keys(albums)[0]);
    }
  }, [isLoaded, albums, activeAlbumId]);

  // Predict keep/trash for the current card.
  useEffect(() => {
    const current = currentSwipeDeck[currentIndex];
    if (current && !predictions[current.id] && mlWorkerRef.current) {
      const prev = currentSwipeDeck[currentIndex - 1];
      const vector = { id: current.id, size: current.size, timeDeltaToPrevious: prev ? Math.abs(current.lastModified - prev.lastModified) : 0, hourOfDay: new Date(current.lastModified).getHours(), isVideo: current.type === 'video' ? 1 : 0 };
      mlWorkerRef.current.postMessage({ type: 'PREDICT', payload: { vector } });
    }
  }, [currentSwipeDeck, currentIndex, predictions]);

  useEffect(() => {
    if (activeTab === 'swipe' && currentSwipeDeck.length > 0) initOnboarding();
  }, [activeTab, currentSwipeDeck.length]);

  // --- Vault security effects ---

  useEffect(() => {
    if (lockUntil <= Date.now()) return;
    const timer = window.setInterval(() => setLockTick(v => v + 1), 500);
    return () => window.clearInterval(timer);
  }, [lockUntil]);

  useEffect(() => {
    if (!showVaultUI && !activeDecryptedItem) return;
    const mark = () => { lastVaultActivityRef.current = Date.now(); };
    window.addEventListener('pointerdown', mark);
    window.addEventListener('keydown', mark);
    return () => {
      window.removeEventListener('pointerdown', mark);
      window.removeEventListener('keydown', mark);
    };
  }, [showVaultUI, activeDecryptedItem]);

  useEffect(() => {
    if (!activeRawPin) return;
    const interval = window.setInterval(() => {
      if (Date.now() - lastVaultActivityRef.current > AUTO_LOCK_MS) {
        lockVault();
        showToast('Vault locked after inactivity.', 'info');
      }
    }, 15000);
    return () => window.clearInterval(interval);
  }, [activeRawPin, showToast]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && activeRawPin) lockVault();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [activeRawPin]);

  useEffect(() => {
    if (!isNative) return;
    const subscription = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive && activeRawPin) lockVault();
    });
    return () => { subscription.then(s => s.remove()); };
  }, [isNative, activeRawPin]);

  // Android back button.
  useEffect(() => {
    if (!isNative) return;
    const listener = CapacitorApp.addListener('backButton', () => {
      if (smartView) setSmartView(null);
      else if (preview) setPreview(null);
      else if (isSelectMode) { setIsSelectMode(false); setSelectedIds(new Set()); }
      else if (activeDecryptedItem) closeVaultedMedia();
      else if (vaultPromptItem) { setVaultPromptItem(null); setPinDigits(''); }
      else if (showVaultUI) closeVaultUI();
      else if (showSettings) setShowSettings(false);
      else if (activeTab !== 'albums') setActiveTab('albums');
      else CapacitorApp.exitApp();
    });
    return () => { listener.then(l => l.remove()); };
  }, [isNative, smartView, preview, isSelectMode, activeDecryptedItem, vaultPromptItem, showVaultUI, showSettings, activeTab]);

  // --- Derived values ---

  const galleryMetrics = useMemo(() => {
    const allFiles = Object.values(albums).flat();
    let totalBytes = 0;
    let photosBytes = 0;
    let videosBytes = 0;
    let photosCount = 0;
    let videosCount = 0;

    for (const item of allFiles) {
      totalBytes += item.size;
      if (item.type === 'video') { videosCount++; videosBytes += item.size; }
      else { photosCount++; photosBytes += item.size; }
    }

    const totalSwipes = stats.swipesCount || 1;
    return {
      totalFiles: allFiles.length,
      photosCount,
      videosCount,
      photosMB: (photosBytes / (1024 * 1024)).toFixed(1),
      videosMB: (videosBytes / (1024 * 1024)).toFixed(1),
      totalSizeMB: (totalBytes / (1024 * 1024)).toFixed(1),
      keepRate: Math.round((stats.keptCount / totalSwipes) * 100),
      trashRate: Math.round((stats.trashedCount / totalSwipes) * 100),
      starRate: Math.round((stats.starredCount / totalSwipes) * 100),
    };
  }, [albums, stats]);

  const smartViews = useMemo(() => {
    const all = Object.values(albums).flat();
    return [
      { key: 'duplicates', title: 'Duplicates', items: all.filter(i => mediaMetadata[i.id]?.isDuplicate) },
      { key: 'bursts', title: 'Burst Photos', items: all.filter(i => mediaMetadata[i.id]?.isBurst && !mediaMetadata[i.id]?.isDuplicate) },
      { key: 'large', title: 'Large Files (15MB+)', items: all.filter(i => i.size > 15 * 1024 * 1024) },
      { key: 'screenshots', title: 'Screenshots', items: all.filter(i => /screenshot|screen_?shot/i.test(i.name) || /screenshot/i.test(i.album)) },
    ];
  }, [albums, mediaMetadata]);

  // Smart Views for the most common on-device AI tags.
  const aiTagViews = useMemo(() => {
    const counts: Record<string, number> = {};
    Object.values(aiTags).forEach(tags => tags.forEach(tag => { counts[tag] = (counts[tag] ?? 0) + 1; }));
    const all = Object.values(albums).flat();
    return Object.entries(counts)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([tag, count]) => ({ key: `ai-${tag}`, title: tag, count, items: all.filter(i => (aiTags[i.id] ?? []).includes(tag)) }));
  }, [aiTags, albums]);

  const visibleFavorites = useMemo(() => {
    const needle = favSearch.trim().toLowerCase();
    const filtered = favoriteItems.filter(i =>
      !needle || i.name.toLowerCase().includes(needle) || i.album.toLowerCase().includes(needle)
    );
    if (favSort === 'oldest') return [...filtered].sort((a, b) => a.lastModified - b.lastModified);
    if (favSort === 'largest') return [...filtered].sort((a, b) => b.size - a.size);
    return [...filtered].sort((a, b) => b.lastModified - a.lastModified);
  }, [favoriteItems, favSearch, favSort]);

  const trashBytes = useMemo(() => trashBin.reduce((sum, i) => sum + i.size, 0), [trashBin]);
  const vaultBytes = useMemo(() => vaultEntries.reduce((sum, e) => sum + e.payload.ciphertext.byteLength, 0), [vaultEntries]);
  const vaultLockedOut = lockUntil > Date.now();
  const vaultLockSecondsLeft = vaultLockedOut ? Math.ceil((lockUntil - Date.now()) / 1000) : 0;
  void lockTick;

  const currentItem = currentSwipeDeck[currentIndex];
  const nextItem = currentSwipeDeck[currentIndex + 1];

  const handleCardSwipe = (item: AppMediaItem, direction: UndoAction['direction']) => {
    return commitSwipe(item, direction, activeAlbumId ?? item.album);
  };
  const handleSwipeCurrent = (direction: UndoAction['direction']) => {
    if (currentItem) void commitSwipe(currentItem, direction, activeAlbumId ?? currentItem.album);
    tapHaptic();
  };
  const isDeckComplete = !!activeAlbumId && !!albums[activeAlbumId] && (currentSwipeDeck.length === 0 || currentIndex >= currentSwipeDeck.length);
  const remainingInDeck = Math.max(0, currentSwipeDeck.length - currentIndex);

  // --- State helpers ---

  const recordStat = (op: 'add' | 'revert', type: 'trash' | 'keep' | 'star', bytes = 0) => {
    const delta = op === 'add' ? 1 : -1;
    setStats(prev => ({
      swipesCount: Math.max(0, prev.swipesCount + delta),
      trashedCount: type === 'trash' ? Math.max(0, prev.trashedCount + delta) : prev.trashedCount,
      keptCount: type === 'keep' ? Math.max(0, prev.keptCount + delta) : prev.keptCount,
      starredCount: type === 'star' ? Math.max(0, prev.starredCount + delta) : prev.starredCount,
      freedBytes: Math.max(0, prev.freedBytes + (op === 'add' ? bytes : -bytes)),
    }));
  };

  const markSwiped = (albumId: string, id: string, swiped: boolean) => {
    setSwipedByAlbum(prev => {
      const set = new Set(prev[albumId] ?? []);
      if (swiped) set.add(id); else set.delete(id);
      return { ...prev, [albumId]: [...set] };
    });
  };

  const unswipeByAlbum = (pairs: Array<{ album: string; id: string }>) => {
    setSwipedByAlbum(prev => {
      const next = { ...prev };
      for (const pair of pairs) {
        const set = new Set(next[pair.album] ?? []);
        set.delete(pair.id);
        next[pair.album] = [...set];
      }
      return next;
    });
    setSkippedIds(prev => {
      const next = new Set(prev);
      pairs.forEach(p => next.delete(p.id));
      return next;
    });
  };

  const addFavorites = (items: AppMediaItem[]) => {
    setFavoriteItems(prev => [...prev.filter(p => !items.some(i => i.id === p.id)), ...items]);
  };

  const selectAlbum = (albumName: string) => {
    setActiveAlbumId(albumName);
    localStorage.setItem('gallry_last_album', albumName);
    setCurrentIndex(0);
    setUndoStack([]);
    setRedoStack([]);
    setSkippedIds(new Set());
    setActiveTab('swipe');
    tapHaptic();
  };

  const resetAlbumProgress = () => {
    if (!activeAlbumId) return;
    setSwipedByAlbum(prev => ({ ...prev, [activeAlbumId]: [] }));
    setSkippedIds(new Set());
    setCurrentIndex(0);
    setUndoStack([]);
    setRedoStack([]);
    showToast('Album progress reset.', 'info');
  };

  // --- Share ---

  const handleShareMedia = async (item: AppMediaItem) => {
    try {
      if (isNative && (item.path || item.nativeUri)) {
        await GallryMedia.shareMedia({
          path: item.path,
          nativeUri: item.nativeUri,
          mimeType: item.type === 'video' ? 'video/*' : 'image/*',
          title: 'Share Media'
        });
      } else if (navigator.share && item.file) {
        await navigator.share({ files: [item.file], title: 'Share Media' });
      } else {
        showToast('Sharing is not supported in this browser.', 'error');
      }
            } catch (e: unknown) {
      const name = e instanceof DOMException || e instanceof Error ? e.name : '';
      if (name !== 'AbortError') showToast('Share failed or was cancelled.', 'error');
    }
  };

  // --- Vault helpers ---

  const registerSuccessPin = () => {
    setVaultFails(0);
    setLockUntil(0);
    localStorage.removeItem('gallry_vault_lock_until');
    localStorage.removeItem('gallry_vault_fails');
  };

  const registerFailedPin = (kind: 'PIN' | 'answer' = 'PIN') => {
    const next = vaultFails + 1;
    setVaultFails(next);
    // Saved so an app restart cannot reset the attempt counter.
    localStorage.setItem('gallry_vault_fails', String(next));
    setPinDigits('');
    if (next >= 5) {
      const until = Date.now() + 30000;
      setLockUntil(until);
      localStorage.setItem('gallry_vault_lock_until', String(until));
      showToast('Too many wrong attempts. Locked for 30 seconds.', 'error');
    } else {
      showToast(`Invalid ${kind === 'PIN' ? 'PIN' : 'security answer'}. ${5 - next} attempt(s) left.`, 'error');
    }
  };

  const handlePinKeypadPress = (digit: string) => {
    tapHaptic();
    lastVaultActivityRef.current = Date.now();
    if (lockUntil > Date.now()) {
      showToast(`Too many attempts. Wait ${vaultLockSecondsLeft}s.`, 'error');
      return;
    }
    if (pinDigits.length < 4) {
      const updated = pinDigits + digit;
      setPinDigits(updated);
      if (updated.length === 4) {
        if (vaultState === 'UNLOCK') verifyUnlockPin(updated);
        else if (vaultPromptItem) verifyPromptPin(updated);
        else if (vaultState === 'SETUP_PIN') setVaultState('SETUP_RECOVERY');
      }
    }
  };

  const handlePinBackspace = () => {
    tapHaptic();
    setPinDigits(prev => prev.slice(0, -1));
  };

  const verifyUnlockPin = async (attempt: string) => {
    const ok = await verifyPin(attempt, savedPinHash);
    if (ok) {
      setActiveRawPin(attempt);
      registerSuccessPin();
      setVaultState('UNLOCKED');
      setPinDigits('');
      lastVaultActivityRef.current = Date.now();
      showToast('Vault Unlocked.', 'success');
      // Upgrade old hashes to PBKDF2 on first successful unlock.
      if (savedPinHash && !savedPinHash.startsWith('pbkdf2$')) {
        const upgraded = await hashPin(attempt);
        localStorage.setItem('gallry_vault_pin_hash', upgraded);
        setSavedPinHash(upgraded);
      }
    } else {
      registerFailedPin();
    }
  };

  const verifyPromptPin = async (attempt: string) => {
    const ok = await verifyPin(attempt, savedPinHash);
    if (!ok) {
      registerFailedPin();
      return;
    }
    setActiveRawPin(attempt);
    registerSuccessPin();
    setPinDigits('');
    lastVaultActivityRef.current = Date.now();
    if (vaultPromptItem) {
      const item = vaultPromptItem;
      const albumId = activeAlbumId ?? item.album;
      const saved = await finalizeVaultEncryption(item, attempt);
      setVaultPromptItem(null);
      if (saved) {
        markSwiped(albumId, item.id, true);
        setSkippedIds(prev => { if (!prev.has(item.id)) return prev; const next = new Set(prev); next.delete(item.id); return next; });
        setUndoStack(prev => [...prev, { direction: 'down', item, albumId }]);
        setRedoStack([]);
        showToast('File secured in vault.', 'success');
      }
    }
  };

  const finalizeVaultSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinDigits.length !== 4) return showToast('PIN is missing.', 'error');
    if (recoveryAnswer.trim().length < 3) return showToast('Answer must be 3+ characters.', 'error');

    try {
      const payload = await encryptRecoveryData(pinDigits, recoveryAnswer);
      const hashedPin = await hashPin(pinDigits);

      await localforage.setItem('gallry_recovery_payload', payload);
      localStorage.setItem('gallry_recovery_q', recoveryQuestion);
      localStorage.setItem('gallry_vault_pin_hash', hashedPin);

      setSavedPinHash(hashedPin);
      setActiveRawPin(pinDigits);
      setEncryptedPinPayload(payload);
      setVaultState('UNLOCKED');
      registerSuccessPin();
      lastVaultActivityRef.current = Date.now();

      setPinDigits('');
      setRecoveryAnswer('');
      showToast('Vault Security Initialized.', 'success');
    } catch {
      showToast('Failed to initialize security wrapper.', 'error');
    }
  };

  const handleRecoverPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockUntil > Date.now()) {
      showToast(`Too many attempts. Wait ${vaultLockSecondsLeft}s.`, 'error');
      return;
    }
    if (!encryptedPinPayload) return showToast('No recovery data found.', 'error');
    try {
      const recoveredPin = await decryptRecoveryData(encryptedPinPayload, recoveryAnswer);
      const ok = await verifyPin(recoveredPin, savedPinHash);
      if (!ok) throw new Error('PIN mismatch');
      // Unlock the session without ever showing the PIN.
      setActiveRawPin(recoveredPin);
      registerSuccessPin();
      setVaultState('UNLOCKED');
      setRecoveryAnswer('');
      lastVaultActivityRef.current = Date.now();
      showToast('Identity verified. Vault unlocked.', 'success');
    } catch {
      registerFailedPin('answer');
      setRecoveryAnswer('');
    }
  };

  const preparePasswordChange = () => {
    setNewPinInput('');
    setNewRecoveryQ(recoveryQuestion);
    setNewRecoveryA('');
    setVaultState('CHANGE_AUTH');
  };

  const persistVaultEntries = async (entries: VaultEntry[]): Promise<boolean> => {
    try {
      await localforage.setItem('gallry_secure_vault', entries);
      return true;
    } catch {
      showToast('Not enough storage space for the vault. Free space and try again.', 'error');
      return false;
    }
  };

  const handleChangeVaultPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRawPin) return showToast('Session expired.', 'error');
    if (newPinInput.length !== 4) return showToast('New PIN must be 4 digits.', 'error');
    if (newRecoveryA.trim().length < 3) return showToast('Answer must be 3+ characters.', 'error');

    setIsProcessingVault(true);
    try {
      const updatedEntries: VaultEntry[] = [];
      for (const entry of vaultEntries) {
        const url = await decryptMedia(entry.payload, activeRawPin);
        const res = await fetch(url);
        const blob = await res.blob();
        URL.revokeObjectURL(url);
        const newPayload = await encryptMedia(blob, newPinInput);
        updatedEntries.push({ ...entry, payload: newPayload });
      }

      const payload = await encryptRecoveryData(newPinInput, newRecoveryA);
      const hashedPin = await hashPin(newPinInput);

      if (!(await persistVaultEntries(updatedEntries))) return;

      await localforage.setItem('gallry_recovery_payload', payload);
      localStorage.setItem('gallry_recovery_q', newRecoveryQ);
      localStorage.setItem('gallry_vault_pin_hash', hashedPin);

      setSavedPinHash(hashedPin);
      setActiveRawPin(newPinInput);
      setEncryptedPinPayload(payload);
      setVaultEntries(updatedEntries);
      setVaultState('UNLOCKED');
      lastVaultActivityRef.current = Date.now();

      setNewPinInput('');
      setNewRecoveryA('');
      setRecoveryQuestion(newRecoveryQ);
      showToast('Vault Credentials Updated.', 'success');
    } catch {
      showToast('Failed to re-encrypt vault files.', 'error');
    }
    setIsProcessingVault(false);
  };

  const viewVaultedMedia = async (entry: VaultEntry) => {
    lastVaultActivityRef.current = Date.now();
    if (!activeRawPin) return showToast('Session expired. Unlock vault again.', 'error');
    try {
      // Decrypt first. Only then free the old URL, so a failed decrypt keeps the current preview.
      const url = await decryptMedia(entry.payload, activeRawPin);
      const previousUrl = activeDecryptedItem?.url;
      setActiveDecryptedItem({ id: entry.id, url, entry });
      setZoomScale(1);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
    } catch {
      showToast('Failed to decrypt file.', 'error');
    }
  };

  const removeVaultEntries = async (entries: VaultEntry[]) => {
    if (entries.length === 0) return;
    const ids = new Set(entries.map(e => e.id));
    const updated = vaultEntries.filter(i => !ids.has(i.id));
    try {
      await localforage.setItem('gallry_secure_vault', updated);
      setVaultEntries(updated);
      // Return the items to the gallery deck so they are not lost.
      unswipeByAlbum(entries.map(e => ({ album: e.album, id: e.id })));
      showToast(`Returned ${entries.length} item(s) to the gallery deck.`, 'success');
    } catch {
      showToast('Failed to restore vault items.', 'error');
    }
  };

  const handleBatchUnvault = async () => {
    if (vaultSelectedIds.size === 0) return;
    if (!window.confirm(`Return ${vaultSelectedIds.size} file(s) to the gallery deck?`)) return;
    const entries = vaultEntries.filter(i => vaultSelectedIds.has(i.id));
    await removeVaultEntries(entries);
    setIsVaultSelectMode(false);
    setVaultSelectedIds(new Set());
  };

  const toggleVaultSelection = (id: string) => {
    setVaultSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleVaultSelectAll = () => {
    if (vaultSelectedIds.size === vaultEntries.length) setVaultSelectedIds(new Set());
    else setVaultSelectedIds(new Set(vaultEntries.map(i => i.id)));
  };

  const navigateVaultMedia = async (direction: 1 | -1) => {
    if (!activeDecryptedItem || !activeRawPin) return;
    lastVaultActivityRef.current = Date.now();
    const idx = vaultEntries.findIndex(e => e.id === activeDecryptedItem.id);
    if (idx === -1) return;
    const nextIndex = idx + direction;

    if (nextIndex >= 0 && nextIndex < vaultEntries.length) {
      tapHaptic();
      try {
        const previousUrl = activeDecryptedItem.url;
        const nextEntry = vaultEntries[nextIndex];
        const url = await decryptMedia(nextEntry.payload, activeRawPin);
        setActiveDecryptedItem({ id: nextEntry.id, url, entry: nextEntry });
        setZoomScale(1);
        URL.revokeObjectURL(previousUrl);
      } catch {
        showToast('Failed to decrypt next file.', 'error');
      }
    }
  };

  const unhideSingleFromVault = async (entry: VaultEntry) => {
    await removeVaultEntries([entry]);
    closeVaultedMedia();
  };

  const handleShareVaultedMedia = async () => {
    if (!activeDecryptedItem) return;
    try {
      if (navigator.share) {
        const res = await fetch(activeDecryptedItem.url);
        const blob = await res.blob();
        const file = new File([blob], activeDecryptedItem.entry.name, { type: activeDecryptedItem.entry.payload.mimeType });
        if (navigator.canShare && !navigator.canShare({ files: [file] })) {
          showToast('Sharing is not supported on this device.', 'error');
          return;
        }
        await navigator.share({ files: [file], title: activeDecryptedItem.entry.name });
      } else {
        showToast('Sharing is not supported on this device.', 'error');
      }
    } catch (e: unknown) {
      const name = e instanceof DOMException || e instanceof Error ? e.name : '';
      if (name !== 'AbortError') showToast('Share failed.', 'error');
    }
  };

  const finalizeVaultEncryption = async (item: AppMediaItem, validPin: string): Promise<boolean> => {
    try {
      let targetBlob: Blob | null = item.file ?? null;
      if (!targetBlob && item.fallbackUrl) {
        const response = await fetch(item.fallbackUrl);
        targetBlob = await response.blob();
      }
      if (!targetBlob) {
        showToast('File could not be read for encryption.', 'error');
        return false;
      }
      const payload = await encryptMedia(targetBlob, validPin);
      const updated = [...vaultEntries.filter(entry => entry.id !== item.id), { id: item.id, name: item.name || `${item.id}.${item.type === 'video' ? 'mp4' : 'jpg'}`, payload, timestamp: Date.now(), album: item.album }];
      if (!(await persistVaultEntries(updated))) return false;
      setVaultEntries(updated);
      return true;
    } catch {
      showToast('Could not encrypt this file. Storage may be full.', 'error');
      return false;
    }
  };

  const exportVaultBackup = () => {
    const backup = {
      type: 'gallry-vault-backup',
      version: 1,
      exportedAt: Date.now(),
      entries: vaultEntries.map(entry => ({ ...entry, payload: packPayload(entry.payload) })),
      recovery: encryptedPinPayload ? packPayload(encryptedPinPayload) : null,
      pinHash: savedPinHash,
      recoveryQuestion,
    };
    downloadJson(`gallry-vault-backup-${new Date().toISOString().slice(0, 10)}.json`, backup);
    showToast('Encrypted vault backup exported.', 'success');
  };

  const handleVaultImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      type BackupEntry = { id: string; name?: string; album?: string; timestamp?: number; payload: Parameters<typeof unpackPayload>[0] };
      const parsed = JSON.parse(await file.text()) as {
        type?: string; entries?: BackupEntry[]; recovery?: Parameters<typeof unpackPayload>[0] | null;
        pinHash?: string; recoveryQuestion?: string;
      };
      if (!parsed || parsed.type !== 'gallry-vault-backup' || !Array.isArray(parsed.entries)) {
        throw new Error('Bad backup');
      }
      const entries: VaultEntry[] = parsed.entries.map(entry => ({
        id: String(entry.id),
        name: String(entry.name || 'file'),
        album: String(entry.album || 'Vault'),
        timestamp: Number(entry.timestamp) || Date.now(),
        payload: unpackPayload(entry.payload),
      }));
      if (!(await persistVaultEntries(entries))) return;

      if (parsed.recovery) {
        const recovery = unpackPayload(parsed.recovery);
        await localforage.setItem('gallry_recovery_payload', recovery);
        setEncryptedPinPayload(recovery);
      }
      if (parsed.pinHash) {
        localStorage.setItem('gallry_vault_pin_hash', parsed.pinHash);
        setSavedPinHash(parsed.pinHash);
      }
      if (parsed.recoveryQuestion) {
        localStorage.setItem('gallry_recovery_q', parsed.recoveryQuestion);
        setRecoveryQuestion(parsed.recoveryQuestion);
      }
      setVaultEntries(entries);
      lockVault();
      showToast(`Backup restored with ${entries.length} file(s). Unlock with the old PIN.`, 'success');
    } catch {
      showToast('Invalid or corrupt backup file.', 'error');
    }
    e.target.value = '';
  };

  // --- Swipe actions ---

  const commitSwipe = async (item: AppMediaItem, direction: UndoAction['direction'], albumId: string): Promise<boolean> => {
    if (direction === 'down') {
      if (!savedPinHash) {
        openVault();
        setVaultState('SETUP_PIN');
        return false;
      }
      if (!activeRawPin) {
        setVaultPromptItem(item);
        setPinDigits('');
        return false;
      }
      const saved = await finalizeVaultEncryption(item, activeRawPin);
      if (!saved) return false;
      lastVaultActivityRef.current = Date.now();
    }

    const prev = currentSwipeDeck[currentIndex - 1];
    const vector = {
      id: item.id,
      size: item.size,
      timeDeltaToPrevious: prev ? Math.abs(item.lastModified - prev.lastModified) : 0,
      hourOfDay: new Date(item.lastModified).getHours(),
      isVideo: item.type === 'video' ? 1 : 0,
    };

    if (direction === 'left') {
      setTrashBin(prevTrash => [...prevTrash, { ...item, trashedAt: Date.now() }]);
      recordStat('add', 'trash', item.size);
      mlWorkerRef.current?.postMessage({ type: 'TRAIN', payload: { vector, label: 'TRASH' } });
    } else if (direction === 'right') {
      recordStat('add', 'keep');
      mlWorkerRef.current?.postMessage({ type: 'TRAIN', payload: { vector, label: 'KEEP' } });
    } else if (direction === 'up') {
      addFavorites([item]);
      recordStat('add', 'star');
      mlWorkerRef.current?.postMessage({ type: 'TRAIN', payload: { vector, label: 'KEEP' } });
    }

    markSwiped(albumId, item.id, true);
    setSkippedIds(prevSkipped => {
      if (!prevSkipped.has(item.id)) return prevSkipped;
      const next = new Set(prevSkipped);
      next.delete(item.id);
      return next;
    });
    setUndoStack(prevStack => [...prevStack, { direction, item, albumId }]);
    setRedoStack([]);
    return true;
  };

  const redoBusyRef = useRef(false);
  const handleRedo = async () => {
    if (redoBusyRef.current) return;
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    redoBusyRef.current = true;
    const ok = await commitSwipe(last.item, last.direction, last.albumId);
    if (ok) {
      setRedoStack(prev => prev.slice(0, -1));
      setUndoStack(prev => [...prev, last]);
    }
    redoBusyRef.current = false;
  };

  const handleUndo = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack(prev => prev.slice(0, -1));
    setRedoStack(prev => [...prev, last]);

    // Find the item's position after it returns to the deck.
    const albumItems = albums[last.albumId] ?? [];
    const nextSwipedSet = new Set(swipedByAlbum[last.albumId] ?? []);
    nextSwipedSet.delete(last.item.id);
    const restoredIndex = albumItems.filter(i => !nextSwipedSet.has(i.id)).findIndex(i => i.id === last.item.id);
    setSwipedByAlbum(prev => {
      const set = new Set(prev[last.albumId] ?? []);
      set.delete(last.item.id);
      return { ...prev, [last.albumId]: [...set] };
    });
    setCurrentIndex(restoredIndex >= 0 ? restoredIndex : 0);

    if (last.direction === 'left') {
      setTrashBin(prev => prev.filter(i => i.id !== last.item.id));
      recordStat('revert', 'trash', last.item.size);
    } else if (last.direction === 'up') {
      setFavoriteItems(prev => prev.filter(i => i.id !== last.item.id));
      recordStat('revert', 'star');
    } else if (last.direction === 'down') {
      const updated = vaultEntries.filter(i => i.id !== last.item.id);
      setVaultEntries(updated);
      localforage.setItem('gallry_secure_vault', updated).catch(() => {});
    } else if (last.direction === 'right') {
      recordStat('revert', 'keep');
    }
  };

  const handleSkip = () => {
    if (!currentItem) return;
    setSkippedIds(prev => new Set(prev).add(currentItem.id));
    tapHaptic();
  };

  // Stable refs for keyboard shortcuts.
  const keyboardRef = useRef<{ enabled: boolean; swipe: (d: UndoAction['direction']) => void; undo: () => void; skip: () => void }>({
    enabled: false, swipe: () => {}, undo: () => {}, skip: () => {}
  });
  keyboardRef.current = {
    enabled: activeTab === 'swipe' && !!currentItem && !preview && !showSettings && !showVaultUI && !vaultPromptItem && !smartView,
    swipe: (d) => { if (currentItem) void commitSwipe(currentItem, d, activeAlbumId ?? currentItem.album); },
    undo: handleUndo,
    skip: handleSkip,
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const state = keyboardRef.current;
      if (!state.enabled) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); state.swipe('left'); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); state.swipe('right'); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); state.swipe('up'); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); state.swipe('down'); }
      else if (e.key === 'Backspace') { e.preventDefault(); state.undo(); }
      else if (e.key === ' ') { e.preventDefault(); state.skip(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // --- Trash & favorites actions ---

  const commitTrash = async () => {
    const itemsToDelete = isSelectMode ? trashBin.filter(item => selectedIds.has(item.id)) : trashBin;
    if (itemsToDelete.length === 0) return;
    if (!isSelectMode) {
      const message = isNative
        ? `Delete ${itemsToDelete.length} item(s) from this device? This cannot be undone.`
        : `Clear ${itemsToDelete.length} item(s) from the bin?`;
      if (!window.confirm(message)) return;
    }

    const trashedIds = new Set(itemsToDelete.map(t => t.id));
    const dropUndoEntries = () => {
      // Deleted files cannot come back to the deck, so remove their undo/redo steps.
      setUndoStack(prev => prev.filter(action => !trashedIds.has(action.item.id)));
      setRedoStack(prev => prev.filter(action => !trashedIds.has(action.item.id)));
      setIsSelectMode(false);
      setSelectedIds(new Set());
    };

    if (isNative) {
      try {
        const uris = itemsToDelete.map(t => t.nativeUri).filter(Boolean) as string[];
        if (uris.length > 0) {
          await GallryMedia.batchTrash({ uris });
          setTrashBin(prev => prev.filter(item => !trashedIds.has(item.id)));
          removeItems(trashedIds);
          dropUndoEntries();
          showToast(`Deleted ${uris.length} items from device.`, 'success');
        }
      } catch {
        showToast('OS denied deletion permission.', 'error');
      }
    } else {
      setTrashBin(prev => prev.filter(item => !trashedIds.has(item.id)));
      dropUndoEntries();
      showToast('Bin cleared. Browser apps cannot delete files on disk.', 'info');
    }
  };

  const toggleSelectAll = (totalList: AppMediaItem[]) => {
    if (selectedIds.size === totalList.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(totalList.map(i => i.id)));
  };

  const toggleSelection = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchUnfavorite = () => {
    if (selectedIds.size === 0) return;
    setFavoriteItems(prev => prev.filter(item => !selectedIds.has(item.id)));
    setIsSelectMode(false);
    setSelectedIds(new Set());
    showToast('Removed from Favorites.', 'info');
  };

  const handleBatchRestoreTrash = () => {
    if (selectedIds.size === 0) return;
    const restored = trashBin.filter(item => selectedIds.has(item.id));
    setTrashBin(prev => prev.filter(item => !selectedIds.has(item.id)));
    unswipeByAlbum(restored.map(item => ({ album: item.album, id: item.id })));
    setIsSelectMode(false);
    setSelectedIds(new Set());
    showToast(`Restored ${restored.length} item(s) to the deck.`, 'success');
  };

  // --- Ragie batch actions ---

  const handleExecuteRagieTrash = (items: AppMediaItem[]) => {
    const newItems = items.filter(item => !trashBin.some(existing => existing.id === item.id));
    if (newItems.length > 0) {
      const now = Date.now();
      setTrashBin(prev => [...prev, ...newItems.filter(i => !prev.some(p => p.id === i.id)).map(i => ({ ...i, trashedAt: now }))]);
      newItems.forEach(item => recordStat('add', 'trash', item.size));
    }
    setSwipedByAlbum(prev => {
      const next = { ...prev };
      for (const item of items) {
        const set = new Set(next[item.album] ?? []);
        set.add(item.id);
        next[item.album] = [...set];
      }
      return next;
    });
    showToast(`Ragie queued ${newItems.length} file(s) to Trash Bin.`, 'info');
    setActiveTab('bin');
  };

  const handleExecuteRagieStar = (items: AppMediaItem[]) => {
    addFavorites(items);
    items.forEach(() => recordStat('add', 'star'));
    showToast(`Ragie added ${items.length} file(s) to Favorites.`, 'success');
  };

  const handleExecuteRagieVault = async (items: AppMediaItem[]) => {
    if (!savedPinHash) {
      openVault();
      setVaultState('SETUP_PIN');
      return;
    }
    if (!activeRawPin) {
      showToast('Unlock vault to batch encrypt.', 'info');
      openVault();
      setVaultState('UNLOCK');
      return;
    }
    let savedCount = 0;
    for (const item of items) {
      const saved = await finalizeVaultEncryption(item, activeRawPin);
      if (saved) {
        savedCount++;
        markSwiped(item.album, item.id, true);
      }
    }
    showToast(`Ragie secured ${savedCount} file(s) in Vault.`, 'success');
  };

  const handleSelectMediaFromAssistant = (item: AppMediaItem) => {
    if (albums[item.album]) {
      setActiveAlbumId(item.album);
      const swipedSet = new Set(swipedByAlbum[item.album] ?? []);
      const idx = albums[item.album].filter(i => !swipedSet.has(i.id)).findIndex(m => m.id === item.id);
      setCurrentIndex(idx !== -1 ? idx : 0);
      setActiveTab('swipe');
    }
  };

  // --- Settings data export/import ---

  const exportSettingsData = () => {
    downloadJson(`gallry-data-${new Date().toISOString().slice(0, 10)}.json`, {
      type: 'gallry-data-export',
      version: 1,
      exportedAt: Date.now(),
      stats,
      settings: { themeMode, accentColor, hapticsEnabled, muteVideosDefault, swipeSensitivity },
      swipedByAlbum,
    });
    showToast('Settings and statistics exported.', 'success');
  };

  const handleSettingsImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      type ImportSettings = { themeMode?: string; accentColor?: string; hapticsEnabled?: boolean; muteVideosDefault?: boolean; swipeSensitivity?: string };
      const parsed = JSON.parse(await file.text()) as {
        type?: string; stats?: Partial<AppStats>; settings?: ImportSettings; swipedByAlbum?: Record<string, string[]>;
      };
      if (!parsed || parsed.type !== 'gallry-data-export') throw new Error('Bad file');
      if (parsed.stats) setStats({ ...EMPTY_STATS, ...parsed.stats });
      const s: ImportSettings = parsed.settings || {};
      if (s.themeMode === 'dark' || s.themeMode === 'light' || s.themeMode === 'system') setThemeMode(s.themeMode);
      if (typeof s.accentColor === 'string') setAccentColor(s.accentColor);
      if (typeof s.hapticsEnabled === 'boolean') setHapticsEnabled(s.hapticsEnabled);
      if (typeof s.muteVideosDefault === 'boolean') setMuteVideosDefault(s.muteVideosDefault);
      if (s.swipeSensitivity === 'low' || s.swipeSensitivity === 'normal' || s.swipeSensitivity === 'high') setSwipeSensitivity(s.swipeSensitivity);
      if (parsed.swipedByAlbum && typeof parsed.swipedByAlbum === 'object') setSwipedByAlbum(parsed.swipedByAlbum);
      showToast('Settings imported.', 'success');
    } catch {
      showToast('Invalid settings file.', 'error');
    }
    e.target.value = '';
  };

  const deleteAllData = () => {
    if (!window.confirm('Delete all Gallry data? This clears stats, favorites, trash, progress, settings, and the encrypted vault. This cannot be undone.')) return;
    Object.keys(localStorage).filter(key => key.startsWith('gallry_')).forEach(key => localStorage.removeItem(key));
    localforage.clear().finally(() => window.location.reload());
  };

  const cycleTheme = () => {
    setThemeMode(prev => (prev === 'dark' ? 'light' : prev === 'light' ? 'system' : 'dark'));
  };

  const themeLabel = themeMode === 'system' ? 'System' : themeMode === 'dark' ? 'Dark' : 'Light';
  const ThemeIcon = themeMode === 'system' ? Monitor : isDarkMode ? Moon : Sun;

  const filteredAlbums = Object.entries(albums).filter(([name]) => name.toLowerCase().includes(albumSearch.trim().toLowerCase()));

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-bgBase text-textMain overflow-hidden select-none">

      {/* TOAST SYSTEM */}
      <div className="fixed top-5 inset-x-0 z-[600] flex flex-col items-center gap-2 pointer-events-none px-4">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              role="status"
              initial={{ opacity: 0, y: -20, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.9 }}
              className={`px-4 py-2.5 rounded-full text-xs font-bold shadow-xl border flex items-center gap-2 pointer-events-auto backdrop-blur-xl ${
                toast.type === 'success' ? 'bg-emerald-500/90 text-white border-emerald-400/30' :
                toast.type === 'error' ? 'bg-red-500/90 text-white border-red-400/30' :
                'bg-bgCard/90 text-textMain border-borderSubtle'
              }`}
            >
              {toast.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
              {toast.type === 'error' && <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />}
              {toast.type === 'info' && <Shield className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />}
              <span>{toast.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* 1. APP HEADER */}
      <header className="h-16 shrink-0 flex justify-between items-center px-6 z-40 bg-bgBase border-b border-borderSubtle pt-[max(env(safe-area-inset-top),0.5rem)] box-content">
        <div
          id="gallry-logo"
          className="cursor-pointer flex items-center gap-2.5 select-none"
          onContextMenu={e => e.preventDefault()}
          onPointerDown={() => { pressTimer.current = window.setTimeout(() => { tapHaptic(); openVault(); }, 1000); }}
          onPointerUp={() => { if (pressTimer.current) window.clearTimeout(pressTimer.current); }}
          onPointerLeave={() => { if (pressTimer.current) window.clearTimeout(pressTimer.current); }}
          onPointerCancel={() => { if (pressTimer.current) window.clearTimeout(pressTimer.current); }}
        >
          <img draggable={false} src="/logo.svg" alt="Gallry Logo" className="w-8 h-8 pointer-events-none" />
          <h1 className="text-2xl font-black tracking-tight">Gallry<span className="text-accent">.</span></h1>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setShowSettings(true)} aria-label="Open settings" title="Settings" className="p-2.5 rounded-full bg-bgCard border border-borderSubtle active:scale-95 transition-transform">
            <Settings className="w-5 h-5 text-textMain" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* 2. SETTINGS MODAL */}
      {showSettings && (
        <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-6 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-label="Settings" className="bg-bgCard border border-borderSubtle rounded-3xl p-6 w-full max-w-sm max-h-[85vh] overflow-y-auto shadow-2xl flex flex-col gap-5 relative">
            <button onClick={() => setShowSettings(false)} aria-label="Close settings" className="absolute top-4 right-4 p-2 bg-bgBase rounded-full border border-borderSubtle">
              <X className="w-4 h-4 text-textMain" aria-hidden="true" />
            </button>
            <h2 className="text-lg font-black tracking-tight border-b border-borderSubtle pb-3 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-accent" aria-hidden="true" /> Gallery Intelligence
            </h2>

            {/* Storage metrics */}
            <div className="bg-bgBase border border-borderSubtle rounded-2xl p-4 flex flex-col gap-2.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-accent" aria-hidden="true" /> Storage Metrics
              </span>
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-base font-black text-accent">{(stats.freedBytes / (1024 * 1024)).toFixed(1)} MB</div>
                  <div className="text-[10px] font-bold text-textMuted uppercase">Space Cleared</div>
                </div>
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-base font-black text-textMain">{galleryMetrics.totalSizeMB} MB</div>
                  <div className="text-[10px] font-bold text-textMuted uppercase">Indexed Library</div>
                </div>
              </div>
              <div className="text-[10px] font-bold text-textMuted text-center">
                Bin: {(trashBytes / (1024 * 1024)).toFixed(1)} MB &bull; Vault: {(vaultBytes / (1024 * 1024)).toFixed(1)} MB &bull; Favorites: {favoriteItems.length}
              </div>
            </div>

            {/* Library analytics */}
            <div className="bg-bgBase border border-borderSubtle rounded-2xl p-4 flex flex-col gap-2.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1">
                <Cpu className="w-3 h-3 text-blue-400" aria-hidden="true" /> Library Analytics
              </span>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-bgCard p-2 rounded-xl border border-borderSubtle">
                  <div className="text-sm font-black text-textMain flex items-center justify-center gap-1"><Camera className="w-3.5 h-3.5 text-accent" aria-hidden="true" /> {galleryMetrics.photosCount}</div>
                  <div className="text-[10px] font-bold text-textMuted uppercase mt-0.5">Photos · {galleryMetrics.photosMB} MB</div>
                </div>
                <div className="bg-bgCard p-2 rounded-xl border border-borderSubtle">
                  <div className="text-sm font-black text-textMain flex items-center justify-center gap-1"><Film className="w-3.5 h-3.5 text-purple-400" aria-hidden="true" /> {galleryMetrics.videosCount}</div>
                  <div className="text-[10px] font-bold text-textMuted uppercase mt-0.5">Videos · {galleryMetrics.videosMB} MB</div>
                </div>
                <div className="bg-bgCard p-2 rounded-xl border border-borderSubtle">
                  <div className="text-sm font-black text-blue-500 flex items-center justify-center gap-1"><Star className="w-3.5 h-3.5 fill-current" aria-hidden="true" /> {stats.starredCount}</div>
                  <div className="text-[10px] font-bold text-textMuted uppercase mt-0.5">Starred</div>
                </div>
              </div>

              <div className="bg-bgCard p-3 rounded-xl border border-borderSubtle mt-1 flex flex-col gap-1.5">
                <div className="flex justify-between text-[10px] font-bold text-textMuted">
                  <span>Keep: {galleryMetrics.keepRate}%</span>
                  <span>Trash: {galleryMetrics.trashRate}%</span>
                  <span>Star: {galleryMetrics.starRate}%</span>
                </div>
                <div className="h-2 w-full bg-bgBase rounded-full flex overflow-hidden">
                  <div style={{ width: `${galleryMetrics.keepRate}%` }} className="bg-accent h-full" />
                  <div style={{ width: `${galleryMetrics.trashRate}%` }} className="bg-red-500 h-full" />
                  <div style={{ width: `${galleryMetrics.starRate}%` }} className="bg-blue-500 h-full" />
                </div>
              </div>
            </div>

            {/* Preferences */}
            <div className="flex flex-col gap-3 border-t border-borderSubtle pt-3">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted mb-1">App Preferences</span>
              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Theme ({themeLabel})</span>
                <button onClick={cycleTheme} aria-label={`Theme: ${themeLabel}. Tap to change.`} className="p-2.5 bg-bgBase rounded-xl border border-borderSubtle active:scale-95 transition-transform">
                  <ThemeIcon className="w-5 h-5 text-accent" aria-hidden="true" />
                </button>
              </div>

              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Haptics</span>
                <button onClick={() => setHapticsEnabled(v => !v)} aria-pressed={hapticsEnabled} aria-label="Toggle haptics" className="p-2.5 bg-bgBase rounded-xl border border-borderSubtle active:scale-95 transition-transform">
                  <Vibrate className={`w-5 h-5 ${hapticsEnabled ? 'text-accent' : 'text-textMuted'}`} aria-hidden="true" />
                </button>
              </div>

              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Default Video Mute</span>
                <button onClick={() => setMuteVideosDefault(!muteVideosDefault)} aria-pressed={muteVideosDefault} aria-label="Toggle default video mute" className="p-2.5 bg-bgBase rounded-xl border border-borderSubtle active:scale-95 transition-transform">
                  {muteVideosDefault ? <VolumeX className="w-5 h-5 text-red-400" aria-hidden="true" /> : <Volume2 className="w-5 h-5 text-accent" aria-hidden="true" />}
                </button>
              </div>

              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Accent Color</span>
                <input type="color" value={accentColor} onChange={e => setAccentColor(e.target.value)} aria-label="Accent color" className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0 p-0" />
              </div>

              {isNative && (
                <>
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-xs">On-device AI Tags {!aiAvailable && '(unavailable)'}</span>
                    <button onClick={() => setAiTaggingEnabled(v => !v)} disabled={!aiAvailable} aria-pressed={aiTaggingEnabled && aiAvailable} aria-label="Toggle on-device AI image tags" className="p-2.5 bg-bgBase rounded-xl border border-borderSubtle active:scale-95 transition-transform disabled:opacity-40">
                      <Sparkles className={`w-5 h-5 ${aiTaggingEnabled && aiAvailable ? 'text-indigo-400' : 'text-textMuted'}`} aria-hidden="true" />
                    </button>
                  </div>
                  <p className="text-[10px] text-textMuted -mt-1 leading-snug">
                    {aiAvailable
                      ? `${Object.keys(aiTags).length} of ${galleryMetrics.photosCount} photos tagged offline. Tags appear on cards, in Ragie search, and in Smart Views.`
                      : 'The bundled model is not loaded in this build.'}
                  </p>
                </>
              )}

              <div className="flex flex-col gap-1.5">
                <span className="font-bold text-xs">Swipe Sensitivity</span>
                <div className="grid grid-cols-3 gap-2">
                  {(['low', 'normal', 'high'] as SwipeSensitivity[]).map(level => (
                    <button
                      key={level}
                      onClick={() => setSwipeSensitivity(level)}
                      aria-pressed={swipeSensitivity === level}
                      className={`py-2 rounded-xl text-[11px] font-bold capitalize border active:scale-95 transition-transform ${swipeSensitivity === level ? 'bg-accent text-white border-accent' : 'bg-bgBase border-borderSubtle text-textMuted'}`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Vault backups */}
            <div className="flex flex-col gap-2 border-t border-borderSubtle pt-3">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-purple-500" aria-hidden="true"/> Vault Backup</span>
              <p className="text-[10px] text-textMuted leading-snug">Export includes only encrypted files. The PIN is not stored.</p>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={exportVaultBackup} className="py-2.5 rounded-xl font-bold bg-bgBase border border-borderSubtle text-xs flex justify-center items-center gap-1.5 active:scale-95 transition-transform">
                  <Download className="w-4 h-4" aria-hidden="true" /> Export
                </button>
                <button onClick={() => backupImportRef.current?.click()} className="py-2.5 rounded-xl font-bold bg-bgBase border border-borderSubtle text-xs flex justify-center items-center gap-1.5 active:scale-95 transition-transform">
                  <Upload className="w-4 h-4" aria-hidden="true" /> Import
                </button>
              </div>
            </div>

            {/* Data & privacy */}
            <div className="flex flex-col gap-2 border-t border-borderSubtle pt-3">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5" aria-hidden="true"/> Data & Privacy</span>
              <p className="text-[10px] text-textMuted leading-snug">Gallry and Ragie operate 100% offline. Zero telemetry, zero analytics tracking, and zero remote logging.</p>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={exportSettingsData} className="py-2.5 rounded-xl font-bold bg-bgBase border border-borderSubtle text-xs flex justify-center items-center gap-1.5 active:scale-95 transition-transform">
                  <Download className="w-4 h-4" aria-hidden="true" /> Export Data
                </button>
                <button onClick={() => settingsImportRef.current?.click()} className="py-2.5 rounded-xl font-bold bg-bgBase border border-borderSubtle text-xs flex justify-center items-center gap-1.5 active:scale-95 transition-transform">
                  <Upload className="w-4 h-4" aria-hidden="true" /> Import Data
                </button>
              </div>
              <button onClick={() => { setShowSettings(false); setTimeout(() => resetOnboarding(), 300); }} className="w-full py-2.5 rounded-xl font-bold bg-bgBase border border-borderSubtle text-textMain flex justify-center items-center gap-2 active:scale-95 transition-transform text-xs">
                <HelpCircle className="w-4 h-4" aria-hidden="true" /> Show Tour Again
              </button>
              <button onClick={() => {
                  if (window.confirm("Reset all statistics and erase AI machine learning data?")) {
                    setStats(EMPTY_STATS);
                    localforage.setItem('gallry_app_stats', null);
                    localforage.setItem('gallry_ml_dataset', null);
                    showToast('Statistics & AI data cleared.', 'info');
                  }
                }} className="w-full py-2.5 rounded-xl font-bold bg-bgBase border border-borderSubtle text-red-500 flex justify-center items-center gap-2 active:scale-95 transition-transform text-xs">
                <RotateCcw className="w-4 h-4" aria-hidden="true" /> Reset AI & Statistics
              </button>
              <button onClick={deleteAllData} className="w-full py-2.5 rounded-xl font-bold bg-red-500/10 border border-red-500/30 text-red-500 flex justify-center items-center gap-2 active:scale-95 transition-transform text-xs">
                <Trash2 className="w-4 h-4" aria-hidden="true" /> Delete All Data
              </button>
            </div>

            {!isNative && (
              <button onClick={() => { triggerWebFileSelection(); setShowSettings(false); }} className="w-full py-3 rounded-xl font-bold bg-accent text-white flex justify-center items-center gap-2 active:scale-95 transition-transform">
                <Upload className="w-4 h-4" aria-hidden="true" /> Import Web Directory
              </button>
            )}

            <p className="text-center text-[10px] text-textMuted">Gallry v1.0.0</p>
            <input ref={backupImportRef} type="file" accept="application/json" className="hidden" onChange={handleVaultImport} aria-hidden="true" tabIndex={-1} />
            <input ref={settingsImportRef} type="file" accept="application/json" className="hidden" onChange={handleSettingsImport} aria-hidden="true" tabIndex={-1} />
          </div>
        </div>
      )}

      {/* 3. MAIN BODY VIEW */}
      <main className="flex-1 w-full relative flex flex-col overflow-hidden px-4 py-2">
        {activeTab === 'swipe' && activeAlbumId && (albums[activeAlbumId]?.length ?? 0) > 0 && (
          <div className="absolute top-0 left-0 right-0 h-1 bg-bgCard z-30" aria-hidden="true">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${Math.min(100, Math.round(((swipedByAlbum[activeAlbumId]?.length ?? 0) / (albums[activeAlbumId]?.length ?? 1)) * 100))}%` }}
            />
          </div>
        )}
        {activeTab === 'albums' && (
          <div className="h-full overflow-y-auto pb-4 pt-2 px-2">
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-2xl font-black">Device Folders</h2>
              {Object.keys(albums).length > 0 && (
                <div className="relative flex-1 max-w-[180px]">
                  <Search className="w-4 h-4 text-textMuted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    value={albumSearch}
                    onChange={e => setAlbumSearch(e.target.value)}
                    placeholder="Search folders"
                    aria-label="Search folders"
                    className="w-full bg-bgCard border border-borderSubtle rounded-xl pl-9 pr-3 py-2 text-xs outline-none focus:border-accent text-textMain"
                  />
                </div>
              )}
            </div>

            {permissionError && (
              <div className="mb-4 rounded-2xl border border-red-500/40 bg-red-500/10 p-4 text-xs font-bold text-red-500">
                <p>{permissionError}</p>
                <button onClick={() => { void retryLoad(); }} className="mt-3 px-4 py-2 rounded-lg bg-red-500 text-white font-bold active:scale-95 transition-transform">
                  Try Again
                </button>
              </div>
            )}

            {/* Smart views */}
            {Object.keys(albums).length > 0 && (
              <div className="mb-6">
                <h3 className="text-[10px] font-black uppercase tracking-wider text-textMuted mb-2 flex items-center gap-1">
                  <Images className="w-3.5 h-3.5" aria-hidden="true" /> Smart Views
                </h3>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {smartViews.map(view => (
                    <button
                      key={view.key}
                      onClick={() => setSmartView({ title: view.title, items: view.items })}
                      className="px-3 py-2 rounded-xl bg-bgCard border border-borderSubtle text-xs font-bold shrink-0 active:scale-95 transition-transform flex items-center gap-1.5"
                    >
                      {view.title}
                      <span className="px-1.5 py-0.5 rounded-full bg-bgBase text-[10px] text-textMuted">{view.items.length}</span>
                    </button>
                  ))}
                  {aiTagViews.map(view => (
                    <button
                      key={view.key}
                      onClick={() => setSmartView({ title: `AI: ${view.title}`, items: view.items })}
                      className="px-3 py-2 rounded-xl bg-bgCard border border-indigo-500/40 text-xs font-bold shrink-0 active:scale-95 transition-transform flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3 h-3 text-indigo-400" aria-hidden="true" />
                      {view.title}
                      <span className="px-1.5 py-0.5 rounded-full bg-bgBase text-[10px] text-textMuted">{view.count}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {Object.keys(albums).length === 0 ? (
              <div className="flex flex-col items-center justify-center h-64 opacity-60 text-center">
                <FolderOpen className="w-12 h-12 mb-3" aria-hidden="true" />
                <p className="font-bold uppercase tracking-widest text-xs">                    {permissionError ? 'Access Needed' : 'No Folders Found'}</p>
                {permissionError && isNative && <button onClick={() => { void retryLoad(); }} className="mt-4 px-6 py-2 bg-accent text-white rounded-lg font-bold">Try Again</button>}
                {!isNative && <button onClick={triggerWebFileSelection} className="mt-4 px-6 py-2 bg-accent text-white rounded-lg font-bold">Import Local Directory</button>}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4">
                {filteredAlbums.map(([name, items]) => (
                  <button key={name} onClick={() => selectAlbum(name)} aria-label={`Open folder ${name} with ${items.length} files`} className="cursor-pointer group text-left">
                    <div className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle overflow-hidden mb-2 relative shadow-sm group-active:scale-95 transition-transform">
                      {items[0] && <MediaThumb item={items[0]} alt={name} />}
                      <div className="absolute inset-0 bg-black/20 pointer-events-none" />
                      <div className="absolute bottom-3 left-3 bg-black/60 backdrop-blur-md text-white text-[10px] font-black px-2 py-1 rounded-md">{items.length} files</div>
                    </div>
                    <h3 className="font-bold text-sm truncate mt-1">{name}</h3>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SWIPING DECK */}
        {activeTab === 'swipe' && (
          <div className="flex-1 relative w-full max-w-md mx-auto" id="swipe-deck-area">
            {activeAlbumId && (
              <div className="absolute -top-12 left-0 right-0 flex justify-between items-center z-50">
                <button onClick={() => setActiveTab('albums')} aria-label="Back to folders" className="flex items-center gap-1 text-textMuted font-bold text-sm hover:text-textMain">
                  <ChevronLeft className="w-5 h-5" aria-hidden="true" /> {activeAlbumId}
                </button>
                <span className="text-xs font-bold text-textMuted">{remainingInDeck} left</span>
              </div>
            )}
            {isDeckComplete ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6">
                <div className="w-20 h-20 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center mb-4 shadow-sm">
                  <FolderOpen className="w-10 h-10 text-accent" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-black tracking-tight mb-1">Album Complete</h3>
                <p className="text-xs text-textMuted max-w-xs mb-6">You have organized all media in this folder.</p>
                <div className="flex flex-col gap-2 w-full max-w-xs">
                  <button onClick={() => setActiveTab('albums')} className="px-6 py-3.5 rounded-xl font-bold bg-accent text-white flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-transform">
                    Browse Device Folders
                  </button>
                  <button onClick={resetAlbumProgress} className="px-6 py-3 rounded-xl font-bold bg-bgCard border border-borderSubtle text-textMain flex items-center justify-center gap-2 active:scale-95 transition-transform text-xs">
                    <RotateCcw className="w-4 h-4" aria-hidden="true" /> Review Again
                  </button>
                </div>
              </div>
            ) : currentItem && activeBlobs[currentItem.id] ? (
              <>
                {nextItem && activeBlobs[nextItem.id] && (
                  <SwipeCard
                    isFront={false}
                    item={nextItem}
                    blobUrl={activeBlobs[nextItem.id]}
                    prediction={predictions[nextItem.id]}
                    mediaMeta={mediaMetadata[nextItem.id]}
                    aiTags={aiTags[nextItem.id]}
                    isMutedDefault={muteVideosDefault}
                    swipeSensitivity={swipeSensitivity}
                    onSwipe={handleCardSwipe}
                    onShare={handleShareMedia}
                  />
                )}
                <SwipeCard
                  key={currentItem.id}
                  isFront={true}
                  item={currentItem}
                  blobUrl={activeBlobs[currentItem.id]}
                  prediction={predictions[currentItem.id]}
                  mediaMeta={mediaMetadata[currentItem.id]}
                  aiTags={aiTags[currentItem.id]}
                  isMutedDefault={muteVideosDefault}
                  swipeSensitivity={swipeSensitivity}
                  onSwipe={handleCardSwipe}
                  onShare={handleShareMedia}
                />
              </>
            ) : currentItem && !activeBlobs[currentItem.id] ? (
              <div className="h-full flex flex-col items-center justify-center">
                <div className="w-12 h-12 border-4 border-borderSubtle border-t-accent rounded-full animate-spin shadow-md"></div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-6">
                <div className="w-20 h-20 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center mb-4 shadow-sm">
                  <FolderOpen className="w-10 h-10 text-accent" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-black tracking-tight mb-1">No Album Selected</h3>
                <p className="text-xs text-textMuted max-w-xs mb-6">Navigate to the Folders tab to pick an album.</p>
                <button onClick={() => setActiveTab('albums')} className="px-6 py-3.5 rounded-xl font-bold bg-accent text-white flex items-center gap-2 shadow-lg active:scale-95 transition-transform">
                  Browse Device Folders
                </button>
              </div>
            )}
          </div>
        )}

        {/* FAVORITES HUB */}
        {activeTab === 'favorites' && (
          <div className="h-full flex flex-col">
            <div className="flex justify-between items-center mb-3 gap-2">
              <h2 className="text-xl font-black tracking-tight flex items-center gap-2">
                <Star className="w-5 h-5 text-blue-500 fill-current" aria-hidden="true" /> Favorites ({favoriteItems.length})
              </h2>
              {favoriteItems.length > 0 && (
                <div className="flex gap-2">
                  {isSelectMode && (
                    <button onClick={() => toggleSelectAll(favoriteItems)} aria-label="Select all favorites" className="text-xs font-bold text-textMuted uppercase tracking-wider px-2 py-1 rounded bg-bgCard border border-borderSubtle">
                      {selectedIds.size === favoriteItems.length ? <CheckSquare className="w-4 h-4 text-accent" aria-hidden="true" /> : <Square className="w-4 h-4" aria-hidden="true" />}
                    </button>
                  )}
                  <button onClick={() => { setIsSelectMode(!isSelectMode); setSelectedIds(new Set()); }} className="text-xs font-bold text-accent uppercase tracking-widest px-3 py-1.5 rounded-lg bg-accent/10 active:scale-95 transition-transform">
                    {isSelectMode ? "Cancel" : "Select"}
                  </button>
                </div>
              )}
            </div>

            {favoriteItems.length > 0 && (
              <div className="flex gap-2 mb-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-textMuted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    value={favSearch}
                    onChange={e => setFavSearch(e.target.value)}
                    placeholder="Search favorites"
                    aria-label="Search favorites"
                    className="w-full bg-bgCard border border-borderSubtle rounded-xl pl-9 pr-3 py-2 text-xs outline-none focus:border-accent text-textMain"
                  />
                </div>
                <select
                  value={favSort}
                  onChange={e => setFavSort(e.target.value as 'newest' | 'oldest' | 'largest')}
                  aria-label="Sort favorites"
                  className="bg-bgCard border border-borderSubtle rounded-xl px-2 py-2 text-xs font-bold text-textMain outline-none"
                >
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  <option value="largest">Largest</option>
                </select>
              </div>
            )}

            <div className="flex-1 overflow-y-auto pb-24">
              {favoriteItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-64 text-textMuted opacity-60 text-center">
                  <Star className="w-12 h-12 mb-2" aria-hidden="true" />
                  <p className="text-xs font-bold uppercase tracking-wider">Swipe up to add favorites</p>
                </div>
              ) : visibleFavorites.length === 0 ? (
                <div className="text-center text-xs font-bold text-textMuted py-10">No favorites match your search.</div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {visibleFavorites.map(item => {
                    const isSelected = selectedIds.has(item.id);
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          if (isSelectMode) toggleSelection(item.id);
                          else {
                            const idx = favoriteItems.findIndex(f => f.id === item.id);
                            setPreview({ list: favoriteItems, index: idx >= 0 ? idx : 0 });
                          }
                        }}
                        aria-label={isSelectMode ? `Select ${item.name}` : `Preview ${item.name}`}
                        className={`aspect-square rounded-xl overflow-hidden bg-bgCard border relative cursor-pointer active:scale-95 transition-transform ${isSelected ? 'border-accent border-4' : 'border-blue-500/30'}`}
                      >
                        <MediaThumb item={item} showPlayBadge />
                        {isSelectMode && isSelected && (
                          <div className="absolute inset-0 bg-accent/40 flex items-center justify-center backdrop-blur-[2px]">
                            <CheckCircle2 className="w-8 h-8 text-white" aria-hidden="true" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isSelectMode && selectedIds.size > 0 && (
              <div className="absolute bottom-4 left-4 right-4 bg-bgCard border border-borderSubtle rounded-2xl shadow-2xl p-4 flex justify-between items-center z-50">
                <span className="font-bold text-sm">{selectedIds.size} Selected</span>
                <button onClick={handleBatchUnfavorite} className="px-4 py-2 bg-red-500 text-white font-bold rounded-lg text-xs shadow-md active:scale-95 transition-transform">
                  Unfavorite
                </button>
              </div>
            )}
          </div>
        )}

        {/* RAGIE ASSISTANT */}
        {activeTab === 'assistant' && (
          <React.Suspense fallback={<div className="h-full flex items-center justify-center"><div className="w-10 h-10 border-4 border-borderSubtle border-t-accent rounded-full animate-spin" /></div>}>
            <ChatbotRAG
              ragEngine={ragEngineInstance}
              onSelectMedia={handleSelectMediaFromAssistant}
              onExecuteBatchTrash={handleExecuteRagieTrash}
              onExecuteBatchStar={handleExecuteRagieStar}
              onExecuteBatchVault={handleExecuteRagieVault}
              onOpenSettings={() => setShowSettings(true)}
            />
          </React.Suspense>
        )}

        {/* TRASH BIN */}
        {activeTab === 'bin' && (
          <div className="h-full flex flex-col">
            <div className="flex justify-between items-center mb-1 gap-2">
              <h2 className="text-xl font-black tracking-tight">Trash ({trashBin.length})</h2>
              {trashBin.length > 0 && (
                <div className="flex gap-2">
                  {isSelectMode && (
                    <button onClick={() => toggleSelectAll(trashBin)} aria-label="Select all trash items" className="text-xs font-bold text-textMuted uppercase tracking-wider px-2 py-1 rounded bg-bgCard border border-borderSubtle">
                      {selectedIds.size === trashBin.length ? <CheckSquare className="w-4 h-4 text-accent" aria-hidden="true" /> : <Square className="w-4 h-4" aria-hidden="true" />}
                    </button>
                  )}
                  <button onClick={() => { setIsSelectMode(!isSelectMode); setSelectedIds(new Set()); }} className="text-xs font-bold text-accent uppercase tracking-widest px-3 py-1.5 rounded-lg bg-accent/10 active:scale-95 transition-transform">
                    {isSelectMode ? "Cancel" : "Select"}
                  </button>
                </div>
              )}
            </div>
            {trashBin.length > 0 && (
              <p className="text-[10px] font-bold text-textMuted mb-3">
                {(trashBytes / (1024 * 1024)).toFixed(1)} MB &bull; List clears after 30 days
              </p>
            )}

            <div className="flex-1 overflow-y-auto pb-24">
              {trashBin.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-64 text-textMuted opacity-60 text-center">
                  <Trash2 className="w-12 h-12 mb-2" aria-hidden="true" />
                  <p className="text-xs font-bold uppercase tracking-wider">Trash Bin is Empty</p>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {trashBin.map((item, idx) => {
                    const isSelected = selectedIds.has(item.id);
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          if (isSelectMode) toggleSelection(item.id);
                          else setPreview({ list: trashBin, index: idx });
                        }}
                        aria-label={isSelectMode ? `Select ${item.name}` : `Preview ${item.name}`}
                        className={`aspect-square rounded-xl overflow-hidden bg-bgCard border relative active:scale-95 transition-transform ${isSelected ? 'border-accent border-4' : 'border-red-500/30'}`}
                      >
                        <MediaThumb item={item} showPlayBadge />
                        {isSelectMode && isSelected && (
                          <div className="absolute inset-0 bg-accent/40 flex items-center justify-center backdrop-blur-[2px]">
                            <CheckCircle2 className="w-8 h-8 text-white" aria-hidden="true" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isSelectMode && selectedIds.size > 0 ? (
              <div className="absolute bottom-4 left-4 right-4 bg-bgCard border border-borderSubtle rounded-2xl shadow-2xl p-4 flex justify-between items-center z-50">
                <span className="font-bold text-sm">{selectedIds.size} Selected</span>
                <div className="flex gap-2">
                  <button onClick={handleBatchRestoreTrash} className="px-4 py-2 bg-bgBase text-textMain border border-borderSubtle font-bold rounded-lg text-xs shadow-sm active:scale-95 transition-transform">
                    Restore
                  </button>
                  <button onClick={commitTrash} className="px-4 py-2 bg-red-500 text-white font-bold rounded-lg text-xs shadow-md active:scale-95 transition-transform">
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              !isSelectMode && trashBin.length > 0 && (
                <div className="absolute bottom-4 left-4 right-4 z-50">
                  <button onClick={commitTrash} className="w-full py-3.5 bg-red-500 text-white rounded-xl font-bold text-sm uppercase tracking-widest shadow-xl active:scale-95 transition-transform">
                    {isNative ? "Empty All from Device" : "Clear All Bin"}
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </main>

      {/* 4. ACTION DOCK */}
      {activeTab === 'swipe' && (
        <div id="action-dock" className="h-20 shrink-0 flex justify-center items-center gap-1.5 px-2 z-40 bg-bgBase relative pb-[max(env(safe-area-inset-bottom),0.5rem)] box-content">
          <button onClick={() => { handleUndo(); tapHaptic(); }} disabled={undoStack.length === 0} aria-label="Undo last swipe" title="Undo (Backspace)" className="w-9 h-9 shrink-0 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center disabled:opacity-30 active:scale-90 transition-transform shadow-md">
            <RotateCcw className="w-4 h-4 stroke-[2.5] text-textMuted" aria-hidden="true" />
          </button>
          <button onClick={() => { handleRedo(); tapHaptic(); }} disabled={redoStack.length === 0} aria-label="Redo swipe" title="Redo" className="w-9 h-9 shrink-0 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center disabled:opacity-30 active:scale-90 transition-transform shadow-md">
            <Redo2 className="w-4 h-4 stroke-[2.5] text-textMuted" aria-hidden="true" />
          </button>
          <button onClick={() => { handleSkip(); }} disabled={!currentItem} aria-label="Skip for now" title="Skip (Space)" className="w-9 h-9 shrink-0 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center disabled:opacity-30 active:scale-90 transition-transform shadow-md">
            <SkipForward className="w-4 h-4 stroke-[2.5] text-textMuted" aria-hidden="true" />
          </button>
          <button aria-label="Trash media" title="Trash (Arrow Left)" onClick={() => handleSwipeCurrent('left')} className="w-12 h-12 shrink-0 rounded-full bg-bgCard border-2 border-red-500 text-red-500 flex items-center justify-center active:scale-90 transition-transform shadow-lg">
            <X className="w-6 h-6 stroke-[3]" aria-hidden="true" />
          </button>
          <button aria-label="Favorite media" title="Favorite (Arrow Up)" onClick={() => handleSwipeCurrent('up')} className="w-9 h-9 shrink-0 rounded-full bg-bgCard border border-blue-500 text-blue-500 flex items-center justify-center active:scale-90 transition-transform shadow-md">
            <Star className="w-4 h-4 stroke-[2.5] fill-current" aria-hidden="true" />
          </button>
          <button aria-label="Keep media" title="Keep (Arrow Right)" onClick={() => handleSwipeCurrent('right')} className="w-12 h-12 shrink-0 rounded-full bg-bgCard border-2 border-accent text-accent flex items-center justify-center active:scale-90 transition-transform shadow-lg">
            <Heart className="w-6 h-6 stroke-[3] fill-current" aria-hidden="true" />
          </button>
          <button aria-label="Vault media" title="Vault (Arrow Down)" onClick={() => handleSwipeCurrent('down')} className="w-9 h-9 shrink-0 rounded-full bg-bgCard border border-purple-500 text-purple-500 flex items-center justify-center active:scale-90 transition-transform shadow-md">
            <Lock className="w-4 h-4 stroke-[2.5]" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 5. FOOTER NAVIGATION */}
      <footer className="h-16 shrink-0 bg-bgCard border-t border-borderSubtle flex justify-around items-center px-6 z-40 pb-[max(env(safe-area-inset-bottom),0.5rem)] box-content">
        <button aria-label="Folders" onClick={() => { setIsSelectMode(false); setActiveTab('albums'); tapHaptic(); }} className={`px-3 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${activeTab === 'albums' ? 'text-accent bg-accent/10' : 'text-textMuted'}`}>
          <Grid className="w-5 h-5" aria-hidden="true" />
          <span className="text-[10px] font-bold">Folders</span>
        </button>
        <button aria-label="Swipe deck" onClick={() => { setIsSelectMode(false); setActiveTab('swipe'); tapHaptic(); }} className={`px-3 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${activeTab === 'swipe' ? 'text-accent bg-accent/10' : 'text-textMuted'}`}>
          <Layers className="w-5 h-5" aria-hidden="true" />
          <span className="text-[10px] font-bold">Swipe</span>
        </button>
        <button id="nav-assistant" aria-label="Ragie assistant" onClick={() => { setIsSelectMode(false); setActiveTab('assistant'); tapHaptic(); }} className={`px-3 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${activeTab === 'assistant' ? 'text-accent bg-accent/10' : 'text-textMuted'}`}>
          <MessageSquare className="w-5 h-5" aria-hidden="true" />
          <span className="text-[10px] font-bold">Ragie</span>
        </button>
        <button aria-label="Favorites" onClick={() => { setIsSelectMode(false); setActiveTab('favorites'); tapHaptic(); }} className={`px-3 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${activeTab === 'favorites' ? 'text-blue-500 bg-blue-500/10' : 'text-textMuted'}`}>
          <Star className="w-5 h-5 fill-current" aria-hidden="true" />
          <span className="text-[10px] font-bold">Stars</span>
        </button>
        <button aria-label="Trash bin" onClick={() => { setIsSelectMode(false); setActiveTab('bin'); tapHaptic(); }} className={`px-3 py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-colors active:scale-90 ${activeTab === 'bin' ? 'text-red-500 bg-red-500/10' : 'text-textMuted'}`}>
          <Trash2 className="w-5 h-5" aria-hidden="true" />
          <span className="text-[10px] font-bold">Bin</span>
        </button>
      </footer>

      {/* SMART VIEW GRID */}
      {smartView && (
        <div className="fixed inset-0 z-[150] bg-bgBase flex flex-col p-4 pt-[max(env(safe-area-inset-top),1rem)]">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-xl font-black tracking-tight">{smartView.title}</h2>
              <p className="text-xs font-bold text-textMuted">{smartView.items.length} file(s)</p>
            </div>
            <button onClick={() => setSmartView(null)} aria-label="Close smart view" className="p-2.5 bg-bgCard border border-borderSubtle rounded-full">
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto pb-6">
            {smartView.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-64 text-textMuted opacity-60 text-center">
                <Images className="w-12 h-12 mb-2" aria-hidden="true" />
                <p className="text-xs font-bold uppercase tracking-wider">Nothing found in this view</p>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {smartView.items.map((item, idx) => (
                  <button
                    key={item.id}
                    onClick={() => setPreview({ list: smartView.items, index: idx })}
                    aria-label={`Preview ${item.name}`}
                    className="aspect-square rounded-xl overflow-hidden bg-bgCard border border-borderSubtle relative active:scale-95 transition-transform"
                  >
                    <MediaThumb item={item} showPlayBadge />
                    <div className="absolute bottom-1 left-1 bg-black/70 text-white text-[10px] font-bold px-1.5 py-0.5 rounded max-w-[85%] truncate">
                      {item.album}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. PREVIEW OVERLAY */}
      {preview && (
        <PreviewOverlay
          items={preview.list}
          index={preview.index}
          onIndexChange={(index) => setPreview(prev => (prev ? { ...prev, index } : prev))}
          onClose={() => setPreview(null)}
          onShare={handleShareMedia}
        />
      )}

      {/* QUICK VAULT ENCRYPTION PROMPT MODAL */}
      {vaultPromptItem && (
        <div className="fixed inset-0 z-[500] bg-black/90 backdrop-blur-2xl flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-xs flex flex-col items-center">
            <div className="w-16 h-16 bg-purple-500/20 rounded-full flex items-center justify-center mb-4 border border-purple-500/50 shadow-[0_0_25px_rgba(168,85,247,0.4)]">
              <Lock className="w-8 h-8 text-purple-400" aria-hidden="true" />
            </div>
            <h3 className="text-xl font-black text-white mb-1 tracking-tight">Encrypt & Hide</h3>
            <p className="text-xs text-textMuted text-center mb-6">
              {vaultLockedOut ? `Too many attempts. Wait ${vaultLockSecondsLeft}s.` : 'Enter PIN to vault this item.'}
            </p>

            <div className="flex gap-4 mb-6">
              {[0, 1, 2, 3].map(idx => (
                <div key={idx} className={`w-3.5 h-3.5 rounded-full transition-all ${pinDigits.length > idx ? 'bg-purple-500 scale-110 shadow-[0_0_10px_rgba(168,85,247,0.8)]' : 'border border-white/30'}`} />
              ))}
            </div>

            <div className="grid grid-cols-3 gap-3 w-full max-w-[240px]">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                <button key={d} aria-label={`Digit ${d}`} onClick={() => handlePinKeypadPress(d)} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-white font-black text-lg active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                  {d}
                </button>
              ))}
              <button onClick={() => { setVaultPromptItem(null); setPinDigits(''); }} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-textMuted font-bold text-xs active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                Cancel
              </button>
              <button aria-label="Digit 0" onClick={() => handlePinKeypadPress('0')} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-white font-black text-lg active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                0
              </button>
              <button aria-label="Delete digit" onClick={handlePinBackspace} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-white font-black active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                <Delete className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VAULT TERMINAL */}
      {showVaultUI && (
        <div className="fixed inset-0 z-[200] bg-bgBase flex flex-col px-6 py-4">
          <header className="h-14 shrink-0 flex justify-between items-center mb-4 pt-[max(env(safe-area-inset-top),0.5rem)] box-content">
            <h1 className="text-xl font-black">Vault<span className="text-purple-500">.</span></h1>
            <button onClick={closeVaultUI} aria-label="Close vault" className="p-2 bg-bgCard rounded-full border border-borderSubtle">
              <X className="w-5 h-5 text-textMain" aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto">
            {vaultState === 'SETUP_PIN' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-12">
                <ShieldCheck className="w-12 h-12 mb-3 text-purple-500" aria-hidden="true" />
                <h2 className="text-xl font-black mb-1">Create PIN</h2>
                <p className="text-xs text-textMuted mb-6">Step 1: Set a 4-digit security PIN.</p>

                <div className="flex gap-4 mb-8">
                  {[0, 1, 2, 3].map(idx => (
                    <div key={idx} className={`w-3.5 h-3.5 rounded-full transition-all ${pinDigits.length > idx ? 'bg-purple-500 scale-110 shadow-[0_0_10px_rgba(168,85,247,0.8)]' : 'border border-borderSubtle'}`} />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-3 w-full max-w-[240px]">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button key={d} aria-label={`Digit ${d}`} onClick={() => handlePinKeypadPress(d)} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                      {d}
                    </button>
                  ))}
                  <div />
                  <button aria-label="Digit 0" onClick={() => handlePinKeypadPress('0')} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    0
                  </button>
                  <button aria-label="Delete digit" onClick={handlePinBackspace} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    <Delete className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}

            {vaultState === 'SETUP_RECOVERY' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <ShieldCheck className="w-12 h-12 mb-4 text-purple-500" aria-hidden="true" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-1">Recovery Setup</h2>
                <p className="text-xs text-textMuted mb-6">Step 2: Set a backup security question.</p>
                <form onSubmit={finalizeVaultSetup} className="w-full">
                  <input type="text" placeholder="Security Question (e.g. First pet?)" aria-label="Security question" value={recoveryQuestion} onChange={e => setRecoveryQuestion(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-2 text-textMain outline-none focus:border-purple-500" required />
                  <input type="text" placeholder="Security Answer" aria-label="Security answer" value={recoveryAnswer} onChange={e => setRecoveryAnswer(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-6 text-textMain outline-none focus:border-purple-500" required />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform shadow-lg">Finalize Vault</button>
                  <button type="button" onClick={() => { setVaultState('SETUP_PIN'); setPinDigits(''); }} className="w-full py-3 mt-2 text-xs font-bold text-textMuted active:scale-95 transition-transform flex justify-center items-center gap-1"><ChevronLeft className="w-4 h-4" aria-hidden="true"/> Back to PIN</button>
                </form>
              </div>
            )}

            {vaultState === 'UNLOCK' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-12">
                <Lock className="w-12 h-12 mb-3 text-purple-500" aria-hidden="true" />
                <h2 className="text-xl font-black mb-1">Enter Security PIN</h2>
                <p className="text-xs text-textMuted mb-6">
                  {vaultLockedOut ? `Locked after too many attempts. Wait ${vaultLockSecondsLeft}s.` : 'Unlock AES-GCM encrypted filesystem.'}
                </p>

                <div className="flex gap-4 mb-8">
                  {[0, 1, 2, 3].map(idx => (
                    <div key={idx} className={`w-3.5 h-3.5 rounded-full transition-all ${pinDigits.length > idx ? 'bg-purple-500 scale-110 shadow-[0_0_10px_rgba(168,85,247,0.8)]' : 'border border-borderSubtle'}`} />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-3 w-full max-w-[240px] mb-6">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button key={d} aria-label={`Digit ${d}`} onClick={() => handlePinKeypadPress(d)} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                      {d}
                    </button>
                  ))}
                  <div />
                  <button aria-label="Digit 0" onClick={() => handlePinKeypadPress('0')} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    0
                  </button>
                  <button aria-label="Delete digit" onClick={handlePinBackspace} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    <Delete className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>

                <button type="button" onClick={() => setVaultState('RECOVER')} className="text-xs font-bold text-textMuted underline uppercase tracking-widest">
                  Forgot PIN?
                </button>
              </div>
            )}

            {vaultState === 'RECOVER' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <HelpCircle className="w-12 h-12 mb-4 text-purple-500" aria-hidden="true" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-2">Recover Access</h2>
                <p className="text-sm font-medium text-textMain mb-6">"{recoveryQuestion}"</p>
                <form onSubmit={handleRecoverPin} className="w-full">
                  <input type="text" placeholder="Answer..." aria-label="Recovery answer" value={recoveryAnswer} onChange={e => setRecoveryAnswer(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3.5 px-4 text-center font-bold mb-4 text-textMain outline-none focus:border-purple-500" required />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform mb-4 shadow-lg">Unlock Vault</button>
                  <button type="button" onClick={() => setVaultState('UNLOCK')} className="text-xs font-bold text-textMuted underline uppercase tracking-widest">Cancel</button>
                </form>
              </div>
            )}

            {vaultState === 'CHANGE_AUTH' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <KeyRound className="w-12 h-12 mb-4 text-orange-500" aria-hidden="true" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-1">Change Credentials</h2>
                <p className="text-xs text-textMuted mb-6">Enter new PIN and security details. This re-encrypts your entire vault.</p>
                <form onSubmit={handleChangeVaultPassword} className="w-full">
                  <input type="password" inputMode="numeric" placeholder="New 4-Digit PIN" aria-label="New PIN" value={newPinInput} onChange={e => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))} maxLength={4} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-center font-bold tracking-[0.5em] mb-4 text-textMain outline-none focus:border-orange-500" required disabled={isProcessingVault} />
                  <input type="text" placeholder="New Security Question" aria-label="New security question" value={newRecoveryQ} onChange={e => setNewRecoveryQ(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-2 text-textMain outline-none focus:border-orange-500" required disabled={isProcessingVault} />
                  <input type="text" placeholder="New Security Answer" aria-label="New security answer" value={newRecoveryA} onChange={e => setNewRecoveryA(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-6 text-textMain outline-none focus:border-orange-500" required disabled={isProcessingVault} />
                  <button type="submit" disabled={isProcessingVault} className="w-full py-3.5 rounded-xl font-bold text-white bg-orange-500 active:scale-95 transition-transform shadow-lg flex justify-center items-center gap-2">
                    {isProcessingVault ? <RotateCcw className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Lock className="w-4 h-4" aria-hidden="true" />}
                    {isProcessingVault ? 'Re-encrypting Vault...' : 'Update Security'}
                  </button>
                  {!isProcessingVault && (
                    <button type="button" onClick={() => setVaultState('UNLOCKED')} className="w-full py-3 mt-2 text-xs font-bold text-textMuted active:scale-95 transition-transform flex justify-center items-center gap-1"><ChevronLeft className="w-4 h-4" aria-hidden="true"/> Back to Vault</button>
                  )}
                </form>
              </div>
            )}

            {vaultState === 'UNLOCKED' && (
              <div className="flex flex-col h-full">
                <div className="flex justify-between items-center mb-4 gap-2">
                  <span className="text-xs font-bold text-textMuted">
                    {vaultEntries.length} secured &bull; {(vaultBytes / (1024 * 1024)).toFixed(1)} MB
                  </span>
                  <div className="flex gap-2">
                    {isVaultSelectMode && vaultEntries.length > 0 && (
                      <button onClick={toggleVaultSelectAll} aria-label="Select all vault items" className="text-xs font-bold text-textMuted uppercase tracking-wider px-2 py-1 rounded bg-bgCard border border-borderSubtle">
                        {vaultSelectedIds.size === vaultEntries.length ? <CheckSquare className="w-4 h-4 text-purple-500" aria-hidden="true" /> : <Square className="w-4 h-4" aria-hidden="true" />}
                      </button>
                    )}
                    {!isVaultSelectMode && (
                      <button onClick={preparePasswordChange} aria-label="Change vault PIN" className="text-xs font-bold text-orange-500 uppercase tracking-widest px-3 py-1.5 rounded-lg bg-orange-500/10 active:scale-95 transition-transform flex items-center gap-1"><KeyRound className="w-3.5 h-3.5" aria-hidden="true"/> PIN</button>
                    )}
                    {vaultEntries.length > 0 && (
                      <button onClick={() => { setIsVaultSelectMode(!isVaultSelectMode); setVaultSelectedIds(new Set()); }} className="text-xs font-bold text-purple-500 uppercase tracking-widest px-3 py-1.5 rounded-lg bg-purple-500/10 active:scale-95 transition-transform">
                        {isVaultSelectMode ? "Cancel" : "Select"}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pb-24">
                  {vaultEntries.length === 0 && <p className="col-span-2 text-center text-sm text-textMuted mt-10">{VAULT_EMPTY_MESSAGE}</p>}
                  {vaultEntries.map(item => {
                    const isSelected = vaultSelectedIds.has(item.id);
                    return (
                      <button key={item.id} onClick={() => isVaultSelectMode ? toggleVaultSelection(item.id) : viewVaultedMedia(item)} aria-label={isVaultSelectMode ? `Select ${item.name}` : `View ${item.name}`} className={`aspect-[3/4] rounded-2xl overflow-hidden bg-bgCard border relative shadow-sm flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-transform ${isSelected ? 'border-purple-500 border-4' : 'border-purple-500/40'}`}>
                        {item.payload.mimeType.startsWith('video') ? <Play className="w-8 h-8 text-purple-500/50 mb-2" aria-hidden="true" /> : <Lock className="w-8 h-8 text-purple-500/50 mb-2" aria-hidden="true" />}
                        <span className="text-[10px] font-mono text-textMuted px-2 truncate max-w-full">{item.name}</span>
                        <span className="text-[10px] font-mono text-textMuted">{new Date(item.timestamp).toLocaleDateString()}</span>
                        {isVaultSelectMode && isSelected && (
                          <div className="absolute inset-0 bg-purple-500/40 flex items-center justify-center backdrop-blur-[2px]">
                            <CheckCircle2 className="w-8 h-8 text-white" aria-hidden="true" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {isVaultSelectMode && vaultSelectedIds.size > 0 && (
                  <div className="absolute bottom-4 left-4 right-4 bg-bgCard border border-borderSubtle rounded-2xl shadow-2xl p-4 flex justify-between items-center z-50">
                    <span className="font-bold text-sm">{vaultSelectedIds.size} Selected</span>
                    <button onClick={handleBatchUnvault} className="px-4 py-2 bg-purple-600 text-white font-bold rounded-lg text-xs shadow-md active:scale-95 transition-transform flex items-center gap-1.5">
                      <Unlock className="w-4 h-4" aria-hidden="true" /> Return to Deck
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* DECRYPTED VAULT VIEWER */}
          {activeDecryptedItem && (
            <div role="dialog" aria-modal="true" aria-label={`Vault preview ${activeDecryptedItem.entry.name}`} className="absolute inset-0 bg-black z-[300] flex flex-col justify-between p-4 backdrop-blur-xl select-none pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
              <div className="flex justify-between items-center z-50">
                <button onClick={closeVaultedMedia} aria-label="Close vault preview" className="px-4 py-2 bg-white/10 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform flex items-center gap-1.5 shadow-lg">
                  <ChevronLeft className="w-5 h-5" aria-hidden="true" /> Back
                </button>
                <div className="flex gap-2">
                  <button onClick={() => unhideSingleFromVault(activeDecryptedItem.entry)} aria-label="Return to gallery deck" title="Return to gallery deck" className="p-2 bg-purple-600 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><Unlock className="w-5 h-5" aria-hidden="true" /></button>
                  <button onClick={handleShareVaultedMedia} aria-label="Share decrypted media" title="Share" className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><Share2 className="w-5 h-5" aria-hidden="true" /></button>
                  <button onClick={() => setZoomScale(z => Math.max(1, z - 0.5))} aria-label="Zoom out" className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><ZoomOut className="w-5 h-5" aria-hidden="true" /></button>
                  <button onClick={() => setZoomScale(z => Math.min(4, z + 0.5))} aria-label="Zoom in" className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><ZoomIn className="w-5 h-5" aria-hidden="true" /></button>
                </div>
              </div>
              <div className="flex-1 flex items-center justify-center overflow-hidden relative">
                {zoomScale === 1 && vaultEntries.length > 1 && (
                  <>
                    <button onClick={() => navigateVaultMedia(-1)} aria-label="Previous vault item" className="absolute left-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform"><ChevronLeft className="w-6 h-6" aria-hidden="true" /></button>
                    <button onClick={() => navigateVaultMedia(1)} aria-label="Next vault item" className="absolute right-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform"><ChevronRight className="w-6 h-6" aria-hidden="true" /></button>
                  </>
                )}
                <motion.div
                  drag={zoomScale > 1 ? true : "x"}
                  dragConstraints={zoomScale > 1 ? { left: -500, right: 500, top: -500, bottom: 500 } : { left: 0, right: 0 }}
                  onDragEnd={(_, info) => {
                    if (zoomScale > 1) return;
                    if (info.offset.x < -100) navigateVaultMedia(1);
                    else if (info.offset.x > 100) navigateVaultMedia(-1);
                  }}
                  className="w-full h-full flex items-center justify-center"
                >
                  {activeDecryptedItem.entry.payload.mimeType.startsWith('video') ? (
                    <video src={activeDecryptedItem.url} controls autoPlay playsInline className="max-w-full max-h-full object-contain" style={{ transform: `scale(${zoomScale})` }} />
                  ) : (
                    <motion.img draggable={false} src={activeDecryptedItem.url} alt={activeDecryptedItem.entry.name} animate={{ scale: zoomScale }} onDoubleClick={(e) => { e.stopPropagation(); setZoomScale(z => z === 1 ? 2.5 : 1); }} className="max-w-full max-h-full object-contain cursor-grab active:cursor-grabbing" />
                  )}
                </motion.div>
              </div>
              <div className="flex justify-center pb-2 z-50">
                <div className="px-5 py-2.5 rounded-full bg-bgCard/20 text-white/70 font-bold text-xs flex items-center gap-2 shadow-lg">
                  <Lock className="w-4 h-4 text-purple-400" aria-hidden="true" /> Stored in Vault &bull; {activeDecryptedItem.entry.album}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
