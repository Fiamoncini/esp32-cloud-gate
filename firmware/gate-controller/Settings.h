// Timing knobs that rarely need changing. Per-installation values live in config.h.
#pragma once

#include <stdint.h>

namespace settings {

constexpr uint32_t kPollIntervalMs = 2500;             // how often the board asks the server for commands
constexpr uint32_t kWatchdogTimeoutMs = 30000;         // loop stuck this long: hardware restart
constexpr uint32_t kWifiBootWaitMs = 20000;            // wait for Wi-Fi at boot, then keep going without it
constexpr uint32_t kWifiRetryMs = 30000;               // re-issue WiFi.begin() while disconnected
constexpr uint32_t kServerSilenceRebootMs = 5UL * 60000;  // no 200 from the server for this long: restart
constexpr uint32_t kHttpConnectTimeoutMs = 5000;
constexpr uint32_t kHttpReadTimeoutMs = 4000;
constexpr uint32_t kTlsHandshakeTimeoutS = 10;         // the default (120 s) would starve the watchdog

}  // namespace settings
