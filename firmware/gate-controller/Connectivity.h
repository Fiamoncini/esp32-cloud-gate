// Keeps the board reachable without anyone touching it: Wi-Fi reconnection,
// a restart when the server has been silent for too long, and a task watchdog.
#pragma once

#include <stdint.h>

namespace connectivity {

/** Connects to Wi-Fi, waiting at most kWifiBootWaitMs. Never blocks forever. */
void begin(const char* ssid, const char* password);

/** Call on every loop. `busy` postpones a restart while the gate is moving. */
void update(bool busy);

/** Call whenever the server answers 200. */
void serverAnswered();

bool wifiConnected();
int8_t rssi();
uint32_t wifiDrops();

}  // namespace connectivity

namespace watchdog {

/** Restarts the chip if feed() is not called for `timeoutMs`. */
void begin(uint32_t timeoutMs);
void feed();

}  // namespace watchdog
