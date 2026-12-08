#pragma once

// Finds the NVR again when its address changes, and says so when it cannot.
//
// Why: after the 2026-11-19 grid outage the NVR came back on a different
// DHCP address. A capture failure only ever reached serial, so every trigger
// for two weeks captured nothing and the AI judge was silently blind.
//
// Header-only and Arduino-free so it is native-tested (test/test_nvr_locator).
// It makes every DECISION; main.cpp does the I/O it asks for:
//
//   Probe     - connect + DVRIP login at effectiveHost(), then onProbeResult()
//   ScanNext  - try <subnet>.scanOctet() (quick TCP connect; DVRIP login only
//               if the port is open), then onScanResult()
//
// A candidate counts only after a successful LOGIN with the configured
// credentials, so another DVRIP box on the LAN is never mistaken for ours.
//
// The override lives in RAM only. The cloud (onNvrStatus) rewrites Firestore
// nvrHost on a "moved" report; the config push that follows names the same
// host, and setConfigured() then drops the override as redundant. Until that
// lands, effectiveHost() carries the capture path.

#include <cstdint>
#include <cstring>

class NvrLocator {
 public:
  enum class Status : uint8_t { Unknown, Ok, Moved, Unreachable };
  enum class Action : uint8_t { None, Probe, ScanNext };

  static constexpr unsigned long kFirstProbeMs = 60UL * 1000;        // after boot
  static constexpr unsigned long kHealthIntervalMs = 10UL * 60 * 1000;
  static constexpr unsigned long kProbeRetryMs = 30UL * 1000;        // 1st failure
  static constexpr unsigned long kRescanIntervalMs = 30UL * 60 * 1000;
  static constexpr uint8_t kFailuresBeforeScan = 2;

  struct Report {
    Status status;
    char host[32];  // where the NVR is now (moved/ok) or was expected (unreachable)
    char from[32];  // moved only: the configured host it left
  };

  // Called at boot and on every config push. A changed host resets the hunt;
  // a push that merely confirms the override (the cloud caught up) keeps it.
  void setConfigured(const char* host, unsigned long now) {
    if (!host) host = "";
    if (std::strcmp(host, configured_) == 0) return;
    copy(configured_, host);
    if (override_[0] && std::strcmp(override_, configured_) == 0) {
      override_[0] = '\0';
      return;  // status stays as it was: same box, same health
    }
    override_[0] = '\0';
    scanning_ = false;
    failures_ = 0;
    status_ = Status::Unknown;
    nextAtMs_ = now + kFirstProbeMs;
  }

  bool enabled() const { return configured_[0] != '\0'; }
  const char* effectiveHost() const { return override_[0] ? override_ : configured_; }
  Status status() const { return status_; }

  // `busy` = siren sounding/held, entry delay, OTA, or WiFi down: do nothing.
  Action next(unsigned long now, bool busy) const {
    if (!enabled() || busy) return Action::None;
    if ((long)(now - nextAtMs_) < 0) return Action::None;
    return scanning_ ? Action::ScanNext : Action::Probe;
  }

  // Octet to try next during a scan, given the device's own octet and the
  // configured host's (already probed). Valid only after next()==ScanNext.
  uint8_t scanOctet() const { return scanOctet_; }

  // A capture outcome is free evidence: a failure pulls the next probe
  // forward (a trigger found out first), a success proves health.
  void onGrabResult(bool ok, unsigned long now) {
    if (!enabled()) return;
    if (ok) {
      if (status_ != Status::Ok && status_ != Status::Moved && !scanning_) {
        markOk(now);
      }
      return;
    }
    if (status_ == Status::Unreachable || scanning_) return;  // already on it
    if ((long)(nextAtMs_ - now) > 0) nextAtMs_ = now;
  }

  void onProbeResult(bool ok, unsigned long now, uint8_t ownOctet, uint8_t configuredOctet) {
    if (ok) {
      markOk(now);
      return;
    }
    if (++failures_ < kFailuresBeforeScan) {
      nextAtMs_ = now + kProbeRetryMs;
      return;
    }
    // A transient blip passed one retry: start the sweep.
    ownOctet_ = ownOctet;
    skipOctet_ = configuredOctet;
    scanning_ = true;
    scanOctet_ = 0;
    advance();
    nextAtMs_ = now;
  }

  void onScanResult(bool verified, const char* candidateHost, unsigned long now) {
    if (!scanning_) return;
    if (verified) {
      scanning_ = false;
      failures_ = 0;
      copy(override_, candidateHost);
      status_ = Status::Moved;
      queue(Status::Moved, override_, configured_);
      nextAtMs_ = now + kHealthIntervalMs;
      return;
    }
    if (!advance()) {
      // Swept the whole /24 without a login. Say so, and look again later:
      // a powered-off NVR coming back is the common ending.
      scanning_ = false;
      failures_ = 0;
      if (status_ != Status::Unreachable) {
        status_ = Status::Unreachable;
        queue(Status::Unreachable, effectiveHost(), "");
      }
      nextAtMs_ = now + kRescanIntervalMs;
      return;
    }
    nextAtMs_ = now;
  }

  // The latest status change not yet confirmed written. Kept until
  // reportDelivered(), so a cloud outage delays the report, never loses it.
  bool pendingReport(Report* out) const {
    if (!hasReport_) return false;
    *out = report_;
    return true;
  }
  void reportDelivered() { hasReport_ = false; }

 private:
  void markOk(unsigned long now) {
    scanning_ = false;
    failures_ = 0;
    nextAtMs_ = now + kHealthIntervalMs;
    // "moved" already told the cloud where the box is; repeating it as "ok"
    // would announce a recovery that never happened.
    if (status_ == Status::Ok || status_ == Status::Moved) return;
    status_ = Status::Ok;
    queue(Status::Ok, effectiveHost(), "");
  }

  // Next octet in 1..254, skipping our own address and the configured host.
  bool advance() {
    while (scanOctet_ < 254) {
      scanOctet_++;
      if (scanOctet_ != ownOctet_ && scanOctet_ != skipOctet_) return true;
    }
    return false;
  }

  void queue(Status s, const char* host, const char* from) {
    report_.status = s;
    copy(report_.host, host);
    copy(report_.from, from);
    hasReport_ = true;
  }

  static void copy(char (&dst)[32], const char* src) {
    std::strncpy(dst, src ? src : "", sizeof(dst) - 1);
    dst[sizeof(dst) - 1] = '\0';
  }

  char configured_[32] = {};
  char override_[32] = {};
  Status status_ = Status::Unknown;
  unsigned long nextAtMs_ = 0;
  uint8_t failures_ = 0;
  bool scanning_ = false;
  uint8_t scanOctet_ = 0;
  uint8_t ownOctet_ = 0;
  uint8_t skipOctet_ = 0;
  Report report_ = {};
  bool hasReport_ = false;
};

inline const char* nvrStatusName(NvrLocator::Status s) {
  switch (s) {
    case NvrLocator::Status::Ok: return "ok";
    case NvrLocator::Status::Moved: return "moved";
    case NvrLocator::Status::Unreachable: return "unreachable";
    default: return "unknown";
  }
}
