import { describe, it, expect, vi } from "vitest";
import {
  referenceSlot, wantsReferences, requestReferenceCaptures, pendingReferenceSlot,
  storeReferenceIfEmpty, loadReference, REF_EMPTY_MAX,
} from "./judgeReference";
import type { Project } from "./types";

function fakeDb(seed: Record<string, Record<string, unknown>> = {}) {
  const store = new Map(Object.entries(seed));
  const order: string[] = [];
  return {
    store,
    order,
    doc: (path: string) => ({
      async get() {
        const d = store.get(path);
        return { exists: d !== undefined, data: () => d };
      },
      async set(v: Record<string, unknown>) {
        order.push(`fs:${path}`);
        store.set(path, v);
      },
    }),
    collection: (path: string) => ({
      async get() {
        const docs = [...store.entries()]
          .filter(([k]) => k.startsWith(path + "/") && !k.slice(path.length + 1).includes("/"))
          .map(([k, v]) => ({ id: k.slice(path.length + 1), data: () => v }));
        return { docs };
      },
    }),
  };
}

function fakeRtdb(order: string[]) {
  const store = new Map<string, unknown>();
  return {
    store,
    ref: (path: string) => ({
      async set(v: unknown) {
        order.push(`rtdb:${path}`);
        store.set(path, v);
      },
    }),
  };
}

const OBSERVING = { cameraTrigger: "observe", nvrMode: "capture+judge", judgeProvider: "gemini-decision" };

describe("referenceSlot", () => {
  // Jerusalem is UTC+2 in December.
  it("splits local day 06:00-16:59 from night", () => {
    expect(referenceSlot(Date.parse("2026-12-14T11:00:00Z"), "Asia/Jerusalem")).toBe("day"); // 13:00
    expect(referenceSlot(Date.parse("2026-12-14T04:00:00Z"), "Asia/Jerusalem")).toBe("day"); // 06:00
    expect(referenceSlot(Date.parse("2026-12-14T15:00:00Z"), "Asia/Jerusalem")).toBe("night"); // 17:00
    expect(referenceSlot(Date.parse("2026-12-14T00:00:00Z"), "Asia/Jerusalem")).toBe("night"); // 02:00
  });

  it("uses Jerusalem for a missing or invalid zone, not the server's UTC", () => {
    const localDayUtcNight = Date.parse("2026-12-14T04:30:00Z"); // 06:30 local, 04:30 UTC
    expect(referenceSlot(localDayUtcNight)).toBe("day");
    expect(referenceSlot(localDayUtcNight, "Not/AZone")).toBe("day");
  });
});

describe("wantsReferences", () => {
  it("only for the observe experiment on the Decisions judge", () => {
    expect(wantsReferences(OBSERVING as Project)).toBe(true);
    expect(wantsReferences({ ...OBSERVING, cameraTrigger: "off" } as Project)).toBe(false);
    expect(wantsReferences({ ...OBSERVING, nvrMode: "capture" } as Project)).toBe(false);
    expect(wantsReferences({ ...OBSERVING, judgeProvider: "gemini" } as Project)).toBe(false);
  });
});

describe("requestReferenceCaptures", () => {
  it("writes the marker before the capture command, for eligible projects only", async () => {
    const db = fakeDb({ "projects/a": OBSERVING, "projects/b": { ...OBSERVING, cameraTrigger: "off" } });
    const rtdb = fakeRtdb(db.order);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await requestReferenceCaptures({ db: db as any, rtdb: rtdb as any }, "night", 1234);
    expect(db.order).toEqual(["fs:projects/a/judgeRefs/request", "rtdb:a/commands/capture"]);
    expect(db.store.get("projects/a/judgeRefs/request")).toEqual({ at: 1234, slot: "night" });
    expect(rtdb.store.get("a/commands/capture")).toEqual({ at: 1234 });
    expect(rtdb.store.has("b/commands/capture")).toBe(false);
  });
});

describe("pendingReferenceSlot", () => {
  it("matches only the exact requested timestamp", async () => {
    const db = fakeDb({ "projects/a/judgeRefs/request": { at: 1234, slot: "day" } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await pendingReferenceSlot(db as any, "a", 1234)).toBe("day");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await pendingReferenceSlot(db as any, "a", 1235)).toBeNull(); // a user's manual capture
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await pendingReferenceSlot(fakeDb() as any, "a", 1234)).toBeNull();
  });
});

describe("storeReferenceIfEmpty", () => {
  it("stores a clearly empty frame and rejects one with a person", async () => {
    const db = fakeDb();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = db as any;
    expect(await storeReferenceIfEmpty(d, "a", "night", 3, "obj", 9, 0.1)).toBe(true);
    expect(db.store.get("projects/a/judgeRefs/night_ch3")).toEqual({ objectName: "obj", ts: 9, p: 0.1 });
    expect(await storeReferenceIfEmpty(d, "a", "night", 3, "obj2", 10, REF_EMPTY_MAX)).toBe(false);
    expect(db.store.get("projects/a/judgeRefs/night_ch3")).toEqual({ objectName: "obj", ts: 9, p: 0.1 });
  });
});

describe("loadReference", () => {
  it("downloads the stored reference", async () => {
    const db = fakeDb({ "projects/a/judgeRefs/day_ch1": { objectName: "o", ts: 5, p: 0.1 } });
    const downloadJpeg = vi.fn(async () => Buffer.from([1]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await loadReference({ db: db as any, downloadJpeg }, "a", "day", 1)).toEqual({
      jpeg: Buffer.from([1]),
      ts: 5,
    });
    expect(downloadJpeg).toHaveBeenCalledWith("a", "o");
  });

  it("is null when there is none or its object expired", async () => {
    const downloadJpeg = vi.fn(async () => {
      throw new Error("404");
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await loadReference({ db: fakeDb() as any, downloadJpeg }, "a", "day", 1)).toBeNull();
    const db = fakeDb({ "projects/a/judgeRefs/day_ch1": { objectName: "o", ts: 5 } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await loadReference({ db: db as any, downloadJpeg }, "a", "day", 1)).toBeNull();
  });
});
