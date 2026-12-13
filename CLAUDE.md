# Alarm System — Project Context

A self-owned home alarm system replacing dependency on the Tuya/Kerui cloud.
The existing Kerui W184 hub and sensors stay in place during the transition —
the new system runs in parallel.

**Detailed history lives in `docs/history/`.** Those files hold measurements
that cost days to establish; read the relevant one before re-investigating
anything it covers. Do not re-litigate their conclusions without new evidence.

## Hardware

| Component | Status | Notes |
|---|---|---|
| ESP32-S3 | **Current edge controller** | 8MB PSRAM, 16MB flash, native USB |
| ESP8266 D1 Mini | **ABANDONED** | Too little RAM — [why](docs/history/esp8266-abandoned.md). Does not compile |
| CC1101 433MHz | Wired, working | RF receive + transmit confirmed |
| Kerui W184 hub | Keep running | on the LAN (see `.local-info`), until decommissioned |
| Kerui sensors | Untouched | 433MHz, 24-bit OOK |
| Siren (YF-SG-081) | Paired over RF | EV1527 via CC1101, hub-free |

Wiring: `docs/hardware-wiring.md` (includes ESP32-S3 pins that must NOT be used).

## Architecture

**Edge** (`firmware/edge/device`, PlatformIO `[env:esp32s3]`) — runs on real
hardware: decodes Kerui packets, evaluates alarm rules, drives the siren over
RF, reports to Firebase.

- Continuous 433MHz receive (`Cc1101Receiver`, interrupt-driven) → `kerui_decoder.h`
  → `kerui_event.h` splits each 24-bit code into a **20-bit family** (the
  sensor) and a **4-bit event nibble** (what it did)
- Arm state + config + siren address persisted to EEPROM (`EepromStore`) —
  survives power loss and WiFi outage
- `AlarmState` evaluates conditions; fires siren via RF (`ev1527_frame.h`)
- WiFi **optional**: when up, `CloudClient` mints a Firebase custom token and
  polls commands/config every 5s, 1s while alarming (polling, not SSE)
- **Local web server** (`http://alarm.local`, LAN-only, no auth): arm/disarm +
  sensor simulator, works fully offline. Toggle persisted in EEPROM
- Task watchdog (30s) reboots on a hang; `state/boot` reports why it last
  restarted — see [watchdog notes](docs/history/watchdog-and-offline-alerts.md)

**Firebase** — project `alarm-system-100`, region `europe-west1`.

- **RTDB**: events, state, config, commands (namespaced per project)
- **Firestore**: users, projects, sensors, profiles, rules, schedules, timeline
- **Functions**: `deviceIngest` (legacy), `mintDeviceToken` (device auth),
  event mirroring, server-side alarm evaluation, config sync, Telegram alerts,
  `doSchedule` (see below)
- **Hosting**: https://alarm-system-100.web.app

**Telegram** — alerts for sensor trigger, alarm, battery low, dead sensor,
device offline/back-online. Commands `/arm /disarm /status /siren off`.
⚠️ **Webhook not registered yet**, so commands do not work (`todo.txt`).

## Scheduled work — ONE function only

`doSchedule` (`functions/src/doSchedule.ts`) is the **only** scheduled
function: it runs every minute and dispatches a declarative cron-style table
(`min`/`hour`/`weekDay`, resolved in Asia/Jerusalem).

**Cloud Scheduler allows only 3 free jobs per BILLING ACCOUNT. Do not add
another `onSchedule()` — add a row to the table instead.** Current tasks:
schedule edges (every minute), device liveness (every minute), dead sensors +
event retention (daily noon).

## Sensor Trigger Conditions

Rules live under a profile; a profile is armed independently on device and
server. Rules are OR'd; a sensor may appear in several rules.

- `immediate` — single trigger fires
- `count_in_window` — N triggers within W seconds
- `entry_delay` — grace period to disarm
- `multi_sensor` — several sensors, each with a required count, all within
  one shared window (AND)
- `always` — single-sensor immediate rules that fire even while disarmed

Only a `trigger` is fed to the rules. The other event types bypass them
entirely and each behaves one deliberate way:

| Event | Siren | Telegram | Rules |
|---|---|---|---|
| `trigger` | via rules | via rules | yes |
| `tamper` | **yes, even while disarmed** (paired sensors only) | always | no |
| `water` | no | once per condition | no |
| `battery_low` | no | once per condition | no |
| `close` | no | no | no — timeline only |

"Once per condition" means a marker on the sensor doc (`waterAlertSentAt`,
`batteryAlertSentAt`). The next normal trigger clears the water marker, the
same shape `deadAlertSentAt` uses. **The battery marker is cleared only by
recording a battery replacement**, and a reported `battery_low` alerts only
after showing up on 3 distinct days within 7 (`batteryLowConfirm.ts`,
2026-12-02). A single `0xF` is noise: תנועה מרפסת sent `0x1520FF` (its motion
code with bit 0 flipped) 4 times in ~3,500 packets on new batteries, always
mid-burst and mostly at −92 dBm. Tamper sirens while disarmed because that is the
threat — sensors are disabled while the house is empty. Accepted cost: a
battery change sounds the siren; silence it with Disarm.

## Firebase Data Layout

```
/{projectId}/events/{rfId}/{timestamp}  → { event, battery_low, rssi }
/{projectId}/state/armed                → bool
/{projectId}/state/siren_active         → bool   (latches — see history doc)
/{projectId}/state/alarm_cause          → { rfId, ct, at } | { label, at }
/{projectId}/state/last_seen            → device UPTIME seconds, NOT epoch
/{projectId}/state/boot                 → { reason, at, fw }
/{projectId}/state/ota                  → { status, version, running, detail?, progress?, at }
/{projectId}/commands/{armed,siren,pair,capture,fp,breach,ota}
/{projectId}/config                     → { a, d, r, c }  thin, index-based
```

Firestore: `/firmware/latest` (published OTA manifest, any signed-in user
reads, no client writes), `/users/{email}`, `/deviceKeys/{apiKeyHash}`, `/projects/{projectId}`
with `members`, `sensors`, `profiles/{id}/rules`, `schedules`, `events`, and
`secrets/notify` (Pushover credentials, `read, write: if isAdmin` — off the
member-readable project doc, editable in Configure → Notifications).

**Device auth:** `mintDeviceToken` (API-key → Firebase custom token, scoped
per project by `database.rules.json`). This is the real firmware's path.
`deviceIngest` is legacy, still used by `smoke/`.

## Project Structure

```
firmware/edge/
  kerui_decoder.h        ← Kerui 433MHz decode + KeruiPacket
  device/                ← main firmware (PlatformIO)
    src/                 ← main.cpp, alarm_state, cloud_client, cc1101_receiver,
                           ev1527_frame, eeprom_store, local_web_server,
                           provisioning_portal, platform_compat, siren_address,
                           kerui_event
    test/                ← native Unity tests (169 tests, 14 suites)
  spike_*/               ← throwaway diagnostic sketches, kept as known-good controls
web/                     ← React + TypeScript (Vite), Firebase Hosting
functions/               ← Cloud Functions (TypeScript, gen-2)
smoke/                   ← emulator smoke tests
docs/history/            ← dated investigation records (see below)
docs/superpowers/        ← design specs and implementation plans
```

**Public-facing docs** (this repo is published): `README.md` is the entry
point, `SECURITY.md` holds the threat model AND the known-issues list (the
firmware-review findings that used to sit in `todo.txt` — keep them in sync
when one is fixed), `CONTRIBUTING.md` covers tests and house rules, MIT
`LICENSE`. Keep real IPs, MACs, and project IDs out of tracked files.

## Commands

```bash
# Firmware. ALWAYS pass -e esp32s3: a bare `pio run` also builds [env:native],
# which fails to link. Check `ls /dev/cu.*` — macOS reassigns the suffix.
#
# The esp32s3 build runs `patch_firebase.py` first, which patches FirebaseClient
# in .pio/libdeps (gitignored, so re-applied after every install). If a library
# update moves the code it anchors on, the patch FAILS THE BUILD by design —
# see docs/upstream/ISSUE.md and update the anchors rather than removing it.
cd firmware/edge/device
pio run -e esp32s3 -t upload --upload-port /dev/cu.usbmodem101
pio test -e native
python3 ../read_serial.py 40 --port /dev/cu.usbmodem101   # --port is REQUIRED

# Decode a crash address
~/.platformio/packages/toolchain-xtensa-esp32s3/bin/xtensa-esp32s3-elf-addr2line \
  -pfiaC -e .pio/build/esp32s3/firmware.elf 0x42000abc

# Bench testing over LAN
curl -s http://alarm.local/status
curl -s -X POST "http://alarm.local/trigger?rfId=0x2E5B73"

# Publish firmware for over-the-air install (dry-run unless --write; builds
# first, refuses a dirty tree or a version not newer than firmware/latest)
cd functions && GOOGLE_APPLICATION_CREDENTIALS=../<sa>.json npm run publish:firmware -- --write

# Web / functions
cd web && npm run lint && npm test && npm run build
cd functions && npx tsc --noEmit && npx vitest run && npm run build
```

## History / investigation records

Read the relevant file before re-investigating. Each records what was
measured, what was ruled out, and the traps that wasted time.

| Doc | Covers |
|---|---|
| [esp8266-abandoned](docs/history/esp8266-abandoned.md) | Why the D1 Mini was dropped: cont-stack exhaustion, TLS budget, heap fragmentation |
| [esp32-s3-port](docs/history/esp32-s3-port.md) | The port that unblocked event writes; ESP32 gotchas (USB CDC, PSRAM, partitions) |
| [cc1101-receive](docs/history/cc1101-receive.md) | Kerui protocol timing, interrupt-based decode |
| [cc1101-transmit](docs/history/cc1101-transmit.md) | TX via FIFO not GDO0, FREND0, the gap-not-pulse finding |
| [siren-hub-free](docs/history/siren-hub-free.md) | Clean-room EV1527 that actually drives the siren; pairing and command codes |
| [alarm-cause-telegram](docs/history/alarm-cause-telegram.md) | Naming what caused an alarm; the `siren_active` latch bug |
| [watchdog-and-offline-alerts](docs/history/watchdog-and-offline-alerts.md) | The 28h silent death, watchdog, boot reporting, offline alerts |
| [cloud-auth-silent-death](docs/history/cloud-auth-silent-death.md) | Dead auth session the watchdog cannot see; why `tokenMinted_` was a one-way latch |
| [tls-handshake-watchdog-reboot](docs/history/tls-handshake-watchdog-reboot.md) | The `twdt` reboots: 120s TLS handshake default vs a 60s watchdog; `vTaskDelay` does not feed the TWDT |
| [firebaseclient-sync-read-timeout](docs/history/firebaseclient-sync-read-timeout.md) | Why `setSyncReadTimeout` could never fire; the local library patch; two wrong fixes first (fd sentinel is 0, not -1) |

**Testing guide:** `docs/testing-device-liveness.md` — what to verify for the
watchdog / offline-alert work (untested on hardware as of 2026-09-02).

## Key Decisions

- **WiFi independence**: alarm logic never depends on the cloud. EEPROM holds
  arm state and config. An offline device still protects the premises — this
  is why the WiFi-loss reboot waits 2h, not minutes.
- **No event buffering v1**: events lost during an outage are acceptable.
- W184 hub stays running in parallel until fully replaced.
- Unknown sensor IDs: logged to RTDB (never dropped — the pairing UI reads
  them from `/events`), ignored for alarm logic until named.
- **A sensor is its 20-bit family, not its 24-bit code.** The bottom nibble
  is an EVENT code, so one physical sensor emits several codes (motion
  `0x0061DA`, tamper `0x0061DB`). Matching is by family everywhere
  (`Sensor.familyId`, `SensorConfig::familyId`, RTDB config `r`); the FULL
  code is still what `/events/{rfId}` is keyed by, because the event code is
  the information the pairing UI needs. The nibble table is duplicated in
  three languages on purpose (`kerui_event.h`, `functions/src/keruiEvent.ts`,
  `web/src/features/configure/keruiEvent.ts`) and a cloud test asserts the
  three agree by value. **No sensor TYPE is derived from it** — `0x9` means
  beam-cut on curtains and door-open on `0x2E5B7`, so it cannot identify a
  device class. See the design doc under `docs/superpowers/specs/`.
- Device-facing RTDB config is thin and index-based (`{a,d,r,c}`) to minimise
  bandwidth, not the verbose named-key shape in early design docs. `r` holds
  families, not full rfIds.
- Local web server (LAN, no auth) is deliberate, toggleable via EEPROM.
- **Most heap/RAM/TLS comments in the firmware describe the ESP8266** and are
  NOT constraints on the S3 (258KB free vs ~5KB). Check which board a comment
  measured before citing it.
- The Kerui decoder and the EV1527 siren encoder are different protocols
  sharing one chip. **Never validate one against the other** — ground truth
  for TX is the siren's physical response, not our own receiver.
- **`web/src/lib/firebase.ts` builds `auth` with `initializeAuth`, never
  `getAuth` — do not "simplify" it back.** `getAuth` eagerly attaches
  `browserPopupRedirectResolver`, whose `_shouldInitProactively` is true on
  mobile browsers, Safari and iOS; on those devices auth initialisation then
  awaits a cross-origin iframe *before* restoring the session, and
  `onAuthStateChanged` — which the whole `Gate()` spinner waits on — cannot
  fire until it finishes. The app uses no redirect sign-in, so the resolver is
  passed as `signInWithPopup`'s third argument instead. The explicit
  `persistence` array must stay, or auth silently drops to in-memory and signs
  everyone out on every reload. Both halves pinned by `lib/firebase.test.ts`.

## Status

**Working on real hardware:** ESP32-S3 boots, provisions WiFi, mints its
Firebase token, decodes real Kerui sensors, evaluates rules, drives the siren
over RF hub-free, serves the LAN web UI, and writes events to Firebase with
Telegram alerts confirmed. 182 native unit tests pass.

**Sensor event families (2026-09-23) — built, not yet on hardware.** Matching
moved from the 24-bit code to the 20-bit family, and tamper / water / close /
battery-low are now distinguished per packet. The cloud + web halves are
deployable on their own and deliver tamper/water/battery alerting without
touching the device. Carried an EEPROM magic bump (`sizeof(Config)`
2580 → 2548); the siren address survived it, as it has every bump since. The
`familyId` backfill (`cd functions && npm run migrate:familyIds`, dry-run by
default) has not been run; every reader derives the family from `rfId` when
it is absent, so nothing is blocked on it.

**False-alarm suppression (2026-10-05) — built, NOT deployed, NOT flashed.**
Prompted by the 05:52 false alarm: `תנועה דלת מחסן` (`0x009BFA`,
non-definite, cameras 1+2) triggered at 05:52:55 and again **6s later**,
satisfied its 2-in-30s `count_in_window`, and Gemini then judged both
channels empty — *"an artifact or insect near the lens"* — **one second
after** the Pushover alert went out. Everything worked as designed; the
design was wrong in two places. Three independent parts:

1. **`min_gap_sec` on `count_in_window`** (optional, absent/0 = unchanged,
   no migration). Two triggers closer than N seconds count as ONE witness,
   so a PIR's own echo cannot corroborate itself. Counting is **greedy from
   the oldest**, so an echo sitting between two sparse triggers is skipped
   rather than blocking the pair. ⚠️ **Pair it with a WIDER `window_sec`** —
   measured on that sensor's 992 events, the median 1st→2nd gap is **10s and
   51% of multi-trigger bursts are ≤10s**, so `min_gap 20` against the
   default 30s window leaves only a `[20,30]` slot (20 of 193 bursts) and
   would suppress genuine two-pass movement. 20/120 is the shape that works;
   the rule editor rejects a gap that cannot fit `(count-1)*gap` in the
   window. `Condition::g` is **`uint8_t` on purpose**: it packs into existing
   padding, so `sizeof(Config)` was unchanged and this half needed **no
   magic bump** (a `uint16_t` cost 128 bytes and tripped the `static_assert`).
2. **Judge-gated notification.** With `judgeWaitSec > 0`, `onAlarm` sends
   **nothing** for a non-definite sensor and the verdict is the only
   announcement (breach → P2, safe → silent all-clear). Gated by
   `judgeDefer.ts` on: opted in AND explicitly non-definite AND
   `capture+judge` AND ≥1 camera ticked — that last condition matters, since
   **10 of 17 sensors here have no cameras** and would otherwise defer to a
   once-a-minute sweeper for no benefit. Marker is keyed by **20-bit family**,
   the only identity `onAlarm` (reads `alarm_cause`) and `onSnapshotUploaded`
   (has the snapshot's rfId + its own `ts`) can both compute. Also closes the
   premature-safe race `onSnapshotUploaded` documented as accepted: a safe
   verdict can now suppress the *only* alert, so waiting for all configured
   channels stopped being optional.
3. **Siren hold** (`sh` + `nd` in RTDB config). A non-definite sensor's siren
   is delayed while the judge looks. ⚠️ **The hold EXPIRES AND FIRES** — an
   offline device, down NVR or judge error sounds the siren *late*, never not
   at all, because alarm logic must not depend on the cloud. The `fp`
   advisory cancels a held siren as well as a sounding one (gating on
   `siren.isActive()` alone would let the deadline fire the siren the cloud
   had just vouched against).

**Fail-loud backstop:** one new row in `doSchedule`'s table (NOT a new
`onSchedule()`) announces any alarm still pending after 45s, so the worst
cloud failure costs ~60s of lateness. `judgeWaitSec` is **off by default**,
so nothing changes on deploy until it is set.

⚠️ **`definiteBreach` is now DEVICE-VISIBLE** — added to
`sensorConfigChanged`'s guard, having been deliberately excluded when
certainty was cloud-only. The device fires the siren locally, so it must know
which sensors to hold; omitting it would mean the hold never arriving, the
same derived-state trap below. `judgeWaitSec` is in
`onProjectConfigChange`'s guard for the same reason, and **doubles as the
hold duration** rather than adding a second knob that could drift.

EEPROM magic bump `0xA1A2B3BB` → `BC` — `sizeof(Config)` 2632 → 2664
(**measured**: the `bool` costs 2 bytes × 16 sensors after padding,
`sirenHoldSec` fits in existing padding). `check:sirenAddress` showed
`0x93CF80` on both sides beforehand, as expected.

**FLASHED 2026-10-05.** The cloud halves are NOT deployed yet, which is a
safe order: without `sh`/`nd` in RTDB config the device parses
`sirenHoldSec` as 0 and every siren fires immediately — exactly today's
behaviour. Nothing changes until functions+web are deployed **and**
`judgeWaitSec` is set (it is off by default). Deploy **functions before
web**: the web writes `judgeWaitSec` and only the functions act on it.

⚠️ **RTDB `/{projectId}/config` is derived state.** `buildRtdbConfig` runs only
from triggers: profile / rule / remote / project-config, plus
`onSensorConfigChange` (added 2026-10-04 for per-sensor camera selection, and
guarded by `sensorConfigChanged` so only device-visible sensor fields —
`rfId`, `familyId`, `cameras` — rebuild).

Sensor writes now DO rebuild, so the `familyId`-backfill trap is closed going
forward. It is still worth knowing: that backfill predates the trigger, so if
it was ever run against live data the config may hold stale full-width rfIds.
`npm run touch:project` forces a rebuild; `npm run dump:configInputs` shows
exactly what the builder reads.

**Stability: 18h16m clean run (2026-09-10)** — single boot, zero `twdt` reboots,
zero stall dumps, flat heap, and crucially **four `-76` socket deaths all
recovered in ~5s** where both previous builds rebooted on the first one (at
10.0h and 18.36h). That ~5s is the configured `setSyncReadTimeout(5)` finally
firing. Proves the FirebaseClient read-timeout fix in
[firebaseclient-sync-read-timeout](docs/history/firebaseclient-sync-read-timeout.md),
on top of the TLS-handshake and blocking-DNS fixes in
[tls-handshake-watchdog-reboot](docs/history/tls-handshake-watchdog-reboot.md).

Note the earlier "23h16m clean run (2026-09-07)" did **not** prove the
dead-socket fix as once claimed — it simply never hit a `-76`. Zero `-76` in a
window is inconclusive, not a pass. Still does NOT clear the silent auth death
seen at 28h/31.76h — that needs ~36h.

**Deployed:** full web app (auth, pairing, profiles/rules, operations,
schedules, timeline, simulator), all Cloud Functions, invite-only access,
per-project notification config.

**Settings merged into Configure (2026-10-05) — built, NOT deployed.**
`/settings` (labelled "Preferences", Hebrew "העדפות") is **gone**; the route
redirects to `/configure`. Configure went from five tabs to seven — **General**
(project name, timezone) and **Notifications** (channels, Telegram
credentials, Pushover sound/repeat/expiry, notify-every-trigger,
send-notification-on-alarm, battery-age months) — and the **Siren** tab grew a
third card holding siren duration + server-triggers-siren.

⚠️ **Save behaviour is per CONTROL, not per tab**, and the split is
deliberate: a checkbox or `<select>` saves on change (confirmed by a toast,
reverting its local state if the write fails), while text and number inputs
stay behind a Save button with the dirty badge and navigation warning. The
edit is *complete* the moment a discrete control changes; for free text there
is no such moment, and instant-saving would write `12` on the way to `120`
and persist half-typed bot tokens. Only the deferred fields are form state —
putting an instant one in `form` would make `isDirty` report a change that is
already saved. `settingsForm.ts` split into `generalSettings.ts`,
`notifySettings.ts` and `sirenSettings.ts` (each beside its tab, tests
ported); `Help` moved to `components/Help.tsx` and the toast to
`lib/useToast.ts`, which `OperationsPage` now shares instead of owning.

⚠️ **`serverActions.sendTelegram` renamed to `serverActions.sendNotification`**
— it has gated both channels since Pushover landed. **No dual-read fallback
and no migration script: the Firestore field is renamed BY HAND.** Rename the
DB field *first*, then deploy functions, then web — an unmigrated doc reads
`undefined` → falsy and sends nothing. The window is narrow because the flag
is only consulted when the siren is suppressed, but it is the one path here
that can silently drop an alert.

Its label was wrong too, and the fix is help text rather than a longer name:
`onSensorEvent` reads the flag **only** in the `else` branch of
`triggerSiren`, because when the siren fires `onAlarm` sends the notification.
So it means **"notify even when the siren is suppressed"** — with
`triggerSiren` on it has no effect at all.

`telegram.ts`'s `sendTelegram`/`sendTelegramPhoto` **keep** their names: that
is the real Telegram transport. Only the project field, and the strings and
comments describing *notification*, were renamed — Telegram-as-a-channel
mentions (credentials, `notifyChannels` values, the breach photo, the
webhook) are left alone on purpose. `batteryAlertMonths` stays
**project-wide**: per-sensor is only the battery start date and the alert
marker, never the threshold.

⚠️ **Pushover credentials are now editable in the UI, which required widening
`firestore.rules`**: `projects/{id}/secrets/notify` went from
`allow read, write: if false` to `if isAdmin(projectId)`. They are still
deliberately NOT on `projects/{id}` — that doc is `allow read: if isMember`,
so a token there ships to every member's browser. **Widening this to
`isMember` would undo the whole point.** The credential card is its own
`<form>` with its own Save (a different document, so a failed credential
write must not roll back an unrelated setting), and the inputs render only
once the read SUCCEEDS — `creds === null` means "not readable", and showing
empty inputs then would invite a save that wipes working credentials. Saving
also syncs the non-secret `pushoverConfigured` mirror that the status badge
and `set:notifyKey` share, and it requires BOTH halves, since Pushover sends
nothing with one.

**Camera person trigger, observe-only (2026-12-08) — DEPLOYED, OTA
installed `2026.12.08-2052-a6cdc28`, running nightly.** Plan + measurements:
`docs/superpowers/plans/2026-12-08-camera-person-trigger.md`. The NVR pushes
its OWN person detection over DVRIP (subscribe msg 1500, events msg 1504,
keep-alive 1006), within 1s, with `Channel` = the same number OPSNAP takes.
**Only person events arrive; plain motion is never pushed** (a waved coat
counts as a person). Camera 3 (gate, far) needed person-detection
`Sensitivity` 1 → 2 on the NVR to catch someone there; changed on the NVR
directly. With `cameraTrigger: "observe"` (Camera tab, RTDB `ct: 1`, only
with capture+judge) the device holds that subscription **while armed**, grabs
the camera that fired (30s cooldown per camera, skipped during siren / hold /
entry delay) and uploads it as rfId **`CAM`**; `onSnapshotUploaded` judges it
and writes `aiNote: "observe (AI): person|no person — …"`. **Nothing alerts,
nothing touches the siren** — a week of real nights decides what alerting
should be. `Config.camTrigger` sits in the padding byte after `nvrHost`
(measured): `sizeof(Config)` unchanged at 2664, no kMagic bump.

⚠️ **Camera 1's lower lens sees the living room through the glass door**: in
the first 5 nights every "person" was the family indoors. Since 2026-12-14
each CAM frame also records two EXPERIMENTAL scores — outdoor-only, and
outdoor given an empty **reference frame** (`judgeReference.ts`, captured by
two `doSchedule` rows at 13:00/02:00, stored only if empty). Results and the
test that motivated them: the plan doc. Sensor-triggered judging is
deliberately untouched. `snapshotRetentionDays` is 60 for the evaluation;
set it back to 14 afterwards.

**Decisions API judge + hold fast-poll (2026-12-08) — DEPLOYED, OTA
installed `2026.12.08-1459-64866a7` (verified `ok`).** `judgeProvider:
"gemini-decision"` (`DecisionJudge`, `gemini-decision-1`, same Gemini key)
scores p(person) and calls breach at ≥ `DECISION_BREACH_THRESHOLD` 0.45. It
is now the live provider. Measured on this project's frames: median 0.6s vs
1.3s, ~580 vs ~1,230 tokens at a third of the price ($0.10/1M, no output).
Empty frames scored 0.08–0.39 (a pedestrian on the street beyond the wall was
the 0.39), people 0.95–0.96. **`resolution: "low"` on purpose**: high scored a
lens blob 0.88. It gives no reasoning, so `aiNote` shows `p=…`. **After dark
(streetlit, 17:52, 4 manual captures) people scored only 0.54–0.87**, the low
end being feet alone at the frame edge, so the threshold went 0.5 → 0.45. The
old LLM judge missed 3 of those 4 ("only bicycles"). Deep-night IR positives
are still untested. Switching back is a dropdown (Camera tab).

The bigger speed win was firmware: the 1s poll applied only while the siren
SOUNDED, so during a `sirenHoldSec` hold `commands/fp` was read every **10s**
(5s cadence, alternating /config and /commands). A safe verdict lands ~7–11s
after the trigger (2.6–4.2s NVR grab + upload, the rest the function), so with
`judgeWaitSec` 15 the cancel often arrived after the hold had fired. Now
`cloudClient.loop(siren.isActive() || pendingSirenDeadlineMs != 0)`.

⚠️ **The NVR changed IP after the 2026-11-19 outage (DHCP) and no capture
worked from ~11-25 to 12-08 — the judge was blind, silently.** A capture
failure only reaches serial. `nvrHost` was corrected, and the same day a guard
was added: **`NvrLocator` (firmware, `nvr_locator.h`, native-tested) + `onNvrStatus`
(cloud)**. The device probes the NVR (connect + DVRIP login) 60s after boot,
every 10 min, and right after a failed grab. Two failures in a row (30s apart)
start a sweep of its own /24, one address per `loop()` step (150ms connect),
that accepts a host only on a successful LOGIN. **Found** → it uses the host
from RAM at once and writes `state/nvr = {status:"moved", host, from}`;
`onNvrStatus` rewrites Firestore `nvrHost` (only if it still equals `from`)
and sends a `loud` notice. **Not found** → `unreachable`, a loud alert, and a
rescan every 30 min. Recovery → a quiet notice. `state/nvr` is written only on
a status CHANGE. **Live-tested 2026-12-08** by setting `nvrHost` to the old
address: it healed in ~110s, cloud config included. The `unreachable` path is
not hardware-tested (needs the NVR unplugged). Grab connect timeout is now 1s
instead of the 3s default, which a dead host cost per channel on every trigger.
A DHCP reservation on the router is still the real fix.

**Portal no longer a dead end + armed-while-offline warning (2026-11-22).**
A grid outage on 2026-11-19 left the device **powered but fully dead for
~57h**: a provisioned device whose boot-time WiFi connect timed out fell into
the setup portal, where `loop()` served only the portal — no RF, no rules,
no siren, no WiFi retry. Now `startAlarm()` (EEPROM, CC1101, siren) runs
BEFORE the portal opens for a provisioned device, `loop()` falls through to
the alarm code while the portal serves, and the saved WiFi is retried every
2 min with a **non-blocking** `WiFi.begin()` (the blocking `connectToWifi()`
would blind RF ~20s each time). The local web server stays off while the
portal is up — both bind port 80. BOOT-forced or unprovisioned portals are
unchanged. Separately, `onArmStateChange` sends a **loud** warning instead
of the arm notice when `device.lastSeen` is >2 min old
(`ARM_OFFLINE_THRESHOLD_MS`) — the liveness check cannot see this case,
since an offline device never echoes `state/armed` and it waits out the 2h
disarmed threshold. Neither verified on hardware yet: unplug the router,
power-cycle, trigger a sensor while armed.

**Over-the-air firmware updates (2026-10-08) — DEPLOYED and VERIFIED ON
HARDWARE.** First real install 2026-10-08: `…0619-bd73d51-dirty` →
`2026.10.08-0623-e6718bb` from the web card — download ~10s, restart
(`reason: sw_restart`), marked valid and reported `ok` ~46s after boot
(the 60s gate counts from power-on). Arm state survived. Refusal-while-siren
and rollback are NOT yet exercised. The device reports `fw` on `state/boot`. `npm run publish:firmware` builds, uploads
`firmware/{version}/firmware.bin` to Storage and points Firestore
`firmware/latest` at it. The admin-only **Firmware** card on Operations
compares that against `state/boot.fw` and offers Install, which writes
`commands/ota = {n, version, path, md5, size, until}`. The device
(`ota_updater.cpp`, decisions in `ota_command.h`, native-tested) downloads
**incrementally inside `loop()`** — ~40ms slices, so RF decode and the siren
keep running — verifies the md5 in `Update.end()`, and restarts. Progress and
outcome land in `state/ota`.

- **Version** = `YYYY.MM.DD-HHMM-sha7[-dirty]` (UTC), stamped by
  `fw_version.py` into the gitignored `src/fw_version_gen.cpp` on EVERY
  esp32s3 build, USB ones included. String order is build order; the UI
  offers only a strictly newer release, so a newer local build is never
  offered a "downgrade".
- **Rollback is real, not aspirational:** the prebuilt bootloader has
  `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE=y`, and `verifyRollbackLater()` is
  overridden to return true so Arduino no longer blesses a new image at boot.
  The image is marked valid only once the cloud is ready AND config received
  AND uptime ≥ 60s; after 10 min without that it reverts itself, and any
  crash/twdt before then is reverted by the bootloader. The previous image
  reads the NVS `ota/pending` record and reports `rolled_back`.
- **The handled nonce is persisted in NVS before downloading.** Without it,
  a rolled-back image would poll the same command and reinstall the bad
  build in a loop.
- **Refused while the siren is sounding, held, or an entry delay is
  counting** — all RAM-only, a reboot would drop them. A download that
  finishes mid-alarm defers the restart until it is quiet.
- ⚠️ The first OTA-capable build must go on **over USB**; a device whose
  boot record has no `fw` shows "predates remote updates" instead of Install.
- Deploy `storage.rules` + `firestore.rules` before the first publish, or the
  device's download (403) and the web's manifest read both fail.

**One emergency per episode + Pushover device targeting (2026-10-10) —
DEPLOYED (rules, functions, web), NOT yet verified on a real alarm.** Prompted by forgetting to disarm on 2026-10-09: front
door (definite → P2) plus two judge breach confirmations sent three
repeating emergencies. `notify()` now claims a 5-min window
(`emergencyThrottle.ts`, Firestore `projects/{id}/notifyState/emergency`,
transactional, server-only rule) on every `alarm` severity; later ones in
the window are **not sent at all**, on any channel, including the Telegram
breach photo (the owner's choice — the events page shows what keeps
happening). Only `alarm` severity is affected. A disarm (`onDeviceArmStateChange`, the echo channel every disarm
reaches) clears it. Fails loud: a marker error sends the P2. Separately,
`secrets/notify.pushoverDevices` (comma-separated, blank = all devices) is
edited beside the user key and sent as Pushover's `device`.

**Capture while disarmed toggle (2026-10-08) — DEPLOYED, installed by OTA
(`2026.10.08-0634-af7b527`, the second OTA install, verified `ok`); setting
turned OFF (`cd: 0` confirmed in RTDB config). Capture gating not yet
observed on a real trigger.** `projects/{id}.captureWhenDisarmed` (Configure → Camera, saves on
change). **Absent = true**, i.e. today's behaviour: the device has always
grabbed trigger snapshots armed or not. `false` → RTDB config `cd: 0` → the
device captures only while armed, **or when that trigger raised an alarm**
(an `always` rule firing while disarmed is exactly the trigger worth a
photo). Manual Capture ignores it. `cd` is emitted only when false, so
existing payloads are unchanged; the `bool` fit Config's padding
(`sizeof` still 2664) — no EEPROM magic bump. In `onProjectConfigChange`'s
guard, or the toggle would never reach the device.

**Camera snapshots on trigger (2026-10-03) — deployed; judge VERIFIED on hardware 2026-10-04.**
On every armed trigger the device grabs a JPEG from each live NVR channel via
DVRIP/Sofia OPSNAP (port 34567), uploads to Firebase Storage under
`{projectId}/snapshots/{rfId}/{ts}/ch{N}.jpg`, and the `onSnapshotUploaded`
Cloud Function augments the timeline. The Events page joins timeline docs onto
event rows and shows a Browse button that opens a channel-gallery modal.
In `capture+judge` mode `onSnapshotUploaded` calls a vision model and either
sends a Telegram breach photo or writes a false-positive advisory to
`/{projectId}/commands/fp`; judge code is deployed but has not been exercised
on real hardware yet. See the judge-providers section below for Claude/Gemini
selection and where the API keys live. A **Manual Capture** button in Operations writes
`/{projectId}/commands/capture` (same nonce-change pattern as pair/fp); the
device polls it and grabs all channels immediately, recorded as a standalone
"Manual capture" timeline row (rfId=`"MANUAL"`, no matching events row — the
Events page surfaces these as orphan timeline entries). Auto-dismiss toast
confirms the capture request in the UI. NVR config (host, port, user, password,
mode, cooldown, retention, judge provider/model/prompt) lives in Firestore
`projects/{projectId}` and is picked up by the device via the existing
`onProjectConfigChange` → RTDB rebuild path (NVR fields added to guard).
Sensors in `r[]` are now kept even when disarmed (all profile rules loaded,
not just the active one) so the device always knows its full sensor list.

**Camera names + per-sensor multi-camera (2026-10-04) — built, NOT hardware-tested.**
Each NVR channel can be named (`projects/{projectId}.cameraNames`, a
`{"1":"Front door"}` map); names show in the Events gallery, the Sensors tab,
the Camera tab, the AI judge prompt and the breach Telegram caption, falling
back to `Camera N`. Renaming happens either in the Camera tab (all 8 channels)
or behind the ✏️ in the gallery modal (just the channels in that snapshot set).
Names are display-only — the device captures by NUMBER and never receives
them, which is why `cameraNames` is deliberately excluded from
`onProjectConfigChange`'s rebuild guard.

A sensor now selects **any subset** of channels: `Sensor.cameras: number[]`
replaces `cameraChannel` + `outOfSight`. **The list is authoritative — empty or
absent means capture NOTHING**, not "all channels" as the old unset value did.
There was **no migration**, so every already-paired sensor captures nothing
until its boxes are ticked in the Sensors tab.

Device config carries one `cmask[]` bitmask (channel N = bit N-1), index-aligned
with `r`, replacing `os[]`/`cch[]`; omitted wholesale when every mask is 0.
EEPROM magic bump `0xA1A2B3BA` → `BB` — `sizeof(Config)` 2664 → 2632
(measured, not predicted). New `onSensorConfigChange` trigger rebuilds RTDB config on a
device-visible sensor write — without it the camera selection would never reach
the device (the derived-state trap below), guarded so renames and alert markers
don't churn the config.

**Judge providers + server-only keys (2026-10-04) — built, not hardware-tested.**
`judgeProvider` is now `claude | gemini | null`, picked per project in the
Camera tab along with `judgeModel` and `judgePrompt`. Gemini uses plain `fetch`
against the REST API (no SDK dependency) and defaults to
**`gemini-3.5-flash-lite`** — pinned deliberately, NOT the
`gemini-flash-lite-latest` alias, which currently resolves to a 2.5-era model
and can be repointed by Google under us.

⚠️ **API keys moved out of Cloud Functions secrets into Firestore
`config/judge`** (`{anthropicApiKey, geminiApiKey}`), a root-level collection
locked to `allow read, write: if false` — only the admin SDK reaches it.
`defineSecret("ANTHROPIC_API_KEY")` is **gone**; set keys with
`cd functions && npm run set:judgeKey -- gemini <key>` (`--show` masks and
lists). **Run that BEFORE deploying** or Claude judging falls back to
`NullJudge` until the key is written (fail-safe: a noisy breach alert, never a
suppressed alarm).

Keys are deliberately NOT fields on `projects/{projectId}`: that doc is
`allow read: if isMember(projectId)` — *any* member, so a key there ships to
every member's browser. Verified under the emulator: admin read 200, client
read/write 403.

Measured on six real frames from this project's own Storage: ~1218 input tokens
**flat regardless of JPEG size** (Gemini tiles images), ~1.4s per call, 6/6
correct including the one frame containing a person. The prompt is shared
across providers via `buildPrompt()` so verdicts cannot drift between models.

**Pushover notification channel (2026-10-04) — built, NOT verified on a muted phone.**
A muted iPhone (ringer switch, not DND) silences every Telegram
notification; only an app holding Apple's Critical Alerts entitlement can
play through it. Pushover has that entitlement and applies it to priority 1
**and** 2, so it is now a per-project channel alongside Telegram.

`notifyChannels?: ("telegram"|"pushover")[]` on `projects/{projectId}` —
**absent means `["telegram"]`** (no migration needed); an **empty array means
send nothing** and is deliberately not coerced. Credentials live in
`projects/{projectId}/secrets/notify`, a subcollection that is **admin-only**
(`allow read, write: if isAdmin(projectId)`, widened from `if false` on
2026-10-05) — per-project because they identify who gets woken, but off the
member-readable project doc, which *any* member can read. Edited in
Configure → Notifications; `cd functions && npm run set:notifyKey --
<projectId> <appToken> <userKey>` still works and is the only route for a
non-admin operator.

All nine former `sendTelegram` call sites now route through `notify()`
(`functions/src/notify.ts`), which fans out concurrently with per-channel
failure isolation and **never throws** — `deviceLiveness` and
`deadSensorCheck` latch their alert markers only after a successful send.
Severity maps `alarm`→priority 2 (repeats until acknowledged, **the only tier
that breaks through a muted ringer**), `loud`→**0** (normal: respects mute and
DND), `notice`→-1 (silent); the Telegram half reuses the pre-existing `silent`
boolean. ⚠️ `loud` was priority **1** until 2026-10-04 — but Pushover applies
Critical Alerts to priority 1 as well as 2, so it overrode silence too and the
two tiers were indistinguishable by ear. Do not raise it back.
**Which severity an alarm gets is no longer fixed** — since per-sensor breach
certainty (below) it depends on the causing sensor.
`device back online` was reclassified loud→notice, since loud would fire a
Critical Alert through a muted phone to say everything is fine.
`telegramWebhook.ts` is deliberately NOT routed through `notify()`: those are
replies to a typed Telegram command, addressed to the `chatId` from the
incoming webhook, not to the project's configured channels.

Alarm, breach and sensor-alert messages carry `link: true`, which adds
Pushover's `url`/`url_title` pointing at `/explore`. The link is
Pushover-only; Telegram already renders URLs in the message body.

⚠️ **That link opens SAFARI, not the installed PWA**, and this entry used to
claim the opposite — that `scope: "/"` + `display: "standalone"` made an
in-scope https link launch the installed app, so no custom scheme was needed.
**That was wrong and nobody had tapped one to find out.** Those manifest
fields govern navigation *within* a running PWA; iOS has no
https→installed-PWA deep-link mechanism (no Android App Links equivalent),
and Pushover opens the URL itself.

Tested on a real device 2026-10-05 with the PWA **backgrounded**:
`https://…/explore` → Safari; `webapp://alarm-system-100.web.app/` → **nothing
happens**; same with an `/explore` path. The undocumented `webapp://` scheme
circulating in 3-year-old forum posts does not work here. Note Pushover's API
**accepts `webapp://` and returns HTTP 200**, so a successful send proves
nothing — only tapping it does. Don't re-add a custom scheme without testing
the tap on hardware.

Landing in a browser is accepted for now. The open improvement is
`?rfId=&ts=` deep-linking so the browser at least lands on the triggering
sensor's snapshots rather than an unfiltered list (`todo.txt`).

⚠️ **Critical Alerts must be opted into inside the Pushover iOS app** —
Apple requires that consent separately from normal push. Without it,
priority 1 and 2 are ordinary notifications and stay silent on mute, which
is indistinguishable from a broken integration.

Deliberately out of scope: Pushover image attachments (the breach photo
stays Telegram-only; a text alert goes to both), acknowledgement callbacks, and
deep-linking to a SPECIFIC event — `/explore` reads no query parameter, so
the link lands on the unfiltered events list.

**Per-sensor breach certainty (2026-10-04) — built, NOT hardware-tested.**
`Sensor.definiteBreach?: boolean` picks the alarm notification tier.
**Absent means DEFINITE** — a newly paired sensor wakes you, matching the
fail-loud stance elsewhere. The default lives in exactly one place,
`functions/src/breachCertainty.ts`.

Only **P2 breaks through a muted ringer.** P0 is a normal notification that
respects mute and Do Not Disturb; P-1 is silent.

| Sensor | Alarm fires | Judge: breach | Judge: safe | No verdict |
|---|---|---|---|---|
| Definite | **P2** repeats, breaks mute | P0 + photo | P-1 all-clear + `fp` | — |
| Non-definite | **P0** respects mute | **P2** repeats (escalation) | P-1 all-clear + `fp` | stays P0 |

A definite sensor's breach confirmation is deliberately P0, not P2: `onAlarm`
already sent a repeating emergency, and two for one event is worse than one.

**The tier comes from the CAUSING SENSOR's own flag — there is no rule
lookup, and reintroducing one is a mistake.** An earlier version derived it
from the covering rule's members (all must be definite, since `multi_sensor`
is an AND). Two things killed that, both found against live data:

1. **Rule membership is not exclusive.** A sensor commonly belongs to several
   rules at once — in this project, `תנועה דלת כניסה` sits in a 1-member
   `count_in_window` *and* a 2-member `multi_sensor`. The code took
   `rules.find(...)`, the FIRST match, so Firestore's arbitrary document
   order decided the priority: the same sensor could alert differently on
   each trigger.
2. **The cause never records which rule fired.** `alarm_cause.ct` is a
   condition TYPE index, not a rule id, so the firing rule cannot be
   identified without a firmware change.

Every genuine unknown (unresolvable `rfId`, tamper's bare label) still fails
loud.

⚠️ **NVR health is load-bearing for night alerting, and now more so.** A
non-definite alarm with no judge verdict — NVR down, `nvrMode` not
`capture+judge`, or no cameras ticked for that sensor — **stays at P0
forever**, which on a muted phone means **silent**. There is no timeout
escalation, by choice, to avoid crying wolf. The siren is the only backstop,
and a sensor deliberately marked non-definite is therefore less likely to
wake you than one nobody configured.

Server-written `alarm_cause` now carries `rfId` alongside `label` (the label
still wins for display). That was required for the certainty lookup and had
a **side effect worth knowing: the AI judge never ran on server-evaluated
alarms before**, because `onSnapshotUploaded`'s armed gate compares the
cause's family to the snapshot's and a label-only cause has none. It now
runs there — which is also what makes escalation reachable for a
non-definite sensor alarming via a server rule. `onAlarm`'s `resolveCause`
(was `resolveLabel`) therefore no longer short-circuits on a label.

`definiteBreach` is **not** a device-visible field and is deliberately
excluded from `sensorConfigChanged`'s guard, like `cameraNames`. No firmware
change, no EEPROM magic bump.

**Pushover sound / repeat / expiry are per-project**, set in Settings →
Notifications (`pushoverSound`, `pushoverRetrySec`, `pushoverExpireSec`).
⚠️ **Only five built-in sounds loop** — `alien`, `climb`, `persistent`,
`echo`, `updown`. Priority 2 **re-sends the notification** every `retry`
seconds rather than sustaining a tone, so a short sound (including Pushover's
default) yields a series of brief blips, not an alarm. This is the whole
explanation for "the emergency alert doesn't keep sounding"; `retry` was
never the problem.

**VERIFIED ON HARDWARE 2026-10-04 — the full breach-escalation path.** An
armed trigger on a non-definite sensor (תנועה דלת מחסן, cameras 1+2) sent a
P0 alert, captured both channels, Gemini judged a person present, and the
alarm escalated to a repeating P2 emergency. First time the AI judge has run
on real hardware, and the first end-to-end confirmation of per-sensor
certainty, judge escalation and the Pushover tiers together.

It took three fixes to get there, all on 2026-10-04:
- `nvrMode` was `capture`, not `capture+judge` (config).
- The armed gate shifted the cause family **twice** for device-written
  causes, so the judge was skipped on every device-evaluated alarm — the
  `causeFamilyOf` fix. This is why it had never worked in the field.
- `loud` was Pushover priority 1, which also breaks through mute, so the
  non-definite tier was indistinguishable from an emergency. Now priority 0.

**Untested:** the watchdog / boot-reporting / offline-alert work (2026-09-02)
is committed but **not deployed and not hardware-tested** — see the testing
guide below. `RelaySiren` is built but unused (the RF path supersedes it).

**RSSI now reports real dBm (flashed 2026-10-04).** `poll()` read the CC1101's
RSSI register (0x34) with `readReg()` instead of `readStatusReg()` — 0x34 is a
STATUS register needing burst access, so every packet from every sensor
reported a constant `31`. Verified after flashing: `-67`/`-70` dBm from one
sensor, and the values reach RTDB. Use this to diagnose the intermittent
`0xD1037` — but note `poll()` drops a repeat of the SAME 24-bit code within
3s (`cc1101_receiver.cpp:141`), so wait 5s+ between test triggers.

## Next

1. Soak to ~36h to probe the silent auth death (28h/31.76h), still unclosed
2. Track [FirebaseClient#333](https://github.com/mobizt/FirebaseClient/issues/333)
   (filed 2026-09-10); if fixed upstream, retire `patch_firebase.py`
3. Test and deploy the watchdog / offline-alert work (`docs/testing-device-liveness.md`)
4. ~~Verify the judge's **safe** path~~ **VERIFIED 2026-10-04.** תנועה דלת מחסן
   triggered twice (count_in_window), nobody in frame — judge returned "false
   positive (AI)", no P2 escalation, silent all-clear notification, `commands/fp`
   written. Both breach and safe paths now confirmed on hardware.
5. ~~Flash the RSSI fix~~ **DONE 2026-10-04.** Re-check the intermittent sensor
   `0xD1037` with real dBm (note the 3s per-code dedup window in `poll()` when
   testing)
6. Set `definiteBreach` on the **7 sensors still unset** (of 17; 2 are
   explicitly definite, 8 explicitly not). Unset defaults to definite, so 9
   sensors currently break through a muted ringer. **Now also decides which
   sensors get the siren hold**, so an unset sensor sirens immediately
7. **Deploy the false-alarm suppression work.** Firmware ~~flash~~
   **FLASHED 2026-10-05**; functions + web still to deploy (functions
   first), then set `judgeWaitSec` — it is off by default, so nothing is
   active yet. Then on hardware: two triggers ~6s apart must NOT alarm
   (wait 5s+ between them, per the 3s dedup in `poll()`); ~25s apart must;
   an empty frame must hold the siren, notify nothing and write
   `commands/fp`; a person must fire the siren after the hold and escalate
   to P2. ⚠️ **Do not skip the fail-loud test: pull the NVR's network cable
   and trigger** — the siren must still sound when the hold expires, and the
   sweeper must announce it within ~60s. (That one is a real unknown; the
   EEPROM bump is not — see the siren-address note above.)
8. Set `judgePrompt` (currently **null**, so `buildPrompt()` renders
   `(none)` and the judge is blind to the insect-on-lens artifact it reported
   itself) and pin `judgeModel` (currently **unset**, riding an alias Google
   can repoint). Neither needs a deploy —
   `npm run set:judgeTuning -- --write`, dry-run by default
9. Replace the battery in `0x009BFA` and re-check its RSSI spread (`todo.txt`)
10. **OTA: finish hardware testing.** A normal install is VERIFIED
    (2026-10-08). Still to test: a request while the siren sounds is
    refused; pulling WiFi right after the restart rolls back within 10 min
    and the old image reports `rolled_back`
11. Run in parallel with W184
12. Register the Telegram webhook so bot commands work
13. Decommission W184

See `todo.txt` for smaller known gaps.
