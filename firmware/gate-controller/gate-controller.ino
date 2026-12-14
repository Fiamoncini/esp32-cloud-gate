// ESP32 gate controller
//
// Pulses a relay wired to the push-button terminals of a sliding-gate control
// board, on command from a cloud server it polls over HTTPS. Survives Wi-Fi
// drops, server outages and bad firmware updates without anyone at the gate.
//
// Wiring
//   Relay module:  S -> GPIO13 (RELAY_PIN) | + -> VIN | - -> GND
//   Relay output:  COM + NO -> the control board's push-button terminals
//   Reed switch (optional): between GPIO14 and GND, magnet on the gate leaf
//
// Setup: copy config.example.h to config.h and fill it in.
// Board: "ESP32 Dev Module" (any ESP32 with an OTA partition table).

#include "config.h"

#include "BootReason.h"
#include "CloudClient.h"
#include "Connectivity.h"
#include "Gate.h"
#include "OtaUpdater.h"
#include "Settings.h"

#if LOCAL_API_ENABLED
#include "LocalApi.h"
#endif

// Bump on every release. The server reads this marker inside the uploaded .bin
// to learn its version, and only offers it to a board running something else.
#define FIRMWARE_VERSION "2.0.0"
static const char kVersionMarker[] = "GATE_FW=" FIRMWARE_VERSION ";";

#ifdef CLOUD_ROOT_CA
static const char* const kRootCa = CLOUD_ROOT_CA;
#else
#warning "CLOUD_ROOT_CA is not set: the board will not verify the server certificate"
static const char* const kRootCa = nullptr;
#endif

static Gate gate({
    .relayPin = RELAY_PIN,
    .relayActiveLevel = RELAY_ACTIVE_LEVEL,
    .pulseMs = PULSE_MS,
    .travelMs = GATE_TRAVEL_MS,
#if HAS_REED_SWITCH
    .reedSwitchPin = REED_SWITCH_PIN,
#else
    .reedSwitchPin = -1,
#endif
});

static CloudClient cloud(CLOUD_URL, CLOUD_DEVICE_TOKEN, kRootCa);

static const char* resetReason = "other";
static int lastOtaError = 0;
static uint32_t lastPollAt = 0;

static void pollCloud() {
  if (!connectivity::wifiConnected()) return;

  const CloudClient::Telemetry telemetry{
      .firmwareVersion = FIRMWARE_VERSION,
      .resetReason = resetReason,
      .rssi = connectivity::rssi(),
      .uptimeS = millis() / 1000,
      .wifiDrops = connectivity::wifiDrops(),
      .otaError = lastOtaError,
  };

  switch (cloud.poll(telemetry)) {
    case CloudClient::Command::Pulse:
      gate.pulse();
      [[fallthrough]];
    case CloudClient::Command::None:
      connectivity::serverAnswered();
      ota::confirmRunningImage();  // a new image proves itself by reaching the server
      break;
    case CloudClient::Command::Update:
      connectivity::serverAnswered();
      ota::confirmRunningImage();
      if (!gate.isBusy()) lastOtaError = ota::update(cloud, FIRMWARE_VERSION);  // restarts on success
      break;
    case CloudClient::Command::Failed:
      break;
  }
}

void setup() {
  gate.begin();  // first thing: make sure the relay is released
  Serial.begin(115200);

  resetReason = boot::resolveResetReason();
  Serial.println(kVersionMarker);  // also keeps the marker in the binary
  Serial.printf("Reset reason: %s\n", resetReason);

  connectivity::begin(WIFI_SSID, WIFI_PASSWORD);
  cloud.begin();
#if LOCAL_API_ENABLED
  local_api::begin(gate, LOCAL_API_USER, LOCAL_API_PASSWORD);
#endif
  watchdog::begin(settings::kWatchdogTimeoutMs);
}

void loop() {
  watchdog::feed();
  gate.update();
  connectivity::update(gate.isBusy());
#if LOCAL_API_ENABLED
  local_api::update();
#endif

  if (millis() - lastPollAt >= settings::kPollIntervalMs) {
    lastPollAt = millis();
    pollCloud();
  }
}
