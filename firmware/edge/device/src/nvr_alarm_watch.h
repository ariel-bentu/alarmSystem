#pragma once

// The NVR's own person detection, used as a trigger for the AI judge.
//
// Measured on the real NVR (2026-12-08, see
// docs/superpowers/plans/2026-12-08-camera-person-trigger.md): after a DVRIP
// login, msg 1500 subscribes the session to alarms, and the NVR then pushes
// msg 1504 frames, unsolicited, within a second of detecting someone:
//
//   {"AlarmInfo":{"Channel":3,"Event":"appEventHumanDetectAlarm",
//                 "StartTime":"…","Status":"Start"},"Name":"AlarmInfo",…}
//
// followed by a "Stop". Channel is the same index OPSNAP takes, i.e. the
// app's camera number. Only person events arrived in practice; plain motion
// is accepted too in case another NVR pushes it.
//
// Header-only and Arduino-free so it is native-tested
// (test/test_nvr_alarm_watch). main.cpp's tickCamTrigger() does the I/O.

#include <ArduinoJson.h>

#include <cstdint>
#include <cstring>

namespace NvrAlarm {

constexpr uint16_t kMsgGuard = 1500;      // subscribe to alarms
constexpr uint16_t kMsgAlarmInfo = 1504;  // pushed alarm
constexpr uint16_t kMsgKeepAlive = 1006;

// Reassembles DVRIP frames (20-byte header, little-endian body length at
// offset 16) from bytes arriving in arbitrary pieces.
class DvripStream {
 public:
  static constexpr size_t kMaxBody = 1024;  // alarm JSON is ~200 bytes

  // Feeds up to `len` bytes; stops as soon as a frame is complete. Returns
  // how many bytes were consumed, so the caller loops until everything is
  // fed, checking hasFrame() after each call.
  size_t feed(const uint8_t* data, size_t len) {
    size_t used = 0;
    while (used < len && !ready_) {
      if (headerGot_ < 20) {
        header_[headerGot_++] = data[used++];
        if (headerGot_ == 20) {
          if (header_[0] != 0xFF) {  // lost sync: drop and start over
            reset();
            continue;
          }
          msgId_ = (uint16_t)(header_[14] | (header_[15] << 8));
          bodyLen_ = (uint32_t)header_[16] | ((uint32_t)header_[17] << 8) |
                     ((uint32_t)header_[18] << 16) | ((uint32_t)header_[19] << 24);
          skipping_ = bodyLen_ > kMaxBody;
          bodyGot_ = 0;
          if (bodyLen_ == 0) finish();
        }
        continue;
      }
      size_t want = bodyLen_ - bodyGot_;
      size_t take = len - used < want ? len - used : want;
      if (!skipping_) std::memcpy(body_ + bodyGot_, data + used, take);
      bodyGot_ += take;
      used += take;
      if (bodyGot_ == bodyLen_) finish();
    }
    return used;
  }

  // A complete frame is waiting. An oversized one is consumed but never
  // reported: nothing we act on is that large.
  bool hasFrame() const { return ready_; }
  uint16_t msgId() const { return msgId_; }
  const char* body() const { return body_; }

  // Releases the current frame so feed() can assemble the next one.
  void next() { reset(); }

  void reset() {
    headerGot_ = 0;
    bodyGot_ = 0;
    bodyLen_ = 0;
    skipping_ = false;
    ready_ = false;
    body_[0] = '\0';
  }

 private:
  void finish() {
    if (skipping_) {
      reset();
      return;
    }
    // Bodies end "\n\0"; terminate regardless.
    body_[bodyLen_ < kMaxBody ? bodyLen_ : kMaxBody] = '\0';
    ready_ = true;
  }

  uint8_t header_[20] = {};
  size_t headerGot_ = 0;
  char body_[kMaxBody + 1] = {};
  uint32_t bodyLen_ = 0;
  uint32_t bodyGot_ = 0;
  uint16_t msgId_ = 0;
  bool skipping_ = false;
  bool ready_ = false;
};

// True only for the START of a person (or motion) alarm on channel 1..8.
// The Stop, other alarm kinds (video loss, disk full, ...) and channel 0
// (no camera on this NVR) are ignored.
inline bool parseAlarmStart(const char* body, uint8_t* channel) {
  JsonDocument doc;
  if (deserializeJson(doc, body)) return false;
  JsonObject info = doc["AlarmInfo"];
  if (info.isNull()) return false;
  const char* status = info["Status"] | "";
  const char* event = info["Event"] | "";
  if (std::strcmp(status, "Start") != 0) return false;
  const bool person = std::strstr(event, "HumanDetect") != nullptr;
  const bool motion = std::strcmp(event, "VideoMotion") == 0;
  if (!person && !motion) return false;
  int ch = info["Channel"] | -1;
  if (ch < 1 || ch > 8) return false;
  *channel = (uint8_t)ch;
  return true;
}

// Timing for the subscription and the grabs it causes. Pure decisions;
// main.cpp performs them.
class Link {
 public:
  static constexpr unsigned long kRetryMs = 30UL * 1000;      // after a failed/lost link
  static constexpr unsigned long kKeepAliveMs = 20UL * 1000;
  static constexpr unsigned long kSilentMs = 70UL * 1000;     // no bytes: dead socket
  static constexpr unsigned long kGrabCooldownMs = 30UL * 1000;  // per channel

  enum class Action : uint8_t { None, Connect, Disconnect, KeepAlive };

  // `want`: armed, enabled, NVR judged, cloud + WiFi up, no OTA.
  Action next(unsigned long now, bool want) const {
    if (!want) return open_ ? Action::Disconnect : Action::None;
    if (!open_) {
      return (long)(now - retryAtMs_) >= 0 ? Action::Connect : Action::None;
    }
    if (now - lastRxMs_ >= kSilentMs) return Action::Disconnect;
    if (now - lastTxMs_ >= kKeepAliveMs) return Action::KeepAlive;
    return Action::None;
  }

  void onConnected(unsigned long now) {
    open_ = true;
    lastRxMs_ = now;
    lastTxMs_ = now;
  }
  void onConnectFailed(unsigned long now) {
    open_ = false;
    retryAtMs_ = now + kRetryMs;
  }
  // A link we closed on purpose (disarm) may reopen at once; a lost one
  // waits like a failed connect.
  void onClosed(unsigned long now, bool lost) {
    open_ = false;
    pending_ = 0;
    retryAtMs_ = lost ? now + kRetryMs : now;
  }
  void onSent(unsigned long now) { lastTxMs_ = now; }
  void onReceived(unsigned long now) { lastRxMs_ = now; }
  bool open() const { return open_; }

  // A person-start on `channel`: queue a grab unless that camera was grabbed
  // within the cooldown. Someone lingering produces a Start every few
  // seconds; one frame per 30s per camera is plenty for the judge.
  void onAlarmStart(uint8_t channel, unsigned long now) {
    if (channel < 1 || channel > 8) return;
    const uint8_t i = channel - 1;
    if ((grabbed_ & (1u << i)) && now - lastGrabMs_[i] < kGrabCooldownMs) return;
    pending_ |= (uint8_t)(1u << i);
  }

  // Next camera to grab (lowest first), or 0. Grabbing marks the cooldown
  // whether or not the grab succeeds: a broken camera must not be retried
  // on every event.
  uint8_t takeGrab(unsigned long now) {
    for (uint8_t i = 0; i < 8; i++) {
      if (pending_ & (1u << i)) {
        pending_ &= (uint8_t)~(1u << i);
        grabbed_ |= (uint8_t)(1u << i);
        lastGrabMs_[i] = now;
        return i + 1;
      }
    }
    return 0;
  }

  // Events that arrive while the device is busy (siren, hold, entry delay)
  // are dropped rather than replayed later: a frame from 40s ago says
  // nothing about now.
  void dropPending() { pending_ = 0; }

 private:
  bool open_ = false;
  unsigned long retryAtMs_ = 0;
  unsigned long lastRxMs_ = 0;
  unsigned long lastTxMs_ = 0;
  uint8_t pending_ = 0;
  uint8_t grabbed_ = 0;
  unsigned long lastGrabMs_[8] = {};
};

}  // namespace NvrAlarm
