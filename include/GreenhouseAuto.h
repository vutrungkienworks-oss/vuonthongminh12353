#ifndef GREENHOUSE_AUTO_H
#define GREENHOUSE_AUTO_H

#include <Arduino.h>
#include "Sensors.h"
#include "SystemStorage.h"
#include "RoofController.h"

class GreenhouseAuto {
public:
    GreenhouseAuto(int pumpPin, int lightPin, RoofController& roof);

    void begin();
    void update(const SensorData& data, const SystemSettings& settings);

    void setPump(bool on);
    bool isPumpOn() const;
    void setLight(bool on);
    bool isLightOn() const;
    void resetAutoState();

    bool isRainActive() const { return _rainActive; }
    bool isRainCloseActive() const { return _rainCloseActive; }
    bool isHeatProtectionActive() const { return _heatProtectionActive; }
    bool isHotTracking() const { return _hotTracking; }
    bool isSafeTracking() const { return _safeTracking; }
    unsigned long getHotElapsedSec(unsigned long now) const;
    unsigned long getSafeRemainSec(unsigned long now) const;

private:
    int _pumpPin;
    int _lightPin;
    RoofController& _roof;

    bool _pumpOn;
    bool _lightOn;

    unsigned long _hotStartMs;
    bool _hotTracking;
    bool _heatProtectionActive;
    bool _rainActive;
    bool _rainCloseActive;

    unsigned long _safeStartMs;
    bool _safeTracking;
    int _dhtFailCount;

    void updateRainState(const SensorData& data, const SystemSettings& settings);
    void updateHeatState(const SensorData& data, unsigned long now);
    void handleRoofControl(const SensorData& data, unsigned long now);
    void handleIrrigation(const SensorData& data, const SystemSettings& settings);
    void handleLighting(const SensorData& data, const SystemSettings& settings);
};

#endif // GREENHOUSE_AUTO_H
