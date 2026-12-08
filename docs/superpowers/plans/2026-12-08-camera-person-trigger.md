# Camera person trigger (observe-only) — plan

2026-12-08. Prompted by the Decisions judge being fast and cheap enough to
run on more than sensor triggers.

## What was measured first

Against the real NVR (NBD90S08N-UW6, fw V4.03.R11, DVRIP port 34567):

- `SystemFunction.AlarmFunction` lists `MotionDetect` and
  `HumanDectionNVRNew`. Motion detect is on for all 8 channels with
  `MessageEnable: true`; `Detect.HumanDetection.[N]` is on for 1–3.
- **Subscribe = msg 1500** `{Name:"", SessionID}` → Ret 100. Events then
  arrive unsolicited as **msg 1504**:
  `{"AlarmInfo":{"Channel":1,"Event":"appEventHumanDetectAlarm","StartTime":"…","Status":"Start"}}`,
  followed by a matching `Stop`. Keep-alive = msg 1006 every 20 s.
- **Channel is the same index OPSNAP takes**, i.e. the app's camera number
  (slot 0 has no camera). Verified by walking: path → 1, gate → 3, path → 1.
- **Delivered within 1 s** of the NVR's own StartTime. Two concurrent
  subscribers both receive every event.
- **Only person events are pushed.** Plain pixel motion produced no message
  in 30+ minutes of listening; every `[M]` recording coincided with a person
  event. A coat waved on a stick counted as a person, so the NVR's filter is
  permissive, which is what a pre-filter should be.
- Camera 3 (gate, far subject) missed a person at `Sensitivity: 1` and caught
  one at `2`. Raised to 2 on the NVR; original saved in the session
  scratchpad (`hd3.orig.json`).

## Design

The NVR is the cheap, always-on pre-filter; the Decisions judge is the
verdict. **v1 is observe-only**: every event is captured and judged and the
result lands in the timeline, but nothing notifies and nothing touches the
siren. A week of real nights decides what "alert" should mean.

### Device

- `Config.camTrigger` (`bool`, RTDB `ct: 1`, absent = off).
- `nvr_alarm_watch.h`, header-only, native-tested:
  - `DvripStream` reassembles 20-byte-header frames from a byte stream
    (bounded body; an oversized frame resets the stream).
  - `parseAlarmStart(body, &channel)` true only for a `Start` of a person or
    motion event on channel 1..8.
  - `CamTriggerLink` timing: connect retry backoff, keep-alive cadence,
    silent-socket timeout, per-channel grab cooldown, pending-grab mask.
- `main.cpp` `tickCamTrigger()`: subscribed only while **armed**, `nm == 2`,
  `ct` set, cloud ready, WiFi up, no OTA. On a Start, grab that channel and
  upload under rfId **`CAM`** (`{pid}/snapshots/CAM/{ts}/chN.jpg`), one
  channel per loop() pass. Skipped while the siren sounds / is held / an
  entry delay runs: those moments have their own trigger capture and must
  not be slowed. Per-channel cooldown 30 s.
- Uses `nvrLocator.effectiveHost()`, so it follows an NVR that moved.

### Cloud

- `Project.cameraTrigger?: "off" | "observe"` → `ct: 1` when observe and
  `capture+judge`. In `onProjectConfigChange`'s guard.
- `onSnapshotUploaded`, rfId `CAM`: timeline row named "Camera: person
  detected", judge when armed + `capture+judge` + observe, write
  `aiNote: "observe (AI): …"`. No notify, no `fp`, no `breach`, no
  pendingAlarms, no coordination doc.

### Web

- Camera tab: "Camera person alerts" select (Off / Observe only), saved on
  change like `captureWhenDisarmed`.
- Explore: verdict badge for `observe (AI` notes.

## Not in v1

Alerting on a camera-only breach, siren, NVR sensitivity editing from the UI,
an "NVR alarm link down" report (the locator already reports an unreachable
NVR).

## After a week

Pull every `CAM` timeline row: events per night per camera, judge p
distribution, and eyeball the frames. Then decide on `cameraTrigger:
"alert"` (and its severity).
