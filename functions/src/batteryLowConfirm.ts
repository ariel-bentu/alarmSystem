// Confirmation for a sensor-REPORTED battery_low (Kerui nibble 0xF) before it
// may alert.
//
// Why: a single 0xF is not evidence. תנועה מרפסת (motion, normal code
// 0x1520FE) sent 0x1520FF — the same code with bit 0 flipped — 4 times in
// ~3,500 packets between Sept and Dec 2026, on batteries replaced 2026-11-13.
// Every one sat inside a burst of normal triggers (kids playing), most at the
// weakest RSSI that sensor ever produced (-92 dBm vs a typical -60..-79). It
// is either a decode error on the last bit or a model-specific nibble; either
// way not a low battery. The old marker made it worse: the next trigger
// cleared batteryAlertSentAt, so every stray packet sent a fresh alert.
//
// The rule: alert only once battery_low has been reported on
// BATTERY_LOW_CONFIRM_DAYS distinct local days within the last
// BATTERY_LOW_WINDOW_DAYS. Measured against the full Firestore history, no
// sensor ever reached it (the worst was 2 days within 7: 11-30, 12-01). A
// genuinely low battery keeps reporting, so it still gets through — a few
// days late, which the stale-battery age check (batteryAgeCheck.ts) backstops.
//
// Sightings before the recorded battery replacement are discarded, so a new
// battery starts from zero.

export const BATTERY_LOW_CONFIRM_DAYS = 3;
export const BATTERY_LOW_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Local calendar day as "YYYY-MM-DD" (en-CA formats ISO-style). */
export function localDay(ms: number, timeZone: string): string {
  return new Date(ms).toLocaleDateString("en-CA", { timeZone });
}

export function recordBatteryLowDay(input: {
  /** Sensor.batteryLowDays as stored (may be absent). */
  days: string[] | undefined;
  nowMs: number;
  /** Sensor.batteryChangedAt in ms, or null when never recorded. */
  batteryChangedAtMs: number | null;
  timeZone: string;
}): { days: string[]; confirmed: boolean } {
  const { nowMs, batteryChangedAtMs, timeZone } = input;
  const today = localDay(nowMs, timeZone);
  // ISO day strings compare correctly as strings.
  let floor = localDay(nowMs - (BATTERY_LOW_WINDOW_DAYS - 1) * DAY_MS, timeZone);
  if (batteryChangedAtMs !== null) {
    const changed = localDay(batteryChangedAtMs, timeZone);
    if (changed > floor) floor = changed;
  }
  const days = Array.from(new Set([...(input.days ?? []), today]))
    .filter((d) => d >= floor)
    .sort();
  return { days, confirmed: days.length >= BATTERY_LOW_CONFIRM_DAYS };
}
