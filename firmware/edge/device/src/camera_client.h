#pragma once

// Hardware-only DVRIP snapshot grab. NOT in [env:native]'s build_src_filter
// allowlist (platformio.ini) — it uses WiFiClient / Arduino types, so it
// only ever compiles for [env:esp32s3]. The pure capture-gate decisions
// (shouldCapture / channelsFor) live in camera_gate.h/.cpp instead, which
// IS in the native allowlist and is unit-tested off hardware
// (test/test_camera_gate). Keeping grab() out of that file is what lets the
// gate logic stay native-testable: a single file mixing both would pull
// WiFiClient into the native build and fail to compile there.
#include <cstdint>
#include <vector>

#include <WiFiClient.h>

#include "alarm_state.h"

namespace CameraClient {

// Connects to the NVR at `host`:cfg.nvrPort — normally cfg.nvrHost, or the
// NvrLocator's override after the NVR moved — logs in via DVRIP/sofia-hash
// auth, and requests an OPSNAP still from `channel`. On success, copies the
// JPEG bytes into `out` and returns true. Best-effort: returns false and
// logs one line on any failure (connect, login, timeout, non-JPEG
// response) — never throws, never hangs past its internal deadline. Not
// native-tested: this is socket I/O, exercised against the real NVR.
bool grab(const Config& cfg, const char* host, uint8_t channel,
          std::vector<uint8_t>& out);

// Connect + DVRIP login at `host` with cfg's credentials, then hang up. True
// only on a successful login, so another DVRIP device on the LAN does not
// pass. Bounded like grab(); used by the NvrLocator's probe and scan.
bool verify(const Config& cfg, const char* host);

// TCP connect to host:port within timeoutMs, then close. The scan's cheap
// first filter: a LAN host answers in milliseconds, an empty address costs
// the full timeout.
bool portOpen(const char* host, uint16_t port, int32_t timeoutMs);

// Connect + login, then subscribe the session to NVR alarms (DVRIP msg 1500).
// On success `tcp` stays open and the NVR pushes msg 1504 frames on it (see
// nvr_alarm_watch.h); `sessionId` is what keepAlive() needs. Bounded like
// grab(). On failure `tcp` is closed.
bool openAlarmSession(const Config& cfg, const char* host, WiFiClient& tcp,
                      uint32_t& sessionId);

// Writes one keep-alive (msg 1006). The reply arrives on the stream like any
// other frame. False if the socket would not take it.
bool keepAlive(WiFiClient& tcp, uint32_t sessionId);

} // namespace CameraClient
