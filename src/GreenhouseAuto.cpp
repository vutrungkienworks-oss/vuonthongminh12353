#include "GreenhouseAuto.h"
#include "AppConfig.h"

GreenhouseAuto::GreenhouseAuto(int pumpPin, int lightPin, RoofController& roof)
    : _pumpPin(pumpPin),
      _lightPin(lightPin),
      _roof(roof),
      _pumpOn(false),
      _lightOn(false),
      _hotStartMs(0),
      _hotTracking(false),
      _heatProtectionActive(false),
      _rainActive(false),
      _rainCloseActive(false),
      _safeStartMs(0),
      _safeTracking(false),
      _dhtFailCount(0) {}

void GreenhouseAuto::begin() {
    pinMode(_pumpPin, OUTPUT);
    setPump(false);
    pinMode(_lightPin, OUTPUT);
    setLight(false);
}

void GreenhouseAuto::setPump(bool on) {
    _pumpOn = on;
    digitalWrite(_pumpPin, on ? HIGH : LOW);
}

bool GreenhouseAuto::isPumpOn() const {
    return _pumpOn;
}

void GreenhouseAuto::setLight(bool on) {
    _lightOn = on;
    digitalWrite(_lightPin, on ? HIGH : LOW);
}

bool GreenhouseAuto::isLightOn() const {
    return _lightOn;
}

void GreenhouseAuto::resetAutoState() {
    _hotStartMs = 0;
    _hotTracking = false;
    _heatProtectionActive = false;
    _rainActive = false;
    _rainCloseActive = false;
    _safeStartMs = 0;
    _safeTracking = false;
    _dhtFailCount = 0;
}

unsigned long GreenhouseAuto::getHotElapsedSec(unsigned long now) const {
    if (!_hotTracking) {
        return 0;
    }
    unsigned long elapsed = (now - _hotStartMs) / 1000UL;
    unsigned long maxSec = SensorCfg::HOT_DURATION_MS / 1000UL;
    return min(elapsed, maxSec);
}

unsigned long GreenhouseAuto::getSafeRemainSec(unsigned long now) const {
    if (!_safeTracking) {
        return 0;
    }
    unsigned long elapsedMs = now - _safeStartMs;
    if (elapsedMs >= SensorCfg::COOL_DURATION_MS) {
        return 0;
    }
    return (SensorCfg::COOL_DURATION_MS - elapsedMs + 999UL) / 1000UL;
}

void GreenhouseAuto::update(const SensorData& data, const SystemSettings& settings) {
    unsigned long now = millis();
    updateRainState(data, settings);
    updateHeatState(data, now);
    handleRoofControl(data, now);
    handleIrrigation(data, settings);
    handleLighting(data, settings);
}

void GreenhouseAuto::updateRainState(const SensorData& data, const SystemSettings& settings) {
    const int clearThreshold = min(4095, settings.rainThreshold + SensorCfg::RAIN_HYSTERESIS_ADC);
    if (!_rainActive && data.rainRaw < settings.rainThreshold) {
        _rainActive = true;
        if (data.soilPercent >= settings.soilOffThreshold) {
            Serial.printf("[AUTO] Phat hien troi MUA & do am dat cao (%.1f%% >= %.1f%%) -> dong man chan va tat bom!\n",
                          data.soilPercent, settings.soilOffThreshold);
        } else {
            Serial.printf("[AUTO] Phat hien troi MUA -> tat bom; dat chua du am (%.1f%% < %.1f%%), giu mo man chan de hung mua.\n",
                          data.soilPercent, settings.soilOffThreshold);
        }
    } else if (_rainActive && data.rainRaw > clearThreshold) {
        _rainActive = false;
        _rainCloseActive = false;
        Serial.println("[AUTO] Troi da tanh mua.");
    }

    // Chi dong man chan khi dang mua VA do am dat cao (>= nguong tat bom)
    const float soilReleaseThreshold = max(0.0f, settings.soilOffThreshold - SensorCfg::RAIN_SOIL_HYSTERESIS_PCT);
    if (_rainActive) {
        if (!_rainCloseActive && data.soilPercent >= settings.soilOffThreshold) {
            _rainCloseActive = true;
            Serial.printf("[AUTO] Dang mua va do am dat cao (%.1f%% >= %.1f%%) -> dong man chan chong ngap ung!\n",
                          data.soilPercent, settings.soilOffThreshold);
        } else if (_rainCloseActive && data.soilPercent <= soilReleaseThreshold) {
            _rainCloseActive = false;
            Serial.printf("[AUTO] Do am dat ha (%.1f%% <= %.1f%%) -> cho phep mo lai man chan.\n",
                          data.soilPercent, soilReleaseThreshold);
        }
    } else {
        _rainCloseActive = false;
    }
}

void GreenhouseAuto::updateHeatState(const SensorData& data, unsigned long now) {
    if (!data.dhtValid) {
        _dhtFailCount++;
        if (_dhtFailCount >= SensorCfg::DHT_MAX_CONSECUTIVE_FAIL && _hotTracking) {
            _hotTracking = false;
            _hotStartMs = 0;
            Serial.println("[AUTO] Loi DHT22 lien tiep, reset bo dem nang nong.");
        }
        return;
    }

    _dhtFailCount = 0;

    if (data.tempC > SensorCfg::TEMP_HOT_THRESHOLD_C) {
        if (!_hotTracking) {
            _hotTracking = true;
            _hotStartMs = now;
            Serial.printf("[AUTO] Nhiet do > %.1f C, bat dau dem 2 phut...\n",
                          SensorCfg::TEMP_HOT_THRESHOLD_C);
        } else if (!_heatProtectionActive && (now - _hotStartMs >= SensorCfg::HOT_DURATION_MS)) {
            _heatProtectionActive = true;
            Serial.println("[AUTO] Nang nong du 2 phut -> dong man chan (dong xong moi bat bom)!");
        }
    } else {
        // Phai duy tri lien tuc tren 38 do C moi tinh du 2 phut
        if (_hotTracking && !_heatProtectionActive) {
            Serial.println("[AUTO] Nhiet do ha duoi nguong nong, reset bo dem.");
        }
        _hotTracking = false;
        _hotStartMs = 0;

        // Chi thoat che do chong nang khi nhiet do ha xuong 35 do C tro xuong
        if (_heatProtectionActive && data.tempC <= SensorCfg::TEMP_COOL_THRESHOLD_C) {
            _heatProtectionActive = false;
            Serial.printf("[AUTO] Nhiet do <= %.1f C -> het che do nang nong.\n",
                          SensorCfg::TEMP_COOL_THRESHOLD_C);
        }
    }
}

void GreenhouseAuto::handleRoofControl(const SensorData& data, unsigned long now) {
    const bool needClose = _heatProtectionActive || _rainCloseActive;
    const RoofState st = _roof.getState();

    if (needClose) {
        _safeTracking = false;
        _safeStartMs = 0;
        if (st != RoofState::CLOSED && st != RoofState::CLOSING) {
            Serial.printf("[AUTO] Dong man chan (ly do: %s)\n",
                          _rainCloseActive ? "MUA + DAT AM CAO" : "NANG NONG");
            _roof.close();
        }
        return;
    }

    // Khong can che mua (tanh mua hoac dat chua du am) va khong nang nong thi cho on dinh 15s roi mo lai
    const bool coolEnough = (!data.dhtValid || data.tempC <= SensorCfg::TEMP_COOL_THRESHOLD_C);
    if (coolEnough && st != RoofState::OPEN && st != RoofState::OPENING) {
        if (!_safeTracking) {
            _safeTracking = true;
            _safeStartMs = now;
            Serial.println("[AUTO] Dieu kien an toan, cho 15s de mo lai man chan...");
        } else if (now - _safeStartMs >= SensorCfg::COOL_DURATION_MS) {
            _safeTracking = false;
            _safeStartMs = 0;
            Serial.println("[AUTO] Dieu kien an toan on dinh 15s -> mo man chan.");
            _roof.open();
        }
    } else {
        _safeTracking = false;
        _safeStartMs = 0;
    }
}

void GreenhouseAuto::handleIrrigation(const SensorData& data, const SystemSettings& settings) {
    const bool wasOn = isPumpOn();

    // Uu tien 1: dang mua thi luon tat bom
    if (_rainActive) {
        if (wasOn) {
            setPump(false);
            Serial.println("[AUTO] Dang mua -> tat may bom.");
        }
        return;
    }

    // Uu tien 2: dat da du am thi luon tat bom de tranh ngap ung
    if (data.soilPercent >= settings.soilOffThreshold) {
        if (wasOn) {
            setPump(false);
            Serial.println("[AUTO] Do am dat du -> tat may bom.");
        }
        return;
    }

    // Uu tien 3: nang nong da dong man chan xong thi bat bom lam mat
    if (_heatProtectionActive) {
        if (_roof.getState() == RoofState::CLOSED && !wasOn) {
            setPump(true);
            Serial.println("[AUTO] Man chan da dong xong (nang nong) -> bat may bom lam mat!");
        }
        return;
    }

    // Uu tien 4: dat kho va khong mua thi bat bom tuoi
    if (data.soilPercent < settings.soilOnThreshold && !wasOn) {
        setPump(true);
        Serial.println("[AUTO] Dat kho va khong mua -> bat may bom!");
    }
}

void GreenhouseAuto::handleLighting(const SensorData& data, const SystemSettings& settings) {
    const bool wasOn = isLightOn();
    const float onThreshold = constrain(settings.lightOnThreshold,
                                        SensorCfg::MIN_LIGHT_ON_PCT,
                                        SensorCfg::MAX_LIGHT_ON_PCT);

    // Truong hop bien: nguong = 0% (tat tu dong bat den), nguong = 100% (luon bat den)
    if (onThreshold <= 0.0f) {
        if (wasOn) {
            setLight(false);
            Serial.println("[AUTO] Nguong bat den = 0% -> tat den chieu cay.");
        }
        return;
    }
    if (onThreshold >= 100.0f) {
        if (!wasOn) {
            setLight(true);
            Serial.println("[AUTO] Nguong bat den = 100% -> bat den chieu cay.");
        }
        return;
    }

    const float offThreshold = min(100.0f, onThreshold + SensorCfg::LIGHT_HYSTERESIS_PCT);

    if (data.lightPercent <= onThreshold && !wasOn) {
        setLight(true);
        Serial.printf("[AUTO] Anh sang thap (%.1f%% <= %.1f%%), bat den chieu cay!\n",
                      data.lightPercent, onThreshold);
    } else if (data.lightPercent >= offThreshold && wasOn) {
        setLight(false);
        Serial.printf("[AUTO] Anh sang du (%.1f%% >= %.1f%%), tat den chieu cay.\n",
                      data.lightPercent, offThreshold);
    }
}
