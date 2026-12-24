#include "firmware_ota.h"

#include "boot_guide.h"
#include "deskbot_config.h"
#include "device_identity.h"
#include "logger.h"
#include "server_endpoint.h"
#include "utils/utils.h"

#include <ArduinoJson.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_crt_bundle.h>
#include <esp_http_client.h>
#include <esp_ota_ops.h>
#include <mbedtls/sha256.h>

#include <array>
#include <cstdio>
#include <cstring>
#include <time.h>

extern "C" bool verifyRollbackLater() { return true; }

namespace {
constexpr uint32_t kTaskStack = 12 * 1024;
constexpr uint32_t kCheckIntervalMs = 15 * 60 * 1000;
constexpr size_t kDownloadChunk = 4096;
constexpr const char* kDiscoverySuffix = "/api/device/bootstrap";
TaskHandle_t s_task = nullptr;

class HttpRequest {
 public:
  explicit HttpRequest(const std::string& url) {
    esp_http_client_config_t config{};
    config.url = url.c_str();
    config.timeout_ms = 5000;
    config.disable_auto_redirect = true;
    config.crt_bundle_attach = esp_crt_bundle_attach;
    client = esp_http_client_init(&config);
  }

  ~HttpRequest() {
    if (client) esp_http_client_cleanup(client);
  }

  bool open() { return client && esp_http_client_open(client, 0) == ESP_OK; }

  esp_http_client_handle_t client = nullptr;
};

struct Release {
  std::string version;
  std::string url;
  size_t size = 0;
  std::array<uint8_t, 32> digest{};
  char digest_hex[65]{};
};

bool version_parts(const char* version, std::array<unsigned, 3>& parts) {
  if (!version) return false;
  for (size_t index = 0; index < parts.size(); ++index) {
    unsigned number = 0;
    unsigned digits = 0;
    while (*version >= '0' && *version <= '9' && digits < 9) {
      number = number * 10 + (*version++ - '0');
      ++digits;
    }
    if (!digits || *version != (index + 1 < parts.size() ? '.' : '\0')) return false;
    parts[index] = number;
    if (*version) ++version;
  }
  return true;
}

int hex_value(char ch) {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
  return -1;
}

bool ota_source(server_endpoint::Url& source, std::string& prefix) {
  char configured[server_endpoint::kUrlCapacity];
  deskbot_ws_format_active_url(configured, sizeof(configured));
  if (!server_endpoint::bootstrap(configured, source) || source.scheme != "https") return false;
  const size_t suffix_length = strlen(kDiscoverySuffix);
  if (source.path.size() >= suffix_length &&
      source.path.compare(source.path.size() - suffix_length, suffix_length, kDiscoverySuffix) == 0) {
    prefix = source.path.substr(0, source.path.size() - suffix_length);
  }
  return true;
}

bool discover_release(const server_endpoint::Url& source, const std::string& prefix,
                      size_t capacity, Release& release) {
  const std::string origin = source.scheme + "://" + source.authority;
  HttpRequest request(origin + prefix + "/api/roms/ota?version=" + VERSION);
  if (!request.open()) return false;
  const auto length = esp_http_client_fetch_headers(request.client);
  const int status = esp_http_client_get_status_code(request.client);
  if (status == 204 || status == 404) return false;

  char body[512];
  if (status != 200 || length <= 0 || length >= static_cast<int64_t>(sizeof(body))) return false;
  const int received = esp_http_client_read_response(request.client, body, static_cast<int>(length));
  if (received != length || !esp_http_client_is_complete_data_received(request.client)) return false;

  JsonDocument document;
  if (deserializeJson(document, body, received)) return false;
  const char* version = document["version"] | "";
  const char* digest = document["sha256"] | "";
  const char* path = document["path"] | "";
  std::array<unsigned, 3> running{}, offered{};
  if (!version_parts(VERSION, running) || !version_parts(version, offered) || offered <= running ||
      strlen(digest) != 64 || path[0] != '/' || path[1] == '/' || path[1] == '\0') return false;

  server_endpoint::Url download;
  if (!server_endpoint::parse(origin + path, download) || download.authority != source.authority ||
      download.path.compare(0, prefix.size() + 1, prefix + "/") != 0) return false;
  release.size = document["size"] | size_t{0};
  if (!release.size || release.size > capacity) return false;

  for (size_t index = 0; index < release.digest.size(); ++index) {
    const int high = hex_value(digest[index * 2]);
    const int low = hex_value(digest[index * 2 + 1]);
    if (high < 0 || low < 0) return false;
    release.digest[index] = static_cast<uint8_t>(high * 16 + low);
  }
  strcpy(release.digest_hex, digest);
  release.version = version;
  release.url = origin + path;
  return true;
}

bool write_image(const Release& release, const esp_partition_t* target) {
  HttpRequest request(release.url);
  if (!request.open()) return false;
  const auto length = esp_http_client_fetch_headers(request.client);
  if (esp_http_client_get_status_code(request.client) != 200 ||
      length != static_cast<int64_t>(release.size)) return false;

  esp_ota_handle_t update;
  // Sequential writes erase only the sectors touched by this image.
  if (esp_ota_begin(target, OTA_WITH_SEQUENTIAL_WRITES, &update) != ESP_OK) return false;

  uint8_t bytes[kDownloadChunk];
  std::array<uint8_t, 32> digest;
  mbedtls_sha256_context hash;
  mbedtls_sha256_init(&hash);
  bool valid = mbedtls_sha256_starts(&hash, 0) == 0;
  size_t written = 0;
  const uint32_t deadline = millis() + 5 * 60 * 1000;
  while (valid && written < release.size && static_cast<int32_t>(deadline - millis()) > 0) {
    const size_t remaining = release.size - written;
    const int received = esp_http_client_read(request.client, reinterpret_cast<char*>(bytes),
                                               remaining < sizeof(bytes) ? remaining : sizeof(bytes));
    if (received <= 0) break;
    valid = mbedtls_sha256_update(&hash, bytes, received) == 0 &&
            esp_ota_write(update, bytes, received) == ESP_OK;
    written += received;
    vTaskDelay(1);
  }
  valid = valid && written == release.size && esp_http_client_is_complete_data_received(request.client) &&
          mbedtls_sha256_finish(&hash, digest.data()) == 0 && digest == release.digest;
  mbedtls_sha256_free(&hash);
  if (!valid) {
    esp_ota_abort(update);
    return false;
  }
  return esp_ota_end(update) == ESP_OK;
}

void check_for_update() {
  if (WiFi.status() != WL_CONNECTED || device_reset_pending()) return;
  const auto* running = esp_ota_get_running_partition();
  const auto* target = esp_ota_get_next_update_partition(nullptr);
  if (!target || target == running) return;

  server_endpoint::Url source;
  std::string prefix;
  if (!ota_source(source, prefix)) return;
  if (time(nullptr) < 1700000000) {
    configTime(0, 0, "ntp.aliyun.com", "pool.ntp.org", "time.cloudflare.com");
    for (unsigned attempt = 0; attempt < 40 && time(nullptr) < 1700000000; ++attempt) {
      vTaskDelay(pdMS_TO_TICKS(100));
    }
    if (time(nullptr) < 1700000000) return;
  }

  Release release;
  if (!discover_release(source, prefix, target->size, release)) return;

  Preferences prefs;
  if (!prefs.begin("rom_ota", false) || prefs.getString("last_attempt", "") == release.digest_hex) return;
  log_warn("[OTA] downloading ROM %s", release.version.c_str());
  if (!write_image(release, target)) {
    log_warn("[OTA] download or image verification failed");
    return;
  }
  if (device_reset_pending() || !prefs.putString("last_attempt", release.digest_hex)) return;
  // Record the attempt before switching slots so a rollback won't retry this image forever.
  if (esp_ota_set_boot_partition(target) != ESP_OK) {
    prefs.remove("last_attempt");
    log_error("[OTA] could not select the validated image");
    return;
  }
  prefs.end();
  log_warn("[OTA] ROM %s verified, restarting", release.version.c_str());
  ESP.restart();
}

void task_loop_firmware_ota(void*) {
  vTaskDelay(pdMS_TO_TICKS(30000));
  for (;;) {
    check_for_update();
    vTaskDelay(pdMS_TO_TICKS(kCheckIntervalMs));
  }
}
}  // namespace

bool setup_firmware_ota() {
  return esp_ota_get_app_partition_count() >= 2 &&
         esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_OTA, nullptr);
}

void task_setup_firmware_ota() {
  if (s_task) return;
  if (utils_task_create_pinned(task_loop_firmware_ota, "firmware_ota", kTaskStack, nullptr, 1,
                               &s_task, APP_CPU_NUM, UtilsTaskStack::internal) != pdPASS) {
    log_error("[OTA] could not create update task");
  }
}

void firmware_ota_confirm_boot(bool healthy) {
  esp_ota_img_states_t state;
  const auto* running = esp_ota_get_running_partition();
  if (esp_ota_get_state_partition(running, &state) != ESP_OK || state != ESP_OTA_IMG_PENDING_VERIFY) return;
  if (healthy) {
    if (esp_ota_mark_app_valid_cancel_rollback() != ESP_OK) log_error("[OTA] could not confirm boot");
  } else {
    log_error("[OTA] boot self-check failed");
    if (esp_ota_mark_app_invalid_rollback_and_reboot() != ESP_OK) {
      log_error("[OTA] no previous bootable image found");
    }
  }
}
