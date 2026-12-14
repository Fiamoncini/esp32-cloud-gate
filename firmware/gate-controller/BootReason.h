// Why the board started. Reported to the server on every poll, so the app can
// say "rebooted after a brownout" instead of just "went offline".
#pragma once

#include <stdint.h>

enum class RestartCause : uint8_t {
  ServerSilence = 1,  // no contact with the server for too long
  Update = 2,         // restarting into a freshly flashed image
};

namespace boot {

/** Call once at startup. Returns a stable identifier such as "power" or "watchdog". */
const char* resolveResetReason();

/** Restarts the chip, remembering why across the reset. */
[[noreturn]] void restart(RestartCause cause);

}  // namespace boot
