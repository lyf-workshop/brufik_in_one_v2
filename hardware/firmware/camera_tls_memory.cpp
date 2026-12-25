#include "camera_tls_memory.h"

#include <atomic>
#include <esp_heap_caps.h>
#if __has_include(<esp_timer.h>)
#include <esp_timer.h>
#endif
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
extern "C" {
#include <esp_mem.h>
#include <mbedtls/platform.h>
#include <mbedtls/ssl.h>
#if __has_include(<mbedtls/error.h>)
#include <mbedtls/error.h>
#endif
}

#ifndef MBEDTLS_ERR_SSL_TIMEOUT
#define MBEDTLS_ERR_SSL_TIMEOUT (-0x6800)
#endif

namespace {
#if __has_include(<esp_timer.h>)
int64_t now_us() { return esp_timer_get_time(); }
#else
// Host-side allocator tests do not provide ESP-IDF's timer header. Deadlines
// remain disabled there while the firmware uses the real microsecond clock.
int64_t now_us() { return 0; }
#endif

std::atomic<TaskHandle_t> s_camera_task{nullptr};
std::atomic<TaskHandle_t> s_stream_task{nullptr};
// Only accessed from the camera task. Cumulative to avoid inspecting freed blocks.
size_t s_external_bytes = 0;
std::atomic<int64_t> s_camera_deadline_us{0};
std::atomic<int64_t> s_stream_deadline_us{0};
CameraTlsStats s_stats;

bool on_camera_task() {
  const auto owner = s_camera_task.load(std::memory_order_acquire);
  return owner && xTaskGetCurrentTaskHandle() == owner;
}

void* tls_calloc(size_t count, size_t size) {
  if (size && count > SIZE_MAX / size) return nullptr;
  const bool camera = on_camera_task();
  if (!camera && xTaskGetCurrentTaskHandle() != s_stream_task.load(std::memory_order_acquire)) {
    return esp_mbedtls_mem_calloc(count, size);
  }
  // The prebuilt S3 SDK routes both 16 KiB TLS records to internal SRAM.
  // Leave small crypto objects in internal RAM when possible.
  const size_t bytes = count * size;
  constexpr uint32_t external = MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT;
  if (bytes < 1024) {
    if (void* ptr = esp_mbedtls_mem_calloc(count, size)) return ptr;
  }
  if (void* ptr = heap_caps_calloc(count, size, external)) {
    if (camera) s_external_bytes += bytes;
    return ptr;
  }
  return bytes >= 1024 ? esp_mbedtls_mem_calloc(count, size) : nullptr;
}
}  // namespace

bool camera_tls_memory_init() {
  // Both allocators use ESP-IDF capability heaps and share the same free.
  return mbedtls_platform_set_calloc_free(tls_calloc, heap_caps_free) == 0;
}

void camera_tls_register_task() {
  s_camera_task.store(xTaskGetCurrentTaskHandle(), std::memory_order_release);
}

void stream_tls_register_task() {
  s_stream_task.store(xTaskGetCurrentTaskHandle(), std::memory_order_release);
}

size_t camera_tls_external_bytes() {
  return s_external_bytes;
}

void camera_tls_begin_frame(uint32_t timeout_ms) {
  s_camera_deadline_us.store(now_us() + int64_t(timeout_ms) * 1000,
                             std::memory_order_release);
}

void camera_tls_end_frame() {
  s_camera_deadline_us.store(0, std::memory_order_release);
}

void stream_tls_begin_frame(uint32_t timeout_ms) {
  s_stream_deadline_us.store(now_us() + int64_t(timeout_ms) * 1000,
                             std::memory_order_release);
}

void stream_tls_end_frame() {
  s_stream_deadline_us.store(0, std::memory_order_release);
}

CameraTlsStats camera_tls_take_stats() {
  const auto snapshot = s_stats;
  s_stats = {};
  return snapshot;
}

extern "C" int __real_mbedtls_ssl_write(mbedtls_ssl_context*, const unsigned char*, size_t);

// Arduino send_ssl_data advances by the returned byte count. Keep the limit
// constant across WANT_WRITE retries and the JPEG in one WebSocket message.
extern "C" int __wrap_mbedtls_ssl_write(mbedtls_ssl_context* ssl, const unsigned char* data,
                                        size_t len) {
  const bool camera = on_camera_task();
  const auto stream_owner = s_stream_task.load(std::memory_order_acquire);
  const bool stream = stream_owner && xTaskGetCurrentTaskHandle() == stream_owner;
  if (len && (camera || stream)) {
    const int64_t deadline = camera ? s_camera_deadline_us.load(std::memory_order_acquire)
                                    : s_stream_deadline_us.load(std::memory_order_acquire);
    if (deadline && now_us() >= deadline) {
      if (camera) s_stats.timed_out = true;
      return MBEDTLS_ERR_SSL_TIMEOUT;
    }
    if (!camera) {
      return __real_mbedtls_ssl_write(ssl, data, len);
    }
    // Unaligned PSRAM can require two DMA bounce buffers plus descriptors.
    // Keep each below the S3 driver's 1600-byte cap, even with TLS overhead.
    constexpr size_t limit = 768;
    constexpr uint32_t caps = MALLOC_CAP_INTERNAL | MALLOC_CAP_DMA | MALLOC_CAP_8BIT;
    if (len > limit) len = limit;
    if (len > s_stats.max_write) s_stats.max_write = len;
    if (len >= 128) {
      // Give TCP/Wi-Fi a bounded chance to free queued packets under pressure.
      for (unsigned attempt = 0; ; ++attempt) {
        const size_t block = heap_caps_get_largest_free_block(caps);
        if (block < s_stats.min_dma_block) s_stats.min_dma_block = block;
        if (block >= 2 * (len + 128) || attempt == 3) break;
        ++s_stats.waits;
        vTaskDelay(pdMS_TO_TICKS(10));
      }
    }
    // The SDK BIO uses a nonblocking socket. Fail the whole WebSocket frame
    // if its budget expires, including partial progress and WANT_WRITE retries.
    if (s_camera_deadline_us.load(std::memory_order_acquire) &&
        now_us() >= s_camera_deadline_us.load(std::memory_order_acquire)) {
      s_stats.timed_out = true;
      return MBEDTLS_ERR_SSL_TIMEOUT;
    }
  }
  return __real_mbedtls_ssl_write(ssl, data, len);
}
