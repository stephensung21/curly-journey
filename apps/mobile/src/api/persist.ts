import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';

/**
 * The last loaded data is saved on the phone, so the app opens with it straight away and then refreshes. It lives
 * in the app's private storage and is deleted on disconnect, on a bad token, and after a week.
 */
export const CACHE_KEY = 'cj-query-cache';
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Bump when a response shape changes, so an old saved copy is thrown away instead of shown. */
export const CACHE_VERSION = '1';

export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: CACHE_KEY, throttleTime: 1000 });

export async function forgetSavedData(): Promise<void> {
  try {
    await persister.removeClient();
  } catch {
    // Nothing saved, or storage unavailable: nothing to forget.
  }
}
