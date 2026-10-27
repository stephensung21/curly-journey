import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { apiFetch, TimeoutError, REQUEST_TIMEOUT_MS } from '../src/api/client';
import { useConnectionStore } from '../src/api/connectionStore';
import { useAccounts } from '../src/api/hooks';
import { CACHE_KEY } from '../src/api/persist';
import { QueryProvider } from '../src/api/QueryProvider';
import { savedDataNote } from '../src/lib/savedDataNote';

const conn = { url: 'https://api.test', token: 'cj_x' };
const fetchMock = jest.fn();
const wrapper = ({ children }: { children: ReactNode }) => <QueryProvider>{children}</QueryProvider>;
const accounts = { accounts: [{ id: 1, name: 'Everyday' }], lastSuccessAt: null };
const res = (status: number, body?: unknown) => ({
  status, ok: status >= 200 && status < 300, text: async () => (body === undefined ? '' : JSON.stringify(body)),
});

beforeEach(async () => {
  fetchMock.mockReset();
  (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;
  useConnectionStore.setState({ conn, loading: false, authError: false });
  await AsyncStorage.clear();
});

it('a request gives up after 15 seconds', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementation((_url: string, init: { signal: AbortSignal }) =>
    new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
  const p = apiFetch(conn, '/accounts');
  jest.advanceTimersByTime(REQUEST_TIMEOUT_MS);
  await expect(p).rejects.toBeInstanceOf(TimeoutError);
  jest.useRealTimers();
});

it('saves loaded data on the phone and shows it straight away next time, before the network answers', async () => {
  fetchMock.mockResolvedValue(res(200, accounts));
  const first = await renderHook(() => useAccounts(), { wrapper });
  await waitFor(() => expect(first.result.current.data).toEqual(accounts));
  await waitFor(async () => expect(await AsyncStorage.getItem(CACHE_KEY)).toContain('Everyday'), { timeout: 4000 }); // saves are batched for up to a second
  await first.unmount();

  // Next launch: the network hangs, the saved data still shows.
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => new Promise(() => {}));
  const again = await renderHook(() => useAccounts(), { wrapper });
  await waitFor(() => expect(again.result.current.data).toEqual(accounts));
});

it('a bad token deletes the saved data', async () => {
  fetchMock.mockResolvedValue(res(200, accounts));
  const first = await renderHook(() => useAccounts(), { wrapper });
  await waitFor(async () => expect(await AsyncStorage.getItem(CACHE_KEY)).toContain('Everyday'), { timeout: 4000 }); // saves are batched for up to a second
  await first.unmount();
  fetchMock.mockResolvedValue(res(401));
  useConnectionStore.setState({ conn, loading: false, authError: false });
  // The saved copy is still fresh, so ask again the way pull-to-refresh does.
  const again = await renderHook(() => useAccounts(), { wrapper });
  await waitFor(() => expect(again.result.current.data).toEqual(accounts));
  void again.result.current.refetch();
  await waitFor(async () => expect(await AsyncStorage.getItem(CACHE_KEY)).toBeNull(), { timeout: 4000 });
});

describe('savedDataNote', () => {
  const now = new Date('2026-10-27T02:00:00Z'); // 1pm Sydney
  it('says when the data shown is from, when the latest load failed', () => {
    expect(savedDataNote({ isError: true, dataUpdatedAt: Date.parse('2026-10-26T22:41:00Z') }, now)).toBe('Offline · showing data from 9:41am');
    expect(savedDataNote({ isError: true, dataUpdatedAt: Date.parse('2026-10-25T22:41:00Z') }, now)).toBe('Offline · showing data from Mon 26 Oct 9:41am');
  });
  it('says nothing when the load worked or there is nothing saved', () => {
    expect(savedDataNote({ isError: false, dataUpdatedAt: Date.parse('2026-10-26T22:41:00Z') }, now)).toBeNull();
    expect(savedDataNote({ isError: true, dataUpdatedAt: 0 }, now)).toBeNull();
  });
});
