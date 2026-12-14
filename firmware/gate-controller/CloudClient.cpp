#include "CloudClient.h"

#include "Settings.h"

CloudClient::CloudClient(const char* baseUrl, const char* deviceToken, const char* rootCa)
    : baseUrl_(baseUrl), rootCa_(rootCa), authorization_(String("Bearer ") + deviceToken) {}

void CloudClient::configureTls(WiFiClientSecure& client) const {
  if (rootCa_ != nullptr) {
    client.setCACert(rootCa_);
  } else {
    client.setInsecure();  // encrypted but unauthenticated: set CLOUD_ROOT_CA in config.h
  }
  client.setHandshakeTimeout(settings::kTlsHandshakeTimeoutS);
}

void CloudClient::begin() {
  configureTls(tls_);
  http_.setReuse(true);
  http_.setConnectTimeout(settings::kHttpConnectTimeoutMs);
  http_.setTimeout(settings::kHttpReadTimeoutMs);
}

CloudClient::Command CloudClient::poll(const Telemetry& t) {
  // Telemetry is not secret; the token travels only in the Authorization header.
  String url;
  url.reserve(200);
  url += baseUrl_;
  url += "/api/device/poll?fw=";
  url += t.firmwareVersion;
  url += "&rssi=";
  url += t.rssi;
  url += "&uptime=";
  url += t.uptimeS;
  url += "&reset=";
  url += t.resetReason;
  url += "&wifi_drops=";
  url += t.wifiDrops;
  url += "&ota_error=";
  url += t.otaError;

  if (!http_.begin(tls_, url)) return Command::Failed;
  http_.addHeader("Authorization", authorization_);

  const int status = http_.GET();
  Command command = Command::Failed;
  if (status == HTTP_CODE_OK) {
    const String body = http_.getString();
    command = body == "1" ? Command::Pulse : body == "U" ? Command::Update : Command::None;
  } else if (status > 0) {
    Serial.printf("Server answered %d\n", status);
  }
  http_.end();
  if (status < 0) disconnect();  // network error: open a fresh connection next time
  return command;
}

void CloudClient::disconnect() { tls_.stop(); }
