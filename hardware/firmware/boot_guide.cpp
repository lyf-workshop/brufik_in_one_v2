#include "boot_guide.h"
#include "boot_steps.h"
#include "camera_ws_transport.h"
#include <atomic>
#include "device_bootstrap.h"
#include "device_identity.h"
#include "server_endpoint.h"

#include "deskbot_config.h"
#include "display.h"
#include "display_text.h"
#include "logger.h"
#include "utils/deskbot_qrcode.h"
#include "utils/nvs_config_utils.h"
#include "utils/utils.h"
#include "ws_transport.h"

#include <Arduino.h>
#include <string.h>

#ifdef DESKBOT_CHRISTMAS_GIFT
#include <Preferences.h>
#endif

namespace {

#ifdef DESKBOT_CHRISTMAS_GIFT
constexpr uint16_t kGiftNight = 0x0865;
constexpr uint16_t kGiftSnow = 0xA63C;
constexpr uint16_t kGiftWarm = 0xFE8D;
constexpr uint16_t kGiftPink = 0xFBF2;

void draw_gift_caption(Adafruit_GFX* screen, const char* text, int16_t y,
                       int16_t characters, uint8_t size, uint16_t color) {
  const int16_t x = screen->width() / 2 - characters * 6 * size;
  display_text_draw(screen, x, y, text, size, color);
}
#endif

void draw_qr_modules(Adafruit_GFX* target, int16_t x0, int16_t y0, QRCode* qr, uint8_t scale,
                     uint16_t fg, uint16_t bg) {
  if (!target || !qr || scale == 0) {
    return;
  }
  const int16_t dim = (int16_t)qr->size * (int16_t)scale;
  target->fillRect(x0, y0, dim, dim, bg);
  for (uint8_t y = 0; y < qr->size; ++y) {
    for (uint8_t x = 0; x < qr->size; ++x) {
      if (!qrcode_getModule(qr, x, y)) {
        continue;
      }
      target->fillRect(x0 + (int16_t)x * (int16_t)scale, y0 + (int16_t)y * (int16_t)scale, scale,
                       scale, fg);
    }
  }
}

int16_t text_ascii_center_x(const char* text, uint8_t text_size) {
  if (!text) {
    return DESKBOT_DISPLAY_BOOT_SX;
  }
  const size_t len = strlen(text);
  return (DESKBOT_DRAW_W - (int16_t)(len * 6u * text_size)) / 2;
}

void draw_brufik_logo(Adafruit_GFX* target, int16_t* y) {
  constexpr uint8_t kLogoSize = 3;
  constexpr int16_t kLogoY = 9;
  constexpr int16_t kBodyGap = 4;
  *y = kLogoY;
  display_text_draw(target, text_ascii_center_x("brufik", kLogoSize), *y, "brufik", kLogoSize,
                    DESKBOT_DISPLAY_COLOR_YELLOW);
  *y += display_text_line_height(kLogoSize) + kBodyGap;
}

void boot_show_status(const char* status_line3, const char* status_line4) {
  char line1[48];
  char line2[40];
  snprintf(line1, sizeof(line1), "%s v%s", PRODUCT_NAME, VERSION);
  snprintf(line2, sizeof(line2), "device_id: %s", get_device_id());

  Adafruit_GFX* target = display_guide_target_begin(true);
  constexpr uint8_t kSize = DESKBOT_DISPLAY_BOOT_TEXT_SIZE;
  const int16_t x0 = DESKBOT_DISPLAY_BOOT_SX;
  const int16_t y0 = DESKBOT_DISPLAY_BOOT_SY0;
  const int16_t dy = display_text_line_height(kSize);
  int16_t row = 0;
  auto draw_row = [&](const char* text) {
    if (!text || text[0] == '\0') {
      return;
    }
    display_text_draw(target, x0, y0 + row * dy, text, kSize, DESKBOT_DISPLAY_COLOR_WHITE);
    row++;
  };
  draw_row(line1);
  draw_row(line2);
  draw_row(status_line3);
  draw_row(status_line4);
  display_guide_target_end();
}

void phase_draw_lines_n(const char* const* lines, size_t count) {
  Adafruit_GFX* target = display_guide_target_begin(true);
  constexpr uint8_t kBodySize = 1;
  constexpr int16_t kBodyGap = 4;
  const int16_t body_h = display_text_line_height(kBodySize);
  const int16_t x0 = DESKBOT_DISPLAY_BOOT_SX;
  int16_t y = 9;

  draw_brufik_logo(target, &y);
  for (size_t i = 0; i < count; ++i) {
    if (!lines[i] || lines[i][0] == '\0') {
      continue;
    }
    display_text_draw(target, x0, y, lines[i], kBodySize, DESKBOT_DISPLAY_COLOR_WHITE);
    y += body_h + kBodyGap;
  }
  display_guide_target_end();
}

void phase_draw_lines(const char* line1, const char* line2, const char* line3, const char* line4) {
  const char* lines[] = {line1, line2, line3, line4};
  phase_draw_lines_n(lines, 4);
}

int16_t s_phase_next_y = 0;
bool s_phase_active = false;

Adafruit_GFX* phase_target(bool clear_screen) {
  const bool restart = clear_screen || !s_phase_active;
  Adafruit_GFX* target = display_guide_target_begin(restart);
  if (restart) {
    s_phase_next_y = 9;
    draw_brufik_logo(target, &s_phase_next_y);
    s_phase_active = true;
  }
  return target;
}

void phase_append_line(Adafruit_GFX* target, const char* line,
                       uint16_t color = DESKBOT_DISPLAY_COLOR_WHITE) {
  if (!target || !line || line[0] == '\0') {
    return;
  }
  constexpr uint8_t kBodySize = 1;
  constexpr int16_t kBodyGap = 4;
  display_text_draw(target, DESKBOT_DISPLAY_BOOT_SX, s_phase_next_y, line, kBodySize, color);
  s_phase_next_y += display_text_line_height(kBodySize) + kBodyGap;
}

void phase_end() { s_phase_active = false; }

}  // namespace

void boot_guide_provision_show(const char* ap_ssid, const char* portal_url, int countdown_sec) {
  if (!ap_ssid || ap_ssid[0] == '\0') {
    return;
  }
  if (!portal_url || portal_url[0] == '\0') {
    portal_url = "http://192.168.4.1/";
  }

  QRCode qrcode;
  uint8_t qrcode_data[qrcode_getBufferSize(3)];
  if (qrcode_initText(&qrcode, qrcode_data, 3, ECC_LOW, portal_url) != 0) {
    boot_show_status("二维码生成失败", portal_url);
    return;
  }

#ifdef DESKBOT_CHRISTMAS_GIFT
  auto* card = display_guide_target_begin(false);
  card->fillScreen(kGiftNight);
  draw_gift_caption(card, "还有一句悄悄话", 10, 7, 2, kGiftWarm);
  draw_gift_caption(card, "藏在下一页。", 40, 6, 1, kGiftSnow);

  constexpr int16_t kScale = 4;
  constexpr int16_t kQuietZone = 4 * kScale;
  constexpr int16_t kQrY = 70;
  const int16_t qr_width = qrcode.size * kScale;
  const int16_t qr_x = (DESKBOT_DRAW_W - qr_width) / 2;
  card->fillRect(qr_x - kQuietZone, kQrY - kQuietZone,
                 qr_width + 2 * kQuietZone, qr_width + 2 * kQuietZone,
                 DESKBOT_DISPLAY_COLOR_WHITE);
  draw_qr_modules(card, qr_x, kQrY, &qrcode, kScale,
                  DESKBOT_DISPLAY_COLOR_BLACK, DESKBOT_DISPLAY_COLOR_WHITE);

  char hotspot[56];
  snprintf(hotspot, sizeof(hotspot), "先连热点 %s", ap_ssid);
  display_text_draw(card, 12, 205, hotspot, 1, DESKBOT_DISPLAY_COLOR_WHITE);
  char scan_hint[40];
  if (countdown_sec >= 0) {
    snprintf(scan_hint, sizeof(scan_hint), "扫码后轻声叫小歪（剩 %d 秒）", countdown_sec);
  } else {
    snprintf(scan_hint, sizeof(scan_hint), "扫码后轻声叫小歪");
  }
  display_text_draw(card, 12, 223, scan_hint, 1, kGiftSnow);
  display_guide_target_end();
#else
  Adafruit_GFX* target = display_guide_target_begin(true);
  constexpr uint8_t kBodySize = 1;
  constexpr int16_t kBodyGap = 4;
  constexpr uint8_t kQrScale = 4;
  const int16_t body_h = display_text_line_height(kBodySize);
  const int16_t x0 = DESKBOT_DISPLAY_BOOT_SX;
  int16_t y = 0;

  draw_brufik_logo(target, &y);

  char line_buf[96];
  if (countdown_sec >= 0) {
    snprintf(line_buf, sizeof(line_buf), "启动前，你有%d秒时间进入配置页面", countdown_sec);
  } else {
    snprintf(line_buf, sizeof(line_buf), "手机已连接，可开始配置");
  }
  display_text_draw(target, x0, y, line_buf, kBodySize, DESKBOT_DISPLAY_COLOR_WHITE);
  y += body_h + kBodyGap;

  snprintf(line_buf, sizeof(line_buf), "(1)连接 WiFi：%s", ap_ssid);
  display_text_draw(target, x0, y, line_buf, kBodySize, DESKBOT_DISPLAY_COLOR_YELLOW);
  y += body_h + kBodyGap;

  display_text_draw(target, x0, y, "(2)打开手机的网络登录提示", kBodySize, DESKBOT_DISPLAY_COLOR_WHITE);
  y += body_h + kBodyGap;
  snprintf(line_buf, sizeof(line_buf), "未弹出可扫码或访问 %s", portal_url);
  display_text_draw(target, x0, y, line_buf, kBodySize, DESKBOT_DISPLAY_COLOR_WHITE);
  y += body_h + kBodyGap;

  const int16_t qr_px = (int16_t)qrcode.size * (int16_t)kQrScale;
  const int16_t qr_x = (DESKBOT_DRAW_W - qr_px) / 2;
  draw_qr_modules(target, qr_x, y, &qrcode, kQrScale, DESKBOT_DISPLAY_COLOR_WHITE,
                  DESKBOT_DISPLAY_COLOR_BLACK);

  display_guide_target_end();
#endif
}

void boot_guide_wifi_connecting(const char* ssid) {
  Adafruit_GFX* target = phase_target(true);
  phase_append_line(target, "连接 WiFi...");
  if (ssid && ssid[0] != '\0') {
    char line[40];
    snprintf(line, sizeof(line), "SSID:%.22s", ssid);
    phase_append_line(target, line);
  }
  display_guide_target_end();
}

void boot_guide_wifi_on_connected(const char* ssid, const char* ip) {
  if (!s_phase_active) {
    boot_guide_wifi_result(true, ssid, ip);
    return;
  }

  Adafruit_GFX* target = phase_target(false);
  phase_append_line(target, "WiFi 已连接");
  if (ip && ip[0] != '\0') {
    char line[40];
    snprintf(line, sizeof(line), "IP:%s", ip);
    phase_append_line(target, line);
  }
  char id_line[48];
  snprintf(id_line, sizeof(id_line), "DeviceID:%s", get_device_id());
  phase_append_line(target, id_line);
  char ver_line[28];
  snprintf(ver_line, sizeof(ver_line), "Version:%s", VERSION);
  phase_append_line(target, ver_line, DESKBOT_DISPLAY_COLOR_YELLOW);
  display_guide_target_end();
}

void boot_guide_wifi_result(bool ok, const char* ssid, const char* detail) {
  if (ok) {
    phase_end();
    boot_guide_wifi_connecting(ssid);
    boot_guide_wifi_on_connected(ssid, detail);
    return;
  }

  phase_end();
  char line2[40];
  char line3[40];
  snprintf(line2, sizeof(line2), "WiFi 连接失败");
  if (detail && detail[0] != '\0') {
    snprintf(line3, sizeof(line3), "%s", detail);
  } else {
    line3[0] = '\0';
  }
  phase_draw_lines(line2, line3, nullptr, nullptr);
}

namespace {
using boot_steps::Status;
using boot_steps::Steps;
// Written by setup, then owned exclusively by display_render.
Steps s_steps;
char s_config_host[64]{};
std::atomic<Status> s_camera_start{Status::pending};

void show_steps(const Steps& next) {
  if (next == s_steps) return;
  s_steps = next;
  auto* screen = display_guide_target_begin(true);
  int16_t y;
  draw_brufik_logo(screen, &y);
  constexpr int16_t left = DESKBOT_DISPLAY_BOOT_SX + 4;
  constexpr int16_t right = DESKBOT_DRAW_W - left;
  constexpr int16_t status_x = right - 7 * 6;
  constexpr uint16_t white = DESKBOT_DISPLAY_COLOR_WHITE;
  constexpr uint16_t yellow = DESKBOT_DISPLAY_COLOR_YELLOW;
  const size_t length = strlen(s_config_host);
  // Keep the entire hostname visible, even at the 63-character URL limit.
  constexpr size_t columns = (right - left) / 6;
  // Draw the ASCII host at a fixed 6 px per glyph. Leave space for five
  // Chinese characters, the dots and padding before the status column.
  const bool separate = length > (status_x - left - 5 * 12 - 36) / 6;
  if (separate) {
    for (size_t i = 0; i < length; i += columns) {
      char part[columns + 1];
      snprintf(part, sizeof(part), "%.*s", (int)columns, s_config_host + i);
      display_text_draw(screen, left, y, part, 1, white);
      y += 16;
    }
  }
  y += 12;
  auto row = [&](const char* text, Status value, int16_t x) {
    display_text_draw(screen, x, y, text, 1, white);
    const uint16_t color = value == Status::ok ? DESKBOT_DISPLAY_COLOR_GREEN :
        value == Status::error || value == Status::timeout ? DESKBOT_DISPLAY_COLOR_RED : yellow;
    display_text_draw(screen, status_x, y + 3, boot_steps::label(value), 1, color);
    y += 33;
  };
  if (!separate && length) {
    display_text_draw(screen, left, y, "从", 1, white);
    display_text_draw(screen, left + 16, y + 3, s_config_host, 1, white);
    row("获取配置...", next.config, left + 20 + 6 * length);
  } else {
    row("获取配置...", next.config, left);
  }
  row("建立语音连接...", next.voice, left);
  row("建立视频连接...", next.video, left);
  display_guide_target_end();
  log_warn("[BOOT_LINK] host=%s config=%s voice=%s video=%s", s_config_host,
           boot_steps::label(next.config), boot_steps::label(next.voice), boot_steps::label(next.video));
}
}  // namespace

void boot_guide_server_result(bool ok, const char* detail) {
  phase_draw_lines(ok ? "云服务器已连接" : "云服务器连接失败", detail, nullptr, nullptr);
}

static void draw_boot_eyes(int16_t height) {
  Adafruit_GFX* target = display_guide_target_begin(true);
  target->fillEllipse(104, 97, 11, height, 0x07FF);
  target->fillEllipse(180, 97, 11, height, 0x07FF);
  display_guide_target_end();
}

void boot_guide_show_eyes() { draw_boot_eyes(2); }

#ifdef DESKBOT_CHRISTMAS_GIFT
void boot_guide_play_regular_startup() {
  // The panel is still owned by setup. Open the eyes, blink once, then connect.
  constexpr int16_t heights[] = {2, 5, 10, 14, 10, 2, 14};
  constexpr uint16_t holds_ms[] = {75, 55, 55, 200, 45, 65, 125};
  for (size_t i = 0; i < sizeof(heights) / sizeof(heights[0]); ++i) {
    draw_boot_eyes(heights[i]);
    delay(holds_ms[i]);
  }
  log_warn("[BOOT_UI] regular startup complete");
}

namespace {
void draw_gift_card(uint8_t scene, uint8_t frame) {
  auto* screen = display_guide_target_begin(false);
  const int16_t center = screen->width() / 2;
  screen->fillScreen(kGiftNight);

  // Move the flakes along the edge and keep the words steady.
  constexpr int16_t flakes[][2] = {
      {15, 21}, {51, 31}, {92, 13}, {177, 21}, {231, 32}, {263, 12},
      {23, 176}, {74, 198}, {209, 199}, {245, 171}, {263, 214},
  };
  for (size_t i = 0; i < sizeof(flakes) / sizeof(flakes[0]); ++i) {
    const int16_t x = flakes[i][0];
    const int16_t y = flakes[i][1] + (frame * (i % 2 + 1)) % 17;
    screen->drawFastVLine(x, y - 2, 5, kGiftSnow);
    screen->drawFastHLine(x - 2, y, 5, kGiftSnow);
  }

  // Keep the signature eyes recognizable and give them a brief blink.
  const int16_t eye_height = frame % 16 == 3 ? 2 : 6;
  screen->fillEllipse(center - 25, 66, 9, eye_height, 0x67FF);
  screen->fillEllipse(center + 25, 66, 9, eye_height, 0x67FF);

  if (scene == 0) {
    draw_gift_caption(screen, "圣诞快乐！", 112, 5, 2, kGiftWarm);
  } else if (scene == 1) {
    draw_gift_caption(screen, "听说冬天很冷。", 112, 7, 2, DESKBOT_DISPLAY_COLOR_WHITE);
  } else if (scene == 2) {
    draw_gift_caption(screen, "不过想到你，", 102, 6, 2, DESKBOT_DISPLAY_COLOR_WHITE);
    draw_gift_caption(screen, "就暖了一点。", 137, 6, 2, kGiftWarm);
    screen->fillCircle(center - 4, 188, 5, kGiftPink);
    screen->fillCircle(center + 4, 188, 5, kGiftPink);
    screen->fillTriangle(center - 9, 189, center + 9, 189, center, 199, kGiftPink);
  } else if (scene == 3) {
    draw_gift_caption(screen, "还有一句悄悄话，", 102, 8, 2, DESKBOT_DISPLAY_COLOR_WHITE);
    draw_gift_caption(screen, "藏在下一页。", 137, 6, 2, kGiftWarm);
  } else {
    draw_gift_caption(screen, "想和我说话，", 102, 6, 2, DESKBOT_DISPLAY_COLOR_WHITE);
    draw_gift_caption(screen, "轻声叫：小歪", 137, 6, 2, kGiftWarm);
    screen->fillCircle(center - 4, 188, 5, kGiftPink);
    screen->fillCircle(center + 4, 188, 5, kGiftPink);
    screen->fillTriangle(center - 9, 189, center + 9, 189, center, 199, kGiftPink);
  }
  display_guide_target_end();
}
}  // namespace

bool boot_guide_play_christmas_gift() {
  Preferences gift;
  // Keep the original namespace so upgrades preserve christmas_v3/v4 state.
  // Fall back to the identity namespace when a fresh NVS has no free namespace.
  bool legacy_namespace = gift.begin("gift_boot", false);
  if (!legacy_namespace) {
    Preferences legacy_read;
    if (legacy_read.begin("gift_boot", true)) {
      const bool already_seen = legacy_read.getBool("card_seen", false) ||
                                legacy_read.getBool("christmas_v4", false) ||
                                legacy_read.getBool("christmas_v3", false);
      legacy_read.end();
      if (already_seen) return false;
    }
    if (!gift.begin("deskbot_key", false)) {
      log_warn("[GIFT] could not open playback state");
      return false;
    }
  }
  const char* kSeenKey = legacy_namespace ? "card_seen" : "gift_card_seen";
  if (gift.getBool(kSeenKey, false)) return false;
  // Older firmware stored one key per revision. Keep already-viewed cards seen.
  if (legacy_namespace && (gift.getBool("christmas_v4", false) ||
                           gift.getBool("christmas_v3", false))) {
    if (!gift.putBool(kSeenKey, true)) log_warn("[GIFT] could not migrate playback state");
    return false;
  }

  constexpr uint8_t kSceneFrames[] = {14, 14, 22, 16, 20};
  log_warn("[GIFT] playback started");
  for (uint8_t scene = 0; scene < sizeof(kSceneFrames); ++scene) {
    for (uint8_t frame = 0; frame < kSceneFrames[scene]; ++frame) {
      draw_gift_card(scene, frame);
      delay(250);
    }
  }
  if (!gift.putBool(kSeenKey, true)) {
    log_warn("[GIFT] could not save playback state");
  } else {
    log_warn("[GIFT] playback complete");
  }
  return true;
}
#endif

void boot_guide_wait_ws_ready(unsigned timeout_ms, bool voice_started) {
  phase_end();
  char url[server_endpoint::kUrlCapacity];
  deskbot_ws_format_active_url(url, sizeof(url));
  server_endpoint::Url base;
  if (!server_endpoint::bootstrap(url, base)) {
    show_steps({Status::error, Status::skipped, Status::skipped});
    return;
  }
  strlcpy(s_config_host, base.host.c_str(), sizeof(s_config_host));
  const uint32_t start = millis();
  for (;;) {
    device_identity_poll();
    const bool expired = millis() - start >= timeout_ms;
    const auto next = boot_steps::connections(device_bootstrap_discovery_status(), voice_started,
                                              ws_transport_ready(), ws_conversation(), expired);
    show_steps(next);
    if (next.config != Status::working && next.voice != Status::working) return;
    delay(80);
  }
}

void boot_guide_camera_started(bool ok) {
  s_camera_start.store(ok ? Status::ok : Status::error, std::memory_order_release);
}

void boot_guide_finish_video(unsigned timeout_ms) {
  // The camera is initialized after voice. Never hold up mic, PB or the main
  // loop to paint these rows. Pairing, reset and playback take precedence.
  const uint32_t start = millis();
  uint32_t finished = 0;
  while (!display_render_input_queue_depth() && !display_cancel_pending() &&
         !ws_transport_claim_code() && !device_reset_pending()) {
    const uint32_t now = millis();
    Steps next = s_steps;
    if (next.config == Status::ok && next.video != Status::skipped) {
      if (!ws_transport_ready()) {
        next.voice = Status::error;
        next.video = Status::skipped;
      } else {
        next.voice = boot_steps::voice_state(ws_conversation(), true);
        next.video = boot_steps::video(device_bootstrap_camera_enabled() && ws_transport_camera_ms(),
            s_camera_start.load(std::memory_order_acquire), camera_ws_transport_ready(),
            now - start >= timeout_ms);
      }
    }
    show_steps(next);
    if (next.video != Status::working) {
      if (!finished) finished = now;
      if (now - finished >= 900) return;
    } else {
      finished = 0;
    }
    vTaskDelay(pdMS_TO_TICKS(40));
  }
}

void deskbot_ws_format_builtin_url(char* buf, size_t buf_sz) {
  if (!buf || !buf_sz) return;
  snprintf(buf, buf_sz, "%s", DESKBOT_BOOTSTRAP_URL);
}

void deskbot_ws_format_active_url(char* buf, size_t buf_sz) {
  if (buf == nullptr || buf_sz == 0) {
    return;
  }
  char raw[server_endpoint::kUrlCapacity];
  const char* active = nvs_ws_get_active_id();
  if (strcmp(active, "builtin") == 0) {
    deskbot_ws_format_builtin_url(raw, sizeof(raw));
  } else if (!nvs_ws_get_custom_url(active, raw, sizeof(raw))) {
    buf[0] = '\0';
    return;
  }
  server_endpoint::Url target;
  if (!server_endpoint::bootstrap(raw, target)) {
    buf[0] = '\0';
    return;
  }
  snprintf(buf, buf_sz, "%s://%s%s", target.scheme.c_str(), target.authority.c_str(), target.path.c_str());
}

void boot_guide_confirm_reset(uint32_t code) {
  char line[20];
  snprintf(line, sizeof(line), "%08lu", (unsigned long)code);
  phase_draw_lines("Factory reset", "Erase personal data", line, "Valid for 60s");
}
