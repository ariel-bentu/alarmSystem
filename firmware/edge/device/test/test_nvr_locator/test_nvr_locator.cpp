#include <unity.h>

#include <cstdio>
#include <cstring>

#include "nvr_locator.h"

using S = NvrLocator::Status;
using A = NvrLocator::Action;

static const uint8_t kOwn = 155, kConfigured = 63;

static NvrLocator fresh(unsigned long now = 0) {
  NvrLocator l;
  l.setConfigured("192.168.0.63", now);
  return l;
}

// Fails probes until a scan starts; returns the time it started.
static unsigned long failIntoScan(NvrLocator& l, unsigned long now) {
  now += NvrLocator::kFirstProbeMs;
  TEST_ASSERT_EQUAL(A::Probe, l.next(now, false));
  l.onProbeResult(false, now, kOwn, kConfigured);
  now += NvrLocator::kProbeRetryMs;
  TEST_ASSERT_EQUAL(A::Probe, l.next(now, false));
  l.onProbeResult(false, now, kOwn, kConfigured);
  TEST_ASSERT_EQUAL(A::ScanNext, l.next(now, false));
  return now;
}

static void test_disabled_without_a_configured_host() {
  NvrLocator l;
  l.setConfigured("", 0);
  TEST_ASSERT_EQUAL(A::None, l.next(10UL * 60 * 60 * 1000, false));
}

static void test_first_probe_waits_for_boot_to_settle() {
  NvrLocator l = fresh();
  TEST_ASSERT_EQUAL(A::None, l.next(NvrLocator::kFirstProbeMs - 1, false));
  TEST_ASSERT_EQUAL(A::Probe, l.next(NvrLocator::kFirstProbeMs, false));
}

static void test_busy_defers_everything() {
  NvrLocator l = fresh();
  TEST_ASSERT_EQUAL(A::None, l.next(NvrLocator::kFirstProbeMs, true));
}

static void test_healthy_probe_reports_ok_once_and_rechecks_later() {
  NvrLocator l = fresh();
  unsigned long t = NvrLocator::kFirstProbeMs;
  l.onProbeResult(true, t, kOwn, kConfigured);
  NvrLocator::Report r;
  TEST_ASSERT_TRUE(l.pendingReport(&r));
  TEST_ASSERT_EQUAL(S::Ok, r.status);
  l.reportDelivered();
  TEST_ASSERT_EQUAL(A::None, l.next(t + NvrLocator::kHealthIntervalMs - 1, false));
  TEST_ASSERT_EQUAL(A::Probe, l.next(t + NvrLocator::kHealthIntervalMs, false));
  l.onProbeResult(true, t + NvrLocator::kHealthIntervalMs, kOwn, kConfigured);
  TEST_ASSERT_FALSE(l.pendingReport(&r));  // still ok: nothing to say
}

static void test_one_failure_retries_before_scanning() {
  NvrLocator l = fresh();
  unsigned long t = NvrLocator::kFirstProbeMs;
  l.onProbeResult(false, t, kOwn, kConfigured);
  TEST_ASSERT_EQUAL(A::None, l.next(t + NvrLocator::kProbeRetryMs - 1, false));
  TEST_ASSERT_EQUAL(A::Probe, l.next(t + NvrLocator::kProbeRetryMs, false));
  l.onProbeResult(true, t + NvrLocator::kProbeRetryMs, kOwn, kConfigured);
  TEST_ASSERT_EQUAL(S::Ok, l.status());
}

static void test_scan_skips_own_and_configured_octets() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  int visited = 0;
  bool sawOwn = false, sawConfigured = false;
  while (l.next(t, false) == A::ScanNext) {
    uint8_t o = l.scanOctet();
    sawOwn |= o == kOwn;
    sawConfigured |= o == kConfigured;
    visited++;
    l.onScanResult(false, "", t);
  }
  TEST_ASSERT_EQUAL(252, visited);
  TEST_ASSERT_FALSE(sawOwn);
  TEST_ASSERT_FALSE(sawConfigured);
}

static void test_found_nvr_overrides_host_and_reports_moved() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  while (l.scanOctet() != 64) l.onScanResult(false, "", t);
  l.onScanResult(true, "192.168.0.64", t);
  TEST_ASSERT_EQUAL_STRING("192.168.0.64", l.effectiveHost());
  TEST_ASSERT_EQUAL(S::Moved, l.status());
  NvrLocator::Report r;
  TEST_ASSERT_TRUE(l.pendingReport(&r));
  TEST_ASSERT_EQUAL(S::Moved, r.status);
  TEST_ASSERT_EQUAL_STRING("192.168.0.64", r.host);
  TEST_ASSERT_EQUAL_STRING("192.168.0.63", r.from);
  TEST_ASSERT_EQUAL(A::None, l.next(t + 1, false));  // scan over
}

static void test_cloud_confirming_the_new_host_keeps_health() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  l.onScanResult(true, "192.168.0.64", t);
  l.reportDelivered();
  l.setConfigured("192.168.0.64", t + 5000);
  TEST_ASSERT_EQUAL_STRING("192.168.0.64", l.effectiveHost());
  TEST_ASSERT_EQUAL(S::Moved, l.status());
  NvrLocator::Report r;
  TEST_ASSERT_FALSE(l.pendingReport(&r));
  // A later healthy probe must not announce a "recovery" either.
  l.onProbeResult(true, t + NvrLocator::kHealthIntervalMs, kOwn, 64);
  TEST_ASSERT_FALSE(l.pendingReport(&r));
}

static void test_user_setting_a_different_host_drops_the_override() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  l.onScanResult(true, "192.168.0.64", t);
  l.setConfigured("192.168.0.80", t);
  TEST_ASSERT_EQUAL_STRING("192.168.0.80", l.effectiveHost());
  TEST_ASSERT_EQUAL(S::Unknown, l.status());
}

static void test_exhausted_scan_reports_unreachable_once_and_rescans_later() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  while (l.next(t, false) == A::ScanNext) l.onScanResult(false, "", t);
  TEST_ASSERT_EQUAL(S::Unreachable, l.status());
  NvrLocator::Report r;
  TEST_ASSERT_TRUE(l.pendingReport(&r));
  TEST_ASSERT_EQUAL(S::Unreachable, r.status);
  TEST_ASSERT_EQUAL_STRING("192.168.0.63", r.host);
  l.reportDelivered();

  TEST_ASSERT_EQUAL(A::None, l.next(t + NvrLocator::kRescanIntervalMs - 1, false));
  unsigned long t2 = t + NvrLocator::kRescanIntervalMs;
  TEST_ASSERT_EQUAL(A::Probe, l.next(t2, false));
  l.onProbeResult(false, t2, kOwn, kConfigured);
  l.onProbeResult(false, t2 + NvrLocator::kProbeRetryMs, kOwn, kConfigured);
  while (l.next(t2 + NvrLocator::kProbeRetryMs, false) == A::ScanNext)
    l.onScanResult(false, "", t2 + NvrLocator::kProbeRetryMs);
  TEST_ASSERT_FALSE(l.pendingReport(&r));  // no repeat alert
}

static void test_recovery_after_unreachable_reports_ok() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  while (l.next(t, false) == A::ScanNext) l.onScanResult(false, "", t);
  l.reportDelivered();
  l.onGrabResult(true, t + 1000);
  NvrLocator::Report r;
  TEST_ASSERT_TRUE(l.pendingReport(&r));
  TEST_ASSERT_EQUAL(S::Ok, r.status);
}

static void test_grab_failure_pulls_the_probe_forward() {
  NvrLocator l = fresh();
  unsigned long t = NvrLocator::kFirstProbeMs;
  l.onProbeResult(true, t, kOwn, kConfigured);
  TEST_ASSERT_EQUAL(A::None, l.next(t + 1000, false));
  l.onGrabResult(false, t + 1000);
  TEST_ASSERT_EQUAL(A::Probe, l.next(t + 1000, false));
}

static void test_grab_failure_while_unreachable_does_not_restart_the_hunt() {
  NvrLocator l = fresh();
  unsigned long t = failIntoScan(l, 0);
  while (l.next(t, false) == A::ScanNext) l.onScanResult(false, "", t);
  l.onGrabResult(false, t + 1000);
  TEST_ASSERT_EQUAL(A::None, l.next(t + 1000, false));
}

static void test_report_survives_until_delivered() {
  NvrLocator l = fresh();
  l.onProbeResult(true, NvrLocator::kFirstProbeMs, kOwn, kConfigured);
  NvrLocator::Report r;
  TEST_ASSERT_TRUE(l.pendingReport(&r));
  TEST_ASSERT_TRUE(l.pendingReport(&r));  // a failed write leaves it queued
  l.reportDelivered();
  TEST_ASSERT_FALSE(l.pendingReport(&r));
}

void setUp() {}
void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_disabled_without_a_configured_host);
  RUN_TEST(test_first_probe_waits_for_boot_to_settle);
  RUN_TEST(test_busy_defers_everything);
  RUN_TEST(test_healthy_probe_reports_ok_once_and_rechecks_later);
  RUN_TEST(test_one_failure_retries_before_scanning);
  RUN_TEST(test_scan_skips_own_and_configured_octets);
  RUN_TEST(test_found_nvr_overrides_host_and_reports_moved);
  RUN_TEST(test_cloud_confirming_the_new_host_keeps_health);
  RUN_TEST(test_user_setting_a_different_host_drops_the_override);
  RUN_TEST(test_exhausted_scan_reports_unreachable_once_and_rescans_later);
  RUN_TEST(test_recovery_after_unreachable_reports_ok);
  RUN_TEST(test_grab_failure_pulls_the_probe_forward);
  RUN_TEST(test_grab_failure_while_unreachable_does_not_restart_the_hunt);
  RUN_TEST(test_report_survives_until_delivered);
  return UNITY_END();
}
