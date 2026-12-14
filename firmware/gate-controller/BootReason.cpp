#include "BootReason.h"

#include <Arduino.h>
#include <esp_attr.h>
#include <esp_system.h>

namespace {

constexpr uint32_t kMagic = 0x50AA7E00UL;

// RTC memory survives a software restart (not a power loss), which is exactly
// what is needed to tell our own restarts apart.
RTC_NOINIT_ATTR uint32_t gRestartCause;

const char* fromHardware(esp_reset_reason_t reason) {
  switch (reason) {
    case ESP_RST_POWERON:  return "power";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_PANIC:    return "panic";
    case ESP_RST_TASK_WDT:
    case ESP_RST_INT_WDT:
    case ESP_RST_WDT:      return "watchdog";
    case ESP_RST_SW:       return "software";
    case ESP_RST_EXT:      return "button";
    default:               return "other";
  }
}

}  // namespace

namespace boot {

const char* resolveResetReason() {
  const esp_reset_reason_t hw = esp_reset_reason();
  const char* reason = fromHardware(hw);

  if (hw == ESP_RST_SW && (gRestartCause & 0xFFFFFF00UL) == kMagic) {
    switch (static_cast<RestartCause>(gRestartCause & 0xFF)) {
      case RestartCause::ServerSilence: reason = "server_silence"; break;
      case RestartCause::Update:        reason = "update"; break;
    }
  }
  gRestartCause = 0;
  return reason;
}

void restart(RestartCause cause) {
  gRestartCause = kMagic | static_cast<uint8_t>(cause);
  delay(200);  // let the serial log flush
  ESP.restart();
  for (;;) {
  }
}

}  // namespace boot
