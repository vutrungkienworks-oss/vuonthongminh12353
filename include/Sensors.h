#ifndef SENSORS_H
#define SENSORS_H

#include <Arduino.h>
#include <DHT.h>

struct SensorData {
    float tempC;
    float airHumi;
    bool  dhtValid;
    int   soilRaw;
    float soilPercent;
    int   rainRaw;
    int   lightRaw;
    float lightPercent;
};

class Sensors {
public:
    Sensors(int dhtPin, int soilPin, int rainPin, int lightPin);

    void begin();
    SensorData readAll();

private:
    DHT _dht;
    int _soilPin;
    int _rainPin;
    int _lightPin;

    float readSoilPercent(int& outRaw);
    float readLightPercent(int& outRaw);
};

#endif // SENSORS_H
