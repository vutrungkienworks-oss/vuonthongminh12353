#ifndef LOCAL_WEB_SERVER_H
#define LOCAL_WEB_SERVER_H

#include <Arduino.h>
#include <WebServer.h>
#include <functional>
#include "Sensors.h"
#include "RoofController.h"
#include "SystemStorage.h"

struct WebSnapshot {
    SensorData     data;
    bool           hasSensorData;
    SystemSettings settings;
    bool           pumpOn;
    bool           lightOn;
    RoofState      roofState;
    const char*    roofStateText;
    bool           limitClosePressed;
    bool           limitOpenPressed;
    bool           manualBypass;
    bool           wifiConnected;
    bool           wifiPortalActive;
    int            wifiRssi;
    String         wifiSsid;
    String         wifiIp;
    bool           blynkEnabled;
    bool           blynkConnected;
    String         autoTitle;
    String         autoDetail;
    String         autoLevel; // ok | info | warn | danger | manual
    unsigned long  uptimeSec;
    uint32_t       freeHeap;
    float          tempHotThresholdC;
    float          tempCoolThresholdC;
};

struct WebCallbacks {
    std::function<WebSnapshot()> getSnapshot;
    std::function<bool(bool manual)> setMode;
    std::function<bool(bool on, String& err)> setPump;
    std::function<bool(bool on, String& err)> setLight;
    std::function<bool(const String& action, String& err)> controlRoof;
    std::function<bool(const SystemSettings& next, String& err)> updateSettings;
    std::function<void()> resetWifi;
};

class LocalWebServer {
public:
    explicit LocalWebServer(uint16_t port = 80);

    void configure(const WebCallbacks& callbacks);
    void start();
    void stop();
    void handle();
    void recordHistory(const SensorData& data);
    bool isRunning() const { return _running; }

private:
    struct HistoryPoint {
        float         tempC;
        float         airHumi;
        float         soilPct;
        float         lightPct;
        bool          dhtValid;
        unsigned long uptimeSec;
    };

    static constexpr size_t HISTORY_CAPACITY = 30;
    static constexpr unsigned long HISTORY_INTERVAL_MS = 5000;

    WebServer     _server;
    WebCallbacks  _cb;
    bool          _running;
    bool          _routesRegistered;

    HistoryPoint  _history[HISTORY_CAPACITY];
    size_t        _histHead;
    size_t        _histCount;
    unsigned long _lastHistMs;

    void registerRoutes();
    void sendJsonState(bool includeHistory = false, const char* message = nullptr);
    void sendJsonError(int code, const char* message);
    String buildStateJson(bool includeHistory, const char* message) const;

    static bool parseBoolParam(const String& raw, bool& out);
    static String jsonEscape(const String& s);
    static const char* roofStateKey(RoofState state);

    void handleRoot();
    void handleGetState();
    void handlePostMode();
    void handlePostPump();
    void handlePostLight();
    void handlePostRoof();
    void handlePostSettings();
    void handlePostWifiReset();
    void handleNotFound();
};

#endif // LOCAL_WEB_SERVER_H
