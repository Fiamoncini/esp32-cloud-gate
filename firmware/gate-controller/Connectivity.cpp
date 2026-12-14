#include "Connectivity.h"

#include <Arduino.h>
#include <WiFi.h>
#include <esp_task_wdt.h>

#include "BootReason.h"
#include "Settings.h"

namespace {

const char* gSsid = nullptr;
const char* gPassword = nullptr;
uint32_t gLastWifiAttempt = 0;
uint32_t gLastServerAnswer = 0;
volatile uint32_t gWifiDrops = 0;

}  // namespace

namespace connectivity {

void begin(const char* ssid, const char* password) {
  gSsid = ssid;
  gPassword = password;

  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t) { gWifiDrops = gWifiDrops + 1; },
               ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);  // no modem power-save: fewer drops, lower latency
  WiFi.setAutoReconnect(true);
  WiFi.begin(gSsid, gPassword);
  gLastWifiAttempt = millis();

  Serial.print("Connecting to Wi-Fi");
  while (WiFi.status() != WL_CONNECTED && millis() - gLastWifiAttempt < settings::kWifiBootWaitMs) {
    delay(500);
    Serial.print('.');
  }
  Serial.println(WiFi.status() == WL_CONNECTED ? " connected" : " not yet, will keep trying");

  gLastServerAnswer = millis();
}

void update(bool busy) {
  const uint32_t now = millis();

  // autoReconnect alone sometimes never comes back; nudge it periodically.
  if (WiFi.status() != WL_CONNECTED && now - gLastWifiAttempt >= settings::kWifiRetryMs) {
    gLastWifiAttempt = now;
    Serial.println("Wi-Fi down, retrying");
    WiFi.disconnect();
    delay(100);
    WiFi.begin(gSsid, gPassword);
  }

  // Covers everything we cannot detect directly: router up but no internet,
  // a wedged TLS stack, DNS failures. Never in the middle of a pulse.
  if (!busy && now - gLastServerAnswer >= settings::kServerSilenceRebootMs) {
    Serial.println("Server silent for too long, restarting");
    boot::restart(RestartCause::ServerSilence);
  }
}

void serverAnswered() { gLastServerAnswer = millis(); }

bool wifiConnected() { return WiFi.status() == WL_CONNECTED; }

int8_t rssi() { return WiFi.RSSI(); }

uint32_t wifiDrops() { return gWifiDrops; }

}  // namespace connectivity

namespace watchdog {

void begin(uint32_t timeoutMs) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t config = {};
  config.timeout_ms = timeoutMs;
  config.idle_core_mask = 0;
  config.trigger_panic = true;
  if (esp_task_wdt_reconfigure(&config) != ESP_OK) esp_task_wdt_init(&config);
#else
  esp_task_wdt_init(timeoutMs / 1000, true);  // ESP-IDF 4 API (Arduino core 2.x)
#endif
  esp_task_wdt_add(nullptr);  // watch the loop task
}

void feed() { esp_task_wdt_reset(); }

}  // namespace watchdog
