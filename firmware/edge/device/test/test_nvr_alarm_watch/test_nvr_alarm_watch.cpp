#include <unity.h>

#include <cstring>
#include <string>
#include <vector>

#include "nvr_alarm_watch.h"

using NvrAlarm::DvripStream;
using NvrAlarm::Link;
using A = Link::Action;

static std::vector<uint8_t> frame(uint16_t msg, const std::string& json) {
  std::vector<uint8_t> f(20, 0);
  f[0] = 0xFF;
  const uint32_t len = (uint32_t)json.size() + 2;
  f[14] = msg & 0xFF;
  f[15] = msg >> 8;
  f[16] = len & 0xFF;
  f[17] = (len >> 8) & 0xFF;
  f.insert(f.end(), json.begin(), json.end());
  f.push_back('\n');
  f.push_back('\0');
  return f;
}

// Exactly what the NVR pushed during the 2026-12-08 walk test.
static const char* kStart =
    "{ \"AlarmInfo\" : { \"Channel\" : 3, \"Event\" : \"appEventHumanDetectAlarm\", "
    "\"StartTime\" : \"2026-12-08 22:21:36\", \"Status\" : \"Start\" }, "
    "\"Name\" : \"AlarmInfo\", \"SessionID\" : \"0x00000050\" }";
static const char* kStop =
    "{ \"AlarmInfo\" : { \"Channel\" : 3, \"Event\" : \"appEventHumanDetectAlarm\", "
    "\"StartTime\" : \"2026-12-08 22:21:38\", \"Status\" : \"Stop\" }, "
    "\"Name\" : \"AlarmInfo\", \"SessionID\" : \"0x00000050\" }";

static void test_stream_reassembles_byte_by_byte() {
  DvripStream s;
  auto f = frame(1504, kStart);
  for (size_t i = 0; i < f.size(); i++) {
    TEST_ASSERT_FALSE(s.hasFrame());
    TEST_ASSERT_EQUAL(1, s.feed(&f[i], 1));
  }
  TEST_ASSERT_TRUE(s.hasFrame());
  TEST_ASSERT_EQUAL(1504, s.msgId());
  TEST_ASSERT_NOT_NULL(std::strstr(s.body(), "appEventHumanDetectAlarm"));
}

static void test_stream_splits_two_frames_in_one_read() {
  DvripStream s;
  auto a = frame(1006, "{ \"Ret\" : 100 }");
  auto b = frame(1504, kStart);
  a.insert(a.end(), b.begin(), b.end());
  size_t used = s.feed(a.data(), a.size());
  TEST_ASSERT_TRUE(s.hasFrame());
  TEST_ASSERT_EQUAL(1006, s.msgId());
  s.next();
  used += s.feed(a.data() + used, a.size() - used);
  TEST_ASSERT_TRUE(s.hasFrame());
  TEST_ASSERT_EQUAL(1504, s.msgId());
  TEST_ASSERT_EQUAL(a.size(), used);
}

static void test_stream_skips_an_oversized_frame() {
  DvripStream s;
  auto big = frame(1504, std::string(DvripStream::kMaxBody + 10, 'x'));
  auto ok = frame(1504, kStart);
  big.insert(big.end(), ok.begin(), ok.end());
  size_t used = 0;
  while (used < big.size() && !s.hasFrame()) used += s.feed(big.data() + used, big.size() - used);
  TEST_ASSERT_TRUE(s.hasFrame());
  TEST_ASSERT_NOT_NULL(std::strstr(s.body(), "Start"));
}

static void test_stream_resyncs_after_garbage() {
  DvripStream s;
  std::vector<uint8_t> junk(20, 0x00);  // a "header" without the 0xFF marker
  auto ok = frame(1504, kStart);
  junk.insert(junk.end(), ok.begin(), ok.end());
  size_t used = 0;
  while (used < junk.size() && !s.hasFrame()) used += s.feed(junk.data() + used, junk.size() - used);
  TEST_ASSERT_TRUE(s.hasFrame());
}

static void test_parse_person_start() {
  uint8_t ch = 0;
  TEST_ASSERT_TRUE(NvrAlarm::parseAlarmStart(kStart, &ch));
  TEST_ASSERT_EQUAL(3, ch);
}

static void test_parse_ignores_stop_other_events_and_bad_channels() {
  uint8_t ch = 0;
  TEST_ASSERT_FALSE(NvrAlarm::parseAlarmStart(kStop, &ch));
  TEST_ASSERT_FALSE(NvrAlarm::parseAlarmStart(
      "{\"AlarmInfo\":{\"Channel\":2,\"Event\":\"VideoLoss\",\"Status\":\"Start\"}}", &ch));
  TEST_ASSERT_FALSE(NvrAlarm::parseAlarmStart(
      "{\"AlarmInfo\":{\"Channel\":0,\"Event\":\"appEventHumanDetectAlarm\",\"Status\":\"Start\"}}", &ch));
  TEST_ASSERT_FALSE(NvrAlarm::parseAlarmStart(
      "{\"AlarmInfo\":{\"Channel\":9,\"Event\":\"VideoMotion\",\"Status\":\"Start\"}}", &ch));
  TEST_ASSERT_FALSE(NvrAlarm::parseAlarmStart("{\"Ret\":100}", &ch));
  TEST_ASSERT_FALSE(NvrAlarm::parseAlarmStart("not json", &ch));
}

static void test_parse_accepts_plain_motion() {
  uint8_t ch = 0;
  TEST_ASSERT_TRUE(NvrAlarm::parseAlarmStart(
      "{\"AlarmInfo\":{\"Channel\":2,\"Event\":\"VideoMotion\",\"Status\":\"Start\"}}", &ch));
  TEST_ASSERT_EQUAL(2, ch);
}

static void test_link_connects_only_when_wanted() {
  Link l;
  TEST_ASSERT_EQUAL(A::None, l.next(1000, false));
  TEST_ASSERT_EQUAL(A::Connect, l.next(1000, true));
}

static void test_link_failed_connect_backs_off() {
  Link l;
  l.onConnectFailed(1000);
  TEST_ASSERT_EQUAL(A::None, l.next(1000 + Link::kRetryMs - 1, true));
  TEST_ASSERT_EQUAL(A::Connect, l.next(1000 + Link::kRetryMs, true));
}

static void test_link_keepalive_and_silent_socket() {
  Link l;
  l.onConnected(0);
  TEST_ASSERT_EQUAL(A::None, l.next(Link::kKeepAliveMs - 1, true));
  TEST_ASSERT_EQUAL(A::KeepAlive, l.next(Link::kKeepAliveMs, true));
  l.onSent(Link::kKeepAliveMs);
  l.onReceived(Link::kKeepAliveMs + 50);  // the keep-alive reply
  TEST_ASSERT_EQUAL(A::None, l.next(Link::kKeepAliveMs + 100, true));
  // Replies stop: eventually declared dead.
  TEST_ASSERT_EQUAL(A::Disconnect, l.next(Link::kKeepAliveMs + 50 + Link::kSilentMs, true));
}

static void test_link_disarm_closes_and_rearm_reopens_at_once() {
  Link l;
  l.onConnected(0);
  TEST_ASSERT_EQUAL(A::Disconnect, l.next(10, false));
  l.onClosed(10, /*lost=*/false);
  TEST_ASSERT_EQUAL(A::Connect, l.next(11, true));
}

static void test_link_lost_waits_before_reconnecting() {
  Link l;
  l.onConnected(0);
  l.onClosed(100, /*lost=*/true);
  TEST_ASSERT_EQUAL(A::None, l.next(101, true));
  TEST_ASSERT_EQUAL(A::Connect, l.next(100 + Link::kRetryMs, true));
}

static void test_grab_cooldown_is_per_channel() {
  Link l;
  l.onAlarmStart(3, 1000);
  l.onAlarmStart(1, 1000);
  TEST_ASSERT_EQUAL(1, l.takeGrab(1000));
  TEST_ASSERT_EQUAL(3, l.takeGrab(1000));
  TEST_ASSERT_EQUAL(0, l.takeGrab(1000));
  l.onAlarmStart(3, 5000);  // same person still there
  TEST_ASSERT_EQUAL(0, l.takeGrab(5000));
  l.onAlarmStart(2, 5000);  // a different camera is not held back
  TEST_ASSERT_EQUAL(2, l.takeGrab(5000));
  l.onAlarmStart(3, 1000 + Link::kGrabCooldownMs);
  TEST_ASSERT_EQUAL(3, l.takeGrab(1000 + Link::kGrabCooldownMs));
}

static void test_first_event_after_boot_is_not_cooled_down() {
  Link l;
  l.onAlarmStart(1, 5);  // millis() is tiny right after boot
  TEST_ASSERT_EQUAL(1, l.takeGrab(5));
}

static void test_drop_and_close_clear_pending() {
  Link l;
  l.onAlarmStart(2, 0);
  l.dropPending();
  TEST_ASSERT_EQUAL(0, l.takeGrab(0));
  l.onConnected(0);
  l.onAlarmStart(2, 0);
  l.onClosed(1, false);
  TEST_ASSERT_EQUAL(0, l.takeGrab(1));
}

void setUp() {}
void tearDown() {}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_stream_reassembles_byte_by_byte);
  RUN_TEST(test_stream_splits_two_frames_in_one_read);
  RUN_TEST(test_stream_skips_an_oversized_frame);
  RUN_TEST(test_stream_resyncs_after_garbage);
  RUN_TEST(test_parse_person_start);
  RUN_TEST(test_parse_ignores_stop_other_events_and_bad_channels);
  RUN_TEST(test_parse_accepts_plain_motion);
  RUN_TEST(test_link_connects_only_when_wanted);
  RUN_TEST(test_link_failed_connect_backs_off);
  RUN_TEST(test_link_keepalive_and_silent_socket);
  RUN_TEST(test_link_disarm_closes_and_rearm_reopens_at_once);
  RUN_TEST(test_link_lost_waits_before_reconnecting);
  RUN_TEST(test_grab_cooldown_is_per_channel);
  RUN_TEST(test_first_event_after_boot_is_not_cooled_down);
  RUN_TEST(test_drop_and_close_clear_pending);
  return UNITY_END();
}
