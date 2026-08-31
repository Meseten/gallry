import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import localforage from 'localforage';
import { App as CapacitorApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { motion, AnimatePresence } from 'framer-motion';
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
  Play, ZoomIn, ZoomOut, CheckSquare, Square, Delete, Shield, ChevronRight, KeyRound,
  Camera, Film, HardDrive, Cpu
} from 'lucide-react';

interface UndoAction { index: number; direction: 'left' | 'right' | 'up' | 'down'; item: AppMediaItem; }
interface VaultEntry { id: string; name: string; payload: EncryptedPayload; timestamp: number; album: string; }
interface AppStats { swipesCount: number; trashedCount: number; keptCount: number; starredCount: number; freedBytes: number; }
interface ToastNotif { id: string; text: string; type: 'success' | 'error' | 'info'; }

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

  // Multi-Select Engine
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Toast System
  const [toasts, setToasts] = useState<ToastNotif[]>([]);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => localStorage.getItem('gallry_mode') !== 'light');
  const [accentColor, setAccentColor] = useState<string>(() => localStorage.getItem('gallry_accent') || '#10b981');
  const [muteVideosDefault, setMuteVideosDefault] = useState<boolean>(() => localStorage.getItem('gallry_mute_default') !== 'false');
  const [showSettings, setShowSettings] = useState(false);

  const [stats, setStats] = useState<AppStats>({ swipesCount: 0, trashedCount: 0, keptCount: 0, starredCount: 0, freedBytes: 0 });

  // 3-Step Modern Vault State
  const [showVaultUI, setShowVaultUI] = useState(false);
  const [vaultState, setVaultState] = useState<'SETUP_PIN' | 'SETUP_RECOVERY' | 'UNLOCK' | 'RECOVER' | 'UNLOCKED' | 'CHANGE_AUTH'>('UNLOCK');
  const [vaultEntries, setVaultEntries] = useState<VaultEntry[]>([]);
  const [activeDecryptedItem, setActiveDecryptedItem] = useState<{ id: string; url: string; entry: VaultEntry } | null>(null);
  
  const [isVaultSelectMode, setIsVaultSelectMode] = useState(false);
  const [vaultSelectedIds, setVaultSelectedIds] = useState<Set<string>>(new Set());

  const [pinDigits, setPinDigits] = useState<string>('');
  const [savedPinHash, setSavedPinHash] = useState<string | null>(null);
  const [activeRawPin, setActiveRawPin] = useState<string | null>(null);
  const [vaultPromptItem, setVaultPromptItem] = useState<AppMediaItem | null>(null);
  
  const [recoveryQuestion, setRecoveryQuestion] = useState('What was the name of your first pet?');
  const [recoveryAnswer, setRecoveryAnswer] = useState('');
  const [encryptedPinPayload, setEncryptedPinPayload] = useState<EncryptedPayload | null>(null);

  // Vault Re-Encryption State
  const [newPinInput, setNewPinInput] = useState('');
  const [newRecoveryQ, setNewRecoveryQ] = useState('');
  const [newRecoveryA, setNewRecoveryA] = useState('');
  const [isProcessingVault, setIsProcessingVault] = useState(false);

  const [previewMedia, setPreviewMedia] = useState<{ url: string; item: AppMediaItem } | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);

  const [predictions, setPredictions] = useState<Record<string, 'TRASH' | 'KEEP'>>({});
  const [mediaMetadata, setMediaMetadata] = useState<Record<string, ProcessedMediaMeta>>({});
  
  const pressTimer = useRef<number | null>(null);
  const mlWorkerRef = useRef<Worker | null>(null);
  const mediaWorkerRef = useRef<Worker | null>(null);

  const showToast = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts(prev => [...prev, { id, text, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3200);
  }, []);

  // Compute Expanded Gallery Analytics (100% Discreet - Zero Vault Mentions)
  const galleryMetrics = useMemo(() => {
    const allFiles = Object.values(albums).flat();
    let totalBytes = 0;
    let photosCount = 0;
    let videosCount = 0;

    for (const item of allFiles) {
      totalBytes += item.size;
      if (item.type === 'video') videosCount++;
      else photosCount++;
    }

    const totalSwipes = stats.swipesCount || 1;
    const keepRate = Math.round((stats.keptCount / totalSwipes) * 100);
    const trashRate = Math.round((stats.trashedCount / totalSwipes) * 100);
    const starRate = Math.round((stats.starredCount / totalSwipes) * 100);

    return {
      totalFiles: allFiles.length,
      photosCount,
      videosCount,
      totalSizeMB: (totalBytes / (1024 * 1024)).toFixed(1),
      keepRate,
      trashRate,
      starRate,
    };
  }, [albums, stats]);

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
      setVaultState('SETUP_PIN');
    }

    let backButtonListener: any = null;
    if (isNative) {
      backButtonListener = CapacitorApp.addListener('backButton', () => {
        if (previewMedia) { setPreviewMedia(null); setZoomScale(1); }
        else if (isSelectMode) { setIsSelectMode(false); setSelectedIds(new Set()); }
        else if (activeDecryptedItem) closeVaultedMedia();
        else if (vaultPromptItem) { setVaultPromptItem(null); setPinDigits(''); }
        else if (showVaultUI) { setShowVaultUI(false); setVaultState(savedPinHash ? 'UNLOCK' : 'SETUP_PIN'); setPinDigits(''); setIsVaultSelectMode(false); setVaultSelectedIds(new Set()); } 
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

  useEffect(() => {
    if (isLoaded && Object.keys(albums).length > 0) {
      const allFiles = Object.values(albums).flat();
      ragEngineInstance.indexLibrary(allFiles, mediaMetadata);
      mediaWorkerRef.current?.postMessage({ type: 'PROCESS_BATCH', payload: { items: allFiles.slice(0, 60) } });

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

  // --- NATIVE SHARE USING GALLRY MEDIA PLUGIN ---
  const handleShareMedia = async (item: AppMediaItem) => {
    try {
      if (isNative) {
        await GallryMedia.shareMedia({
          path: item.path,
          nativeUri: item.nativeUri,
          mimeType: item.type === 'video' ? 'video/*' : 'image/*',
          title: 'Share Media'
        });
      } else if (navigator.share && item.file) {
        await navigator.share({ files: [item.file], title: 'Share Media' });
      } else {
        showToast("Sharing requires device deployment.", 'error');
      }
    } catch (e: any) {
      showToast(`Share failed: ${e.message || 'Cancelled'}`, 'error');
    }
  };

  // --- MODERN PINPAD LOGIC ---
  const handlePinKeypadPress = (digit: string) => {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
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
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    setPinDigits(prev => prev.slice(0, -1));
  };

  const verifyUnlockPin = async (attempt: string) => {
    const attemptHash = await hashPin(attempt);
    if (attemptHash === savedPinHash) {
      setActiveRawPin(attempt);
      setVaultState('UNLOCKED');
      setPinDigits('');
      showToast("Vault Unlocked.", 'success');
    } else {
      showToast("Invalid PIN.", 'error');
      setPinDigits('');
    }
  };

  const verifyPromptPin = async (attempt: string) => {
    const attemptHash = await hashPin(attempt);
    if (attemptHash === savedPinHash) {
      setActiveRawPin(attempt);
      if (vaultPromptItem) {
        finalizeVaultEncryption(vaultPromptItem, attempt);
        setVaultPromptItem(null);
        setCurrentIndex(prev => prev + 1);
        showToast("File secured in vault.", 'success');
      }
      setPinDigits('');
    } else {
      showToast("Invalid PIN.", 'error');
      setPinDigits('');
    }
  };

  const finalizeVaultSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinDigits.length !== 4) return showToast("Critical Error: PIN missing.", 'error');
    if (recoveryAnswer.length < 3) return showToast("Answer must be 3+ characters.", 'error');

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

      setPinDigits('');
      setRecoveryAnswer('');
      showToast("Vault Security Initialized.", 'success');
    } catch {
      showToast("Failed to initialize security wrapper.", 'error');
    }
  };

  const handleRecoverPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!encryptedPinPayload) return showToast("No recovery data found.", 'error');
    try {
      const recoveredPin = await decryptRecoveryData(encryptedPinPayload, recoveryAnswer);
      showToast(`Verified. Your PIN is ${recoveredPin}`, 'info');
      setVaultState('UNLOCK');
      setRecoveryAnswer('');
    } catch {
      showToast("Incorrect security answer.", 'error');
      setRecoveryAnswer('');
    }
  };

  const preparePasswordChange = () => {
    setNewPinInput('');
    setNewRecoveryQ(recoveryQuestion);
    setNewRecoveryA('');
    setVaultState('CHANGE_AUTH');
  };

  const handleChangeVaultPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRawPin) return showToast("Session expired.", 'error');
    if (newPinInput.length !== 4) return showToast("New PIN must be 4 digits.", 'error');
    if (newRecoveryA.length < 3) return showToast("Answer must be 3+ characters.", 'error');

    setIsProcessingVault(true);
    try {
      const updatedEntries = [];
      for (const entry of vaultEntries) {
        const url = await decryptMedia(entry.payload, activeRawPin);
        const res = await fetch(url);
        const blob = await res.blob();
        const file = new File([blob], entry.name, { type: entry.payload.mimeType });
        
        const newPayload = await encryptMedia(file, newPinInput);
        updatedEntries.push({ ...entry, payload: newPayload });
        URL.revokeObjectURL(url);
      }

      const payload = await encryptRecoveryData(newPinInput, newRecoveryA);
      const hashedPin = await hashPin(newPinInput);

      await localforage.setItem('gallry_recovery_payload', payload);
      localStorage.setItem('gallry_recovery_q', newRecoveryQ);
      localStorage.setItem('gallry_vault_pin_hash', hashedPin);
      await localforage.setItem('gallry_secure_vault', updatedEntries);

      setSavedPinHash(hashedPin);
      setActiveRawPin(newPinInput);
      setEncryptedPinPayload(payload);
      setVaultEntries(updatedEntries);
      setVaultState('UNLOCKED');

      setNewPinInput('');
      setNewRecoveryA('');
      setRecoveryQuestion(newRecoveryQ);
      showToast("Vault Credentials Updated.", 'success');
    } catch {
      showToast("Failed to re-encrypt vault files.", 'error');
    }
    setIsProcessingVault(false);
  };

  const viewVaultedMedia = async (entry: VaultEntry) => {
    if (!activeRawPin) return showToast("Session expired. Unlock vault again.", 'error');
    try {
      if (activeDecryptedItem) URL.revokeObjectURL(activeDecryptedItem.url);
      const url = await decryptMedia(entry.payload, activeRawPin);
      setActiveDecryptedItem({ id: entry.id, url, entry });
    } catch {
      showToast("Failed to decrypt file integrity.", 'error');
    }
  };

  const handleBatchUnvault = async () => {
    if (vaultSelectedIds.size === 0) return;
    if (!window.confirm(`Unhide ${vaultSelectedIds.size} files from the vault?`)) return;

    try {
      const updated = vaultEntries.filter(i => !vaultSelectedIds.has(i.id));
      setVaultEntries(updated);
      await localforage.setItem('gallry_secure_vault', updated);
      setIsVaultSelectMode(false);
      setVaultSelectedIds(new Set());
      showToast(`Restored ${vaultSelectedIds.size} items from Vault.`, 'success');
    } catch {
      showToast("Failed to restore vault items.", 'error');
    }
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
    const currentIndex = vaultEntries.findIndex(e => e.id === activeDecryptedItem.id);
    if (currentIndex === -1) return;
    const nextIndex = currentIndex + direction;
    
    if (nextIndex >= 0 && nextIndex < vaultEntries.length) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      try {
        URL.revokeObjectURL(activeDecryptedItem.url);
        const nextEntry = vaultEntries[nextIndex];
        const url = await decryptMedia(nextEntry.payload, activeRawPin);
        setActiveDecryptedItem({ id: nextEntry.id, url, entry: nextEntry });
        setZoomScale(1);
      } catch {
        showToast("Failed to decrypt next file.", 'error');
      }
    }
  };

  const unhideSingleFromVault = async (entry: VaultEntry) => {
    try {
      const updated = vaultEntries.filter(i => i.id !== entry.id);
      setVaultEntries(updated);
      await localforage.setItem('gallry_secure_vault', updated);
      closeVaultedMedia();
      showToast("Media removed from vault.", 'success');
    } catch {
      showToast("Failed to unhide file.", 'error');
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
        setVaultState('SETUP_PIN');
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

  const handleUndo = () => {
    if (undoStack.length === 0) return;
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
          showToast(`Deleted ${uris.length} items from device.`, 'success');
        }
      } catch {
        showToast("OS denied deletion permission.", 'error');
      }
    } else {
      const trashedIds = new Set(itemsToDelete.map(t => t.id));
      setTrashBin(prev => prev.filter(item => !trashedIds.has(item.id)));
      setIsSelectMode(false);
      setSelectedIds(new Set());
      showToast("Bin cleared.", 'info');
    }
  };

  const navigatePreviewMedia = (direction: 1 | -1) => {
    if (!previewMedia) return;
    const currentIndex = favoriteItems.findIndex(e => e.id === previewMedia.item.id);
    if (currentIndex === -1) return;
    const nextIndex = currentIndex + direction;
    
    if (nextIndex >= 0 && nextIndex < favoriteItems.length) {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      const nextItem = favoriteItems[nextIndex];
      const url = nextItem.fallbackUrl || (nextItem.file ? URL.createObjectURL(nextItem.file) : '');
      setPreviewMedia({ url, item: nextItem });
      setZoomScale(1);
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
    const updatedFavs = favoriteItems.filter(item => !selectedIds.has(item.id));
    setFavoriteItems(updatedFavs);
    localforage.setItem('gallry_favorites', updatedFavs);
    setIsSelectMode(false);
    setSelectedIds(new Set());
    showToast(`Removed from Favorites.`, 'info');
  };

  const handleBatchRestoreTrash = () => {
    if (selectedIds.size === 0) return;
    setTrashBin(prev => prev.filter(item => !selectedIds.has(item.id)));
    setIsSelectMode(false);
    setSelectedIds(new Set());
    showToast(`Restored to Deck.`, 'success');
  };

  const handleExecuteRagieTrash = (items: AppMediaItem[]) => {
    setTrashBin(prev => [...prev, ...items.filter(i => !prev.some(p => p.id === i.id))]);
    showToast(`Ragie queued ${items.length} files to Trash Bin.`, 'info');
    setActiveTab('bin');
  };

  const handleExecuteRagieStar = (items: AppMediaItem[]) => {
    const updated = [...favoriteItems, ...items.filter(i => !favoriteItems.some(f => f.id === i.id))];
    setFavoriteItems(updated);
    localforage.setItem('gallry_favorites', updated);
    showToast(`Ragie added ${items.length} files to Favorites.`, 'success');
  };

  const handleExecuteRagieVault = async (items: AppMediaItem[]) => {
    if (!savedPinHash) {
      setShowVaultUI(true);
      setVaultState('SETUP_PIN');
      return;
    }
    if (!activeRawPin) {
      showToast("Unlock vault to batch encrypt.", 'info');
      setShowVaultUI(true);
      setVaultState('UNLOCK');
      return;
    }
    for (const item of items) {
      await finalizeVaultEncryption(item, activeRawPin);
    }
    showToast(`Ragie secured ${items.length} files in Vault.`, 'success');
  };

  const handleSelectMediaFromAssistant = (item: AppMediaItem) => {
    if (albums[item.album]) {
      setActiveAlbumId(item.album);
      const idx = albums[item.album].findIndex(m => m.id === item.id);
      setCurrentIndex(idx !== -1 ? idx : 0);
      setActiveTab('swipe');
    }
  };

  const isDeckComplete = currentSwipeDeck.length > 0 && currentIndex >= currentSwipeDeck.length;
  const currentItem = currentSwipeDeck[currentIndex];
  const nextItem = currentSwipeDeck[currentIndex + 1];

  return (
    <div className="flex flex-col h-[100dvh] w-full bg-bgBase text-textMain overflow-hidden select-none">
      
      {/* TOAST SYSTEM */}
      <div className="fixed top-5 inset-x-0 z-[600] flex flex-col items-center gap-2 pointer-events-none px-4">
        <AnimatePresence>
          {toasts.map(toast => (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: -20, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -20, scale: 0.9 }}
              className={`px-4 py-2.5 rounded-full text-xs font-bold shadow-xl border flex items-center gap-2 pointer-events-auto backdrop-blur-xl ${
                toast.type === 'success' ? 'bg-emerald-500/90 text-white border-emerald-400/30' :
                toast.type === 'error' ? 'bg-red-500/90 text-white border-red-400/30' :
                'bg-bgCard/90 text-textMain border-borderSubtle'
              }`}
            >
              {toast.type === 'success' && <CheckCircle2 className="w-4 h-4" />}
              {toast.type === 'error' && <ShieldAlert className="w-4 h-4" />}
              {toast.type === 'info' && <Shield className="w-4 h-4 text-accent" />}
              <span>{toast.text}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* 1. APP HEADER */}
      <header className="h-16 shrink-0 flex justify-between items-center px-6 z-40 bg-bgBase border-b border-borderSubtle pt-[max(env(safe-area-inset-top),0.5rem)] box-content">
        <div
          id="gallry-logo"
          className="cursor-pointer flex items-center gap-2.5"
          onPointerDown={() => pressTimer.current = window.setTimeout(() => { setShowVaultUI(true); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }, 1000)}
          onPointerUp={() => { if (pressTimer.current) clearTimeout(pressTimer.current); }}
          onPointerLeave={() => { if (pressTimer.current) clearTimeout(pressTimer.current); }}
        >
          <img draggable={false} src="/logo.svg" alt="Gallry Logo" className="w-8 h-8" />
          <h1 className="text-2xl font-black tracking-tight">Gallry<span className="text-accent">.</span></h1>
        </div>
        <button onClick={() => setShowSettings(true)} className="p-2.5 rounded-full bg-bgCard border border-borderSubtle active:scale-95 transition-transform">
          <Settings className="w-5 h-5 text-textMain" />
        </button>
      </header>

      {/* 2. STEALTH SETTINGS & EXPANDED GALLERY ANALYTICS MODAL */}
      {showSettings && (
        <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-6 backdrop-blur-sm">
          <div className="bg-bgCard border border-borderSubtle rounded-3xl p-6 w-full max-w-sm max-h-[85vh] overflow-y-auto shadow-2xl flex flex-col gap-5 relative">
            <button onClick={() => setShowSettings(false)} className="absolute top-4 right-4 p-2 bg-bgBase rounded-full border border-borderSubtle">
              <X className="w-4 h-4 text-textMain" />
            </button>
            <h2 className="text-lg font-black tracking-tight border-b border-borderSubtle pb-3 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-accent" /> Gallery Intelligence
            </h2>

            {/* Storage Cleaned vs Library Size */}
            <div className="bg-bgBase border border-borderSubtle rounded-2xl p-4 flex flex-col gap-2.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-accent" /> Storage Metrics
              </span>
              <div className="grid grid-cols-2 gap-2 text-center">
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-base font-black text-accent">{(stats.freedBytes / (1024 * 1024)).toFixed(1)} MB</div>
                  <div className="text-[9px] font-bold text-textMuted uppercase">Space Cleared</div>
                </div>
                <div className="bg-bgCard p-2.5 rounded-xl border border-borderSubtle">
                  <div className="text-base font-black text-textMain">{galleryMetrics.totalSizeMB} MB</div>
                  <div className="text-[9px] font-bold text-textMuted uppercase">Indexed Library</div>
                </div>
              </div>
            </div>

            {/* Media Distribution & Activity Breakdown */}
            <div className="bg-bgBase border border-borderSubtle rounded-2xl p-4 flex flex-col gap-2.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-textMuted flex items-center gap-1">
                <Cpu className="w-3 h-3 text-blue-400" /> Library Analytics
              </span>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-bgCard p-2 rounded-xl border border-borderSubtle">
                  <div className="text-sm font-black text-textMain flex items-center justify-center gap-1"><Camera className="w-3.5 h-3.5 text-accent" /> {galleryMetrics.photosCount}</div>
                  <div className="text-[8px] font-bold text-textMuted uppercase mt-0.5">Photos</div>
                </div>
                <div className="bg-bgCard p-2 rounded-xl border border-borderSubtle">
                  <div className="text-sm font-black text-textMain flex items-center justify-center gap-1"><Film className="w-3.5 h-3.5 text-purple-400" /> {galleryMetrics.videosCount}</div>
                  <div className="text-[8px] font-bold text-textMuted uppercase mt-0.5">Videos</div>
                </div>
                <div className="bg-bgCard p-2 rounded-xl border border-borderSubtle">
                  <div className="text-sm font-black text-blue-500 flex items-center justify-center gap-1"><Star className="w-3.5 h-3.5 fill-current" /> {stats.starredCount}</div>
                  <div className="text-[8px] font-bold text-textMuted uppercase mt-0.5">Starred</div>
                </div>
              </div>

              {/* Swipe Distribution Rates */}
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
              <p className="text-[10px] text-textMuted leading-snug">Gallry and Ragie operate 100% offline. Zero telemetry, zero analytics tracking, and zero remote logging.</p>
              <button onClick={() => {
                  if(window.confirm("Reset all statistics and erase AI machine learning data?")) {
                    setStats({swipesCount: 0, trashedCount: 0, keptCount: 0, starredCount: 0, freedBytes: 0});
                    localforage.setItem('gallry_app_stats', null);
                    localforage.setItem('gallry_ml_dataset', null);
                    showToast("Statistics & AI data cleared.", 'info');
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

      {/* 3. MAIN BODY VIEW */}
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
                        <img draggable={false} src={items[0]?.fallbackUrl || (items[0].file ? URL.createObjectURL(items[0].file) : '')} className="w-full h-full object-cover" alt={name} />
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

        {/* SWIPING DECK */}
        {activeTab === 'swipe' && (
          <div className="flex-1 relative w-full max-w-md mx-auto" id="swipe-deck-area">
            {activeAlbumId && (
              <button onClick={() => setActiveTab('albums')} className="absolute -top-12 left-0 flex items-center gap-1 text-textMuted font-bold text-sm z-50 hover:text-textMain">
                <ChevronLeft className="w-5 h-5"/> {activeAlbumId}
              </button>
            )}
            {isDeckComplete ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6">
                <div className="w-20 h-20 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center mb-4 shadow-sm">
                  <FolderOpen className="w-10 h-10 text-accent" />
                </div>
                <h3 className="text-lg font-black tracking-tight mb-1">Album Complete</h3>
                <p className="text-xs text-textMuted max-w-xs mb-6">You have organized all media in this folder.</p>
                <button onClick={() => setActiveTab('albums')} className="px-6 py-3.5 rounded-xl font-bold bg-accent text-white flex items-center gap-2 shadow-lg active:scale-95 transition-transform">
                  Browse Device Folders
                </button>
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
            ) : currentItem && !activeBlobs[currentItem.id] ? (
              <div className="h-full flex flex-col items-center justify-center">
                <div className="w-12 h-12 border-4 border-borderSubtle border-t-accent rounded-full animate-spin shadow-md"></div>
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-6">
                <div className="w-20 h-20 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center mb-4 shadow-sm">
                  <FolderOpen className="w-10 h-10 text-accent" />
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
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-black tracking-tight flex items-center gap-2">
                <Star className="w-5 h-5 text-blue-500 fill-current" /> Favorites ({favoriteItems.length})
              </h2>
              {favoriteItems.length > 0 && (
                <div className="flex gap-2">
                  {isSelectMode && (
                    <button onClick={() => toggleSelectAll(favoriteItems)} className="text-xs font-bold text-textMuted uppercase tracking-wider px-2 py-1 rounded bg-bgCard border border-borderSubtle">
                      {selectedIds.size === favoriteItems.length ? <CheckSquare className="w-4 h-4 text-accent" /> : <Square className="w-4 h-4" />}
                    </button>
                  )}
                  <button onClick={() => { setIsSelectMode(!isSelectMode); setSelectedIds(new Set()); }} className="text-xs font-bold text-accent uppercase tracking-widest px-3 py-1.5 rounded-lg bg-accent/10 active:scale-95 transition-transform">
                    {isSelectMode ? "Cancel" : "Select"}
                  </button>
                </div>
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
                        {item.type === 'video' ? <video src={url} className="w-full h-full object-cover" /> : <img draggable={false} src={url} className="w-full h-full object-cover" alt="" />}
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

        {/* RAGIE ASSISTANT TERMINAL */}
        {activeTab === 'assistant' && (
          <ChatbotRAG
            ragEngine={ragEngineInstance}
            onSelectMedia={handleSelectMediaFromAssistant}
            onExecuteBatchTrash={handleExecuteRagieTrash}
            onExecuteBatchStar={handleExecuteRagieStar}
            onExecuteBatchVault={handleExecuteRagieVault}
            onOpenSettings={() => setShowSettings(true)}
          />
        )}

        {/* TRASH BIN */}
        {activeTab === 'bin' && (
          <div className="h-full flex flex-col">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-black tracking-tight">Trash ({trashBin.length})</h2>
              {trashBin.length > 0 && (
                <div className="flex gap-2">
                  {isSelectMode && (
                    <button onClick={() => toggleSelectAll(trashBin)} className="text-xs font-bold text-textMuted uppercase tracking-wider px-2 py-1 rounded bg-bgCard border border-borderSubtle">
                      {selectedIds.size === trashBin.length ? <CheckSquare className="w-4 h-4 text-accent" /> : <Square className="w-4 h-4" />}
                    </button>
                  )}
                  <button onClick={() => { setIsSelectMode(!isSelectMode); setSelectedIds(new Set()); }} className="text-xs font-bold text-accent uppercase tracking-widest px-3 py-1.5 rounded-lg bg-accent/10 active:scale-95 transition-transform">
                    {isSelectMode ? "Cancel" : "Select"}
                  </button>
                </div>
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
                        <img draggable={false} src={url} className="w-full h-full object-cover" alt="" />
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

      {/* 4. ACTION DOCK */}
      {activeTab === 'swipe' && (
        <div id="action-dock" className="h-20 shrink-0 flex justify-center items-center gap-3 px-4 z-40 bg-bgBase relative pb-[max(env(safe-area-inset-bottom),0.5rem)] box-content">
          <button onClick={() => { handleUndo(); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} disabled={undoStack.length === 0} className="w-12 h-12 rounded-full bg-bgCard border border-borderSubtle flex items-center justify-center disabled:opacity-30 active:scale-90 transition-transform shadow-md">
            <RotateCcw className="w-5 h-5 stroke-[2.5] text-textMuted" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'left'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className="w-16 h-16 rounded-full bg-bgCard border-2 border-red-500 text-red-500 flex items-center justify-center active:scale-90 transition-transform shadow-lg">
            <X className="w-8 h-8 stroke-[3]" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'up'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className="w-12 h-12 rounded-full bg-bgCard border border-blue-500 text-blue-500 flex items-center justify-center active:scale-90 transition-transform shadow-md">
            <Star className="w-5 h-5 stroke-[2.5] fill-current" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'right'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className="w-16 h-16 rounded-full bg-bgCard border-2 border-accent text-accent flex items-center justify-center active:scale-90 transition-transform shadow-lg">
            <Heart className="w-7 h-7 stroke-[3] fill-current" />
          </button>
          <button onClick={() => { currentItem && executeSwipeLogic(currentItem, 'down'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className="w-12 h-12 rounded-full bg-bgCard border border-purple-500 text-purple-500 flex items-center justify-center active:scale-90 transition-transform shadow-md">
            <Lock className="w-5 h-5 stroke-[2.5]" />
          </button>
        </div>
      )}

      {/* 5. FOOTER NAVIGATION */}
      <footer className="h-16 shrink-0 bg-bgCard border-t border-borderSubtle flex justify-around items-center px-6 z-40 pb-[max(env(safe-area-inset-bottom),0.5rem)] box-content">
        <button onClick={() => { setIsSelectMode(false); setActiveTab('albums'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className={`p-2 transition-colors active:scale-90 ${activeTab === 'albums' ? 'text-accent' : 'text-textMuted'}`}>
          <Grid className="w-6 h-6" />
        </button>
        <button onClick={() => { setIsSelectMode(false); setActiveTab('swipe'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className={`p-2 transition-colors active:scale-90 ${activeTab === 'swipe' ? 'text-accent' : 'text-textMuted'}`}>
          <Layers className="w-6 h-6" />
        </button>
        <button id="nav-assistant" onClick={() => { setIsSelectMode(false); setActiveTab('assistant'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className={`p-2 transition-colors active:scale-90 ${activeTab === 'assistant' ? 'text-accent' : 'text-textMuted'}`}>
          <MessageSquare className="w-6 h-6" />
        </button>
        <button onClick={() => { setIsSelectMode(false); setActiveTab('favorites'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className={`p-2 transition-colors active:scale-90 ${activeTab === 'favorites' ? 'text-blue-500' : 'text-textMuted'}`}>
          <Star className="w-6 h-6 fill-current" />
        </button>
        <button onClick={() => { setIsSelectMode(false); setActiveTab('bin'); Haptics.impact({ style: ImpactStyle.Light }).catch(()=>{}); }} className={`p-2 transition-colors active:scale-90 ${activeTab === 'bin' ? 'text-red-500' : 'text-textMuted'}`}>
          <Trash2 className="w-6 h-6" />
        </button>
      </footer>

      {/* 6. LIGHTBOX & ZOOM PREVIEW FOR FAVORITES */}
      {previewMedia && (
        <div className="fixed inset-0 bg-black/95 z-[300] flex flex-col justify-between p-4 backdrop-blur-xl select-none pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
          <div className="flex justify-between items-center z-50">
            <button onClick={(e) => { e.stopPropagation(); setPreviewMedia(null); setZoomScale(1); }} className="px-4 py-2 bg-white/10 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform flex items-center gap-1.5 shadow-lg">
              <ChevronLeft className="w-5 h-5" /> Back
            </button>
            <div className="text-white text-xs font-bold opacity-75">{previewMedia.item.album} &bull; {(previewMedia.item.size / (1024 * 1024)).toFixed(1)} MB</div>
            <div className="flex gap-2">
              <button onClick={(e) => { e.stopPropagation(); setZoomScale(prev => Math.max(1, prev - 0.5)); }} className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform">
                <ZoomOut className="w-5 h-5" />
              </button>
              <button onClick={(e) => { e.stopPropagation(); setZoomScale(prev => Math.min(4, prev + 0.5)); }} className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform">
                <ZoomIn className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center overflow-hidden relative">
            {zoomScale === 1 && favoriteItems.length > 1 && (
              <>
                <div onClick={(e) => { e.stopPropagation(); navigatePreviewMedia(-1); }} className="absolute left-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform">
                  <ChevronLeft className="w-6 h-6" />
                </div>
                <div onClick={(e) => { e.stopPropagation(); navigatePreviewMedia(1); }} className="absolute right-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform">
                  <ChevronRight className="w-6 h-6" />
                </div>
              </>
            )}
            <motion.div
              drag={zoomScale > 1 ? true : "x"}
              dragConstraints={zoomScale > 1 ? { left: -500, right: 500, top: -500, bottom: 500 } : { left: 0, right: 0 }}
              onDragEnd={(_, info) => {
                if (zoomScale > 1) return;
                if (info.offset.x < -100) navigatePreviewMedia(1);
                else if (info.offset.x > 100) navigatePreviewMedia(-1);
              }}
              className="w-full h-full flex items-center justify-center"
            >
              {previewMedia.item.type === 'video' ? (
                <video src={previewMedia.url} controls autoPlay className="max-w-full max-h-full object-contain" style={{ transform: `scale(${zoomScale})` }} />
              ) : (
                <motion.img
                  draggable={false}
                  src={previewMedia.url}
                  animate={{ scale: zoomScale }}
                  onDoubleClick={(e) => { e.stopPropagation(); setZoomScale(z => z === 1 ? 2.5 : 1); }}
                  className="max-w-full max-h-full object-contain cursor-grab active:cursor-grabbing"
                  alt=""
                />
              )}
            </motion.div>
          </div>
          <div className="flex justify-center pb-2 z-50">
            <button onClick={(e) => { e.stopPropagation(); handleShareMedia(previewMedia.item); }} className="px-5 py-2.5 rounded-full bg-accent text-white font-bold text-xs flex items-center gap-2 shadow-lg active:scale-90 transition-transform">
              <Share2 className="w-4 h-4" /> Share Media
            </button>
          </div>
        </div>
      )}

      {/* QUICK VAULT ENCRYPTION PROMPT MODAL */}
      {vaultPromptItem && (
        <div className="fixed inset-0 z-[500] bg-black/90 backdrop-blur-2xl flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-xs flex flex-col items-center">
            <div className="w-16 h-16 bg-purple-500/20 rounded-full flex items-center justify-center mb-4 border border-purple-500/50 shadow-[0_0_25px_rgba(168,85,247,0.4)]">
              <Lock className="w-8 h-8 text-purple-400" />
            </div>
            <h3 className="text-xl font-black text-white mb-1 tracking-tight">Encrypt & Hide</h3>
            <p className="text-xs text-textMuted text-center mb-6">Enter PIN to vault this item.</p>
            
            <div className="flex gap-4 mb-6">
              {[0, 1, 2, 3].map(idx => (
                <div key={idx} className={`w-3.5 h-3.5 rounded-full transition-all ${pinDigits.length > idx ? 'bg-purple-500 scale-110 shadow-[0_0_10px_rgba(168,85,247,0.8)]' : 'border border-white/30'}`} />
              ))}
            </div>

            <div className="grid grid-cols-3 gap-3 w-full max-w-[240px]">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                <button key={d} onClick={() => handlePinKeypadPress(d)} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-white font-black text-lg active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                  {d}
                </button>
              ))}
              <button onClick={() => { setVaultPromptItem(null); setPinDigits(''); }} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-textMuted font-bold text-xs active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                Cancel
              </button>
              <button onClick={() => handlePinKeypadPress('0')} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-white font-black text-lg active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                0
              </button>
              <button onClick={handlePinBackspace} className="aspect-square rounded-2xl bg-white/5 border border-white/10 text-white font-black active:bg-white/20 active:scale-95 transition-transform flex items-center justify-center">
                <Delete className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODERN GLASSMORPHIC VAULT TERMINAL */}
      {showVaultUI && (
        <div className="fixed inset-0 z-[200] bg-bgBase flex flex-col px-6 py-4">
          <header className="h-14 shrink-0 flex justify-between items-center mb-4 pt-[max(env(safe-area-inset-top),0.5rem)] box-content">
            <h1 className="text-xl font-black">Vault<span className="text-purple-500">.</span></h1>
            <button onClick={() => { setShowVaultUI(false); setVaultState(savedPinHash ? 'UNLOCK' : 'SETUP_PIN'); closeVaultedMedia(); setPinDigits(''); setIsVaultSelectMode(false); setVaultSelectedIds(new Set()); }} className="p-2 bg-bgCard rounded-full border border-borderSubtle">
              <X className="w-5 h-5 text-textMain" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto">
            {vaultState === 'SETUP_PIN' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-12">
                <ShieldCheck className="w-12 h-12 mb-3 text-purple-500" />
                <h2 className="text-xl font-black mb-1">Create PIN</h2>
                <p className="text-xs text-textMuted mb-6">Step 1: Set a 4-digit security PIN.</p>
                
                <div className="flex gap-4 mb-8">
                  {[0, 1, 2, 3].map(idx => (
                    <div key={idx} className={`w-3.5 h-3.5 rounded-full transition-all ${pinDigits.length > idx ? 'bg-purple-500 scale-110 shadow-[0_0_10px_rgba(168,85,247,0.8)]' : 'border border-borderSubtle'}`} />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-3 w-full max-w-[240px]">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button key={d} onClick={() => handlePinKeypadPress(d)} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                      {d}
                    </button>
                  ))}
                  <div />
                  <button onClick={() => handlePinKeypadPress('0')} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    0
                  </button>
                  <button onClick={handlePinBackspace} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    <Delete className="w-5 h-5" />
                  </button>
                </div>
              </div>
            )}

            {vaultState === 'SETUP_RECOVERY' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <ShieldCheck className="w-12 h-12 mb-4 text-purple-500" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-1">Recovery Setup</h2>
                <p className="text-xs text-textMuted mb-6">Step 2: Set a backup security question.</p>
                <form onSubmit={finalizeVaultSetup} className="w-full">
                  <input type="text" placeholder="Security Question (e.g. First pet?)" value={recoveryQuestion} onChange={e => setRecoveryQuestion(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-2 text-textMain outline-none focus:border-purple-500" required />
                  <input type="text" placeholder="Security Answer" value={recoveryAnswer} onChange={e => setRecoveryAnswer(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-6 text-textMain outline-none focus:border-purple-500" required />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform shadow-lg">Finalize Vault</button>
                  <button type="button" onClick={() => { setVaultState('SETUP_PIN'); setPinDigits(''); }} className="w-full py-3 mt-2 text-xs font-bold text-textMuted active:scale-95 transition-transform flex justify-center items-center gap-1"><ChevronLeft className="w-4 h-4"/> Back to PIN</button>
                </form>
              </div>
            )}

            {vaultState === 'UNLOCK' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-12">
                <Lock className="w-12 h-12 mb-3 text-purple-500" />
                <h2 className="text-xl font-black mb-1">Enter Security PIN</h2>
                <p className="text-xs text-textMuted mb-6">Unlock AES-GCM encrypted filesystem.</p>
                
                <div className="flex gap-4 mb-8">
                  {[0, 1, 2, 3].map(idx => (
                    <div key={idx} className={`w-3.5 h-3.5 rounded-full transition-all ${pinDigits.length > idx ? 'bg-purple-500 scale-110 shadow-[0_0_10px_rgba(168,85,247,0.8)]' : 'border border-borderSubtle'}`} />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-3 w-full max-w-[240px] mb-6">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
                    <button key={d} onClick={() => handlePinKeypadPress(d)} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                      {d}
                    </button>
                  ))}
                  <div />
                  <button onClick={() => handlePinKeypadPress('0')} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black text-lg active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    0
                  </button>
                  <button onClick={handlePinBackspace} className="aspect-square rounded-2xl bg-bgCard border border-borderSubtle text-textMain font-black active:scale-95 transition-transform flex items-center justify-center shadow-sm">
                    <Delete className="w-5 h-5" />
                  </button>
                </div>

                <button type="button" onClick={() => setVaultState('RECOVER')} className="text-xs font-bold text-textMuted underline uppercase tracking-widest">
                  Forgot PIN?
                </button>
              </div>
            )}

            {vaultState === 'RECOVER' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <HelpCircle className="w-12 h-12 mb-4 text-purple-500" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-2">Recover Access</h2>
                <p className="text-sm font-medium text-textMain mb-6">"{recoveryQuestion}"</p>
                <form onSubmit={handleRecoverPin} className="w-full">
                  <input type="text" placeholder="Answer..." value={recoveryAnswer} onChange={e => setRecoveryAnswer(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3.5 px-4 text-center font-bold mb-4 text-textMain outline-none focus:border-purple-500" required />
                  <button type="submit" className="w-full py-3.5 rounded-xl font-bold text-white bg-purple-500 active:scale-95 transition-transform mb-4 shadow-lg">Reveal PIN</button>
                  <button type="button" onClick={() => setVaultState('UNLOCK')} className="text-xs font-bold text-textMuted underline uppercase tracking-widest">Cancel</button>
                </form>
              </div>
            )}

            {vaultState === 'CHANGE_AUTH' && (
              <div className="flex flex-col items-center justify-center h-full w-full max-w-xs mx-auto text-center pb-20">
                <KeyRound className="w-12 h-12 mb-4 text-orange-500" />
                <h2 className="text-lg font-black uppercase tracking-wider mb-1">Change Credentials</h2>
                <p className="text-xs text-textMuted mb-6">Enter new PIN and security details. This re-encrypts your entire vault.</p>
                <form onSubmit={handleChangeVaultPassword} className="w-full">
                  <input type="password" placeholder="New 4-Digit PIN" value={newPinInput} onChange={e => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))} maxLength={4} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-center font-bold tracking-[0.5em] mb-4 text-textMain outline-none focus:border-orange-500" required disabled={isProcessingVault} />
                  <input type="text" placeholder="New Security Question" value={newRecoveryQ} onChange={e => setNewRecoveryQ(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-2 text-textMain outline-none focus:border-orange-500" required disabled={isProcessingVault} />
                  <input type="text" placeholder="New Security Answer" value={newRecoveryA} onChange={e => setNewRecoveryA(e.target.value)} className="w-full bg-bgCard border border-borderSubtle rounded-xl py-3 px-4 text-sm font-medium mb-6 text-textMain outline-none focus:border-orange-500" required disabled={isProcessingVault} />
                  <button type="submit" disabled={isProcessingVault} className="w-full py-3.5 rounded-xl font-bold text-white bg-orange-500 active:scale-95 transition-transform shadow-lg flex justify-center items-center gap-2">
                     {isProcessingVault ? <RotateCcw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                     {isProcessingVault ? 'Re-encrypting Vault...' : 'Update Security'}
                  </button>
                  {!isProcessingVault && (
                     <button type="button" onClick={() => setVaultState('UNLOCKED')} className="w-full py-3 mt-2 text-xs font-bold text-textMuted active:scale-95 transition-transform flex justify-center items-center gap-1"><ChevronLeft className="w-4 h-4"/> Back to Vault</button>
                  )}
                </form>
              </div>
            )}

            {vaultState === 'UNLOCKED' && (
              <div className="flex flex-col h-full">
                <div className="flex justify-between items-center mb-4">
                  <span className="text-sm font-bold text-textMuted">{vaultEntries.length} Items Secured</span>
                  {vaultEntries.length > 0 && (
                    <div className="flex gap-2">
                      {isVaultSelectMode && (
                        <button onClick={toggleVaultSelectAll} className="text-xs font-bold text-textMuted uppercase tracking-wider px-2 py-1 rounded bg-bgCard border border-borderSubtle">
                          {vaultSelectedIds.size === vaultEntries.length ? <CheckSquare className="w-4 h-4 text-purple-500" /> : <Square className="w-4 h-4" />}
                        </button>
                      )}
                      {!isVaultSelectMode && (
                        <button onClick={preparePasswordChange} className="text-xs font-bold text-orange-500 uppercase tracking-widest px-3 py-1.5 rounded-lg bg-orange-500/10 active:scale-95 transition-transform flex items-center gap-1"><KeyRound className="w-3.5 h-3.5"/> PIN</button>
                      )}
                      <button onClick={() => { setIsVaultSelectMode(!isVaultSelectMode); setVaultSelectedIds(new Set()); }} className="text-xs font-bold text-purple-500 uppercase tracking-widest px-3 py-1.5 rounded-lg bg-purple-500/10 active:scale-95 transition-transform">
                        {isVaultSelectMode ? "Cancel" : "Select"}
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 pb-24">
                  {vaultEntries.length === 0 && <p className="col-span-2 text-center text-sm text-textMuted mt-10">Vault is empty.</p>}
                  {vaultEntries.map(item => {
                    const isSelected = vaultSelectedIds.has(item.id);
                    return (
                      <div key={item.id} onClick={() => isVaultSelectMode ? toggleVaultSelection(item.id) : viewVaultedMedia(item)} className={`aspect-[3/4] rounded-2xl overflow-hidden bg-bgCard border relative shadow-sm flex flex-col items-center justify-center cursor-pointer active:scale-95 transition-transform ${isSelected ? 'border-purple-500 border-4' : 'border-purple-500/40'}`}>
                        {item.payload.mimeType.startsWith('video') ? <Play className="w-8 h-8 text-purple-500/50 mb-2" /> : <Lock className="w-8 h-8 text-purple-500/50 mb-2" />}
                        <span className="text-[10px] font-mono text-textMuted">{new Date(item.timestamp).toLocaleDateString()}</span>
                        {isVaultSelectMode && isSelected && (
                          <div className="absolute inset-0 bg-purple-500/40 flex items-center justify-center backdrop-blur-[2px]">
                            <CheckCircle2 className="w-8 h-8 text-white" />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                {isVaultSelectMode && vaultSelectedIds.size > 0 && (
                  <div className="absolute bottom-4 left-4 right-4 bg-bgCard border border-borderSubtle rounded-2xl shadow-2xl p-4 flex justify-between items-center z-50">
                    <span className="font-bold text-sm">{vaultSelectedIds.size} Selected</span>
                    <button onClick={handleBatchUnvault} className="px-4 py-2 bg-purple-600 text-white font-bold rounded-lg text-xs shadow-md active:scale-95 transition-transform flex items-center gap-1.5">
                      <Unlock className="w-4 h-4" /> Unhide All
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* DECRYPTED VAULT VIEWER */}
          {activeDecryptedItem && (
            <div className="absolute inset-0 bg-black z-[300] flex flex-col justify-between p-4 backdrop-blur-xl select-none pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1rem)]">
              <div className="flex justify-between items-center z-50">
                <button onClick={(e) => { e.stopPropagation(); closeVaultedMedia(); }} className="px-4 py-2 bg-white/10 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform flex items-center gap-1.5 shadow-lg">
                  <ChevronLeft className="w-5 h-5" /> Back
                </button>
                <div className="flex gap-2">
                  <button onClick={(e) => { e.stopPropagation(); unhideSingleFromVault(activeDecryptedItem.entry); }} className="p-2 bg-purple-600 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><Unlock className="w-5 h-5" /></button>
                  <button onClick={(e) => { e.stopPropagation(); setZoomScale(z => Math.max(1, z - 0.5)); }} className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><ZoomOut className="w-5 h-5" /></button>
                  <button onClick={(e) => { e.stopPropagation(); setZoomScale(z => Math.min(4, z + 0.5)); }} className="p-2 bg-white/15 rounded-full text-white backdrop-blur-md active:scale-90 transition-transform"><ZoomIn className="w-5 h-5" /></button>
                </div>
              </div>
              <div className="flex-1 flex items-center justify-center overflow-hidden relative">
                {zoomScale === 1 && vaultEntries.length > 1 && (
                  <>
                    <div onClick={(e) => { e.stopPropagation(); navigateVaultMedia(-1); }} className="absolute left-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform"><ChevronLeft className="w-6 h-6" /></div>
                    <div onClick={(e) => { e.stopPropagation(); navigateVaultMedia(1); }} className="absolute right-2 top-1/2 -translate-y-1/2 p-3 bg-black/40 rounded-full text-white z-50 active:scale-90 transition-transform"><ChevronRight className="w-6 h-6" /></div>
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
                    <video src={activeDecryptedItem.url} controls autoPlay className="max-w-full max-h-full object-contain" style={{ transform: `scale(${zoomScale})` }} />
                  ) : (
                    <motion.img draggable={false} src={activeDecryptedItem.url} animate={{ scale: zoomScale }} onDoubleClick={(e) => { e.stopPropagation(); setZoomScale(z => z === 1 ? 2.5 : 1); }} className="max-w-full max-h-full object-contain cursor-grab active:cursor-grabbing" alt="Decrypted Media" />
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