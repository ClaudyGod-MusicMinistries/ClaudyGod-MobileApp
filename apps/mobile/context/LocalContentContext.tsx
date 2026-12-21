import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { fetchInstallationRecentlyPlayed, fetchMeRecentlyPlayed, type FeedCardItem } from '../services/contentService';
import {
  addFavorite,
  addHistory,
  clearAccountLibraryCache,
  clearHistory,
  getFavorites,
  getHistory,
  getStorageOwner,
  removeFavorite,
  setStorageOwner,
} from '../lib/localUserStorage';
import { getStoredMobileSession, subscribeToMobileAuthStateChange } from '../services/authService';
import { fetchMeLibrary, removeMeLibraryItem, saveMeLibraryItem, type MeLibraryItem } from '../services/userFlowService';

interface LocalContentValue {
  favorites: FeedCardItem[];
  history: FeedCardItem[];
  loaded: boolean;
  syncError: string | null;
  refreshLibrary: () => Promise<void>;
  checkIsFavorited: (_contentId: string) => boolean;
  addToFavorites: (_item: FeedCardItem) => Promise<void>;
  removeFromFavorites: (_contentId: string) => Promise<void>;
  toggleFavorite: (_item: FeedCardItem) => Promise<void>;
  recordHistory: (_item: FeedCardItem) => Promise<void>;
  clearPlaybackHistory: () => Promise<void>;
}

const LocalContentContext = createContext<LocalContentValue | null>(null);

function toFeedItem(item: MeLibraryItem): FeedCardItem {
  return {
    id: item.id,
    title: item.title,
    subtitle: item.subtitle,
    description: item.description,
    type: item.type,
    imageUrl: item.imageUrl ?? '',
    mediaUrl: item.mediaUrl,
    duration: item.duration ?? '',
  };
}

export function LocalContentProvider({ children }: { children: ReactNode }) {
  const [favorites, setFavorites] = useState<FeedCardItem[]>([]);
  const [history, setHistory] = useState<FeedCardItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const loadGeneration = useRef(0);

  const refreshLibrary = useCallback(async () => {
    const generation = ++loadGeneration.current;
    setSyncError(null);
    try {
      const storageOwner = await getStorageOwner();
      const [session] = await Promise.all([getStoredMobileSession()]);

      // If a previous signed-in user's cache is still on disk and we are now
      // in Guest Mode or signed into a DIFFERENT user account, purge the stale
      // account cache first so User A's library never leaks into User B's profile.
      const currentOwner = session.user?.id ?? 'guest';
      if (storageOwner !== 'guest' && storageOwner !== currentOwner) {
        await clearAccountLibraryCache();
      }

      const [localFavorites, localHistory] = await Promise.all([
        getFavorites(),
        getHistory(),
      ]);
      const canMigrateGuestItems = storageOwner === 'guest';

      let serverFavorites: FeedCardItem[] | null = null;
      let serverHistory: FeedCardItem[] | null = null;
      let serverSyncError: string | null = null;
      if (session.user) {
        try {
          const [accountLibrary, accountHistory] = await Promise.all([
            fetchMeLibrary(),
            fetchMeRecentlyPlayed(100),
          ]);
          const accountFavorites = accountLibrary.liked.map(toFeedItem);
          const guestOnlyFavorites = canMigrateGuestItems
            ? localFavorites.filter((local) => !accountFavorites.some((server) => server.id === local.id))
            : [];
          // Signing in must not silently discard items saved as a guest. Migrate
          // them best-effort, via allSettled rather than all: a single failed
          // item must not throw into the catch below and roll the account data
          // already fetched above back to a local-only view for this cycle. A
          // failed item just stays in local storage and is retried on the next
          // refresh, since we never remove it unless the save actually succeeds.
          if (guestOnlyFavorites.length > 0) {
            await Promise.allSettled(guestOnlyFavorites.map((item) => saveMeLibraryItem({
              bucket: 'liked', contentId: item.id, contentType: item.type,
              title: item.title, subtitle: item.subtitle, description: item.description,
              imageUrl: item.imageUrl, mediaUrl: item.mediaUrl, duration: item.duration,
            })));
          }
          await setStorageOwner(session.user.id);
          serverFavorites = [...guestOnlyFavorites, ...accountFavorites];
          serverHistory = [
            ...accountHistory,
            ...(canMigrateGuestItems
              ? localHistory.filter((local) => !accountHistory.some((server) => server.id === local.id))
              : []),
          ].slice(0, 100);
        } catch (error) {
          serverSyncError = error instanceof Error ? error.message : 'Account library synchronization failed.';
        }
      } else {
        try {
          const installationHistory = await fetchInstallationRecentlyPlayed(100);
          serverHistory = [
            ...installationHistory.map((server) => {
              const cached = localHistory.find((local) => local.id === server.id);
              return cached ? { ...server, ...cached, createdAt: server.createdAt } : server;
            }),
            ...localHistory.filter((local) => !installationHistory.some((server) => server.id === local.id)),
          ].slice(0, 100);
        } catch (error) {
          // A populated device cache remains a valid offline history. If installation history
          // encounters an auth/credential handshake error for an anonymous guest, fall back cleanly
          // to local device storage rather than displaying a blocking error state.
          const isAuthOrTransientError = error instanceof Error &&
            (error.message.includes('401') || error.message.includes('Unauthorized') || error.message.includes('credential') || error.message.includes('temporarily unavailable'));
          if (localHistory.length === 0 && !isAuthOrTransientError) {
            serverSyncError = error instanceof Error ? error.message : 'Installation history synchronization failed.';
          }
        }
      }
      if (generation !== loadGeneration.current) return;
      const resolvedFavorites = serverFavorites ?? localFavorites;
      setFavorites(resolvedFavorites);
      setHistory(serverHistory ?? localHistory);
      setSyncError(serverSyncError);
      if (serverFavorites) {
        await Promise.all(serverFavorites.map(addFavorite));
      }
      if (serverHistory) {
        // Cache the authoritative account history for offline playback. Reverse
        // because addHistory prepends each item.
        await Promise.all([...serverHistory].reverse().map(addHistory));
      }
    } catch (error) {
      if (generation !== loadGeneration.current) return;
      setSyncError(error instanceof Error ? error.message : 'The device library could not be loaded.');
    } finally {
      if (generation === loadGeneration.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    setLoaded(false);
    void refreshLibrary();
    const unsubscribe = subscribeToMobileAuthStateChange(() => {
      setLoaded(false);
      void refreshLibrary();
    });
    return () => {
      loadGeneration.current += 1;
      unsubscribe();
    };
  }, [refreshLibrary]);

  const addToFavorites = useCallback(async (item: FeedCardItem) => {
    const { user } = await getStoredMobileSession();
    if (user) {
      await saveMeLibraryItem({
        bucket: 'liked', contentId: item.id, contentType: item.type,
        title: item.title, subtitle: item.subtitle, description: item.description,
        imageUrl: item.imageUrl, mediaUrl: item.mediaUrl, duration: item.duration,
      });
    }
    await addFavorite(item);
    setFavorites((current) => current.some((entry) => entry.id === item.id)
      ? current
      : [item, ...current].slice(0, 200));
  }, []);

  const removeFromFavorites = useCallback(async (contentId: string) => {
    const { user } = await getStoredMobileSession();
    if (user) await removeMeLibraryItem({ bucket: 'liked', contentId });
    await removeFavorite(contentId);
    setFavorites((current) => current.filter((entry) => entry.id !== contentId));
  }, []);

  const toggleFavorite = useCallback(async (item: FeedCardItem) => {
    if (Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    }
    if (favorites.some((entry) => entry.id === item.id)) await removeFromFavorites(item.id);
    else await addToFavorites(item);
  }, [addToFavorites, favorites, removeFromFavorites]);

  const recordHistory = useCallback(async (item: FeedCardItem) => {
    await addHistory(item);
    setHistory((current) => [item, ...current.filter((entry) => entry.id !== item.id)].slice(0, 100));
  }, []);

  const clearPlaybackHistory = useCallback(async () => {
    await clearHistory();
    setHistory([]);
  }, []);

  const checkIsFavorited = useCallback(
    (contentId: string) => favorites.some((entry) => entry.id === contentId),
    [favorites],
  );

  return (
    <LocalContentContext.Provider value={{
      favorites,
      history,
      loaded,
      syncError,
      refreshLibrary,
      checkIsFavorited,
      addToFavorites,
      removeFromFavorites,
      toggleFavorite,
      recordHistory,
      clearPlaybackHistory,
    }}>
      {children}
    </LocalContentContext.Provider>
  );
}

export function useLocalContentContext(): LocalContentValue {
  const context = useContext(LocalContentContext);
  if (!context) throw new Error('useLocalContent must be used within LocalContentProvider');
  return context;
}
