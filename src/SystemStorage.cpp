#include "SystemStorage.h"
#include "AppConfig.h"

namespace {
constexpr const char* NS_SYS_CFG = "sys_cfg";
} // namespace

void SystemStorage::load(SystemSettings& out) {
    out.soilOnThreshold  = SensorCfg::DEFAULT_SOIL_ON_PCT;
    out.soilOffThreshold = SensorCfg::DEFAULT_SOIL_OFF_PCT;
    out.rainThreshold    = SensorCfg::DEFAULT_RAIN_ADC;
    out.lightOnThreshold = SensorCfg::DEFAULT_LIGHT_ON_PCT;
    out.servoSpeed       = ServoCfg::DEFAULT_SPEED_PCT;
    out.roofClosed       = false;

    // Mo che do read-write 1 lan de tranh loi NOT_FOUND khi namespace chua duoc tao
    if (!_prefs.begin(NS_SYS_CFG, false)) {
        return;
    }

    if (_prefs.isKey("soil_on"))     out.soilOnThreshold  = _prefs.getFloat("soil_on", out.soilOnThreshold);
    if (_prefs.isKey("soil_off"))    out.soilOffThreshold = _prefs.getFloat("soil_off", out.soilOffThreshold);
    if (_prefs.isKey("rain_th"))     out.rainThreshold    = _prefs.getInt("rain_th", out.rainThreshold);
    if (_prefs.isKey("light_on"))    out.lightOnThreshold = _prefs.getFloat("light_on", out.lightOnThreshold);
    if (_prefs.isKey("servo_spd"))   out.servoSpeed       = _prefs.getInt("servo_spd", out.servoSpeed);
    if (_prefs.isKey("roof_closed")) out.roofClosed       = _prefs.getBool("roof_closed", out.roofClosed);

    // Kiem tra va tu dong phuc hoi gia tri hop le neu NVS tung luu gia tri loi (vd light_on = 0)
    if (isnan(out.soilOnThreshold) || out.soilOnThreshold < 0.0f || out.soilOnThreshold > 100.0f) {
        out.soilOnThreshold = SensorCfg::DEFAULT_SOIL_ON_PCT;
        _prefs.putFloat("soil_on", out.soilOnThreshold);
    }
    if (isnan(out.soilOffThreshold) || out.soilOffThreshold < 0.0f || out.soilOffThreshold > 100.0f) {
        out.soilOffThreshold = SensorCfg::DEFAULT_SOIL_OFF_PCT;
        _prefs.putFloat("soil_off", out.soilOffThreshold);
    }
    int clampedRain = constrain(out.rainThreshold, 0, 4095);
    if (clampedRain != out.rainThreshold) {
        out.rainThreshold = clampedRain;
        _prefs.putInt("rain_th", out.rainThreshold);
    }
    if (isnan(out.lightOnThreshold) ||
        out.lightOnThreshold < SensorCfg::MIN_LIGHT_ON_PCT ||
        out.lightOnThreshold > SensorCfg::MAX_LIGHT_ON_PCT) {
        out.lightOnThreshold = SensorCfg::DEFAULT_LIGHT_ON_PCT;
        _prefs.putFloat("light_on", out.lightOnThreshold);
    }
    int clampedSpd = constrain(out.servoSpeed, ServoCfg::MIN_SPEED_PCT, ServoCfg::MAX_SPEED_PCT);
    if (clampedSpd != out.servoSpeed) {
        out.servoSpeed = clampedSpd;
        _prefs.putInt("servo_spd", out.servoSpeed);
    }

    _prefs.end();
}

void SystemStorage::saveThresholds(const SystemSettings& s) {
    if (!_prefs.begin(NS_SYS_CFG, false)) {
        return;
    }
    _prefs.putFloat("soil_on", s.soilOnThreshold);
    _prefs.putFloat("soil_off", s.soilOffThreshold);
    _prefs.putInt("rain_th", s.rainThreshold);
    _prefs.putFloat("light_on", s.lightOnThreshold);
    _prefs.putInt("servo_spd", s.servoSpeed);
    _prefs.end();
}

void SystemStorage::saveRoofClosed(bool closed) {
    if (!_prefs.begin(NS_SYS_CFG, false)) {
        return;
    }
    _prefs.putBool("roof_closed", closed);
    _prefs.end();
}
