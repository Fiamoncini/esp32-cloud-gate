#include "Gate.h"

#include <Arduino.h>

namespace {
// With a sensor, ignore it right after the pulse (the leaf has not moved yet)
// and give up waiting a bit after the expected travel time.
constexpr uint32_t kSensorSettleMs = 2000;
constexpr uint32_t kSensorGraceMs = 5000;
}  // namespace

Gate::Gate(const Config& config) : config_(config) {}

void Gate::begin() {
  pinMode(config_.relayPin, OUTPUT);
  digitalWrite(config_.relayPin, !config_.relayActiveLevel);  // relay released at boot
  if (config_.reedSwitchPin >= 0) {
    pinMode(config_.reedSwitchPin, INPUT_PULLUP);
    open_ = readSensorOpen();
  }
  target_ = open_;
}

bool Gate::pulse() {
  if (isBusy()) return false;
  const uint32_t now = millis();
  digitalWrite(config_.relayPin, config_.relayActiveLevel);
  pulsing_ = true;
  pulseStartedAt_ = now;
  moving_ = true;
  moveStartedAt_ = now;
  target_ = !open_;
  return true;
}

void Gate::update() {
  const uint32_t now = millis();  // unsigned subtraction below is rollover-safe

  if (pulsing_ && now - pulseStartedAt_ >= config_.pulseMs) {
    digitalWrite(config_.relayPin, !config_.relayActiveLevel);
    pulsing_ = false;
  }

  const uint32_t elapsed = now - moveStartedAt_;
  if (config_.reedSwitchPin >= 0) {
    open_ = readSensorOpen();
    if (moving_ && ((open_ == target_ && elapsed > kSensorSettleMs) || elapsed >= config_.travelMs + kSensorGraceMs)) {
      moving_ = false;
    }
  } else if (moving_ && elapsed >= config_.travelMs) {
    open_ = target_;
    moving_ = false;
  }
}

bool Gate::readSensorOpen() const {
  // Magnet near the switch (gate closed) pulls the pin LOW.
  return digitalRead(config_.reedSwitchPin) == HIGH;
}
