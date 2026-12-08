// What to do when the device reports a change in NVR reachability
// (/{projectId}/state/nvr, written by the firmware's NvrLocator).
//
// Why this exists: after the 2026-11-19 grid outage the NVR came back on a
// new DHCP address, and for two weeks every capture failed silently and the
// AI judge saw nothing. The device now probes the NVR, rescans the LAN when
// it disappears, and reports here:
//
//   moved       - found it at a new address. Rewrite Firestore nvrHost so the
//                 config stays the source of truth (the device is already
//                 using the new host from RAM), and tell the owner, who
//                 should reserve the address on the router.
//   unreachable - not at the configured address and nowhere on the /24.
//                 Loud: snapshots and the judge are off until it returns.
//   ok          - reachable. Worth a word only as a recovery.
//
// Pure, so the whole policy is unit-tested; onNvrStatus.ts does the I/O.

import type { Severity } from "./pushover";

export interface NvrReport {
  status: "ok" | "moved" | "unreachable";
  host: string;
  from?: string;
  at?: number;
}

export interface NvrAction {
  /** New Firestore nvrHost, when the config should follow the device. */
  updateHost?: string;
  message?: { text: string; severity: Severity; title: string };
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/** Device-written strings reach Firestore config and HTML messages: IPv4 only. */
export function isIpv4(s: unknown): s is string {
  return typeof s === "string" && IPV4.test(s);
}

export function parseNvrReport(v: unknown): NvrReport | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.status !== "ok" && o.status !== "moved" && o.status !== "unreachable") return null;
  if (!isIpv4(o.host)) return null;
  if (o.status === "moved" && !isIpv4(o.from)) return null;
  return {
    status: o.status,
    host: o.host,
    ...(isIpv4(o.from) ? { from: o.from } : {}),
    ...(typeof o.at === "number" ? { at: o.at } : {}),
  };
}

export function decideNvrAction(
  before: NvrReport | null,
  after: NvrReport | null,
  configuredHost: string | undefined
): NvrAction {
  if (!after) return {};
  if (before && before.status === after.status && before.host === after.host) return {};

  if (after.status === "moved") {
    return {
      // Only replace the address the device says it left. If the owner has
      // typed something else meanwhile, that edit wins and the device will
      // follow it (NvrLocator drops its override on a different host).
      ...(configuredHost === after.from ? { updateHost: after.host } : {}),
      message: {
        title: "Camera recorder moved",
        severity: "loud",
        text:
          `📷 <b>Camera recorder changed address</b>: ${after.from} → ${after.host}. ` +
          "Found and updated automatically. Reserve its address on the router " +
          "so it stops moving.",
      },
    };
  }

  if (after.status === "unreachable") {
    return {
      message: {
        title: "Cameras unreachable",
        severity: "loud",
        text:
          `📷 <b>Cameras unreachable</b>: the recorder is not at ${after.host} and ` +
          "was not found on the network. No snapshots and no AI judge until it is " +
          "back, so alerts from non-definite sensors stay at normal priority and held " +
          "sirens sound when the hold expires. Check the recorder's power and cable.",
      },
    };
  }

  // ok: a recovery is news, a first report or a routine "still fine" is not.
  if (before?.status === "unreachable") {
    return {
      message: {
        title: "Cameras back",
        severity: "notice",
        text: `📷 Cameras reachable again at ${after.host}.`,
      },
    };
  }
  return {};
}
