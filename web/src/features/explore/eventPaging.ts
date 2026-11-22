// Pure helpers for the Explore timeline's two-layer loading.
//
// The page holds a live listener over today+yesterday and pages older events
// in on demand. These are the boundary between those layers and the merge
// that renders them as one list.

/** The subset of AlarmEvent these helpers read, so tests need no Timestamp. */
interface PageableEvent {
  id: string;
  timestamp: { toMillis: () => number };
}

/**
 * Epoch ms of local midnight at the START of yesterday — the boundary between
 * the live listener (>=) and the paged history (<).
 *
 * Deliberately a calendar step, not `now - 2 * 86_400_000`: a fixed-ms day
 * drifts by an hour across a DST shift and would land at 23:00 or 01:00 of the
 * wrong day, cutting a day group in half. setDate(-1) stays on local midnight.
 */
export function liveWindowStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - 1);
  return d.getTime();
}

/**
 * Combine the live and history layers into one newest-first list.
 *
 * The queries are disjoint by construction, but an event arriving while a page
 * is in flight can land in both; deduping by id keeps React keys unique. The
 * live copy wins, being the one that stays subscribed to further updates.
 */
export function mergeEventPages<T extends PageableEvent>(
  live: readonly T[],
  history: readonly T[]
): T[] {
  const byId = new Map<string, T>();
  for (const ev of history) byId.set(ev.id, ev);
  for (const ev of live) byId.set(ev.id, ev);

  return [...byId.values()].sort(
    (a, b) => b.timestamp.toMillis() - a.timestamp.toMillis()
  );
}

/** A date filter as epoch-ms bounds: `start` inclusive, `end` exclusive. Null
 *  on either side means unbounded on that side. */
export interface DayRange {
  start: number | null;
  end: number | null;
}

/** Local midnight at the start of a `YYYY-MM-DD` day (an <input type="date">
 *  value), plus `addDays`. Built from parts, never `new Date("YYYY-MM-DD")`,
 *  which parses as UTC midnight and lands on the wrong day east of Greenwich. */
function localMidnight(day: string, addDays = 0): number {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d + addDays).getTime();
}

/**
 * Convert the filter's From/To inputs into query bounds, or null when neither
 * is set. Both days are inclusive, so `end` is the midnight AFTER `to`.
 * Reversed inputs are swapped rather than producing an empty range.
 */
export function dayRange(from: string, to: string): DayRange | null {
  if (!from && !to) return null;
  const [lo, hi] = from && to && from > to ? [to, from] : [from, to];
  return {
    start: lo ? localMidnight(lo) : null,
    end: hi ? localMidnight(hi, 1) : null,
  };
}

/**
 * The oldest instant whose events are all loaded: a timeline (snapshot) doc
 * older than this has its event row simply not fetched YET.
 *
 * Timeline docs are listened to as one whole collection, but events arrive a
 * page at a time. Counting an older snapshot as an orphan rendered it as a
 * standalone "manual capture" under its own old day, so the table appeared to
 * jump from the last loaded day straight to the newest old snapshot (seen
 * 2026-11-22: 17.11 → 26.10, with every day between present in Firestore).
 */
export function loadedFloor(opts: {
  /** No older page remains. */
  exhausted: boolean;
  /** Timestamp of the oldest paged-in event, or null if none is loaded. */
  oldestHistoryMs: number | null;
  /** The live listener's lower bound, or null when it is not displayed
   *  (a date filter is active). */
  liveStart: number | null;
  /** The filter's lower bound, if any. */
  rangeStart: number | null;
}): number {
  if (opts.exhausted) return opts.rangeStart ?? -Infinity;
  if (opts.oldestHistoryMs !== null) return opts.oldestHistoryMs;
  // Nothing paged in yet: only the live window, if shown, is complete.
  return opts.liveStart ?? Infinity;
}
