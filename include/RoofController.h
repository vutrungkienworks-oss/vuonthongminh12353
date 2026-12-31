#ifndef ROOF_CONTROLLER_H
#define ROOF_CONTROLLER_H

#include <Arduino.h>
#include <functional>

enum class RoofState {
    OPEN,
    CLOSED,
    OPENING,
    CLOSING,
    STOPPED_MID
};

class RoofController {
public:
    using StateChangedCallback = std::function<void(bool isClosed)>;

    RoofController(int servoPin, int limitClosePin, int limitOpenPin);

    void begin(bool savedClosed, int initialSpeedPct, StateChangedCallback onEndStopReached = nullptr);

    // Goi lien tuc trong loop() (khong chan)
    void update();

    void close();
    void open();
    void toggle();
    void stop();

    void setSpeed(int speedPct);
    int  getSpeed() const { return _speedPct; }

    RoofState getState() const { return _state; }
    bool isClosed() const { return _closed; }
    bool isMoving() const { return _state == RoofState::CLOSING || _state == RoofState::OPENING; }
    bool isLimitClosePressed() const { return digitalRead(_limitClosePin) == LOW; }
    bool isLimitOpenPressed() const { return digitalRead(_limitOpenPin) == LOW; }

    const char* getStateText() const;

private:
    int _servoPin;
    int _limitClosePin;
    int _limitOpenPin;

    int _speedPct;
    bool _closed;
    RoofState _state;

    unsigned long _moveStartMs;
    unsigned long _limitHitStartMs;
    bool _limitDebouncing;

    StateChangedCallback _onEndStopReached;

    void applyServoMotion(bool closing);
    void stopHardware();
    int  speedToPulseUs(bool closing, int speedPct) const;
};

#endif // ROOF_CONTROLLER_H
