import { describe, it, expect } from "vitest";
import { decideNvrAction, parseNvrReport, isIpv4 } from "./nvrStatus";

const moved = { status: "moved" as const, host: "192.168.0.64", from: "192.168.0.63" };
const unreachable = { status: "unreachable" as const, host: "192.168.0.63" };
const ok = { status: "ok" as const, host: "192.168.0.64" };

describe("parseNvrReport", () => {
  it("accepts a well-formed report", () => {
    expect(parseNvrReport({ ...moved, at: 1 })).toEqual({ ...moved, at: 1 });
  });
  it("rejects non-IPv4 hosts, since they reach Firestore config and HTML", () => {
    expect(parseNvrReport({ status: "ok", host: "<b>evil</b>" })).toBeNull();
    expect(parseNvrReport({ status: "ok", host: "nvr.local" })).toBeNull();
    expect(parseNvrReport({ status: "ok", host: "192.168.0.300" })).toBeNull();
  });
  it("requires `from` on a move", () => {
    expect(parseNvrReport({ status: "moved", host: "192.168.0.64" })).toBeNull();
  });
  it("rejects unknown statuses and junk", () => {
    expect(parseNvrReport({ status: "scanning", host: "192.168.0.1" })).toBeNull();
    expect(parseNvrReport(null)).toBeNull();
    expect(parseNvrReport("ok")).toBeNull();
  });
  it("isIpv4", () => {
    expect(isIpv4("10.0.0.1")).toBe(true);
    expect(isIpv4("10.0.0")).toBe(false);
  });
});

describe("decideNvrAction", () => {
  it("moved: follows the device and tells the owner loudly", () => {
    const a = decideNvrAction(null, moved, "192.168.0.63");
    expect(a.updateHost).toBe("192.168.0.64");
    expect(a.message?.severity).toBe("loud");
    expect(a.message?.text).toContain("192.168.0.63 → 192.168.0.64");
  });
  it("moved: does not overwrite a host the owner changed meanwhile", () => {
    const a = decideNvrAction(null, moved, "192.168.0.80");
    expect(a.updateHost).toBeUndefined();
    expect(a.message).toBeDefined();
  });
  it("unreachable: loud alert, no config change", () => {
    const a = decideNvrAction(ok, unreachable, "192.168.0.63");
    expect(a.updateHost).toBeUndefined();
    expect(a.message?.severity).toBe("loud");
    expect(a.message?.text).toContain("192.168.0.63");
  });
  it("ok after unreachable: a quiet recovery notice", () => {
    expect(decideNvrAction(unreachable, ok, "192.168.0.64").message?.severity).toBe("notice");
  });
  it("ok on first report or after a move: says nothing", () => {
    expect(decideNvrAction(null, ok, "192.168.0.64")).toEqual({});
    expect(decideNvrAction(moved, ok, "192.168.0.64")).toEqual({});
  });
  it("a rewrite of the same status and host is a no-op", () => {
    expect(decideNvrAction(unreachable, { ...unreachable, at: 5 }, "192.168.0.63")).toEqual({});
  });
  it("deletion does nothing", () => {
    expect(decideNvrAction(ok, null, "192.168.0.64")).toEqual({});
  });
});
