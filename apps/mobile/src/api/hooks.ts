import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useSettings } from '../settings/store';
import { useCallback, useEffect } from 'react';
import { ApiError, apiFetch } from './client';
import { clearConnection, loadConnection, saveConnection } from './connection';
import { forgetSavedData } from './persist';
import { slotOrder } from '../lib/slotOrder';
import { registerForPush } from '../notifications/register';
import { useConnectionStore } from './connectionStore';
import type {
  Account,
  AccountSettings,
  FiProgress,
  Goal,
  GoalBody,
  AccountValue,
  AccountsResponse,
  CategorisationStats,
  CommsecResponse,
  Category,
  Connection,
  DailyPoint,
  Holding,
  ImportBody,
  ImportCommit,
  ImportPreview,
  InboxResponse,
  InOutMonth,
  Limit,
  LimitPatch,
  NewLimit,
  NetWorthResponse,
  NewTrade,
  NotificationPrefs,
  NwRange,
  NewCategory,
  NewRule,
  Occurrence,
  CalendarEventDef,
  OccurrencesResponse,
  ProjectionProfile,
  ProjectionsResponse,
  OccurrenceStatus,
  Rule,
  RulePreviewParams,
  SpendingQuery,
  SpendingSummary,
  SyncResult,
  SyncStatus,
  Transaction,
  TransactionPatch,
  TransactionQuery,
  Trade,
  TradeImport,
  TradePreview,
  TransactionsResponse,
} from './types';

export function useConnection() {
  const conn = useConnectionStore(s => s.conn);
  const loading = useConnectionStore(s => s.loading);
  const qc = useQueryClient();

  useEffect(() => {
    if (!useConnectionStore.getState().loading) return;
    let live = true;
    loadConnection()
      .then(c => live && useConnectionStore.setState({ conn: c, loading: false }))
      .catch(() => live && useConnectionStore.setState({ conn: null, loading: false }));
    return () => {
      live = false;
    };
  }, []);

  const set = useCallback(async (c: Connection) => {
    await saveConnection(c);
    qc.clear();
    await forgetSavedData();
    useConnectionStore.setState({ conn: c, loading: false, authError: false });
  }, [qc]);
  const clear = useCallback(async () => {
    await clearConnection();
    qc.clear();
    await forgetSavedData();
    useConnectionStore.setState({ conn: null, loading: false });
  }, [qc]);

  return { conn, loading, set, clear };
}

function useConn(): Connection {
  const conn = useConnectionStore(s => s.conn);
  // Queries are only enabled with a connection; the placeholder is never fetched.
  return conn ?? { url: '', token: '' };
}

export function useAccounts() {
  const conn = useConn();
  return useQuery({
    queryKey: ['accounts'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<AccountsResponse>(conn, '/accounts'),
  });
}

export function useSyncStatus() {
  const conn = useConn();
  return useQuery({
    queryKey: ['syncStatus'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<SyncStatus>(conn, '/sync/status'),
  });
}

/** Each sync call stays within the Worker's request limit, so history loads over several calls. */
const MAX_SYNC_ROUNDS = 20;

/** Resolves (does not throw) when a sync is already running. Repeats while the API reports more history to load. */
export function useSyncNow() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<SyncResult> => {
      let result: SyncResult = {};
      for (let round = 0; round < MAX_SYNC_ROUNDS; round++) {
        try {
          result = await apiFetch<SyncResult>(conn, '/sync', { method: 'POST' });
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) return { error: 'sync_in_progress' };
          throw e;
        }
        if (!result.more) break;
      }
      return result;
    },
    onSettled: () => qc.invalidateQueries(),
  });
}

export function useUpdateAccount() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, settings }: { id: number; settings: AccountSettings }) =>
      apiFetch<Account>(conn, `/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(settings) }),
    onMutate: async ({ id, settings }) => {
      await qc.cancelQueries({ queryKey: ['accounts'] });
      const prev = qc.getQueryData<AccountsResponse>(['accounts']);
      if (prev) {
        qc.setQueryData<AccountsResponse>(['accounts'], {
          ...prev,
          accounts: prev.accounts.map(a => (a.id === id ? { ...a, ...settings } : a)),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['accounts'], ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });
}

/** `ids` is every account id in display order. */
export function useReorderAccounts() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: number[]) => apiFetch<unknown>(conn, '/accounts/order', { method: 'PUT', body: JSON.stringify({ ids }) }),
    onMutate: async ids => {
      await qc.cancelQueries({ queryKey: ['accounts'] });
      const prev = qc.getQueryData<AccountsResponse>(['accounts']);
      if (prev) {
        const rank = new Map(ids.map((id, i) => [id, i]));
        const at = (id: number) => rank.get(id) ?? Number.MAX_SAFE_INTEGER;
        qc.setQueryData<AccountsResponse>(['accounts'], {
          ...prev,
          accounts: [...prev.accounts].sort((a, b) => at(a.id) - at(b.id)),
        });
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['accounts'], ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });
}

export function useImportPreview() {
  const conn = useConn();
  return useMutation({
    mutationFn: (body: ImportBody) =>
      apiFetch<ImportPreview>(conn, '/imports/preview', { method: 'POST', body: JSON.stringify(body) }),
  });
}

export function useImportCommit() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ImportBody) =>
      apiFetch<ImportCommit>(conn, '/imports/commit', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries(),
  });
}

function qs(params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** Anything the owner changes can move spending totals, the inbox and the charts. */
function invalidateSpending(qc: QueryClient) {
  return Promise.all(
    ['transactions', 'transaction', 'spending', 'inbox', 'inout', 'daily', 'limits'].map(k => qc.invalidateQueries({ queryKey: [k] })),
  );
}

export function useCategories() {
  const conn = useConn();
  return useQuery({
    queryKey: ['categories'],
    enabled: !!conn.url,
    queryFn: async () => (await apiFetch<{ categories: Category[] }>(conn, '/categories')).categories,
  });
}

export function useCreateCategory() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewCategory) =>
      apiFetch<Category>(conn, '/categories', { method: 'POST', body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  });
}

export function useUpdateCategory() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: number } & Partial<Pick<Category, 'name' | 'emoji' | 'color'>>) =>
      apiFetch<Category>(conn, `/categories/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['categories'] }), invalidateSpending(qc)]),
  });
}

/** Moves everything in category `id` into `into` and deletes `id`. */
export function useMergeCategory() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, into }: { id: number; into: number }) =>
      apiFetch<{ ok: true }>(conn, `/categories/${id}/merge`, { method: 'POST', body: JSON.stringify({ into }) }),
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ['categories'] }), qc.invalidateQueries({ queryKey: ['rules'] }), invalidateSpending(qc)]),
  });
}

/** Deletes a category; its transactions become uncategorised. */
export function useDeleteCategory() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<{ ok: true }>(conn, `/categories/${id}`, { method: 'DELETE' }),
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: ['categories'] }), qc.invalidateQueries({ queryKey: ['rules'] }), invalidateSpending(qc)]),
  });
}

/** Saves a new category order. `ids` may be a subset (a filtered picker); the other categories keep their places. */
export function useReorderCategories() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: number[]) => {
      const full = qc.getQueryData<Category[]>(['categories'])?.map(c => c.id) ?? [];
      return apiFetch<unknown>(conn, '/categories/order', { method: 'PUT', body: JSON.stringify({ ids: slotOrder(full, ids) }) });
    },
    onMutate: async ids => {
      await qc.cancelQueries({ queryKey: ['categories'] });
      const prev = qc.getQueryData<Category[]>(['categories']);
      if (prev) {
        const byId = new Map(prev.map(c => [c.id, c]));
        const order = slotOrder(prev.map(c => c.id), ids);
        qc.setQueryData<Category[]>(['categories'], order.flatMap(id => (byId.has(id) ? [byId.get(id)!] : [])));
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['categories'], ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['categories'] }),
  });
}

export function useTransactionsQuery(q: TransactionQuery) {
  const conn = useConn();
  return useQuery({
    queryKey: ['transactions', q],
    enabled: !!conn.url,
    queryFn: () => apiFetch<TransactionsResponse>(conn, `/transactions${qs({ ...q })}`),
  });
}

export function useTransaction(id: number) {
  const conn = useConn();
  return useQuery({
    queryKey: ['transaction', id],
    enabled: !!conn.url,
    queryFn: () => apiFetch<Transaction>(conn, `/transactions/${id}`),
  });
}

type ListSnapshot = [QueryKey, TransactionsResponse | undefined][];

export function useUpdateTransaction() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: TransactionPatch }) =>
      apiFetch<Transaction>(conn, `/transactions/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ['transactions'] });
      await qc.cancelQueries({ queryKey: ['transaction', id] });
      const apply = (t: Transaction): Transaction => ({
        ...t,
        ...patch,
        ...('categoryId' in patch ? { categorySource: 'user' as const } : {}),
        ...('flow' in patch ? { flowSource: 'user' as const } : {}),
      });
      const lists: ListSnapshot = qc
        .getQueriesData<TransactionsResponse>({ queryKey: ['transactions'] })
        .filter(([, data]) => data?.transactions.some(t => t.id === id));
      for (const [key, data] of lists) {
        qc.setQueryData<TransactionsResponse>(key, { transactions: data!.transactions.map(t => (t.id === id ? apply(t) : t)) });
      }
      const detail = qc.getQueryData<Transaction>(['transaction', id]);
      if (detail) qc.setQueryData<Transaction>(['transaction', id], apply(detail));
      return { lists, detail };
    },
    onError: (_e, { id }, ctx) => {
      if (!ctx) return;
      for (const [key, data] of ctx.lists) qc.setQueryData(key, data);
      if (ctx.detail) qc.setQueryData(['transaction', id], ctx.detail);
    },
    onSettled: () => invalidateSpending(qc),
  });
}

export function useSetSplits() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, splits }: { id: number; splits: Transaction['splits'] }) =>
      apiFetch<Transaction>(conn, `/transactions/${id}/splits`, { method: 'PUT', body: JSON.stringify({ splits }) }),
    onSettled: () => invalidateSpending(qc),
  });
}

export function useRules() {
  const conn = useConn();
  return useQuery({
    queryKey: ['rules'],
    enabled: !!conn.url,
    queryFn: async () => (await apiFetch<{ rules: Rule[] }>(conn, '/rules')).rules,
  });
}

export function useRulePreview(params: RulePreviewParams, enabled: boolean) {
  const conn = useConn();
  return useQuery({
    queryKey: ['rulePreview', params],
    enabled: enabled && !!conn.url,
    queryFn: () => apiFetch<{ matches: number; handSorted?: number }>(conn, `/rules/preview${qs({ ...params })}`),
  });
}

export function useCreateRule() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (rule: NewRule) =>
      apiFetch<{ rule: Rule; updated: number }>(conn, '/rules', { method: 'POST', body: JSON.stringify(rule) }),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['rules'] }), invalidateSpending(qc)]),
  });
}

export function useDeleteRule() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(conn, `/rules/${id}`, { method: 'DELETE' }),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['rules'] }), invalidateSpending(qc)]),
  });
}

export function useSpending(q: SpendingQuery) {
  const conn = useConn();
  return useQuery({
    queryKey: ['spending', q],
    enabled: !!conn.url,
    queryFn: () => apiFetch<SpendingSummary>(conn, `/spending${qs({ ...q })}`),
  });
}

export function useInOut(end: string, months: number) {
  const conn = useConn();
  return useQuery({
    queryKey: ['inout', end, months],
    enabled: !!conn.url,
    queryFn: async () => (await apiFetch<{ months: InOutMonth[] }>(conn, `/spending/inout${qs({ end, months })}`)).months,
  });
}

export function useDaily(month: string) {
  const conn = useConn();
  return useQuery({
    queryKey: ['daily', month],
    enabled: !!conn.url,
    queryFn: async () => (await apiFetch<{ days: DailyPoint[] }>(conn, `/spending/daily${qs({ month })}`)).days,
  });
}

export function useInbox() {
  const conn = useConn();
  return useQuery({
    queryKey: ['inbox'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<InboxResponse>(conn, '/inbox'),
  });
}

export function useCategorisationStats() {
  const conn = useConn();
  return useQuery({
    queryKey: ['categorisationStats'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<CategorisationStats>(conn, '/stats/categorisation'),
  });
}

export function useLimits(month: string) {
  const conn = useConn();
  return useQuery({
    queryKey: ['limits', month],
    enabled: !!conn.url,
    queryFn: () => apiFetch<{ limits: Limit[] }>(conn, `/limits${qs({ month })}`),
  });
}

export function useCreateLimit() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewLimit) => apiFetch<Limit>(conn, '/limits', { method: 'POST', body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['limits'] }),
  });
}

export function useUpdateLimit() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: LimitPatch & { id: number }) =>
      apiFetch<Limit>(conn, `/limits/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['limits'] }),
  });
}

export function useDeleteLimit() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(conn, `/limits/${id}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['limits'] }),
  });
}

export function useOccurrences(from: string, to: string) {
  const conn = useConn();
  return useQuery({
    queryKey: ['occurrences', from, to],
    enabled: !!conn.url,
    queryFn: () => apiFetch<OccurrencesResponse>(conn, `/events/occurrences${qs({ from, to })}`),
  });
}

export function useSetOccurrence() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, date, status }: { eventId: number; date: string; status: OccurrenceStatus | null }) =>
      apiFetch<unknown>(conn, `/events/${eventId}/occurrences/${date}`, { method: 'PUT', body: JSON.stringify({ status }) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['occurrences'] }),
  });
}

export type EventBody = Omit<CalendarEventDef, 'id'>;

export function useEvents() {
  const conn = useConn();
  return useQuery({
    queryKey: ['events'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<{ events: CalendarEventDef[] }>(conn, '/events'),
  });
}

function invalidateEvents(qc: QueryClient) {
  return Promise.all([qc.invalidateQueries({ queryKey: ['occurrences'] }), qc.invalidateQueries({ queryKey: ['events'] })]);
}

export function useCreateEvent() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: EventBody) => apiFetch<CalendarEventDef>(conn, '/events', { method: 'POST', body: JSON.stringify(body) }),
    onSettled: () => invalidateEvents(qc),
  });
}

export function useUpdateEvent() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: Partial<EventBody> & { id: number }) =>
      apiFetch<CalendarEventDef>(conn, `/events/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
    onSettled: () => invalidateEvents(qc),
  });
}

export function useDeleteEvent() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(conn, `/events/${id}`, { method: 'DELETE' }),
    onSettled: () => invalidateEvents(qc),
  });
}

export type ManualAccountBody = { name: string; icon: string | null; valueCents: number; asOf: string };

export function useCreateManualAccount() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ManualAccountBody) => apiFetch<Account>(conn, '/accounts/manual', { method: 'POST', body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });
}

export function useSetAccountValue() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; valueCents: number; asOf: string }) =>
      apiFetch<Account>(conn, `/accounts/${id}/value`, { method: 'PUT', body: JSON.stringify(body) }),
    onSettled: (_d, _e, { id }) =>
      Promise.all([qc.invalidateQueries({ queryKey: ['accounts'] }), qc.invalidateQueries({ queryKey: ['accountValues', id] })]),
  });
}

export function useAccountValues(id: number, enabled = true) {
  const conn = useConn();
  return useQuery({
    queryKey: ['accountValues', id],
    enabled: !!conn.url && enabled,
    queryFn: () => apiFetch<{ values: AccountValue[] }>(conn, `/accounts/${id}/values`),
  });
}

export function useHoldings(id: number, enabled = true) {
  const conn = useConn();
  return useQuery({
    queryKey: ['holdings', id],
    enabled: !!conn.url && enabled,
    queryFn: () => apiFetch<{ holdings: Holding[] }>(conn, `/accounts/${id}/holdings`),
  });
}

export function useDeleteAccount() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(conn, `/accounts/${id}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });
}

export function useNotificationPrefs() {
  const conn = useConn();
  return useQuery({
    queryKey: ['notificationPrefs'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<NotificationPrefs>(conn, '/notifications/prefs'),
  });
}

export function useSetNotificationPrefs() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<NotificationPrefs>) =>
      apiFetch<NotificationPrefs>(conn, '/notifications/prefs', { method: 'PUT', body: JSON.stringify(patch) }),
    onSuccess: prefs => qc.setQueryData(['notificationPrefs'], prefs),
  });
}

export function useRegisterDevice() {
  const conn = useConn();
  return useMutation({ mutationFn: () => registerForPush(conn) });
}

export function useTestNotification() {
  const conn = useConn();
  return useMutation({ mutationFn: () => apiFetch<{ sent: number }>(conn, '/notifications/test', { method: 'POST' }) });
}

export function useCommsec() {
  const conn = useConn();
  return useQuery({
    queryKey: ['commsec'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<CommsecResponse>(conn, '/holdings'),
  });
}

export function useNetWorth(range: NwRange) {
  const conn = useConn();
  const loans = useSettings(s => s.netWorthIncludesLoans) ? '1' : '0';
  return useQuery({
    queryKey: ['networth', range, loans],
    enabled: !!conn.url,
    queryFn: () => apiFetch<NetWorthResponse>(conn, `/networth${qs({ range, loans })}`),
  });
}

/** A trade changes the holdings list, the CommSec balance and net worth. */
function invalidateTrades(qc: QueryClient) {
  return Promise.all(['commsec', 'networth', 'accounts'].map(k => qc.invalidateQueries({ queryKey: [k] })));
}

/** `csv` is the CommSec export text. */
export function useCommsecPreview() {
  const conn = useConn();
  return useMutation({
    mutationFn: (csv: string) =>
      apiFetch<TradePreview>(conn, '/holdings/import/preview', { method: 'POST', body: JSON.stringify({ csv }) }),
  });
}

export function useCommsecImport() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (csv: string) =>
      apiFetch<TradeImport>(conn, '/holdings/import', { method: 'POST', body: JSON.stringify({ csv }) }),
    onSettled: () => invalidateTrades(qc),
  });
}

export function useAddTrade() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewTrade) =>
      apiFetch<{ trade: Trade }>(conn, '/holdings/trades', { method: 'POST', body: JSON.stringify(body) }),
    onSettled: () => invalidateTrades(qc),
  });
}

export function useDeleteTrade() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(conn, `/holdings/trades/${id}`, { method: 'DELETE' }),
    onSettled: () => invalidateTrades(qc),
  });
}

export function useDismissHint() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (transactionId: number) =>
      apiFetch<void>(conn, `/holdings/hints/${transactionId}/dismiss`, { method: 'POST' }),
    onSettled: () => invalidateTrades(qc),
  });
}

export function useProjections() {
  const conn = useConn();
  return useQuery({
    queryKey: ['projections'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<ProjectionsResponse>(conn, '/projections'),
  });
}

/** Partial update: only the fields given change. */
export function useUpdateProfile() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<ProjectionProfile>) =>
      apiFetch<ProjectionProfile>(conn, '/projections/profile', { method: 'PUT', body: JSON.stringify(patch) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['projections'] }),
  });
}

export function useGoals() {
  const conn = useConn();
  return useQuery({
    queryKey: ['goals'],
    enabled: !!conn.url,
    queryFn: () => apiFetch<{ goals: Goal[]; fi: FiProgress }>(conn, '/goals'),
  });
}

export function useCreateGoal() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GoalBody) => apiFetch<Goal>(conn, '/goals', { method: 'POST', body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['goals'] }),
  });
}

export function useUpdateGoal() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: GoalBody & { id: number }) =>
      apiFetch<Goal>(conn, `/goals/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['goals'] }),
  });
}

export function useDeleteGoal() {
  const conn = useConn();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiFetch<void>(conn, `/goals/${id}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['goals'] }),
  });
}
