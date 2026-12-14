// Copy this file to config.h and fill it in. config.h is git-ignored:
// your Wi-Fi password and device token never end up in the repository.
#pragma once

// ---- Wi-Fi ----
#define WIFI_SSID          "your-wifi"
#define WIFI_PASSWORD      "your-wifi-password"

// ---- Cloud server ----
#define CLOUD_URL          "https://your-gate.example.com"   // no trailing slash
#define CLOUD_DEVICE_TOKEN "same-value-as-DEVICE_TOKEN-on-the-server"

// Root CA that signed CLOUD_URL's certificate, in PEM. Strongly recommended:
// without it the board encrypts traffic but cannot tell your server from an
// impostor. Get it with:
//   openssl s_client -connect your-gate.example.com:443 -showcerts </dev/null
// and copy the LAST certificate of the chain.
// #define CLOUD_ROOT_CA "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n"

// ---- Hardware ----
#define RELAY_PIN          13
#define RELAY_ACTIVE_LEVEL HIGH     // LOW for relay modules triggered by a low level
#define PULSE_MS           800      // how long the "button press" lasts
#define GATE_TRAVEL_MS     7500     // time the gate takes to open or close

// Optional reed switch between REED_SWITCH_PIN and GND, magnet on the gate leaf
// at the closed position. Gives the real open/closed state on the local page.
#define HAS_REED_SWITCH    0
#define REED_SWITCH_PIN    14

// ---- Local web page (same Wi-Fi only) ----
// Off by default: anyone on the network could reach it. When enabled it is
// protected with HTTP Basic auth; pick a real password.
#define LOCAL_API_ENABLED  0
#define LOCAL_API_USER     "gate"
#define LOCAL_API_PASSWORD "change-me"
