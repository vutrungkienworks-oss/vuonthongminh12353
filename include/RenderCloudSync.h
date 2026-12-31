#ifndef RENDER_CLOUD_SYNC_H
#define RENDER_CLOUD_SYNC_H

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <functional>
#include "LocalWebServer.h"
#include "SystemStorage.h"

struct RenderCallbacks {
    std::function<WebSnapshot()> getSnapshot;
    std::function<bool(bool manual, String& err)> setMode;
    std::function<bool(bool on, String& err)> setPump;
    std::function<bool(bool on, String& err)> setLight;
    std::function<bool(const String& action, String& err)> controlRoof;
    std::function<bool(const SystemSettings& next, String& err)> updateSettings;
    std::function<void()> resetWifi;
};

class RenderCloudSync {
public:
    RenderCloudSync();
    ~RenderCloudSync();

    void configure(const RenderCallbacks& callbacks);
    void begin(const char* baseUrl, const char* apiKey);

    // Goi lien tuc trong loop() tren Core 1 — khong chan, khong anh huong roof.update() va LocalWebServer
    void update(bool networkReady);

    // Yeu cau day trang thai moi len Render ngay lap tuc (vd sau khi doi trang thai tai cho)
    void requestImmediateSync();

    bool isEnabled() const { return _enabled; }
    bool isConnected() const { return _connected; }
    unsigned long getLastSuccessMs() const { return _lastSuccessMs; }
    int getLastHttpCode() const { return _lastHttpCode; }

private:
    enum class CommandType : uint8_t {
        NONE = 0,
        MODE,
        PUMP,
        LIGHT,
        ROOF,
        SETTINGS,
        WIFI_RESET
    };

    struct QueuedCommand {
        char id[40];
        CommandType type;
        bool boolValue;
        char action[12];
        bool hasSoilOn;
        float soilOn;
        bool hasSoilOff;
        float soilOff;
        bool hasRainThreshold;
        int rainThreshold;
        bool hasServoSpeed;
        int servoSpeed;
        bool hasLightOn;
        float lightOn;
    };

    struct AckItem {
        char id[40];
        bool ok;
        char message[96];
    };

    static constexpr size_t MAX_PENDING_CMDS = 8;
    static constexpr size_t MAX_ACK_QUEUE    = 8;
    static constexpr size_t MAX_RECENT_IDS   = 12;

    RenderCallbacks _cb;
    String _syncUrl;
    String _apiKey;
    bool _useHttps;
    bool _enabled;
    volatile bool _networkReady;
    volatile bool _connected;
    volatile bool _quickSyncRequested;
    volatile unsigned long _lastSuccessMs;
    volatile int _lastHttpCode;

    SemaphoreHandle_t _mutex;
    TaskHandle_t _taskHandle;

    String _latestSnapshotJson;
    bool _hasSnapshot;
    unsigned long _lastSnapshotBuildMs;

    QueuedCommand _pendingCmds[MAX_PENDING_CMDS];
    size_t _pendingCmdCount;

    AckItem _ackQueue[MAX_ACK_QUEUE];
    size_t _ackCount;

    char _recentIds[MAX_RECENT_IDS][40];
    size_t _recentIdHead;

    static void syncTaskEntry(void* param);
    void syncTaskLoop();
    bool performSyncOnce();

    void refreshSnapshotOnMainCore(bool force);
    void processIncomingCommandsOnMainCore();
    void executeCommand(const QueuedCommand& cmd);
    bool wasCommandRecentlyHandled(const char* id) const;
    void rememberHandledCommand(const char* id);
    void pushAck(const char* id, bool ok, const String& message);

    String buildSnapshotJson(const WebSnapshot& s) const;
    String appendAcksToBody(const String& baseSnapshotJson, const AckItem* acks, size_t count) const;
    void parseCommandsFromResponse(const String& json);

    static String jsonEscape(const String& s);
    static const char* roofStateKey(RoofState state);
    static bool extractJsonString(const String& obj, const char* key, String& out);
    static bool extractJsonBool(const String& obj, const char* key, bool& out);
    static bool extractJsonNumber(const String& obj, const char* key, float& out);
    static bool extractJsonObject(const String& obj, const char* key, String& out);
    static int findJsonKeyValueStart(const String& obj, const char* key);
};

#endif // RENDER_CLOUD_SYNC_H
