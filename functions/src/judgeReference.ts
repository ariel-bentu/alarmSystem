// Reference frames for the AI judge — EXPERIMENTAL, observe-only.
//
// Showing the judge an EMPTY frame of the same camera in similar light before
// the frame under test made people at the gate after dark much easier to tell
// from scenery (0.49 → 0.68 for the weakest one; 2026-12-14, 55 frames). This
// keeps one reference per camera per light ("day" / "night") fresh without a
// firmware change:
//
//   1. doSchedule, at 13:00 and 02:00 local, writes a request marker
//      `projects/{id}/judgeRefs/request = {at, slot}` and then the ordinary
//      manual-capture command `commands/capture = {at}`.
//   2. The device grabs every channel and uploads each one as
//      `snapshots/MANUAL/{at}/chN.jpg` — it keys the upload on the command's
//      own `at`, so an upload whose ts EQUALS the marker's `at` is ours. A
//      capture the user requested never matches.
//   3. onSnapshotUploaded scores it; only a clearly empty frame
//      (p(person) < REF_EMPTY_MAX) replaces `judgeRefs/{slot}_ch{N}`. A frame
//      with someone in it keeps yesterday's reference.
//
// References live in Storage like every snapshot and so expire with
// snapshotRetentionDays; a missing object just means "no reference".
// judgeRefs has no rule in firestore.rules, so clients cannot read or write it.

import type { Firestore } from "firebase-admin/firestore";
import type { Database } from "firebase-admin/database";
import type { Project } from "./types";

export type RefSlot = "day" | "night";

/** A candidate becomes the reference only if p(any person) is below this. */
export const REF_EMPTY_MAX = 0.25;

const DEFAULT_TIME_ZONE = "Asia/Jerusalem";

/** Local hour 06:00-16:59 is "day", else "night". Coarse on purpose; see the plan doc. */
export function referenceSlot(ts: number, timeZone?: string): RefSlot {
  let hour: number;
  try {
    hour = localHour(ts, timeZone || DEFAULT_TIME_ZONE);
  } catch {
    hour = localHour(ts, DEFAULT_TIME_ZONE); // an invalid zone string throws
  }
  return hour >= 6 && hour < 17 ? "day" : "night";
}

function localHour(ts: number, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(
      new Date(ts)
    )
  );
}

/** Only projects already running the observe experiment on the Decisions judge. */
export function wantsReferences(project: Project): boolean {
  return (
    project.cameraTrigger === "observe" &&
    project.nvrMode === "capture+judge" &&
    project.judgeProvider === "gemini-decision"
  );
}

const requestPath = (projectId: string) => `projects/${projectId}/judgeRefs/request`;
const refPath = (projectId: string, slot: RefSlot, channel: number) =>
  `projects/${projectId}/judgeRefs/${slot}_ch${channel}`;

/**
 * doSchedule task. The marker is written BEFORE the command, so the upload
 * can never arrive ahead of the marker that identifies it.
 */
export async function requestReferenceCaptures(
  deps: { db: Pick<Firestore, "doc" | "collection">; rtdb: Pick<Database, "ref"> },
  slot: RefSlot,
  now: number
): Promise<void> {
  const projects = await deps.db.collection("projects").get();
  for (const doc of projects.docs) {
    const project = { id: doc.id, ...doc.data() } as Project;
    if (!wantsReferences(project)) continue;
    try {
      await deps.db.doc(requestPath(project.id)).set({ at: now, slot });
      await deps.rtdb.ref(`${project.id}/commands/capture`).set({ at: now });
      console.log(`judgeReference: requested ${slot} reference capture for ${project.id}`);
    } catch (err) {
      console.error(`judgeReference: request failed for ${project.id}`, err);
    }
  }
}

/** The slot this MANUAL upload was requested for, or null if the user asked for it. */
export async function pendingReferenceSlot(
  db: Pick<Firestore, "doc">,
  projectId: string,
  ts: number
): Promise<RefSlot | null> {
  const snap = await db.doc(requestPath(projectId)).get();
  const req = snap.exists ? (snap.data() as { at?: unknown; slot?: unknown }) : null;
  if (!req || req.at !== ts) return null;
  return req.slot === "day" || req.slot === "night" ? req.slot : null;
}

/** Replaces the reference when the candidate is clearly empty. True if stored. */
export async function storeReferenceIfEmpty(
  db: Pick<Firestore, "doc">,
  projectId: string,
  slot: RefSlot,
  channel: number,
  objectName: string,
  ts: number,
  personP: number
): Promise<boolean> {
  if (!(personP < REF_EMPTY_MAX)) return false;
  await db.doc(refPath(projectId, slot, channel)).set({ objectName, ts, p: personP });
  return true;
}

/** The current reference image for a camera and light, or null (none yet, or expired). */
export async function loadReference(
  deps: {
    db: Pick<Firestore, "doc">;
    downloadJpeg(projectId: string, objectName: string): Promise<Buffer>;
  },
  projectId: string,
  slot: RefSlot,
  channel: number
): Promise<{ jpeg: Buffer; ts: number } | null> {
  try {
    const snap = await deps.db.doc(refPath(projectId, slot, channel)).get();
    const ref = snap.exists ? (snap.data() as { objectName?: unknown; ts?: unknown }) : null;
    if (!ref || typeof ref.objectName !== "string" || typeof ref.ts !== "number") return null;
    return { jpeg: await deps.downloadJpeg(projectId, ref.objectName), ts: ref.ts };
  } catch (err) {
    console.log(`judgeReference: no usable ${slot} reference for ${projectId} ch${channel}`, err);
    return null;
  }
}
