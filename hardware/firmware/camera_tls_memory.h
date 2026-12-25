#pragma once

#include <stddef.h>
#include <stdint.h>

// Install the process-wide mbedTLS hooks once, before starting networking.
// Only the two device WebSocket tasks move their large TLS buffers to PSRAM.
bool camera_tls_memory_init();
void camera_tls_register_task();
void stream_tls_register_task();
size_t camera_tls_external_bytes();
void camera_tls_begin_frame(uint32_t timeout_ms);
void camera_tls_end_frame();
void stream_tls_begin_frame(uint32_t timeout_ms);
void stream_tls_end_frame();

// Camera task only. Samples are taken immediately before encrypting payloads.
struct CameraTlsStats {
  size_t max_write = 0;
  size_t min_dma_block = SIZE_MAX;
  unsigned waits = 0;
  bool timed_out = false;
};
CameraTlsStats camera_tls_take_stats();
