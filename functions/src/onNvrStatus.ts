// Cloud Function: onNvrStatus
// Trigger: RTDB onValueWritten on /{projectId}/state/nvr
//
// The firmware's NvrLocator writes state/nvr only when the NVR's
// reachability CHANGES, so this fires rarely. Policy lives in nvrStatus.ts.
//
// A trigger, not a scheduled job — Cloud Scheduler's 3 free jobs are spent
// (see CLAUDE.md), and the device is the only thing on the LAN that can look.
//
// Rewriting nvrHost fires onProjectConfigChange (nvrHost is in its guard),
// which rebuilds RTDB config; the device then receives the host it is
// already using and drops its RAM override.

import { onValueWritten } from "firebase-functions/v2/database";
import { db } from "./admin";
import { notify } from "./notify";
import { decideNvrAction, parseNvrReport } from "./nvrStatus";
import { Project } from "./types";

export const onNvrStatus = onValueWritten(
  { ref: "/{projectId}/state/nvr", region: "europe-west1" },
  async (event) => {
    const projectId = event.params.projectId;
    const after = parseNvrReport(event.data.after.val());
    if (!after) return;
    const before = parseNvrReport(event.data.before.val());

    const ref = db.doc(`projects/${projectId}`);
    const snap = await ref.get();
    if (!snap.exists) return;
    const project = { id: snap.id, ...snap.data() } as Project;

    const action = decideNvrAction(before, after, project.nvrHost);
    console.log(
      `onNvrStatus: project=${projectId} ${before?.status ?? "-"} -> ${after.status} ` +
        `host=${after.host}${action.updateHost ? ` (updating nvrHost)` : ""}`
    );

    if (action.updateHost) {
      await ref.update({ nvrHost: action.updateHost });
    }
    if (action.message) {
      await notify(projectId, project, action.message);
    }
  }
);
