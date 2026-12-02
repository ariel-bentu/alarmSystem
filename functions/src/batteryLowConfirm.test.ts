import { describe, it, expect } from "vitest";
import { recordBatteryLowDay, localDay } from "./batteryLowConfirm";

const TZ = "Asia/Jerusalem";
const at = (iso: string) => Date.parse(iso);
const rec = (days: string[] | undefined, now: string, changed: string | null = null) =>
  recordBatteryLowDay({
    days,
    nowMs: at(now),
    batteryChangedAtMs: changed === null ? null : at(changed),
    timeZone: TZ,
  });

describe("recordBatteryLowDay", () => {
  it("a single sighting does not confirm", () => {
    expect(rec(undefined, "2026-11-30T15:02:04Z")).toEqual({
      days: ["2026-11-30"],
      confirmed: false,
    });
  });

  it("several sightings on the SAME day count once", () => {
    const r = rec(["2026-11-30"], "2026-11-30T15:38:21Z");
    expect(r).toEqual({ days: ["2026-11-30"], confirmed: false });
  });

  it("replays the real balcony history without alerting", () => {
    // 10-05, 11-30 x2, 12-01 — the worst observed: 2 days within 7.
    let days: string[] | undefined;
    for (const t of [
      "2026-10-05T12:00:00Z",
      "2026-11-30T15:02:04Z",
      "2026-11-30T15:38:21Z",
      "2026-12-01T15:36:40Z",
    ]) {
      const r = rec(days, t);
      expect(r.confirmed).toBe(false);
      days = r.days;
    }
    expect(days).toEqual(["2026-11-30", "2026-12-01"]);
  });

  it("confirms on the third distinct day within the window", () => {
    const r = rec(["2026-11-26", "2026-11-29"], "2026-12-02T08:00:00Z");
    expect(r).toEqual({
      days: ["2026-11-26", "2026-11-29", "2026-12-02"],
      confirmed: true,
    });
  });

  it("drops days older than the 7-day window", () => {
    const r = rec(["2026-11-25", "2026-11-29"], "2026-12-02T08:00:00Z");
    expect(r).toEqual({ days: ["2026-11-29", "2026-12-02"], confirmed: false });
  });

  it("discards sightings from before the battery was replaced", () => {
    const r = rec(
      ["2026-11-28", "2026-11-29"],
      "2026-12-02T08:00:00Z",
      "2026-11-30T10:00:00Z"
    );
    expect(r).toEqual({ days: ["2026-12-02"], confirmed: false });
  });

  it("uses the local day, not UTC", () => {
    // 23:30 UTC on 12-01 is 01:30 on 12-02 in Jerusalem.
    expect(localDay(at("2026-12-01T23:30:00Z"), TZ)).toBe("2026-12-02");
  });
});
