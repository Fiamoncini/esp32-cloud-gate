#include "OtaUpdater.h"

#include <HTTPUpdate.h>
#include <WiFiClientSecure.h>
#include <esp_ota_ops.h>

#include "BootReason.h"
#include "CloudClient.h"
#include "Connectivity.h"

// The Arduino core declares this hook as a weak *C* function. Without
// extern "C" the override gets a C++-mangled name, the linker keeps the core's
// default (verify at boot) and rollback silently never happens.
extern "C" bool verifyRollbackLater() { return true; }

namespace {
// Matches HTTPUpdate's HTTP_UE_* codes space without colliding with them.
constexpr int kNoUpdateAvailable = -999;
bool gConfirmed = false;
}  // namespace

namespace ota {

void confirmRunningImage() {
  if (gConfirmed) return;
  gConfirmed = true;
  esp_ota_img_states_t state;
  if (esp_ota_get_state_partition(esp_ota_get_running_partition(), &state) == ESP_OK &&
      state == ESP_OTA_IMG_PENDING_VERIFY) {
    esp_ota_mark_app_valid_cancel_rollback();
    Serial.println("New firmware confirmed");
  }
}

int update(CloudClient& cloud, const char* currentVersion) {
  Serial.println("Downloading firmware update");
  cloud.disconnect();  // free the polling connection's TLS buffers first

  WiFiClientSecure client;
  cloud.configureTls(client);

  httpUpdate.rebootOnUpdate(false);
  httpUpdate.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  httpUpdate.onProgress([](int, int) { watchdog::feed(); });  // the download outlasts the watchdog

  const String authorization = cloud.authorizationHeader();
  const String url = String(cloud.baseUrl()) + "/api/device/firmware";
  watchdog::feed();
  const t_httpUpdate_return result = httpUpdate.update(
      client, url, currentVersion, [&authorization](HTTPClient* http) { http->addHeader("Authorization", authorization); });
  watchdog::feed();

  if (result == HTTP_UPDATE_OK) {
    Serial.println("Flashed, restarting into the new image");
    boot::restart(RestartCause::Update);
  }
  const int error = httpUpdate.getLastError();
  Serial.printf("Update failed: %s\n", httpUpdate.getLastErrorString().c_str());
  connectivity::serverAnswered();  // a failed download does not mean the server is gone
  return error != 0 ? error : kNoUpdateAvailable;
}

}  // namespace ota
