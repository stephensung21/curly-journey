import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useState, type ReactNode } from 'react';
import { ApiError, UnauthorizedError } from './client';
import { clearConnection } from './connection';
import { useConnectionStore } from './connectionStore';
import { CACHE_VERSION, forgetSavedData, MAX_AGE_MS, persister } from './persist';

/** Data this new isn't fetched again when a screen opens, so switching tabs doesn't wait on the network. */
const FRESH_MS = 2 * 60 * 1000;

export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    // Bad token anywhere: forget the connection and every cached response, on the phone too (keys carry no URL or token).
    const handleUnauthorized = (error: unknown) => {
      if (!(error instanceof UnauthorizedError)) return;
      useConnectionStore.setState({ conn: null, loading: false, authError: true });
      clearConnection().catch(() => {});
      client.clear();
      void forgetSavedData();
    };
    const client: QueryClient = new QueryClient({
      queryCache: new QueryCache({ onError: handleUnauthorized }),
      mutationCache: new MutationCache({ onError: handleUnauthorized }),
      defaultOptions: {
        queries: {
          staleTime: FRESH_MS,
          // Kept as long as the saved copy, or it would be dropped before it could be shown.
          gcTime: MAX_AGE_MS,
          // One retry for a dropped connection or server error; each request already waits up to 15 seconds.
          retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 1,
        },
      },
    });
    return client;
  });
  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={{
        persister,
        maxAge: MAX_AGE_MS,
        buster: CACHE_VERSION,
        // Only finished, successful loads are worth saving.
        dehydrateOptions: { shouldDehydrateQuery: q => q.state.status === 'success' },
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
