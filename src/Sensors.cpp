#include "Sensors.h"
#include "AppConfig.h"

Sensors::Sensors(int dhtPin, int soilPin, int rainPin, int lightPin)
    : _dht(dhtPin, DHT22), _soilPin(soilPin), _rainPin(rainPin), _lightPin(lightPin) {}

void Sensors::begin() {
    analogReadResolution(12);
    _dht.begin();
}

float Sensors::readSoilPercent(int& outRaw) {
    long sum = 0;
    for (int i = 0; i < SensorCfg::SOIL_SAMPLES; i++) {
        sum += analogRead(_soilPin);
        delayMicroseconds(500);
    }
    outRaw = static_cast<int>(sum / SensorCfg::SOIL_SAMPLES);

    float pct = static_cast<float>(SensorCfg::SOIL_DRY_ADC - outRaw) * 100.0f /
                static_cast<float>(SensorCfg::SOIL_DRY_ADC - SensorCfg::SOIL_WET_ADC);
    return constrain(pct, 0.0f, 100.0f);
}

float Sensors::readLightPercent(int& outRaw) {
    long sum = 0;
    for (int i = 0; i < SensorCfg::LIGHT_SAMPLES; i++) {
        sum += analogRead(_lightPin);
        delayMicroseconds(500);
    }
    outRaw = static_cast<int>(sum / SensorCfg::LIGHT_SAMPLES);

    float pct = static_cast<float>(outRaw - SensorCfg::LIGHT_DARK_ADC) * 100.0f /
                static_cast<float>(SensorCfg::LIGHT_BRIGHT_ADC - SensorCfg::LIGHT_DARK_ADC);
    return constrain(pct, 0.0f, 100.0f);
}

SensorData Sensors::readAll() {
    SensorData d{};

    float t = _dht.readTemperature();
    float h = _dht.readHumidity();
    if (isnan(t) || isnan(h)) {
        d.dhtValid = false;
        d.tempC = 0.0f;
        d.airHumi = 0.0f;
    } else {
        d.dhtValid = true;
        d.tempC = t;
        d.airHumi = h;
    }

    d.soilPercent = readSoilPercent(d.soilRaw);
    d.rainRaw = analogRead(_rainPin);
    d.lightPercent = readLightPercent(d.lightRaw);
    return d;
}
