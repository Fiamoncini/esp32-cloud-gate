// Firmware updates over the internet, with automatic rollback.
//
// The new image is written to the inactive OTA slot. After the restart it runs
// in "pending verify" state and is only marked good once it reaches the server
// (confirmRunningImage). If it crashes or cannot reach the server first, the
// next restart (watchdog or server-silence) boots the previous image again.
#pragma once

class CloudClient;

namespace ota {

/** Marks the running image as good, cancelling the pending rollback. Idempotent. */
void confirmRunningImage();

/** Downloads and flashes the staged image, then restarts. Returns an error code if it failed. */
int update(CloudClient& cloud, const char* currentVersion);

}  // namespace ota
