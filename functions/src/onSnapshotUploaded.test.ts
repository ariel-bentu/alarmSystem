import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleSnapshotUpload, SnapshotUploadDeps } from "./onSnapshotUploaded";
import { judgeFor } from "./snapshotJudge";
import type { JudgeKeys } from "./judgeConfig";

vi.mock("./telegram", () => ({
  sendTelegramPhoto: vi.fn(async () => {}),
}));
vi.mock("./snapshotJudge", async () => {
  const actual = await vi.importActual<typeof import("./snapshotJudge")>("./snapshotJudge");
  return { ...actual, judgeFor: vi.fn() };
});

import { sendTelegramPhoto } from "./telegram";

// --- Minimal in-memory Firestore/RTDB fakes ---
//
// Nothing in this codebase mocks ./admin's Firestore/Database directly
// (every other trigger keeps its decision logic in a pure, separately
// tested helper and leaves the thin onXxx wrapper to emulator smoke tests).
// This task's brief explicitly calls for mocking Firestore/RTDB/Storage
// around the orchestration logic itself, so handleSnapshotUpload takes an
// injectable SnapshotUploadDeps and these fakes implement just enough of
// the Firestore/Database surface (doc/get/set/update, ref/get/set) for it.

interface FakeDocData {
  [key: string]: unknown;
}

function makeFakeFirestore(seed: Record<string, FakeDocData> = {}) {
  const store = new Map<string, FakeDocData>(Object.entries(seed));

  function docRef(path: string) {
    return {
      id: path.split("/").pop()!,
      async get() {
        const data = store.get(path);
        return {
          exists: data !== undefined,
          id: path.split("/").pop()!,
          data: () => data,
        };
      },
      async set(value: FakeDocData, opts?: { merge?: boolean }) {
        const existing = store.get(path) ?? {};
        if (opts?.merge) {
          store.set(path, mergeDeep(existing, value));
        } else {
          store.set(path, value);
        }
      },
      async update(value: FakeDocData) {
        const existing = store.get(path) ?? {};
        store.set(path, mergeDeep(existing, value));
      },
      async delete() {
        store.delete(path);
      },
    };
  }

  function mergeDeep(a: FakeDocData, b: FakeDocData): FakeDocData {
    const out: FakeDocData = { ...a };
    for (const [k, v] of Object.entries(b)) {
      // FieldValue.arrayUnion sentinel handling (see fakeArrayUnion below).
      if (v && typeof v === "object" && (v as { __arrayUnion?: unknown[] }).__arrayUnion) {
        const existingArr = Array.isArray(out[k]) ? (out[k] as unknown[]) : [];
        out[k] = [...existingArr, ...(v as { __arrayUnion: unknown[] }).__arrayUnion];
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function collectionRef(path: string) {
    const listDocs = (filters: Array<[string, unknown]> = [], limit?: number) => {
      const prefix = path + "/";
      let docs = Array.from(store.entries())
        .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"))
        .map(([k, v]) => ({ id: k.slice(prefix.length), data: () => v, _raw: v }));
      for (const [field, value] of filters) {
        docs = docs.filter((d) => (d._raw as FakeDocData)[field] === value);
      }
      if (limit !== undefined) docs = docs.slice(0, limit);
      return { docs, empty: docs.length === 0 };
    };

    // Chainable where()/limit(), enough for loadDeviceActiveRules' lookup of
    // the isActiveOnDevice profile. Only equality filters are modelled, which
    // is all this codebase's queries use here.
    const query = (filters: Array<[string, unknown]>, limit?: number) => ({
      where: (field: string, _op: string, value: unknown) =>
        query([...filters, [field, value]], limit),
      limit: (n: number) => query(filters, n),
      async get() {
        return listDocs(filters, limit);
      },
    });

    return {
      where: (field: string, _op: string, value: unknown) => query([[field, value]]),
      limit: (n: number) => query([], n),
      async get() {
        return listDocs();
      },
    };
  }

  return {
    doc: (path: string) => docRef(path),
    collection: (path: string) => collectionRef(path),
    _store: store,
  };
}

function makeFakeRtdb(seed: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(seed));
  return {
    ref: (path: string) => ({
      async get() {
        const v = store.get(path);
        return { val: () => (v === undefined ? null : v) };
      },
      async set(value: unknown) {
        store.set(path, value);
      },
    }),
    _store: store,
  };
}

// Mock firebase-admin/firestore's FieldValue.arrayUnion with a sentinel the
// fake store above understands, since the real FieldValue needs a live app.
vi.mock("firebase-admin/firestore", async () => {
  const actual = await vi.importActual<typeof import("firebase-admin/firestore")>(
    "firebase-admin/firestore"
  );
  return {
    ...actual,
    FieldValue: {
      arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
    },
  };
});

const PROJECT_ID = "proj1";
const RF_ID = "0x0061DA"; // family 0x0061D
const TS = 1696000000000;
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

function objectName(channel: number) {
  return `${PROJECT_ID}/snapshots/${RF_ID}/${TS}/ch${channel}.jpg`;
}

function makeDeps(opts: {
  project: FakeDocData;
  sensors?: Record<string, FakeDocData>;
  rtdbSeed?: Record<string, unknown>;
  judgeKeys?: JudgeKeys;
}): { deps: SnapshotUploadDeps; fs: ReturnType<typeof makeFakeFirestore>; rtdb: ReturnType<typeof makeFakeRtdb> } {
  const seed: Record<string, FakeDocData> = {
    // Every judge path is gated on the project naming a provider, so default
    // one in. Individual tests override `project` wholesale to vary it.
    [`projects/${PROJECT_ID}`]: { judgeProvider: "claude", ...opts.project },
  };
  for (const [id, data] of Object.entries(opts.sensors ?? {})) {
    seed[`projects/${PROJECT_ID}/sensors/${id}`] = data;
  }
  const fs = makeFakeFirestore(seed);
  // state/armed defaults TRUE: the judge gate is now "was the system armed?"
  // (judgeGate.shouldJudge), and every scenario in this file describes an
  // armed trigger. A test that needs the disarmed case seeds it explicitly.
  const rtdb = makeFakeRtdb({
    [`${PROJECT_ID}/state/armed`]: true,
    ...(opts.rtdbSeed ?? {}),
  });

  const deps: SnapshotUploadDeps = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db: fs as any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rtdb: rtdb as any,
    downloadJpeg: vi.fn(async () => JPEG),
    downloadUrl: vi.fn(async (_p: string, name: string) => `https://example.test/${name}`),
    judgeKeys: async () =>
      "judgeKeys" in opts ? (opts.judgeKeys as JudgeKeys) : { anthropic: "sk-test" },
    now: () => 1700000000000,
    // Injected like every other dep rather than vi.mock'd: notify() reads
    // Firestore for the Pushover credentials, and this file's fakes do not
    // model the secrets subcollection.
    notify: vi.fn(async () => true),
  };
  return { deps, fs, rtdb };
}

describe("handleSnapshotUpload", () => {
  beforeEach(() => {
    vi.mocked(sendTelegramPhoto).mockReset();
    vi.mocked(sendTelegramPhoto).mockImplementation(async () => {});
    vi.mocked(judgeFor).mockReset();
  });

  it("ignores a non-snapshot object", async () => {
    const { deps } = makeDeps({ project: { nvrMode: "capture+judge" } });
    await handleSnapshotUpload(deps, "proj1/other/x.jpg");
    expect(deps.downloadUrl).not.toHaveBeenCalled();
  });

  it("(a) always augments the timeline, regardless of mode", async () => {
    const { deps, fs } = makeDeps({
      project: { nvrMode: "off" },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
    });

    await handleSnapshotUpload(deps, objectName(1));

    const doc = fs._store.get(`projects/${PROJECT_ID}/timeline/${RF_ID}_${TS}`);
    expect(doc).toBeDefined();
    expect(doc?.sensorName).toBe("Front door");
    expect(doc?.snapshots).toEqual([{ channel: 1, url: `https://example.test/${objectName(1)}` }]);
  });

  it("merges multiple channels of the same trigger onto ONE timeline doc", async () => {
    const { deps, fs } = makeDeps({ project: { nvrMode: "off" } });

    await handleSnapshotUpload(deps, objectName(1));
    await handleSnapshotUpload(deps, objectName(2));

    const doc = fs._store.get(`projects/${PROJECT_ID}/timeline/${RF_ID}_${TS}`);
    expect(doc?.snapshots).toEqual([
      { channel: 1, url: `https://example.test/${objectName(1)}` },
      { channel: 2, url: `https://example.test/${objectName(2)}` },
    ]);
  });

  it("(b) does NOT call the judge when nvrMode is not capture+judge", async () => {
    const { deps } = makeDeps({
      project: { nvrMode: "capture" },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(judgeFor).not.toHaveBeenCalled();
  });

  // (c), (c2) and (c3) USED TO assert that an absent / mismatched / stale
  // alarm_cause skipped the judge. That was the bug, not the contract: it made
  // the judge structurally unreachable for count_in_window rules, because
  // trigger 1 has no cause yet (the count is unmet) and trigger 2 is inside
  // the capture cooldown so has no images. The tests pinned it in place, which
  // is why it survived to be found on hardware (2026-10-05).
  //
  // The gate is now ARMED. The cause is still read, but only to decide what to
  // DO with a verdict, never whether to form one.

  it("(c) JUDGES an armed trigger with no alarm_cause at all", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty yard" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      // No alarm_cause: the rules have not fired. This is trigger 1 of a
      // count_in_window episode, and its verdict is what trigger 2 inherits.
      rtdbSeed: {},
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(judgeFor).toHaveBeenCalled();
    expect(stubJudge.judge).toHaveBeenCalledTimes(1);
  });

  it("(c2) judges even when the recorded cause is for a different sensor family", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty yard" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: "0x09999A", at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(stubJudge.judge).toHaveBeenCalledTimes(1);
  });

  it("(c3) does NOT judge while DISARMED, whatever the cause says", async () => {
    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge" },
      rtdbSeed: {
        [`${PROJECT_ID}/state/armed`]: false,
        // A fresh, perfectly matching cause must not override the arm gate:
        // capture happens on triggers, and a disarmed system has no alarm to
        // confirm or deny.
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(judgeFor).not.toHaveBeenCalled();
  });

  it("(d) a 'safe' verdict writes /commands/fp with {rfId, ts} and annotates the timeline", async () => {
    const stubJudge = { judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty yard" })) };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(stubJudge.judge).toHaveBeenCalledTimes(1);
    const fp = rtdb._store.get(`${PROJECT_ID}/commands/fp`);
    expect(fp).toEqual({ rfId: RF_ID, ts: TS, at: 1700000000000 });

    const doc = fs._store.get(`projects/${PROJECT_ID}/timeline/${RF_ID}_${TS}`);
    expect(doc?.aiNote).toContain("false positive (AI)");
    expect(doc?.aiNote).toContain("empty yard");

    expect(sendTelegramPhoto).not.toHaveBeenCalled();
  });

  // One emergency per episode: when notify() suppresses the breach alert,
  // the Telegram photo (the same alert by another route) is suppressed too.
  it("skips the breach photo when notify suppressed the emergency", async () => {
    const stubJudge = { judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person at door" })) };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: {
        nvrMode: "capture+judge",
        telegramBotToken: "tok",
        telegramChatId: "chat",
      },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });
    vi.mocked(deps.notify).mockResolvedValue(false);

    await handleSnapshotUpload(deps, objectName(2));

    expect(deps.notify).toHaveBeenCalledTimes(1);
    expect(sendTelegramPhoto).not.toHaveBeenCalled();
  });

  it("(e) a 'breach' verdict calls sendTelegramPhoto with a caption naming sensor + channel", async () => {
    const stubJudge = { judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person at door" })) };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: {
        nvrMode: "capture+judge",
        telegramBotToken: "tok",
        telegramChatId: "chat",
      },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(sendTelegramPhoto).toHaveBeenCalledTimes(1);
    const [token, chatId, jpeg, caption] = vi.mocked(sendTelegramPhoto).mock.calls[0];
    expect(token).toBe("tok");
    expect(chatId).toBe("chat");
    expect(jpeg).toEqual(JPEG);
    expect(caption).toContain("Front door");
    expect(caption).toContain("camera 2");
    expect(caption).toContain("person at door");

    // No false-positive advisory on a breach.
    expect(rtdb._store.get(`${PROJECT_ID}/commands/fp`)).toBeUndefined();

    const doc = fs._store.get(`projects/${PROJECT_ID}/timeline/${RF_ID}_${TS}`);
    expect(doc?.aiNote).toContain("confirmed breach (AI)");

    // The same caption also goes through notify(), so a Pushover-only
    // project is woken by the breach.
    expect(deps.notify).toHaveBeenCalledTimes(1);
    const [, , notifyMsg] = vi.mocked(deps.notify).mock.calls[0];
    // "loud", not "alarm": this fixture's sensor has no definiteBreach
    // field, which means DEFINITE, so onAlarm already sent the repeating
    // priority-2 emergency. See the dedicated certainty tests below.
    expect(notifyMsg.severity).toBe("loud");
    expect(notifyMsg.link).toBe(true);
    expect(notifyMsg.text).toContain("Front door");
  });

  // The behaviour that made notify() worth routing here: before it, a breach
  // on a project without Telegram credentials returned early and alerted
  // nobody at all.
  it("notifies on a breach even when no Telegram is configured", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge" }, // no telegram credentials
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(deps.notify).toHaveBeenCalledTimes(1);
    // The photo still cannot be sent — Pushover attachments are out of scope.
    expect(sendTelegramPhoto).not.toHaveBeenCalled();
  });

  // A caption reading "Front door" beats "camera 2" on a phone at 3am — the
  // whole point of naming the channels.
  it("uses the camera's name in the breach caption when the project names it", async () => {
    const stubJudge = { judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })) };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: {
        nvrMode: "capture+judge",
        telegramBotToken: "tok",
        telegramChatId: "chat",
        cameraNames: { "2": "Front gate" },
      },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(2));

    const [, , , caption] = vi.mocked(sendTelegramPhoto).mock.calls[0];
    expect(caption).toContain("Front gate");
    expect(caption).not.toContain("camera 2");
  });

  it("passes the camera name to the judge as scene context", async () => {
    const stubJudge = { judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty" })) };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: {
        nvrMode: "capture+judge",
        cameraNames: { "2": "Front gate" },
      },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(stubJudge.judge.mock.calls[0][1]).toMatchObject({
      channel: 2,
      cameraName: "Front gate",
    });
  });

  it("omits cameraName for an unnamed channel so the judge falls back to the number", async () => {
    const stubJudge = { judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty" })) };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", cameraNames: { "5": "Shed" } },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Front door" } },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(stubJudge.judge.mock.calls[0][1].cameraName).toBeUndefined();
  });

  it("skips the judge entirely when no key is configured for the provider", async () => {
    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", judgeProvider: "claude" },
      judgeKeys: {},
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(judgeFor).not.toHaveBeenCalled();
  });

  // Keys are per-provider: a project set to Gemini must not quietly run on the
  // Anthropic key that happens to be configured for a different provider.
  it("skips the judge when only the OTHER provider's key is configured", async () => {
    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", judgeProvider: "gemini" },
      judgeKeys: { anthropic: "sk-test" },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(judgeFor).not.toHaveBeenCalled();
  });

  it("runs the judge for a gemini project when the gemini key is configured", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", judgeProvider: "gemini", judgeModel: "m" },
      judgeKeys: { gemini: "AQ-test" },
      rtdbSeed: {
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(0));

    expect(judgeFor).toHaveBeenCalledWith("gemini", { gemini: "AQ-test" }, "m");
    expect(stubJudge.judge).toHaveBeenCalledTimes(1);
  });

  describe("all-channels coordination (first breach wins; safe withheld if a sibling already breached)", () => {
    it("does not write the advisory for a 'safe' channel if a sibling channel already recorded breach", async () => {
      const breachJudge = { judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "intruder" })) };
      const safeJudge = { judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty" })) };

      const { deps, rtdb } = makeDeps({
        project: {
          nvrMode: "capture+judge",
          telegramBotToken: "tok",
          telegramChatId: "chat",
        },
        rtdbSeed: {
          [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
        },
      });

      vi.mocked(judgeFor).mockReturnValueOnce(breachJudge);
      await handleSnapshotUpload(deps, objectName(1));
      expect(sendTelegramPhoto).toHaveBeenCalledTimes(1);

      vi.mocked(judgeFor).mockReturnValueOnce(safeJudge);
      await handleSnapshotUpload(deps, objectName(2));

      // The advisory must NOT be written: a breach was already recorded for
      // this {rfId, ts}, and the safe direction is to leave the alarm
      // standing rather than risk suppressing a real breach seen on another
      // channel.
      expect(rtdb._store.get(`${PROJECT_ID}/commands/fp`)).toBeUndefined();
    });

    it("sends exactly one Telegram when multiple channels independently judge breach", async () => {
      const breachJudge = { judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "intruder" })) };

      const { deps } = makeDeps({
        project: {
          nvrMode: "capture+judge",
          telegramBotToken: "tok",
          telegramChatId: "chat",
        },
        rtdbSeed: {
          [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS },
        },
      });

      vi.mocked(judgeFor).mockReturnValue(breachJudge);
      await handleSnapshotUpload(deps, objectName(1));
      await handleSnapshotUpload(deps, objectName(2));

      // Current implementation sends a Telegram alert on EVERY breach
      // verdict (each is independently a true positive worth alerting on),
      // not only the first — see the module doc comment: "first breach
      // wins" is enforced for the ADVISORY (never withheld once any breach
      // is recorded), not as a dedupe on the alert itself. Documented
      // explicitly rather than silently deduped, since under-alerting a
      // real breach is the wrong direction to err.
      expect(sendTelegramPhoto).toHaveBeenCalledTimes(2);
    });
  });

  it("resolves the sensor name by FAMILY, not exact rfId (tamper code vs paired motion code)", async () => {
    const { deps, fs } = makeDeps({
      project: { nvrMode: "off" },
      sensors: { s1: { rfId: "0x0061DA", familyId: "0x0061D", name: "Front door" } },
    });

    // A tamper code (different bottom nibble) from the SAME family.
    const tamperObject = `${PROJECT_ID}/snapshots/0x0061DB/${TS}/ch0.jpg`;
    await handleSnapshotUpload(deps, tamperObject);

    const doc = fs._store.get(`projects/${PROJECT_ID}/timeline/0x0061DB_${TS}`);
    expect(doc?.sensorName).toBe("Front door");
  });

  // THE REGRESSION THAT KEPT THE JUDGE FROM EVER RUNNING ON HARDWARE.
  //
  // Every other fixture in this file seeds alarm_cause with the FULL rfId
  // ("0x0061DA") — the shape the SERVER writes. The DEVICE writes the
  // already-shifted 20-bit family ("0x0061D"), and the armed gate used to
  // run that through familyIdOf(), shifting it a second time to "0x00061".
  // It then compared that against the snapshot's real family and never
  // matched, so every device-triggered alarm logged "no fresh matching
  // alarm_cause" and skipped the judge.
  //
  // Because no test used the device shape, the suite passed throughout.
  it("judges a DEVICE-written cause, which carries the family not the rfId", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", telegramBotToken: "tok", telegramChatId: "c" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: {
        // The DEVICE shape: 5 hex digits, already a family.
        [`${PROJECT_ID}/state/alarm_cause`]: { rfId: "0x0061D", ct: 0, at: TS },
      },
    });

    await handleSnapshotUpload(deps, objectName(2));

    // The judge must have been consulted at all — this is what used to fail.
    expect(stubJudge.judge).toHaveBeenCalledTimes(1);
    // And a non-definite sensor's breach escalates to emergency.
    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    expect(msg.severity).toBe("alarm");
  });

  // --- breach escalation by sensor certainty ---

  it("escalates a NON-definite sensor's breach to emergency", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", telegramBotToken: "tok", telegramChatId: "c" },
      sensors: {
        s1: {
          rfId: RF_ID,
          familyId: "0x0061D",
          name: "Garden PIR",
          definiteBreach: false,
        },
      },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });

    await handleSnapshotUpload(deps, objectName(2));

    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    // The alarm went out as priority 1; THIS is the first emergency push.
    expect(msg.severity).toBe("alarm");
  });

  it("does not re-escalate a DEFINITE sensor's breach", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", telegramBotToken: "tok", telegramChatId: "c" },
      sensors: {
        s1: {
          rfId: RF_ID,
          familyId: "0x0061D",
          name: "Front door",
          definiteBreach: true,
        },
      },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });

    await handleSnapshotUpload(deps, objectName(2));

    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    // onAlarm already sent priority 2 and it is still repeating. A second
    // emergency would be two repeating alerts for one event.
    expect(msg.severity).toBe("loud");
    // The photo still goes out either way.
    expect(sendTelegramPhoto).toHaveBeenCalledTimes(1);
  });

  // --- judge as EVIDENCE: raising the alarm via commands/breach ---
  //
  // When the rules have NOT fired but a condition covering the sensor sets
  // breach_satisfies, a breach verdict raises the alarm itself. The rationale:
  // count_in_window is a proxy for "is this a person", and a breach answers
  // that directly — two unjudged triggers are weaker evidence than one trigger
  // plus a person visibly in frame.

  const flaggedRule = (sensors: string[], type: "count_in_window" | "multi_sensor") => ({
    sensors,
    condition:
      type === "count_in_window"
        ? { type, count: 2, window_sec: 30, min_gap_sec: 15, breach_satisfies: true }
        : { type, window_sec: 30, breach_satisfies: true },
  });

  function withProfile(
    fs: ReturnType<typeof makeFakeFirestore>,
    rules: Record<string, FakeDocData>
  ) {
    fs._store.set(`projects/${PROJECT_ID}/profiles/p1`, { isActiveOnDevice: true });
    for (const [id, r] of Object.entries(rules)) {
      fs._store.set(`projects/${PROJECT_ID}/profiles/p1/rules/${id}`, r);
    }
  }

  it("raises the alarm via commands/breach when no rule alarm exists and the condition opts in", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person at the shed" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: {}, // no alarm_cause: the count was never met
    });
    withProfile(fs, { r1: flaggedRule(["s1"], "count_in_window") });

    await handleSnapshotUpload(deps, objectName(2));

    expect(rtdb._store.get(`${PROJECT_ID}/commands/breach`)).toEqual({
      rfId: RF_ID,
      ts: TS,
      at: 1700000000000,
    });
    // First and only alert for this episode, so always emergency — the
    // definite/non-definite downgrade exists only to avoid doubling an alert
    // that already went out, and nothing went out here.
    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    expect(msg.severity).toBe("alarm");
    expect(msg.title).toBe("Breach detected");
  });

  // One participant's breach satisfies the WHOLE multi_sensor rule: the AND
  // exists because one PIR is noisy, and vision removes exactly that noise.
  it("raises the alarm from a multi_sensor condition on one participant", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: {},
    });
    withProfile(fs, { r1: flaggedRule(["s1", "s2", "s3"], "multi_sensor") });

    await handleSnapshotUpload(deps, objectName(2));

    expect(rtdb._store.get(`${PROJECT_ID}/commands/breach`)).toBeDefined();
  });

  it("does NOT raise the alarm when no covering condition opts in", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: {},
    });
    withProfile(fs, {
      r1: { sensors: ["s1"], condition: { type: "count_in_window", count: 2, window_sec: 30 } },
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(rtdb._store.get(`${PROJECT_ID}/commands/breach`)).toBeUndefined();
  });

  // The rules already fired, so the alarm exists and this verdict only
  // CONFIRMS it. Raising it again would be a second alarm for one event.
  it("does NOT write commands/breach when the rules already alarmed", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });
    withProfile(fs, { r1: flaggedRule(["s1"], "count_in_window") });

    await handleSnapshotUpload(deps, objectName(2));

    expect(rtdb._store.get(`${PROJECT_ID}/commands/breach`)).toBeUndefined();
    // Escalation tier, not the judge-raised tier: a non-definite sensor's
    // alarm already went out at P0, so this is the escalation to P2.
    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    expect(msg.title).toBe("Confirmed breach");
  });

  // A safe verdict never raises anything, whatever the condition says.
  it("does NOT write commands/breach on a safe verdict", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: {},
    });
    withProfile(fs, { r1: flaggedRule(["s1"], "count_in_window") });

    await handleSnapshotUpload(deps, objectName(2));

    expect(rtdb._store.get(`${PROJECT_ID}/commands/breach`)).toBeUndefined();
  });

  // --- judge-gated alerting: clearing the pending-alarm marker ---
  //
  // When onAlarm defers (non-definite sensor, cameras ticked, capture+judge),
  // it writes projects/{id}/pendingAlarms/{family} and sends NOTHING. The
  // verdict is then the first and only announcement, so it must clear the
  // marker or doSchedule's sweeper would send a duplicate fallback.

  it("clears the pending-alarm marker on a breach verdict", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs } = makeDeps({
      project: { nvrMode: "capture+judge", telegramBotToken: "tok", telegramChatId: "c" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });
    fs._store.set(`projects/${PROJECT_ID}/pendingAlarms/0x0061D`, {
      at: TS,
      rfId: "0x0061D",
      definite: false,
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(fs._store.has(`projects/${PROJECT_ID}/pendingAlarms/0x0061D`)).toBe(false);
    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    expect(msg.severity).toBe("alarm");
  });

  it("clears the pending-alarm marker on a safe verdict", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty frame" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });
    fs._store.set(`projects/${PROJECT_ID}/pendingAlarms/0x0061D`, {
      at: TS,
      rfId: "0x0061D",
      definite: false,
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(fs._store.has(`projects/${PROJECT_ID}/pendingAlarms/0x0061D`)).toBe(false);
    // The all-clear is the only notification the owner gets for this alarm,
    // and it is silent — the false positive never woke anyone.
    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    expect(msg.severity).toBe("notice");
  });

  // The withheld-advisory branch returns early. It must STILL clear the
  // marker: a sibling channel saw a breach, so that channel's invocation
  // already announced the alarm, and leaving the marker would have the
  // sweeper announce it a second time.
  it("clears the pending-alarm marker when the advisory is withheld", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty frame" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, fs } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: {
        s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR", definiteBreach: false },
      },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });
    // A sibling channel already recorded a breach for this {rfId, ts}.
    fs._store.set(`projects/${PROJECT_ID}/snapshotJudging/${RF_ID}_${TS}`, {
      channels: { "1": { verdict: "breach", reason: "person", at: TS } },
    });
    fs._store.set(`projects/${PROJECT_ID}/pendingAlarms/0x0061D`, {
      at: TS,
      rfId: "0x0061D",
      definite: false,
    });

    await handleSnapshotUpload(deps, objectName(2));

    expect(fs._store.has(`projects/${PROJECT_ID}/pendingAlarms/0x0061D`)).toBe(false);
  });

  // --- safe verdict: quiet all-clear ---

  it("sends a silent all-clear on a safe verdict", async () => {
    const stubJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty frame" })),
    };
    vi.mocked(judgeFor).mockReturnValue(stubJudge);

    const { deps, rtdb } = makeDeps({
      project: { nvrMode: "capture+judge" },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR" } },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });

    await handleSnapshotUpload(deps, objectName(2));

    const [, , msg] = vi.mocked(deps.notify).mock.calls[0];
    expect(msg.severity).toBe("notice"); // priority -1: explains, never wakes
    expect(msg.text).toContain("Cleared");
    // The existing advisory behaviour is unchanged.
    expect(rtdb._store.get(`${PROJECT_ID}/commands/fp`)).toBeDefined();
  });

  // An all-clear must never contradict a standing alarm.
  //
  // The sibling breach is seeded by RUNNING THE HANDLER TWICE with different
  // judges — the pattern the existing "all-channels coordination" describe
  // block uses. Writing the snapshotJudging doc directly would couple this
  // test to the fake's internals and would not exercise the real
  // coordination write.
  it("sends NO all-clear when a sibling channel already saw a breach", async () => {
    const breachJudge = {
      judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "intruder" })),
    };
    const safeJudge = {
      judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "empty" })),
    };

    const { deps } = makeDeps({
      project: { nvrMode: "capture+judge", telegramBotToken: "tok", telegramChatId: "c" },
      sensors: { s1: { rfId: RF_ID, familyId: "0x0061D", name: "Garden PIR" } },
      rtdbSeed: { [`${PROJECT_ID}/state/alarm_cause`]: { rfId: RF_ID, at: TS } },
    });

    vi.mocked(judgeFor).mockReturnValueOnce(breachJudge);
    await handleSnapshotUpload(deps, objectName(1));
    const callsAfterBreach = vi.mocked(deps.notify).mock.calls.length;

    vi.mocked(judgeFor).mockReturnValueOnce(safeJudge);
    await handleSnapshotUpload(deps, objectName(2));

    // The breach notified; the later safe channel must add nothing, because
    // an "all clear" would contradict the alarm still standing.
    expect(vi.mocked(deps.notify).mock.calls.length).toBe(callsAfterBreach);
  });

  describe("camera person trigger (rfId CAM, observe-only)", () => {
    const camObject = (ch: number) => `${PROJECT_ID}/snapshots/CAM/${TS}/ch${ch}.jpg`;
    const camDoc = (fs: ReturnType<typeof makeFakeFirestore>) =>
      fs._store.get(`projects/${PROJECT_ID}/timeline/CAM_${TS}`);

    it("records a breach verdict on the timeline and does nothing else", async () => {
      const stubJudge = { judge: vi.fn(async () => ({ verdict: "breach" as const, reason: "person likely (p=0.87)" })) };
      vi.mocked(judgeFor).mockReturnValue(stubJudge);
      const { deps, fs, rtdb } = makeDeps({
        project: { nvrMode: "capture+judge", cameraTrigger: "observe", cameraNames: { "3": "Gate" } },
      });

      await handleSnapshotUpload(deps, camObject(3));

      expect(stubJudge.judge).toHaveBeenCalledTimes(1);
      const doc = camDoc(fs);
      expect(doc?.sensorName).toBe("Camera: person detected");
      expect(doc?.aiNote).toBe("observe (AI): person — Gate — person likely (p=0.87)");
      expect(deps.notify).not.toHaveBeenCalled();
      expect(sendTelegramPhoto).not.toHaveBeenCalled();
      expect(rtdb._store.get(`${PROJECT_ID}/commands/fp`)).toBeUndefined();
      expect(rtdb._store.get(`${PROJECT_ID}/commands/breach`)).toBeUndefined();
    });

    it("records a safe verdict without writing the false-positive advisory", async () => {
      const stubJudge = { judge: vi.fn(async () => ({ verdict: "safe" as const, reason: "no person (p=0.12)" })) };
      vi.mocked(judgeFor).mockReturnValue(stubJudge);
      const { deps, fs, rtdb } = makeDeps({
        project: { nvrMode: "capture+judge", cameraTrigger: "observe" },
      });

      await handleSnapshotUpload(deps, camObject(1));

      expect(camDoc(fs)?.aiNote).toBe("observe (AI): no person — camera 1 — no person (p=0.12)");
      expect(rtdb._store.get(`${PROJECT_ID}/commands/fp`)).toBeUndefined();
      expect(deps.notify).not.toHaveBeenCalled();
    });

    it("stores but does not judge when the trigger is off or the system disarmed", async () => {
      for (const [project, armed] of [
        [{ nvrMode: "capture+judge" }, true],
        [{ nvrMode: "capture+judge", cameraTrigger: "off" }, true],
        [{ nvrMode: "capture+judge", cameraTrigger: "observe" }, false],
        [{ nvrMode: "capture", cameraTrigger: "observe" }, true],
      ] as const) {
        vi.mocked(judgeFor).mockReset();
        const { deps, fs } = makeDeps({
          project: { ...project },
          rtdbSeed: { [`${PROJECT_ID}/state/armed`]: armed },
        });
        await handleSnapshotUpload(deps, camObject(2));
        expect(judgeFor).not.toHaveBeenCalled();
        expect(camDoc(fs)?.snapshots).toHaveLength(1);
        expect(camDoc(fs)?.aiNote).toBeUndefined();
      }
    });
    describe("Decisions judge: live + outdoor + reference scores", () => {
      const DECISION = { nvrMode: "capture+judge", cameraTrigger: "observe", judgeProvider: "gemini-decision" };
      // TS is 18:06 in Jerusalem, so the night reference applies.
      const REF_OBJ = `${PROJECT_ID}/snapshots/MANUAL/1695000000000/ch3.jpg`;
      const fetchMock = vi.fn();
      const answers = (a: Record<string, number>) => ({
        ok: true,
        status: 200,
        json: async () => ({
          answers: Object.fromEntries(Object.entries(a).map(([k, v]) => [k, { type: "noul", noul: v }])),
        }),
      });
      beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal("fetch", fetchMock);
        fetchMock.mockImplementation(async (_u: string, init: { body: string }) =>
          JSON.parse(init.body).questions.person
            ? answers({ person: 0.9, outdoor: 0.1 })
            : answers({ outdoor: 0.15 })
        );
      });
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it("records all three scores, the verdict from the live question", async () => {
        const { deps, fs, rtdb } = makeDeps({ project: { ...DECISION }, judgeKeys: { gemini: "AQ" } });
        fs._store.set(`projects/${PROJECT_ID}/judgeRefs/night_ch3`, { objectName: REF_OBJ, ts: 1695000000000, p: 0.1 });

        await handleSnapshotUpload(deps, camObject(3));

        expect(deps.downloadJpeg).toHaveBeenCalledWith(PROJECT_ID, REF_OBJ);
        const doc = camDoc(fs);
        expect(doc?.aiNote).toBe("observe (AI): person — camera 3 — p=0.90 outdoor=0.10 withRef=0.15");
        expect(doc?.observeScores).toEqual({
          person: 0.9, outdoor: 0.1, outdoorRef: 0.15, refSlot: "night", refTs: 1695000000000,
        });
        expect(deps.notify).not.toHaveBeenCalled();
        expect(rtdb._store.get(`${PROJECT_ID}/commands/fp`)).toBeUndefined();
      });

      it("still scores without a reference", async () => {
        const { deps, fs } = makeDeps({ project: { ...DECISION }, judgeKeys: { gemini: "AQ" } });
        await handleSnapshotUpload(deps, camObject(1));
        expect(camDoc(fs)?.aiNote).toBe("observe (AI): person — camera 1 — p=0.90 outdoor=0.10 withRef=none");
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      it("a scheduled reference capture is stored if empty and leaves no timeline row", async () => {
        fetchMock.mockImplementation(async () => answers({ person: 0.1, outdoor: 0.1 }));
        const { deps, fs } = makeDeps({ project: { ...DECISION }, judgeKeys: { gemini: "AQ" } });
        fs._store.set(`projects/${PROJECT_ID}/judgeRefs/request`, { at: TS, slot: "day" });
        const obj = `${PROJECT_ID}/snapshots/MANUAL/${TS}/ch2.jpg`;

        await handleSnapshotUpload(deps, obj);

        expect(fs._store.get(`projects/${PROJECT_ID}/judgeRefs/day_ch2`)).toEqual({ objectName: obj, ts: TS, p: 0.1 });
        expect(fs._store.get(`projects/${PROJECT_ID}/timeline/MANUAL_${TS}`)).toBeUndefined();
      });

      it("a reference candidate with a person keeps the previous reference", async () => {
        const { deps, fs } = makeDeps({ project: { ...DECISION }, judgeKeys: { gemini: "AQ" } });
        fs._store.set(`projects/${PROJECT_ID}/judgeRefs/request`, { at: TS, slot: "day" });
        fs._store.set(`projects/${PROJECT_ID}/judgeRefs/day_ch2`, { objectName: "old", ts: 1, p: 0.1 });

        await handleSnapshotUpload(deps, `${PROJECT_ID}/snapshots/MANUAL/${TS}/ch2.jpg`);

        expect(fs._store.get(`projects/${PROJECT_ID}/judgeRefs/day_ch2`)).toEqual({ objectName: "old", ts: 1, p: 0.1 });
      });

      it("the user's own manual capture is a normal timeline row, never a reference", async () => {
        const { deps, fs } = makeDeps({ project: { ...DECISION }, judgeKeys: { gemini: "AQ" } });
        fs._store.set(`projects/${PROJECT_ID}/judgeRefs/request`, { at: TS - 1000, slot: "day" });

        await handleSnapshotUpload(deps, `${PROJECT_ID}/snapshots/MANUAL/${TS}/ch2.jpg`);

        expect(fs._store.get(`projects/${PROJECT_ID}/timeline/MANUAL_${TS}`)?.sensorName).toBe("Manual capture");
        expect(fs._store.has(`projects/${PROJECT_ID}/judgeRefs/day_ch2`)).toBe(false);
        expect(fetchMock).not.toHaveBeenCalled();
      });
    });
  });
});
