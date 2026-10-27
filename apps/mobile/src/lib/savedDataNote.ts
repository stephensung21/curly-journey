import { plainDay, sydneyDate } from './days';

const time = (at: Date) =>
  at.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Australia/Sydney' }).replace(/\s/g, '').toLowerCase();

/**
 * "Offline · showing data from 9:41am" when the latest load failed but saved data is on screen; null otherwise.
 * Takes a query's isError and dataUpdatedAt (0 when nothing has loaded).
 */
export function savedDataNote(q: { isError: boolean; dataUpdatedAt: number }, now: Date): string | null {
  if (!q.isError || !q.dataUpdatedAt) return null;
  const at = new Date(q.dataUpdatedAt);
  const day = sydneyDate(at);
  const when = day === sydneyDate(now) ? time(at) : `${plainDay(day)} ${time(at)}`;
  return `Offline · showing data from ${when}`;
}
