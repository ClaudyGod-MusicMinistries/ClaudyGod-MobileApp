import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FeedCardItem } from '../services/contentService';

const KEYS = {
  owner:       'claudygod.user.storage_owner',
  favorites:   'claudygod.user.favorites',
  history:     'claudygod.user.history',
  preferences: 'claudygod.user.preferences',
  downloads:   'claudygod.user.downloads',
  searches:    'claudygod.user.searches',
} as const;

const MAX_FAVORITES = 200;
const MAX_HISTORY   = 100;
const MAX_SEARCHES  = 8;

// ── Helpers ────────────────────────────────────────────────────────────────

async function readJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

async function writeJSON<T>(key: string, value: T): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

let storageMutationQueue: Promise<void> = Promise.resolve();

async function updateJSON<T>(key: string, fallback: T, update: (_current: T) => T): Promise<T> {
  let result = fallback;
  const operation = async () => {
    const current = await readJSON<T>(key, fallback);
    result = update(current);
    await writeJSON(key, result);
  };
  storageMutationQueue = storageMutationQueue.then(operation, operation);
  await storageMutationQueue;
  return result;
}

// ── Favourites ─────────────────────────────────────────────────────────────

export async function getFavorites(): Promise<FeedCardItem[]> {
  return readJSON<FeedCardItem[]>(KEYS.favorites, []);
}

export async function addFavorite(item: FeedCardItem): Promise<void> {
  await updateJSON<FeedCardItem[]>(KEYS.favorites, [], (current) => current.some((entry) => entry.id === item.id)
    ? current
    : [item, ...current].slice(0, MAX_FAVORITES));
}

export async function removeFavorite(contentId: string): Promise<void> {
  await updateJSON<FeedCardItem[]>(KEYS.favorites, [], (current) => current.filter((entry) => entry.id !== contentId));
}

export async function isFavorited(contentId: string): Promise<boolean> {
  const current = await getFavorites();
  return current.some((f) => f.id === contentId);
}

// ── History ────────────────────────────────────────────────────────────────

export async function getHistory(): Promise<FeedCardItem[]> {
  return readJSON<FeedCardItem[]>(KEYS.history, []);
}

export async function addHistory(item: FeedCardItem): Promise<void> {
  await updateJSON<FeedCardItem[]>(KEYS.history, [], (current) => [item, ...current.filter((entry) => entry.id !== item.id)].slice(0, MAX_HISTORY));
}

export async function clearHistory(): Promise<void> {
  await AsyncStorage.removeItem(KEYS.history);
}

export async function getStorageOwner(): Promise<string> {
  try {
    return (await AsyncStorage.getItem(KEYS.owner)) || 'guest';
  } catch {
    return 'guest';
  }
}

export async function setStorageOwner(ownerId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(KEYS.owner, ownerId || 'guest');
  } catch {
    // Non-fatal
  }
}

export async function clearAccountLibraryCache(): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(KEYS.favorites).catch(() => undefined),
    AsyncStorage.removeItem(KEYS.history).catch(() => undefined),
    AsyncStorage.setItem(KEYS.owner, 'guest').catch(() => undefined),
  ]);
}

// ── Preferences ────────────────────────────────────────────────────────────

export async function getPreference<T>(key: string, fallback: T): Promise<T> {
  const prefs = await readJSON<Record<string, unknown>>(KEYS.preferences, {});
  return (key in prefs ? prefs[key] : fallback) as T;
}

export async function setPreference(key: string, value: unknown): Promise<void> {
  await updateJSON<Record<string, unknown>>(KEYS.preferences, {}, (current) => ({ ...current, [key]: value }));
}

// ── Downloads ──────────────────────────────────────────────────────────────

export interface LocalDownload {
  contentId: string;
  title: string;
  localUri: string;
  contentType: string;
  imageUrl?: string;
  subtitle?: string;
  description?: string;
  duration?: string;
  savedAt: string;
}

export async function getDownloads(): Promise<LocalDownload[]> {
  return readJSON<LocalDownload[]>(KEYS.downloads, []);
}

export async function saveDownload(download: LocalDownload): Promise<void> {
  await updateJSON<LocalDownload[]>(KEYS.downloads, [], (current) => [
    download,
    ...current.filter((entry) => entry.contentId !== download.contentId),
  ]);
}

export async function removeDownload(contentId: string): Promise<void> {
  await updateJSON<LocalDownload[]>(KEYS.downloads, [], (current) => current.filter((entry) => entry.contentId !== contentId));
}

// ── Search History ──────────────────────────────────────────────────────────

export async function getRecentSearches(): Promise<string[]> {
  return readJSON<string[]>(KEYS.searches, []);
}

export async function addRecentSearch(query: string): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return getRecentSearches();
  return updateJSON<string[]>(KEYS.searches, [], (current) => {
    const filtered = current.filter((item) => item.toLowerCase() !== trimmed.toLowerCase());
    return [trimmed, ...filtered].slice(0, MAX_SEARCHES);
  });
}

export async function removeRecentSearch(query: string): Promise<string[]> {
  const trimmed = query.trim();
  return updateJSON<string[]>(KEYS.searches, [], (current) =>
    current.filter((item) => item.toLowerCase() !== trimmed.toLowerCase()),
  );
}

export async function clearRecentSearches(): Promise<void> {
  await writeJSON<string[]>(KEYS.searches, []);
}

// ── Clear all ──────────────────────────────────────────────────────────────

export async function clearAllLocalData(): Promise<void> {
  await AsyncStorage.multiRemove(Object.values(KEYS));
}
