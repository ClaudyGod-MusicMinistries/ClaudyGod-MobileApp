import * as SecureStore from 'expo-secure-store';
import { reportException } from './sentry';

const reportedErrors = new Set<string>();

function reportSecureStoreFailure(operation: string, error: unknown): void {
  const signature = `${operation}:${error instanceof Error ? error.message : String(error)}`;
  if (reportedErrors.has(signature)) return;
  reportedErrors.add(signature);
  reportException(error, { tags: { area: 'secure-store', operation } });
}

/**
 * Reads from SecureStore safely. If an Android R8/Keystore options error occurs,
 * returns null instead of crashing the caller with a raw native exception.
 */
export async function getSecureItemSafe(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch (error) {
    reportSecureStoreFailure('getItemAsync', error);
    return null;
  }
}

/**
 * Writes to SecureStore safely. If passing SecureStoreOptions fails on a native
 * build, retries without options before propagating/falling back.
 */
export async function setSecureItemSafe(
  key: string,
  value: string,
  options?: SecureStore.SecureStoreOptions,
): Promise<boolean> {
  try {
    await SecureStore.setItemAsync(key, value, options);
    return true;
  } catch (error) {
    reportSecureStoreFailure('setItemAsync_with_options', error);
    if (options) {
      try {
        await SecureStore.setItemAsync(key, value);
        return true;
      } catch (retryError) {
        reportSecureStoreFailure('setItemAsync_fallback', retryError);
      }
    }
    return false;
  }
}

export async function deleteSecureItemSafe(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (error) {
    reportSecureStoreFailure('deleteItemAsync', error);
  }
}
