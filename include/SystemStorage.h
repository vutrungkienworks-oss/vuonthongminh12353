#ifndef SYSTEM_STORAGE_H
#define SYSTEM_STORAGE_H

#include <Arduino.h>
#include <Preferences.h>

struct SystemSettings {
    float soilOnThreshold;
    float soilOffThreshold;
    int   rainThreshold;
    float lightOnThreshold;
    int   servoSpeed;
    bool  roofClosed;
};

class SystemStorage {
public:
    void load(SystemSettings& out);
    void saveThresholds(const SystemSettings& s);
    void saveRoofClosed(bool closed);

private:
    Preferences _prefs;
};

#endif // SYSTEM_STORAGE_H
