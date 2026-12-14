// Optional fallback page on the local network (http://gate.local), for when
// the internet is down. Protected with HTTP Basic auth; disabled by default.
#pragma once

class Gate;

namespace local_api {

void begin(Gate& gate, const char* user, const char* password);
void update();

}  // namespace local_api
