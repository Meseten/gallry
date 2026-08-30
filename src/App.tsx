import React, { useState, useRef, useEffect } from 'react';
import localforage from 'localforage';
import { App as CapacitorApp } from '@capacitor/app';
import { Share } from '@capacitor/share';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { motion } from 'framer-motion';
import { SwipeCard } from './components/SwipeCard';
import { ChatbotRAG } from './components/ChatbotRAG';
import { useUniversalGallery, type AppMediaItem } from './hooks/useUniversalGallery';
import { useSlidingDeck } from './hooks/useSlidingDeck';
import { encryptMedia, decryptMedia, encryptRecoveryData, decryptRecoveryData, hashPin, type EncryptedPayload } from './lib/cryptoVault';
import { LocalRAGEngine } from './lib/ragEngine';
import type { ProcessedMediaMeta } from './workers/mediaProcessor.worker';
import { GallryMedia } from './lib/GallryMedia';
import { initOnboarding } from './lib/driverConfig';
import {
  Grid, Layers, Trash2, X, Heart, RotateCcw, Lock, Settings, Moon, Sun,
  ShieldCheck, Upload, Star, FolderOpen, ChevronLeft, HelpCircle,
  BarChart3, VolumeX, Volume2, Unlock, Share2, ShieldAlert, CheckCircle2, MessageSquare,
  Play, ZoomIn, ZoomOut
} from 'lucide-react';

interface UndoAction { index: number; direction: 'left' | 'right' | 'up' | 'down'; item: AppMediaItem; }
interface VaultEntry { id: string; name: string; payload: EncryptedPayload; timestamp: number; album: string; }
interface AppStats { swipesCount: number; trashedCount: number; keptCount: number; starredCount: number; freedBytes: number; }

const EMPTY_DECK: AppMediaItem[] = [];
const ragEngineInstance = new LocalRAGEngine();

export default function App() {
  const { albums, isLoaded, isNative, triggerWebFileSelection } = useUniversalGallery();
  
  const [activeTab, setActiveTab] = useState<'albums' | 'swipe' | 'favorites' | 'assistant' | 'bin'>('swipe');
  const [activeAlbumId, setActiveAlbumId] = useState<string | null>(null);
  const currentSwipeDeck = activeAlbumId && albums[activeAlbumId] ? albums[activeAlbumId] : EMPTY_DECK;
  const [currentIndex, setCurrentIndex] = useState(0);
  const activeBlobs = useSlidingDeck(currentSwipeDeck, currentIndex);

  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [trashBin, setTrashBin] = useState<AppMediaItem[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<AppMediaItem[]>([]);

  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => localStorage.getItem('gallry_mode') !== 'light');
  const [accentColor, setAccentColor] = useState<string>(() => localStorage.getItem('gallry_accent') || '#10b981');
  const [muteVideosDefault, setMuteVideosDefault] = useState<boolean>(() => localStorage.getItem('gallry_mute_default') !== 'false');
  const [showSettings, setShowSettings] = useState(false);

  const [stats, setStats] = useState<AppStats>({ swipesCount: 0, trashedCount: 0, keptCount: 0, starredCount: 0, freedBytes: 0 });

  const [showVaultUI, setShowVaultUI] = useState(false);
  const [vaultState, setVaultState] = useState<'SETUP' | 'UNLOCK' | 'RECOVER' | 'UNLOCKED'>('UNLOCK');
  const [vaultEntries, setVaultEntries] = useState<VaultEntry[]>([]);
  const [activeDecryptedItem, setActiveDecryptedItem] = useState<{ id: string; url: string; entry: VaultEntry } | null>(null);
  
  const [pinInput, setPinInput] = useState('');
  const [savedPinHash, setSavedPinHash] = useState<string | null>(null);
  const [activeRawPin, setActiveRawPin] = useState<string | null>(null);
  const [vaultPromptItem, setVaultPromptItem] = useState<AppMediaItem | null>(null);
  
  const [recoveryQuestion, setRecoveryQuestion] = useState('What was the name of your first pet?');
  const [recoveryAnswer, setRecoveryAnswer] = useState('');
  const [encryptedPinPayload, setEncryptedPinPayload] = useState<EncryptedPayload | null>(null);

  const [previewMedia, setPreviewMedia] = useState<{ url: string; item: AppMediaItem } | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);

  const [predictions, setPredictions] = useState<Record<string, 'TRASH' | 'KEEP'>>({});
  const [mediaMetadata, setMediaMetadata] = useState<Record<string, ProcessedMediaMeta>>({});
  
  const pressTimer = useRef<number | null>(null);
  const mlWorkerRef = useRef<Worker | null>(null);
  const mediaWorkerRef = useRef<Worker | null>(null);

  useEffect(() => {
    mlWorkerRef.current = new Worker(new URL('./workers/predictive.worker.ts', import.meta.url), { type: 'module' });
    mediaWorkerRef.current = new Worker(new URL('./workers/mediaProcessor.worker.ts', import.meta.url), { type: 'module' });

    localforage.getItem('gallry_ml_dataset').then(data => mlWorkerRef.current?.postMessage({ type: 'INIT', payload: data }));

    mlWorkerRef.current.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'PREDICTION_RESULT') setPredictions(prev => ({ ...prev, [e.data.id]: e.data.prediction }));
      else if (e.data.type === 'SYNC_DATASET') localforage.setItem('gallry_ml_dataset', e.data.payload);
    };

    mediaWorkerRef.current.onmessage = (e: MessageEvent) => {
      if (e.data.type === 'BATCH_COMPLETED') {
        const results = e.data.payload as ProcessedMediaMeta[];
        setMediaMetadata(prev => {
          const next = { ...prev };
          results.forEach(res => next[res.id] = res);
          return next;
        });
      }
    };

    localforage.getItem<VaultEntry[]>('gallry_secure_vault').then(stored => { if (stored) setVaultEntries(stored); });
    localforage.getItem<EncryptedPayload>('gallry_recovery_payload').then(payload => { if (payload) setEncryptedPinPayload(payload); });
    localforage.getItem<AppMediaItem[]>('gallry_favorites').then(favs => { if (favs) setFavoriteItems(favs); });
    localforage.getItem<AppStats>('gallry_app_stats').then(st => { if (st) setStats(st); });

    const pinHash = localStorage.getItem('gallry_vault_pin_hash');
    const question = localStorage.getItem('gallry_recovery_q');
    if (question) setRecoveryQuestion(question);
    
    if (pinHash) {
      setSavedPinHash(pinHash);
      setVaultState('UNLOCK');
    } else {
      setVaultState('SETUP');
    }

    let backButtonListener: any = null;
    if (isNative) {
      backButtonListener = CapacitorApp.addListener('backButton', () => {
        if (previewMedia) { setPreviewMedia(null); setZoomScale(1); }
        else if (isSelectMode) { setIsSelectMode(false); setSelectedIds(new Set()); }
        else if (activeDecryptedItem) closeVaultedMedia();
        else if (vaultPromptItem) { setVaultPromptItem(null); setPinInput(''); }
        else if (showVaultUI) { setShowVaultUI(false); setVaultState(savedPinHash ? 'UNLOCK' : 'SETUP'); } 
        else if (showSettings) setShowSettings(false);
        else if (activeTab !== 'albums') setActiveTab('albums');
        else CapacitorApp.exitApp();
      });
    }

    return () => { 
      mlWorkerRef.current?.terminate(); 
      mediaWorkerRef.current?.terminate();
      if (backButtonListener) backButtonListener.then((l: any) => l.remove()); 
    };
  }, [isNative, isSelectMode, activeDecryptedItem, previewMedia, showVaultUI, showSettings, activeTab, savedPinHash, vaultPromptItem]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDarkMode);
    root.style.setProperty('--accent-primary', accentColor);
    localStorage.setItem('gallry_mode', isDarkMode ? 'dark' : 'light');
    localStorage.setItem('gallry_accent', accentColor);
    localStorage.setItem('gallry_mute_default', muteVideosDefault ? 'true' : 'false');
  }, [isDarkMode, accentColor, muteVideosDefault]);

  // AUTO LOAD ALBUM AND INDEX RAG & MEDIA WORKER
  useEffect(() => {
    if (isLoaded && Object.keys(albums).length > 0) {
      const allFiles = Object.values(albums).flat();
      ragEngineInstance.indexLibrary(allFiles, mediaMetadata);

      // Send to worker for dHash and Color extraction
      mediaWorkerRef.current?.postMessage({ type: 'PROCESS_BATCH', payload: { items: allFiles.slice(0, 50) } }); // Process in chunks of 50 to avoid memory spike

      if (!activeAlbumId) {
        const savedAlbum = localStorage.getItem('gallry_last_album');
        if (savedAlbum && albums[savedAlbum]) {
          setActiveAlbumId(savedAlbum);
        } else {
          setActiveAlbumId(Object.keys(albums)[0]);
        }
      }
    }
  }, [isLoaded, albums, activeAlbumId, mediaMetadata]);

  useEffect(() => {
    const current = currentSwipeDeck[currentIndex];
    if (current && !predictions[current.id] && mlWorkerRef.current) {
      const prev = currentSwipeDeck[currentIndex - 1];
      const vector = { id: current.id, size: current.size, timeDeltaToPrevious: prev ? Math.abs(current.lastModified - prev.lastModified) : 0, hourOfDay: new Date(current.lastModified).getHours(), isVideo: current.type === 'video' ? 1 : 0 };
      mlWorkerRef.current.postMessage({ type: 'PREDICT', payload: { vector } });
    }
  }, [currentSwipeDeck, currentIndex, predictions]);

  useEffect(() => { if (activeTab === 'swipe' && currentSwipeDeck.length > 0) initOnboarding(); }, [activeTab, currentSwipeDeck.length]);

  const recordStat = (type: 'swipe' | 'trash' | 'keep' | 'star', bytes: number = 0) => {
    setStats(prev => {
      const updated: AppStats = {
        ...prev,
        swipesCount: prev.swipesCount + 1,
        trashedCount: type === 'trash' ? prev.trashedCount + 1 : prev.trashedCount,
        keptCount: type === 'keep' ? prev.keptCount + 1 : prev.keptCount,
        starredCount: type === 'star' ? prev.starredCount + 1 : prev.starredCount,
        freedBytes: prev.freedBytes + bytes,
      };
      localforage.setItem('gallry_app_stats', updated);
      return updated;
    });
  };

  const selectAlbum = (albumName: string) => {
    setActiveAlbumId(albumName);
    localStorage.setItem('gallry_last_album', albumName);
    setCurrentIndex(0);
    setUndoStack([]);
    setActiveTab('swipe');
  };

  const handleShareMedia = async (item: AppMediaItem) => {
    try {
      if (isNative && item.nativeUri) {
        await Share.share({ url: item.nativeUri, dialogTitle: 'Share via Gallry' });
      } else if (navigator.share && item.file) {
        await navigator.share({ files: [item.file], title: 'Share Media' });
      } else {
        alert("Sharing requires native Android deployment for security reasons.");
      }
    } catch (e) {
      console.error("Share failed", e);
    }
  };

  const handleSetupVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinInput.length < 4) return alert('PIN must be at least 4 digits');
    if (recoveryAnswer.length < 3) return alert('Security answer must be at least 3 characters');

    try {
      const payload = await encryptRecoveryData(pinInput, recoveryAnswer);
      const hashedPin = await hashPin(pinInput);

      await localforage.setItem('gallry_recovery_payload', payload);
      localStorage.setItem('gallry_recovery_q', recoveryQuestion);
      localStorage.setItem('gallry_vault_pin_hash', hashedPin);

      setSavedPinHash(hashedPin);
      setActiveRawPin(pinInput);
      setEncryptedPinPayload(payload);
      setVaultState('UNLOCKED');

      setPinInput('');
      setRecoveryAnswer('');
    } catch {
      alert("Failed to initialize security wrapper.");
    }
  };

  const handleVaultAuthentication = async (e: React.FormEvent) => {
    e.preventDefault();
    const hashedAttempt = await hashPin(pinInput);
    if (hashedAttempt === savedPinHash) {
      setActiveRawPin(pinInput);
      setVaultState('UNLOCKED');
      setPinInput('');
    } else {
      alert('Invalid Security PIN');
      setPinInput('');
    }
  };

  const handleVaultPromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const attemptHash = await hashPin(pinInput);
    if (attemptHash === savedPinHash) {
      setActiveRawPin(pinInput);
      if (vaultPromptItem) {
        finalizeVaultEncryption(vaultPromptItem, pinInput);
        setVaultPromptItem(null);
        setCurrentIndex(prev => prev + 1);
      }
      setPinInput('');
    } else {
      alert("Invalid Security PIN");
      setPinInput('');
    }
  };

  const handleRecoverPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!encryptedPinPayload) return alert('No recovery data found.');
    try {
      const recoveredPin = await decryptRecoveryData(encryptedPinPayload, recoveryAnswer);
      alert(`Access Verified. Your Vault PIN is: ${recoveredPin}`);
      setVaultState('UNLOCK');
      setRecoveryAnswer('');
    } catch {
      alert('Incorrect security answer.');
      setRecoveryAnswer('');
    }
  };

  const viewVaultedMedia = async (entry: VaultEntry) => {
    if (!activeRawPin) return alert("Session expired. Please unlock the vault again.");
    try {
      if (activeDecryptedItem) URL.revokeObjectURL(activeDecryptedItem.url);
      const url = await decryptMedia(entry.payload, activeRawPin);
      setActiveDecryptedItem({ id: entry.id, url, entry });
    } catch {
      alert("Failed to decrypt media. Integrity compromised.");
    }
  };

  const unhideFromVault = async (entry: VaultEntry) => {
    if (!window.confirm("Unhide this file and remove it from the secure vault?")) return;
    try {
      const updated = vaultEntries.filter(i => i.id !== entry.id);
      setVaultEntries(updated);
      await localforage.setItem('gallry_secure_vault', updated);
      closeVaultedMedia();
      alert("Media successfully removed from vault.");
    } catch {
      alert("Failed to unhide file.");
    }
  };

  const closeVaultedMedia = () => {
    if (activeDecryptedItem) URL.revokeObjectURL(activeDecryptedItem.url);
    setActiveDecryptedItem(null);
    setZoomScale(1);
  };

  const finalizeVaultEncryption = async (item: AppMediaItem, validPin: string) => {
    let targetFile = item.file;
    if (!targetFile && item.fallbackUrl) {
      const response = await fetch(item.fallbackUrl);
      targetFile = new File([await response.blob()], `${item.id}.${item.type === 'video' ? 'mp4' : 'jpg'}`, { type: item.type === 'video' ? 'video/mp4' : 'image/jpeg' });
    }
    if (targetFile) {
      const payload = await encryptMedia(targetFile, validPin);
      const updated = [...vaultEntries, { id: item.id, name: targetFile.name, payload, timestamp: Date.now(), album: item.album }];
      setVaultEntries(updated);
      await localforage.setItem('gallry_secure_vault', updated);
    }
  };

  const executeSwipeLogic = async (item: AppMediaItem, direction: 'left' | 'right' | 'up' | 'down') => {
    setUndoStack(prev => [...prev, { index: currentIndex, direction, item }]);
    const prev = currentSwipeDeck[currentIndex - 1];
    const vector = { id: item.id, size: item.size, timeDeltaToPrevious: prev ? Math.abs(item.lastModified - prev.lastModified) : 0, hourOfDay: new Date(item.lastModified).getHours(), isVideo: item.type === 'video' ? 1 : 0 };

    if (direction === 'left') {
      setTrashBin(prev => [...prev, item]);
      recordStat('trash', item.size);
      mlWorkerRef.current?.postMessage({ type: 'TRAIN', payload: { vector, label: 'TRASH' } });
    } else if (direction === 'right') {
      recordStat('keep');
      mlWorkerRef.current?.postMessage({ type: 'TRAIN', payload: { vector, label: 'KEEP' } });
    } else if (direction === 'up') {
      const updatedFavs = [...favoriteItems.filter(f => f.id !== item.id), item];
      setFavoriteItems(updatedFavs);
      localforage.setItem('gallry_favorites', updatedFavs);
      recordStat('star');
      mlWorkerRef.current?.postMessage({ type: 'TRAIN', payload: { vector, label: 'KEEP' } });
    } else if (direction === 'down') {
      if (!savedPinHash) {
        setShowVaultUI(true);
        setVaultState('SETUP');
        return;
      }
      if (!activeRawPin) {
        setVaultPromptItem(item);
        return; 
      }
      finalizeVaultEncryption(item, activeRawPin);
    }
    setCurrentIndex(prev => prev + 1);
  };

  const handleUndo = async () => {
    if (undoStack.length === 0) return;
    await Haptics.impact({ style: ImpactStyle.Light });
    const lastAction = undoStack[undoStack.length - 1];
    setUndoStack(prev => prev.slice(0, -1));
    setCurrentIndex(lastAction.index);

    if (lastAction.direction === 'left') {
      setTrashBin(prev => prev.filter(i => i.id !== lastAction.item.id));
    } else if (lastAction.direction === 'up') {
      const updatedFavs = favoriteItems.filter(i => i.id !== lastAction.item.id);
      setFavoriteItems(updatedFavs);
      localforage.setItem('gallry_favorites', updatedFavs);
    } else if (lastAction.direction === 'down') {
      const updated = vaultEntries.filter(i => i.id !== lastAction.item.id);
      setVaultEntries(updated);
      localforage.setItem('gallry_secure_vault', updated);
    }
  };

  const commitTrashNative = async () => {
    const itemsToDelete = isSelectMode ? trashBin.filter(item => selectedIds.has(item.id)) : trashBin;
    if (itemsToDelete.length === 0) return;

    if (isNative) {
      try {
        const uris = itemsToDelete.map(t => t.nativeUri).filter(Boolean) as string[];
        if (uris.length > 0) {
          await GallryMedia.batchTrash({ uris });
          const trashedIds = new Set(itemsToDelete.map(t => t.id));
          if (activeAlbumId && albums[activeAlbumId]) {
            albums[activeAlbumId] = albums[activeAlbumId].filter(item => !trashedIds.has(item.id));
          }
          setTrashBin(prev => prev.filter(item => !trashedIds.has(item.id)));
          setIsSelectMode(false);
          setSelectedIds(new Set());
        }
      } catch (err) {
        alert("Deletion cancelled or denied by Android OS. Ensure you grant permission when prompted.");
      }
    } else {
      const trashedIds = new Set(itemsToDelete.map(t => t.id));
      setTrashBin(prev => prev.filter(item => !trashedIds.has(item.id)));
      setIsSelectMode(false);
      setSelectedIds(new Set());
      alert("Selected items cleared from bin.");
    }
  };

  const handleBatchUnfavorite = () => {
    if (selectedIds.size === 0) return;
    const updatedFavs = favoriteItems.filter(item => !selectedIds.has(item.id));
    setFavoriteItems(updatedFavs);
    localforage.setItem('gallry_favorites', updatedFavs);
    setIsSelectMode(false);
    setSelectedIds(new Set());
  };

  const handleBatchRestoreTrash = () => {
    if (selectedIds.size === 0) return;
    setTrashBin(prev => prev.filter(item => !selectedIds.has(item.id)));
    setIsSelectMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelection = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectMediaFromAssistant = (item: AppMediaItem) => {
    if (albums[item.album]) {
      setActiveAlbumId(item.album);
      const idx = albums[item.album].findIndex(m => m.id === item.id);
      setCurrentIndex(idx !== -1 ? idx : 0);
      setActiveTab('swipe');
    }
  };

  const currentItem = currentSwipeDeck[currentIndex];
  const nextItem = currentSwipeDeck[currentIndex + 1];

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-bgBase text-textMain overflow-hidden select-none">
      
      {/* 1. APP HEADER WITH SAFE AREA */}
      <header className="h-16 shrink-0 flex justify-between items-center px-6 z-40 bg-bgBase border-b border-borderSubtle pt-[max(env(safe-area-inset-top),0.5rem)] box-content">
        <div
          id="gallry-logo"
          className="cursor-pointer flex items-center gap-2.5"
          onPointerDown={() => pressTimer.current = window.setTimeout(() => { setShowVaultUI(true); Haptics.impact({ style: ImpactStyle.Light }); }, 1000)}
          onPointerUp={() => { if (pressTimer.current) clearTimeout(pressTimer.current); }}
          onPointerLeave={() => { if (pressTimer.current) clearTimeout(pressTimer.current); }}
        >
          <img src="/logo.svg" alt="Gallry Logo" className="w-8 h-8" />
          <h1 className="text-2xl font-black tracking-tight">Gallry<span className="text-accent">.</span></h1>
        </div>
        <button onClick={() => setShowSettings(true)} className="p-2.5 rounded-full bg-bgCard border border-borderSubtle active:scale-95 transition-transform">
          <Settings className="w-5 h-5 text-textMain" />
        </button>
      </header>

      {/* SETTINGS MODAL */}
      {showSettings && (
        <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-6 backdrop-blur-sm">
          <div className="bg-bgCard border border-borderSubtle rounded-3xl p-6 w-full max-w-sm max-h-[85vh] overflow-y-auto shadow-2xl flex flex-col gap-5 relative">
            <button onClick={() => setShowSettings(false)} className="absolute top-4 right-4 p-2 bg-bgBase rounded-full border border-borderSubtle">
              <X className="w-4 h-4 text-textMain" />
            </button>
            <h2 className="text-lg font-black tracking-tight border-b border-borderSubtle pb-3 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-accent" /> Dashboard
            </h2>

            <div className="bg-bgBase border border-borderSubtle rounded-2xl p-4 flex flex-col gap-2.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted">Cleaned Storage Metrics</span>
              <div className="grid grid-cols-2 gap-3 text-center">
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-lg font-black text-accent">{(stats.freedBytes / (1024 * 1024)).toFixed(1)} MB</div>
                  <div className="text-[9px] font-bold text-textMuted uppercase">Space Cleared</div>
                </div>
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-lg font-black">{stats.swipesCount}</div>
                  <div className="text-[9px] font-bold text-textMuted uppercase">Total Swipes</div>
                </div>
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-lg font-black text-blue-500">{stats.starredCount}</div>
                  <div className="text-[9px] font-bold text-textMuted uppercase">Favorited</div>
                </div>
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-lg font-black text-purple-500">{vaultEntries.length}</div>
                  <div className="text-[9px] font-bold text-textMuted uppercase">Encrypted Files</div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-borderSubtle pt-3">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted mb-1">App Preferences</span>
              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Appearance Theme</span>
                <button onClick={() => setIsDarkMode(!isDarkMode)} className="p-2.5 bg-bgBase rounded-xl border border-borderSubtle active:scale-95 transition-transform">
                  {isDarkMode ? <Moon className="w-5 h-5 text-accent" /> : <Sun className="w-5 h-5 text-accent" />}
                </button>
              </div>

              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Default Video Sound</span>
                <button onClick={() => setMuteVideosDefault(!muteVideosDefault)} className="p-2.5 bg-bgBase rounded-xl border border-borderSubtle active:scale-95 transition-transform">
                  {muteVideosDefault ? <VolumeX className="w-5 h-5 text-red-400" /> : <Volume2 className="w-5 h-5 text-accent" />}
                </button>
              </div>

              <div className="flex justify-between items-center">
                <span className="font-bold text-xs">Accent Color</span>
                <input type="color" value={accentColor} onChange={e => setAccentColor(e.target.value)} className="w-10 h-10 rounded-xl cursor-pointer bg-transparent border-0 p-0" />
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-borderSubtle pt-3">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1.5"><ShieldAlert className="w-3.5 h-3.5"/> Data & Privacy</span>
              <p className="text-[10px] text-textMuted leading-snug">Gallry is 100% offline. Media, AI algorithms, and AES-GCM Vault keys are stored strictly on your local device. Installing an APK update will retain all your files and settings.</p>
              <button onClick={() => {
                  if(window.confirm("Reset all statistics and erase AI machine learning data?")) {
                    setStats({swipesCount: 0, trashedCount: 0, keptCount: 0, starredCount: 0, freedBytes: 0});
                    localforage.setItem('gallry_app_stats', null);
                    localforage.setItem('gallry_ml_dataset', null);
                  }
                }} className="w-full py-3 rounded-xl font-bold bg-bgBase border border-borderSubtle text-red-500 flex justify-center items-center gap-2 active:scale-95 transition-transform text-xs mt-2">
                <RotateCcw className="w-4 h-4" /> Reset AI & Statistics
              </button>
            </div>

            {!isNative && (
              <button onClick={() => { triggerWebFileSelection(); setShowSettings(false); }} className="w-full py-3 rounded-xl font-bold bg-accent text-white flex justify-center items-center gap-2 active:scale-95 transition-transform">
                <Upload className="w-4 h-4" /> Import Web Directory
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. MAIN BODY VIEW */}
      <main className="flex-1 w-full relative flex flex-col overflow-hidden px-4 py-2">
        {activeTab === 'albums' && (
          <div className="h-full overflow-y-auto pb-4 pt-2 px-2">
            <h2 className="text-2xl font-black mb-6">Device Folders</h2>
            {Object.keys(albums).length === 0 ? (
               <div className="flex flex-col items-center justify-center h-64 opacity-50 text-center">
                 <FolderOpen className="w-12 h-12 mb-3" />
                 <p className="font-bold uppercase tracking-widest text-xs">No Folders Found</p>
                 {!isNative && <button onClick={triggerWebFileSelection} className="mt-4 px-6 py-2 bg-accent text-white rounded-lg font-bold">Import Local Directory</button>}
               </div>
            ) : (
              <div className="grid grid-cols-2 gap-4">
                {Object.entries(albums).map(([name, items]) => (
                  <div key={name} onClick={() => selectAlbum(name)} className="cursor-pointer group">
                    <div className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle overflow-hidden mb-2 relative shadow-sm group-active:scale-95 transition-transform">
                      {items[0]?.type === 'video' ? (
                        <video src={items[0].fallbackUrl || (items[0].file ? URL.createObjectURL(items[0].file) : '')} className="w-full h-full object-cover" />
                      ) : (
                        <img src={items[0]?.fallbackUrl || (items[0].file ? URL.createObjectURL(items[0].file) : '')} className="w-full h-full object-cover" alt={name} />
                      )}
                      <div className="absolute inset-0 bg-black/20" />
                      <div className="absolute bottom-3 left-3 bg-black/60 backdrop-blur-md text-white text-[10px] font-black px-2 py-1 rounded-md">{items.length} files</div>
                    </div>
                    <h3 className="font-bold text-sm truncate mt-1">{name}</h3>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'swipe' && (
          <div className="flex-1 relative w-full max-w-md mx-auto" id="swipe-deck-area">
            {activeAlbumId && (
              <button onClick={() => setActiveTab('albums')} className="absolute -top-12 left-0 flex items-center gap-1 text-textMuted font-bold text-sm z-50 hover:text-textMain">
                <ChevronLeft className="w-5 h-5"/> {activeAlbumId}
              </button>
            )}
            {currentItem && activeBlobs[currentItem.id] ? (
              <>
                {nextItem && activeBlobs[nextItem.id] && (
                  <SwipeCard
                    isFront={false}
                    item={nextItem}
                    blobUrl={activeBlobs[nextItem.id]}
                    prediction={predictions[nextItem.id]}
                    mediaMeta={mediaMetadata[nextItem.id]}
                    isMutedDefault={muteVideosDefault}
                    onSwipe={executeSwipeLogic}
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
                  isMutedDefault={muteVideosDefault}
                  onSwipe={executeSwipeLogic}
                  onShare={handleShareMedia}
                />
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-6">
                <div className="w-20 h-20 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center mb-4 shadow-sm">
                  <FolderOpen className="w-10 h-10 text-accent" />
                </div>
                <h3 className="text-lg font-black tracking-tight mb-1">{activeAlbumId ? "Album Complete" : "No Album Selected"}</h3>
                <p className="text-xs text-textMuted max-w-xs mb-6">{activeAlbumId ? "You have organized all media in this folder." : "Navigate to the Folders tab to pick an album."}</p>
                <button onClick={() => setActiveTab('albums')} className="px-6 py-3.5 rounded-xl font-bold bg-accent text-white flex items-center gap-2 shadow-lg active:scale-95 transition-transform">
                  Browse Device Folders
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === 'favorites' && (
          <div className="h-full flex flex-col">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-black tracking-tight flex items-center gap-2">
                <Star className="w-5 h-5 text-blue-500 fill-current" /> Favorites ({favoriteItems.length})
              </h2>
              {favoriteItems.length > 0 && (
                <button onClick={() => { setIsSelectMode(!isSelectMode); setSelectedIds(new Set()); }} className="text-xs font-bold text-accent uppercase tracking-widest px-3 py-1.5 rounded-lg bg-accent/10 active:scale-95 transition-transform">
                  {isSelectMode ? "Cancel" : "Select"}
                </button>
              )}
            </div>
            
            <div className="flex-1 overflow-y-auto pb-24">
              {favoriteItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-64 text-textMuted opacity-60 text-center">
                  <Star className="w-12 h-12 mb-2" />
                  <p className="text-xs font-bold uppercase tracking-wider">Swipe up to add favorites</p>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {favoriteItems.map(item => {
                    const url = item.fallbackUrl || (item.file ? URL.createObjectURL(item.file) : '');
                    const isSelected = selectedIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        onClick={() => isSelectMode ? toggleSelection(item.id) : setPreviewMedia({ url, item })}
                        className={`aspect-square rounded-xl overflow-hidden bg-bgCard border relative cursor-pointer active:scale-95 transition-transform ${isSelected ? 'border-accent border-4' : 'border-blue-500/30'}`}
                      >
                        {item.type === 'video' ? <video src={url} className="w-full h-full object-cover" /> : <img src={url} className="w-full h-full object-cover" alt="" />}
                        {isSelectMode && isSelected && (
                          <div className="absolute inset-0 bg-accent/40 flex items-center justify-center backdrop-blur-[2px]">
                            <CheckCircle2 className="w-8 h-8 text-white" />
                          </div>
                        )}
                      </div>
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

        {activeTab === 'assistant' && (
          <ChatbotRAG
            ragEngine={ragEngineInstance}
            onSelectMedia={handleSelectMediaFromAssistant}
          />
        )}

        {activeTab === 'bin' && (
          <div className="h-full flex flex-col">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-black tracking-tight">Trash ({trashBin.length})</h2>
              {trashBin.length > 0 && (
                <button onClick={() => { setIsSelectMode(!isSelectMode); setSelectedIds(new Set()); }} className="text-xs font-bold text-accent uppercase tracking-widest px-3 py-1.5 rounded-lg bg-accent/10 active:scale-95 transition-transform">
                  {isSelectMode ? "Cancel" : "Select"}
                </button>
              )}
            </div>
            
            <div className="flex-1 overflow-y-auto pb-24">
              {trashBin.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-64 text-textMuted opacity-60 text-center">
                  <Trash2 className="w-12 h-12 mb-2" />
                  <p className="text-xs font-bold uppercase tracking-wider">Trash Bin is Empty</p>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {trashBin.map(item => {
                    const url = item.fallbackUrl || (item.file ? URL.createObjectURL(item.file) : '');
                    const isSelected = selectedIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        onClick={() => isSelectMode ? toggleSelection(item.id) : null}
                        className={`aspect-square rounded-xl overflow-hidden bg-bgCard border relative ${isSelectMode ? 'cursor-pointer active:scale-95 transition-transform' : 'opacity-70'} ${isSelected ? 'border-accent border-4' : 'border-red-500/30'}`}
                      >
                        <img src={url} className="w-full h-full object-cover" alt="" />
                        {isSelectMode && isSelected && (
                          <div className="absolute inset-0 bg-accent/40 flex items-center justify-center backdrop-blur-[2px]">
                            <CheckCircle2 className="w-8 h-8 text-white" />
                          </div>
                        )}
                      </div>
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
                  <button onClick={commitTrashNative} className="px-4 py-2 bg-red-500 text-white font-bold rounded-lg text-xs shadow-md active:scale-95 transition-transform">
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              !isSelectMode && trashBin.length > 0 && (
                <div className="absolute bottom-4 left-4 right-4 z-50">
                  <button onClick={commitTrashNative} className="w-full py-3.5 bg-red-500 text-white rounded-xl font-bold text-sm uppercase tracking-widest shadow-xl active:scale-95 transition-transform">
                    {isNative ? "Empty All from Device" : "Clear All Bin"}
                  </button>
                </div>
              )
            )}
          </div>
        )}
      </main>

      {/* 3. ACTION DOCK */}
      {activeTab === 'swipe' && (
        <div id="action-dock" className="h-20 shrink-0 flex justify-center items-center gap-3 px-4 z-40 bg-bgBase relative pb-[max(env(safe-area-inset-bottom),0.5rem)] box-content">
          <button onClick={() => { handleUndo(); Haptics.impact({ style: ImpactStyle.Light }); }} disabled={undoStack.length === 0} className="w-12 h-12 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center disabled:opacity-30 active:scale-95 transition-transform shadow-md">
            <RotateCcw className="w-5 h-5 stroke-[2.5] text-textMuted" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'left'); Haptics.impact({ style: ImpactStyle.Light }); }} className="w-16 h-16 rounded-full bg-bgCard border-2 border-red-500 text-red-500 flex items-center justify-center active:scale-95 transition-transform shadow-lg">
            <X className="w-8 h-8 stroke-[3]" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'up'); Haptics.impact({ style: ImpactStyle.Light }); }} className="w-12 h-12 rounded-full bg-bgCard border border-blue-500 text-blue-500 flex items-center justify-center active:scale-95 transition-transform shadow-md">
            <Star className="w-5 h-5 stroke-[2.5] fill-current" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'right'); Haptics.impact({ style: ImpactStyle.Light }); }} className="w-16 h-16 rounded-full bg-bgCard border-2 border-accent text-accent flex items-center justify-center active:scale-95 transition-transform shadow-lg">
            <Heart className="w-7 h-7 stroke-[3] fill-current" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'down'); Haptics.impact({ style: ImpactStyle.Light }); }} className="w-12 h-12 rounded-full bg-bgCard border border-purple-500 text-purple-500 flex items-center justify-center active:scale-95 transition-transform shadow-md">
            <Lock className="w-5 h-5 stroke-[2.5]" />
          </button>
        </div>
      )}

      {/* 4. FOOTER NAVIGATION */}
      <footer className="h-16 shrink-0 bg-bgCard border-t border-borderSubtle flex justify-around items-center px-6 z-40 pb-[max(env(safe-area-inset-bottom),0.5rem)] box-content">
        <button onClick={() => { setIsSelectMode(false); setActiveTab('albums'); Haptics.impact({ style: ImpactStyle.Light }); }} className={`p-2 transition-colors ${activeTab === 'albums' ? 'text-accent' : 'text-textMuted'}`}>
          <Grid className="w-6 h-6" />
        </button>
        <button onClick={() => { setIsSelectMode(false); setActiveTab('swipe'); Haptics.impact({ style: ImpactStyle.Light }); }} className={`p-2 transition-colors ${activeTab === 'swipe' ? 'text-accent' : 'text-textMuted'}`}>
          <Layers className="w-6 h-6" />
        </button>
        <button id="nav-assistant" onClick={() => { setIsSelectMode(false); setActiveTab('assistant'); Haptics.impact({ style: ImpactStyle.Light }); }} className={`p-2 transition-colors ${activeTab === 'assistant' ? 'text-accent' : 'text-textMuted'}`}>
          <MessageSquare className="w-6 h-6" />
        </button>
        <button onClick={() => { setIsSelectMode(false); setActiveTab('favorites'); Haptics.impact({ style: ImpactStyle.Light }); }} className={`p-2 transition-colors ${activeTab === 'favorites' ? 'text-blue-500' : 'text-textMuted'}`}>
          <Star className="w-6 h-6 fill-current" />
        </button>
        <button onClick={() => { setIsSelectMode(false); setActiveTab('bin'); Haptics.impact({ style: ImpactStyle.Light }); }} className={`p-2 transition-colors ${activeTab === 'bin' ? 'text-red-500' : 'text-textMuted'}`}>
          <Trash2 className="w-6 h-6" />
        </button>
      </footer>

      {/* 5. LIGHTBOX & ZOOM PREVIEW FOR FAVORITES */}
      {previewMedia && (
        <div className="fixed inset-0 bg-black/95 z-[300] flex flex-col justify-between p-4 backdrop-blur-xl select-none pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
          <div className="flex justify-between items-center z-50">
            <div className="text-white text-xs font-bold opacity-75">{previewMedia.item.album} &bull; {(previewMedia.item.size / (1024 * 1024)).toFixed(1)} MB</div>
            <div className="flex gap-2">
              <button
                onClick={() => setZoomScale(prev => Math.max(1, prev - 0.5))}
                className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"
                title="Zoom Out"
              >
                <ZoomOut className="w-5 h-5" />
              </button>
              <button
                onClick={() => setZoomScale(prev => Math.min(4, prev + 0.5))}
                className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"
                title="Zoom In"
              >
                <ZoomIn className="w-5 h-5" />
              </button>
              <button onClick={() => { setPreviewMedia(null); setZoomScale(1); }} className="p-2 bg-red-500/80 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center overflow-hidden relative">
            <motion.div drag={zoomScale > 1} dragConstraints={{ left: -500, right: 500, top: -500, bottom: 500 }} className="w-full h-full flex items-center justify-center">
              {previewMedia.item.type === 'video' ? (
                <video src={previewMedia.url} controls autoPlay className="max-w-full max-h-full object-contain" style={{ transform: `scale(${zoomScale})` }} />
              ) : (
                <motion.img
                  src={previewMedia.url}
                  animate={{ scale: zoomScale }}
                  onDoubleClick={() => setZoomScale(z => z === 1 ? 2.5 : 1)}
                  className="max-w-full max-h-full object-contain cursor-grab active:cursor-grabbing"
                  alt=""
                />
              )}
            </motion.div>
          </div>
          <div className="flex justify-center pb-2 z-50">
            <button onClick={() => handleShareMedia(previewMedia.item)} className="px-5 py-2.5 rounded-full bg-accent text-white font-bold text-xs flex items-center gap-2 shadow-lg">
              <Share2 className="w-4 h-4" /> Share Media
            </button>
          </div>
        </div>
      )}

      {/* QUICK VAULT PIN OVERLAY */}
      {vaultPromptItem && (
        <div className="fixed inset-0 z-[500] bg-black/90 backdrop-blur-2xl flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-sm flex flex-col items-center">
            <div className="w-20 h-20 bg-purple-500/20 rounded-full flex items-center justify-center mb-6 border border-purple-500/50 shadow-[0_0_30px_rgba(168,85,247,0.4)]">
              <Lock className="w-10 h-10 text-purple-400" />
            </div>
            <h3 className="text-2xl font-black text-white mb-2 tracking-tight">Secure Vault</h3>
            <p className="text-sm text-textMuted text-center mb-8 px-4 leading-relaxed">Enter your PIN to encrypt and hide this media permanently from your device gallery.</p>
            <form onSubmit={handleVaultPromptSubmit} className="w-full">
              <input type="password" value={pinInput} onChange={e=>setPinInput(e.target.value)} placeholder="****" maxLength={8} className="w-full bg-white/5 border border-white/20 rounded-2xl py-4 px-4 text-center text-white font-black text-2xl tracking-[0.5em] mb-6 outline-none focus:border-purple-400 focus:bg-white/10 transition-all" autoFocus />
              <div className="flex gap-3 w-full">
                <button type="button" onClick={() => { setVaultPromptItem(null); setPinInput(''); }} className="w-1/3 py-4 rounded-xl font-bold bg-white/10 text-white/70 active:scale-95 transition-transform text-sm">Cancel</button>
                <button type="submit" className="w-2/3 py-4 rounded-xl font-bold text-white bg-purple-600 shadow-[0_4px_20px_rgba(147,51,234,0.5)] active:scale-95 transition-transform flex justify-center items-center gap-2 text-sm"><Lock className="w-4 h-4"/> Encrypt</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MAIN VAULT HUB */}
      {showVaultUI && (
        <div className="fixed inset-0 z-[200] bg-bgBase flex flex-col px-6 py-4">
          <header className="h-14 shrink-0 flex justify-between items-center mb-4 pt-[max(env(safe-area-inset-top),0.5rem)] box-content">
            <h1 className="text-xl font-black">Vault<span className="text-purple-500">.</span></h1>
            <button onClick={() => { setShowVaultUI(false); setVaultState(savedPinHash ? 'UNLOCK' : 'SETUP'); closeVaultedMedia(); }} className="p-2 bg-bgCard rounded-full border border-borderSubtle">
              <X className="w-5 h-5 text-textMain" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto">
            {vaultState === 'SETUP' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <ShieldCheck className="w-12 h-12 mb-4 text-purple-500" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-1">Initialize Vault</h2>
                <p className="text-xs text-textMuted mb-6">Set a PIN and a security question to protect your files.</p>
                <form onSubmit={handleSetupVault} className="w-full">
                  <input type="password" placeholder="4-Digit PIN" value={pinInput} onChange={e => setPinInput(e.target.value)} maxLength={8} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-center font-bold tracking-[0.5em] mb-4 text-textMain outline-none focus:border-purple-500" required />
                  <input type="text" placeholder="Security Question (e.g. First pet?)" value={recoveryQuestion} onChange={e => setRecoveryQuestion(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-2 text-textMain outline-none focus:border-purple-500" required />
                  <input type="text" placeholder="Security Answer" value={recoveryAnswer} onChange={e => setRecoveryAnswer(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-6 text-textMain outline-none focus:border-purple-500" required />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform">Secure Vault</button>
                </form>
              </div>
            )}

            {vaultState === 'UNLOCK' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <Lock className="w-12 h-12 mb-4 text-purple-500" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-6">Enter PIN</h2>
                <form onSubmit={handleVaultAuthentication} className="w-full">
                  <input type="password" placeholder="****" value={pinInput} onChange={e => setPinInput(e.target.value)} maxLength={8} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3.5 px-4 text-center font-bold tracking-[0.5em] mb-4 text-textMain outline-none focus:border-purple-500" autoFocus />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform mb-4">Unlock</button>
                  <button type="button" onClick={() => setVaultState('RECOVER')} className="text-xs font-bold text-textMuted underline uppercase tracking-widest">Forgot PIN?</button>
                </form>
              </div>
            )}

            {vaultState === 'RECOVER' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <HelpCircle className="w-12 h-12 mb-4 text-purple-500" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-2">Recover Access</h2>
                <p className="text-sm font-medium text-textMain mb-6">"{recoveryQuestion}"</p>
                <form onSubmit={handleRecoverPin} className="w-full">
                  <input type="text" placeholder="Answer..." value={recoveryAnswer} onChange={e => setRecoveryAnswer(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3.5 px-4 text-center font-bold mb-4 text-textMain outline-none focus:border-purple-500" required />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform mb-4">Reveal PIN</button>
                  <button type="button" onClick={() => setVaultState('UNLOCK')} className="text-xs font-bold text-textMuted underline uppercase tracking-widest">Cancel</button>
                </form>
              </div>
            )}

            {vaultState === 'UNLOCKED' && (
              <div className="grid grid-cols-2 gap-3 py-4">
                {vaultEntries.length === 0 && <p className="col-span-2 text-center text-sm text-textMuted mt-10">Vault is empty.</p>}
                {vaultEntries.map(item => (
                  <div key={item.id} onClick={() => viewVaultedMedia(item)} className="aspect-[3/4] rounded-2xl overflow-hidden bg-bgCard border border-purple-500/40 relative shadow-sm flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-transform">
                    {item.payload.mimeType.startsWith('video') ? <Play className="w-8 h-8 text-purple-500/50 mb-2" /> : <Lock className="w-8 h-8 text-purple-500/50 mb-2" />}
                    <span className="text-[10px] font-mono text-textMuted">{new Date(item.timestamp).toLocaleDateString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* DECRYPTED VAULT VIEWER WITH UNHIDE OPTION */}
          {activeDecryptedItem && (
            <div className="absolute inset-0 bg-black z-[300] flex flex-col justify-between p-4 backdrop-blur-xl select-none pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
              <div className="flex justify-between items-center z-50">
                <button onClick={() => unhideFromVault(activeDecryptedItem.entry)} className="px-4 py-2 bg-purple-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg active:scale-95 transition-transform">
                  <Unlock className="w-4 h-4" /> Unhide from Vault
                </button>
                <div className="flex gap-2">
                  <button onClick={() => setZoomScale(z => Math.max(1, z - 0.5))} className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><ZoomOut className="w-5 h-5" /></button>
                  <button onClick={() => setZoomScale(z => Math.min(4, z + 0.5))} className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><ZoomIn className="w-5 h-5" /></button>
                  <button onClick={closeVaultedMedia} className="p-2 bg-red-500/80 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 flex items-center justify-center overflow-hidden">
                <motion.div drag={zoomScale > 1} dragConstraints={{ left: -500, right: 500, top: -500, bottom: 500 }} className="w-full h-full flex items-center justify-center">
                  {activeDecryptedItem.entry.payload.mimeType.startsWith('video') ? (
                    <video src={activeDecryptedItem.url} controls autoPlay className="max-w-full max-h-full object-contain" style={{ transform: `scale(${zoomScale})` }} />
                  ) : (
                    <motion.img src={activeDecryptedItem.url} animate={{ scale: zoomScale }} onDoubleClick={() => setZoomScale(z => z === 1 ? 2.5 : 1)} className="max-w-full max-h-full object-contain cursor-grab active:cursor-grabbing" alt="Decrypted Media" />
                  )}
                </motion.div>
              </div>
              <div className="flex justify-center pb-2 z-50">
                <div className="px-5 py-2.5 rounded-full bg-bgCard/20 text-white/70 font-bold text-xs flex items-center gap-2 shadow-lg">
                  <Lock className="w-4 h-4 text-purple-400" /> Stored in Vault &bull; {activeDecryptedItem.entry.album}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}