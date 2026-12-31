#include "RoofController.h"
#include "AppConfig.h"

RoofController::RoofController(int servoPin, int limitClosePin, int limitOpenPin)
    : _servoPin(servoPin),
      _limitClosePin(limitClosePin),
      _limitOpenPin(limitOpenPin),
      _speedPct(ServoCfg::DEFAULT_SPEED_PCT),
      _closed(false),
      _state(RoofState::OPEN),
      _moveStartMs(0),
      _limitHitStartMs(0),
      _limitDebouncing(false),
      _onEndStopReached(nullptr) {}

void RoofController::begin(bool savedClosed, int initialSpeedPct, StateChangedCallback onEndStopReached) {
    _onEndStopReached = onEndStopReached;
    _speedPct = constrain(initialSpeedPct, ServoCfg::MIN_SPEED_PCT, ServoCfg::MAX_SPEED_PCT);

    pinMode(_limitClosePin, INPUT_PULLUP);
    pinMode(_limitOpenPin, INPUT_PULLUP);

    ledcAttach(_servoPin, ServoCfg::PWM_FREQ_HZ, ServoCfg::PWM_RES_BITS);
    stopHardware();

    // Uu tien trang thai vat ly tu cong tac hanh trinh neu chi co 1 cong tac dang giu
    const bool closePressed = isLimitClosePressed();
    const bool openPressed  = isLimitOpenPressed();
    if (closePressed && openPressed) {
        Serial.println("CANH BAO: Ca 2 cong tac hanh trinh deu o muc 0, kiem tra chan NO/NC!");
        _closed = savedClosed;
        _state = savedClosed ? RoofState::CLOSED : RoofState::OPEN;
    } else if (closePressed) {
        _closed = true;
        _state = RoofState::CLOSED;
    } else if (openPressed) {
        _closed = false;
        _state = RoofState::OPEN;
    } else {
        _closed = savedClosed;
        _state = savedClosed ? RoofState::CLOSED : RoofState::OPEN;
    }
}

void RoofController::close() {
    if (isLimitClosePressed()) {
        stopHardware();
        _state = RoofState::CLOSED;
        if (!_closed) {
            _closed = true;
            if (_onEndStopReached) _onEndStopReached(true);
        }
        Serial.println("Mai che da cham cong tac DONG (muc 0), giu dung han.");
        return;
    }

    if (_state == RoofState::CLOSING) {
        return;
    }

    _state = RoofState::CLOSING;
    _moveStartMs = millis();
    _limitDebouncing = false;
    applyServoMotion(true);
}

void RoofController::open() {
    if (isLimitOpenPressed()) {
        stopHardware();
        _state = RoofState::OPEN;
        if (_closed) {
            _closed = false;
            if (_onEndStopReached) _onEndStopReached(false);
        }
        Serial.println("Mai che da cham cong tac MO (muc 0), giu dung han.");
        return;
    }

    if (_state == RoofState::OPENING) {
        return;
    }

    _state = RoofState::OPENING;
    _moveStartMs = millis();
    _limitDebouncing = false;
    applyServoMotion(false);
}

void RoofController::toggle() {
    if (_state == RoofState::CLOSING) {
        open();
    } else if (_state == RoofState::OPENING) {
        close();
    } else if (_closed) {
        open();
    } else {
        close();
    }
}

void RoofController::stop() {
    stopHardware();
    _limitDebouncing = false;
    if (isMoving()) {
        _state = RoofState::STOPPED_MID;
    }
    Serial.println("Da dung servo thu cong.");
}

void RoofController::setSpeed(int speedPct) {
    _speedPct = constrain(speedPct, ServoCfg::MIN_SPEED_PCT, ServoCfg::MAX_SPEED_PCT);
    if (_state == RoofState::CLOSING) {
        applyServoMotion(true);
    } else if (_state == RoofState::OPENING) {
        applyServoMotion(false);
    }
}

void RoofController::update() {
    // Khi servo da dung, bo qua cong tac hanh trinh de tranh cham nham lam dao trang thai
    if (!isMoving()) {
        return;
    }

    // Bao ve an toan: dung servo neu quay qua lau ma khong cham cong tac hanh trinh
    if (millis() - _moveStartMs >= ServoCfg::MAX_MOVE_MS) {
        stopHardware();
        _limitDebouncing = false;
        _state = RoofState::STOPPED_MID;
        Serial.println("CANH BAO: Qua thoi gian an toan 20s chua cham cong tac -> dung servo!");
        return;
    }

    // Chi theo doi cong tac hanh trinh dich (bo qua cong tac phia xuat phat khi vua roi khoi)
    const bool closing = (_state == RoofState::CLOSING);
    const bool targetHit = closing ? isLimitClosePressed() : isLimitOpenPressed();

    if (targetHit) {
        if (!_limitDebouncing) {
            _limitDebouncing = true;
            _limitHitStartMs = millis();
        } else if (millis() - _limitHitStartMs >= ServoCfg::LIMIT_DEBOUNCE_MS) {
            stopHardware();
            _limitDebouncing = false;
            _closed = closing;
            _state = closing ? RoofState::CLOSED : RoofState::OPEN;
            Serial.printf("Cham cong tac hanh trinh %s (muc 0), dung han va luu trang thai.\n",
                          closing ? "DONG" : "MO");
            if (_onEndStopReached) {
                _onEndStopReached(_closed);
            }
        }
    } else {
        // Chua cham cong tac (muc 1): tiep tuc quay dung chieu, khong dao cuc
        _limitDebouncing = false;
    }
}

const char* RoofController::getStateText() const {
    switch (_state) {
        case RoofState::CLOSED:      return "DONG";
        case RoofState::OPEN:        return "MO  ";
        case RoofState::CLOSING:     return "DANG DONG";
        case RoofState::OPENING:     return "DANG MO  ";
        case RoofState::STOPPED_MID: return "DUNG";
        default:                     return "MO  ";
    }
}

void RoofController::applyServoMotion(bool closing) {
    const int pulseUs = speedToPulseUs(closing, _speedPct);
    const uint32_t duty = (uint32_t)pulseUs * (1UL << ServoCfg::PWM_RES_BITS) / 20000UL;
    ledcWrite(_servoPin, duty);
    Serial.printf("Servo 360 %s | toc do %d%% | xung %d us\n",
                  closing ? "DONG" : "MO", _speedPct, pulseUs);
}

void RoofController::stopHardware() {
    // Ngat xung PWM de SG90 360 dung han, khong bi troi va tiet kiem pin 2S
    ledcWrite(_servoPin, 0);
}

int RoofController::speedToPulseUs(bool closing, int speedPct) const {
    int deltaUs = map(speedPct,
                      ServoCfg::MIN_SPEED_PCT, ServoCfg::MAX_SPEED_PCT,
                      ServoCfg::MIN_DELTA_US, ServoCfg::MAX_DELTA_US);
    bool moveNegative = ServoCfg::INVERT_DIRECTION ? !closing : closing;
    int pulseUs = moveNegative ? (ServoCfg::STOP_US - deltaUs) : (ServoCfg::STOP_US + deltaUs);
    return constrain(pulseUs, 500, 2500);
}
