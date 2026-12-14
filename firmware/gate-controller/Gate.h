// Drives the relay wired to the gate's push-button terminals.
//
// A pulse is a non-blocking "button press": the relay closes for PULSE_MS and
// releases while the loop keeps running. Without a reed switch, the position is
// an estimate (each pulse flips it after the travel time); with one, it is real.
#pragma once

#include <stdint.h>

class Gate {
 public:
  struct Config {
    uint8_t relayPin;
    uint8_t relayActiveLevel;
    uint32_t pulseMs;
    uint32_t travelMs;
    int8_t reedSwitchPin;  // -1 when there is no sensor
  };

  explicit Gate(const Config& config);

  void begin();
  /** Starts a pulse. Returns false (and does nothing) while busy. */
  bool pulse();
  /** Call on every loop iteration. */
  void update();

  bool isBusy() const { return pulsing_ || moving_; }
  bool isOpen() const { return open_; }
  bool isMoving() const { return moving_; }
  bool target() const { return target_; }

 private:
  bool readSensorOpen() const;

  Config config_;
  bool pulsing_ = false;
  bool moving_ = false;
  bool open_ = false;  // without a sensor, assume closed at boot
  bool target_ = false;
  uint32_t pulseStartedAt_ = 0;
  uint32_t moveStartedAt_ = 0;
};
