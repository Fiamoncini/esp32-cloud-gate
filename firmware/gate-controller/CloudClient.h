// Talks to the server. The board has no public IP, so it polls: every
// kPollIntervalMs it reports its health and receives a one-letter command.
#pragma once

#include <HTTPClient.h>
#include <WiFiClientSecure.h>

class CloudClient {
 public:
  enum class Command { None, Pulse, Update, Failed };

  struct Telemetry {
    const char* firmwareVersion;
    const char* resetReason;
    int8_t rssi;
    uint32_t uptimeS;
    uint32_t wifiDrops;
    int otaError;
  };

  CloudClient(const char* baseUrl, const char* deviceToken, const char* rootCa);

  void begin();
  Command poll(const Telemetry& telemetry);
  /** Drops the kept-alive connection (before an OTA download, after errors). */
  void disconnect();

  const char* baseUrl() const { return baseUrl_; }
  const String& authorizationHeader() const { return authorization_; }
  /** Applies the same TLS policy to another client (used by the OTA download). */
  void configureTls(WiFiClientSecure& client) const;

 private:
  const char* baseUrl_;
  const char* rootCa_;
  String authorization_;
  WiFiClientSecure tls_;  // kept open between polls: one TLS handshake instead of ~35k per day
  HTTPClient http_;
};
