import React, { useState, useEffect } from 'react';
import { WifiOff, Check, Loader2 } from 'lucide-react';
import {
  isDocumentSavedOffline,
  saveDocumentOffline,
  removeOfflineDocument,
} from '../utils/offlineStorage';

const OfflineSaveButton = ({ note, type = 'note', compact = false }) => {
  const [isSavedOffline, setIsSavedOffline] = useState(Boolean(note?.isOfflineSaved));
  const [isSavingOffline, setIsSavingOffline] = useState(false);

  const noteId = note?._id || note?.id;

  useEffect(() => {
    let active = true;
    const syncStatus = async () => {
      if (!noteId) return;
      const saved = await isDocumentSavedOffline(type, noteId);
      if (active) setIsSavedOffline(saved);
    };
    syncStatus();

    const handleUpdate = () => syncStatus();
    window.addEventListener('noteshare-offline-updated', handleUpdate);
    return () => {
      active = false;
      window.removeEventListener('noteshare-offline-updated', handleUpdate);
    };
  }, [noteId, type]);

  const handleToggleOffline = async (e) => {
    e.stopPropagation();
    if (isSavingOffline || !noteId) return;

    setIsSavingOffline(true);
    try {
      if (isSavedOffline) {
        await removeOfflineDocument(type, noteId);
        setIsSavedOffline(false);
      } else {
        await saveDocumentOffline(note, type);
        setIsSavedOffline(true);
      }
    } catch (err) {
      console.error('Offline save error:', err);
    } finally {
      setIsSavingOffline(false);
    }
  };

  if (compact) {
    return (
      <button
        type="button"
        onClick={handleToggleOffline}
        disabled={isSavingOffline}
        title={
          isSavedOffline
            ? 'Saved for offline in-app reading (tap to remove)'
            : 'Save for offline in-app reading only (not a PDF file download)'
        }
        aria-label={isSavedOffline ? 'Remove offline in-app copy' : 'Save for offline in-app reading'}
        className={`h-8 px-2.5 rounded-xl border text-[11px] font-semibold transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer shrink-0 ${
          isSavedOffline
            ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30 hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/30'
            : 'bg-light-surface-secondary dark:bg-dark-surface-secondary hover:bg-primary/10 text-light-muted dark:text-dark-muted hover:text-primary border-light-border dark:border-dark-border hover:border-primary/30'
        }`}
      >
        {isSavingOffline ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : isSavedOffline ? (
          <Check className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
        ) : (
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{isSavingOffline ? 'Saving...' : isSavedOffline ? 'Offline' : 'Offline'}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleToggleOffline}
      disabled={isSavingOffline}
      title={
        isSavedOffline
          ? 'Saved for offline in-app reading only (expires in 30 days). Tap to remove.'
          : 'Save for offline in-app reading only (not a PDF file download)'
      }
      aria-label={isSavedOffline ? 'Remove offline in-app copy' : 'Save for offline in-app reading'}
      className={`w-full h-7 px-2.5 rounded-xl border text-[11px] font-semibold transition-all flex items-center justify-center gap-1.5 active:scale-95 cursor-pointer ${
        isSavedOffline
          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 hover:bg-red-500/10 hover:text-red-500 hover:border-red-500/30'
          : 'bg-light-surface-secondary/70 dark:bg-dark-surface-secondary/70 hover:bg-primary/10 text-light-muted dark:text-dark-muted hover:text-primary border-light-border/70 dark:border-dark-border/70 hover:border-primary/30'
      }`}
    >
      {isSavingOffline ? (
        <>
          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          <span>Saving for Offline...</span>
        </>
      ) : isSavedOffline ? (
        <>
          <Check className="w-3 h-3 stroke-[2.5] shrink-0" />
          <span>Saved Offline (In-App) • Remove</span>
        </>
      ) : (
        <>
          <WifiOff className="w-3 h-3 shrink-0" />
          <span>Save for Offline (In-App Only)</span>
        </>
      )}
    </button>
  );
};

export default OfflineSaveButton;
