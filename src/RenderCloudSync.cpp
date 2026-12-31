#include "RenderCloudSync.h"
#include "AppConfig.h"

#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <cstring>
#include <math.h>

namespace {
constexpr unsigned long SNAPSHOT_REFRESH_MS = 500;

bool isPlaceholderValue(const String& v) {
    if (v.isEmpty()) return true;
    String lower = v;
    lower.toLowerCase();
    return lower.indexOf("your-app") >= 0 ||
           lower.indexOf("replace-with") >= 0 ||
           lower.indexOf("example") >= 0;
}
} // namespace

RenderCloudSync::RenderCloudSync()
    : _useHttps(true),
      _enabled(false),
      _networkReady(false),
      _connected(false),
      _quickSyncRequested(false),
      _lastSuccessMs(0),
      _lastHttpCode(0),
      _mutex(nullptr),
      _taskHandle(nullptr),
      _hasSnapshot(false),
      _lastSnapshotBuildMs(0),
      _pendingCmdCount(0),
      _ackCount(0),
      _recentIdHead(0) {
    memset(_recentIds, 0, sizeof(_recentIds));
}

RenderCloudSync::~RenderCloudSync() {
    if (_taskHandle) {
        vTaskDelete(_taskHandle);
        _taskHandle = nullptr;
    }
    if (_mutex) {
        vSemaphoreDelete(_mutex);
        _mutex = nullptr;
    }
}

void RenderCloudSync::configure(const RenderCallbacks& callbacks) {
    _cb = callbacks;
}

void RenderCloudSync::begin(const char* baseUrl, const char* apiKey) {
    String url = baseUrl ? String(baseUrl) : String("");
    String key = apiKey ? String(apiKey) : String("");
    url.trim();
    key.trim();

    while (url.endsWith("/")) {
        url.remove(url.length() - 1);
    }

    if (isPlaceholderValue(url) || isPlaceholderValue(key)) {
        _enabled = false;
        Serial.println("[RENDER] Chua cau hinh RENDER_SERVER_URL / RENDER_API_KEY trong include/RenderSecrets.h -> tam tat dong bo Render (LocalWebServer van chay binh thuong).");
        return;
    }

    if (url.startsWith("https://")) {
        _useHttps = true;
    } else if (url.startsWith("http://")) {
        _useHttps = false;
    } else {
        _enabled = false;
        Serial.println("[RENDER] URL phai bat dau bang https:// hoac http:// -> tam tat dong bo Render.");
        return;
    }

    _syncUrl = url + "/api/device/sync";
    _apiKey = key;
    _mutex = xSemaphoreCreateMutex();
    if (!_mutex) {
        _enabled = false;
        Serial.println("[RENDER] Khong tao duoc mutex FreeRTOS!");
        return;
    }

    _enabled = true;
    BaseType_t ok = xTaskCreatePinnedToCore(
        syncTaskEntry,
        "RenderSyncTask",
        RenderCfg::TASK_STACK_BYTES,
        this,
        1,
        &_taskHandle,
        0 // Chay tren Core 0 de khong chan loop(), roof.update() va LocalWebServer tren Core 1
    );

    if (ok != pdPASS) {
        _enabled = false;
        Serial.println("[RENDER] Khong khoi tao duoc tac vu nen dong bo Render!");
        return;
    }

    Serial.printf("[RENDER] Da bat dong bo bat dong bo toi %s (chu ky %lums)\n",
                  _syncUrl.c_str(),
                  RenderCfg::SYNC_INTERVAL_MS);
}

void RenderCloudSync::requestImmediateSync() {
    if (_enabled) {
        _quickSyncRequested = true;
    }
}

void RenderCloudSync::update(bool networkReady) {
    if (!_enabled) {
        return;
    }

    _networkReady = networkReady;
    if (!networkReady) {
        _connected = false;
    }

    processIncomingCommandsOnMainCore();
    refreshSnapshotOnMainCore(false);
}

void RenderCloudSync::refreshSnapshotOnMainCore(bool force) {
    if (!_cb.getSnapshot || !_mutex) {
        return;
    }

    unsigned long now = millis();
    if (!force && _hasSnapshot && (now - _lastSnapshotBuildMs < SNAPSHOT_REFRESH_MS)) {
        return;
    }
    _lastSnapshotBuildMs = now;

    WebSnapshot snap = _cb.getSnapshot();
    String json = buildSnapshotJson(snap);

    if (xSemaphoreTake(_mutex, pdMS_TO_TICKS(15)) == pdTRUE) {
        _latestSnapshotJson = json;
        _hasSnapshot = true;
        xSemaphoreGive(_mutex);
    }
}

void RenderCloudSync::processIncomingCommandsOnMainCore() {
    if (!_mutex) {
        return;
    }

    QueuedCommand localCmds[MAX_PENDING_CMDS];
    size_t count = 0;

    if (xSemaphoreTake(_mutex, pdMS_TO_TICKS(10)) == pdTRUE) {
        count = _pendingCmdCount;
        if (count > 0) {
            memcpy(localCmds, _pendingCmds, count * sizeof(QueuedCommand));
            _pendingCmdCount = 0;
        }
        xSemaphoreGive(_mutex);
    }

    if (count == 0) {
        return;
    }

    for (size_t i = 0; i < count; i++) {
        executeCommand(localCmds[i]);
    }

    // Cap nhat ngay snapshot sau khi thuc thi lenh va day nhanh len Render
    refreshSnapshotOnMainCore(true);
    _quickSyncRequested = true;
}

bool RenderCloudSync::wasCommandRecentlyHandled(const char* id) const {
    if (!id || id[0] == '\0') return false;
    for (size_t i = 0; i < MAX_RECENT_IDS; i++) {
        if (_recentIds[i][0] != '\0' && strcmp(_recentIds[i], id) == 0) {
            return true;
        }
    }
    return false;
}

void RenderCloudSync::rememberHandledCommand(const char* id) {
    if (!id || id[0] == '\0') return;
    strncpy(_recentIds[_recentIdHead], id, sizeof(_recentIds[0]) - 1);
    _recentIds[_recentIdHead][sizeof(_recentIds[0]) - 1] = '\0';
    _recentIdHead = (_recentIdHead + 1) % MAX_RECENT_IDS;
}

void RenderCloudSync::pushAck(const char* id, bool ok, const String& message) {
    if (!_mutex || !id || id[0] == '\0') return;
    if (xSemaphoreTake(_mutex, pdMS_TO_TICKS(20)) == pdTRUE) {
        if (_ackCount >= MAX_ACK_QUEUE) {
            memmove(&_ackQueue[0], &_ackQueue[1], (MAX_ACK_QUEUE - 1) * sizeof(AckItem));
            _ackCount = MAX_ACK_QUEUE - 1;
        }
        AckItem& item = _ackQueue[_ackCount++];
        strncpy(item.id, id, sizeof(item.id) - 1);
        item.id[sizeof(item.id) - 1] = '\0';
        item.ok = ok;
        strncpy(item.message, message.c_str(), sizeof(item.message) - 1);
        item.message[sizeof(item.message) - 1] = '\0';
        xSemaphoreGive(_mutex);
    }
}

void RenderCloudSync::executeCommand(const QueuedCommand& cmd) {
    if (wasCommandRecentlyHandled(cmd.id)) {
        pushAck(cmd.id, true, "Lenh da duoc thuc thi truoc do");
        return;
    }

    String err;
    bool ok = false;
    String okMsg = "Da thuc thi";

    switch (cmd.type) {
        case CommandType::MODE:
            if (_cb.setMode) {
                ok = _cb.setMode(cmd.boolValue, err);
                okMsg = cmd.boolValue ? "Da chuyen sang THU CONG" : "Da chuyen sang TU DONG";
            } else {
                err = "Chua gan ham setMode";
            }
            break;

        case CommandType::PUMP:
            if (_cb.setPump) {
                ok = _cb.setPump(cmd.boolValue, err);
                okMsg = cmd.boolValue ? "Da bat may bom" : "Da tat may bom";
            } else {
                err = "Chua gan ham setPump";
            }
            break;

        case CommandType::LIGHT:
            if (_cb.setLight) {
                ok = _cb.setLight(cmd.boolValue, err);
                okMsg = cmd.boolValue ? "Da bat den chieu cay" : "Da tat den chieu cay";
            } else {
                err = "Chua gan ham setLight";
            }
            break;

        case CommandType::ROOF:
            if (_cb.controlRoof) {
                String action(cmd.action);
                ok = _cb.controlRoof(action, err);
                okMsg = String("Da gui lenh mai che: ") + action;
            } else {
                err = "Chua gan ham controlRoof";
            }
            break;

        case CommandType::SETTINGS:
            if (_cb.updateSettings && _cb.getSnapshot) {
                SystemSettings next = _cb.getSnapshot().settings;
                if (cmd.hasSoilOn)        next.soilOnThreshold  = cmd.soilOn;
                if (cmd.hasSoilOff)       next.soilOffThreshold = cmd.soilOff;
                if (cmd.hasRainThreshold) next.rainThreshold    = cmd.rainThreshold;
                if (cmd.hasServoSpeed)    next.servoSpeed       = cmd.servoSpeed;
                if (cmd.hasLightOn)       next.lightOnThreshold = cmd.lightOn;
                ok = _cb.updateSettings(next, err);
                okMsg = "Da luu cai dat vao NVS";
            } else {
                err = "Chua gan ham updateSettings";
            }
            break;

        case CommandType::WIFI_RESET:
            if (_cb.resetWifi) {
                ok = true;
                okMsg = "Dang chuyen sang AP SMART_SYSTEM_IOT_AP";
                _cb.resetWifi();
            } else {
                err = "Chua gan ham resetWifi";
            }
            break;

        default:
            err = "Loai lenh khong ho tro";
            break;
    }

    rememberHandledCommand(cmd.id);
    pushAck(cmd.id, ok, ok ? okMsg : (err.isEmpty() ? String("Thuc thi that bai") : err));
}

void RenderCloudSync::syncTaskEntry(void* param) {
    auto* self = static_cast<RenderCloudSync*>(param);
    if (self) {
        self->syncTaskLoop();
    }
    vTaskDelete(nullptr);
}

void RenderCloudSync::syncTaskLoop() {
    unsigned long lastAttemptMs = 0;
    unsigned long currentIntervalMs = RenderCfg::SYNC_INTERVAL_MS;
    int consecutiveFails = 0;

    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(100));

        if (!_enabled || !_networkReady) {
            consecutiveFails = 0;
            currentIntervalMs = RenderCfg::SYNC_INTERVAL_MS;
            continue;
        }

        unsigned long now = millis();
        bool quickDue = _quickSyncRequested && (now - lastAttemptMs >= RenderCfg::QUICK_SYNC_MS);
        bool periodicDue = (lastAttemptMs == 0) || (now - lastAttemptMs >= currentIntervalMs);
        if (!quickDue && !periodicDue) {
            continue;
        }

        lastAttemptMs = now;
        _quickSyncRequested = false;

        if (performSyncOnce()) {
            if (!_connected) {
                Serial.printf("[RENDER] Da ket noi thanh cong toi %s\n", _syncUrl.c_str());
            }
            _connected = true;
            _lastSuccessMs = millis();
            consecutiveFails = 0;
            currentIntervalMs = RenderCfg::SYNC_INTERVAL_MS;
        } else {
            _connected = false;
            consecutiveFails++;
            unsigned long backoff = RenderCfg::RETRY_MIN_MS * (unsigned long)(consecutiveFails > 3 ? 3 : consecutiveFails);
            currentIntervalMs = (backoff < RenderCfg::RETRY_MAX_MS) ? backoff : RenderCfg::RETRY_MAX_MS;
            if (consecutiveFails == 1 || (consecutiveFails % 5) == 0) {
                Serial.printf("[RENDER] Dong bo that bai (HTTP %d, lan thu #%d) -> thu lai sau %lu ms\n",
                              static_cast<int>(_lastHttpCode), consecutiveFails, currentIntervalMs);
            }
        }
    }
}

bool RenderCloudSync::performSyncOnce() {
    if (!_mutex || WiFi.status() != WL_CONNECTED) {
        return false;
    }

    String snapshotCopy;
    AckItem acksCopy[MAX_ACK_QUEUE];
    size_t ackCountCopy = 0;
    bool hasSnap = false;

    if (xSemaphoreTake(_mutex, pdMS_TO_TICKS(30)) == pdTRUE) {
        hasSnap = _hasSnapshot;
        if (hasSnap) {
            snapshotCopy = _latestSnapshotJson;
        }
        ackCountCopy = _ackCount;
        if (ackCountCopy > 0) {
            memcpy(acksCopy, _ackQueue, ackCountCopy * sizeof(AckItem));
        }
        xSemaphoreGive(_mutex);
    }

    if (!hasSnap || snapshotCopy.isEmpty()) {
        return false;
    }

    String body = appendAcksToBody(snapshotCopy, acksCopy, ackCountCopy);

    HTTPClient http;
    http.setReuse(false);
    http.setConnectTimeout(RenderCfg::HTTP_TIMEOUT_MS);
    http.setTimeout(RenderCfg::HTTP_TIMEOUT_MS);

    WiFiClient plainClient;
    WiFiClientSecure secureClient;
    bool begun = false;

    if (_useHttps) {
        secureClient.setInsecure();
        begun = http.begin(secureClient, _syncUrl);
    } else {
        begun = http.begin(plainClient, _syncUrl);
    }

    if (!begun) {
        _lastHttpCode = -100;
        return false;
    }

    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-API-Key", _apiKey);

    int httpCode = http.POST(body);
    _lastHttpCode = httpCode;

    if (httpCode != 200) {
        http.end();
        return false;
    }

    String response = http.getString();
    http.end();

    // Xoa cac ack da gui thanh cong
    if (ackCountCopy > 0 && xSemaphoreTake(_mutex, pdMS_TO_TICKS(30)) == pdTRUE) {
        if (_ackCount >= ackCountCopy) {
            size_t remain = _ackCount - ackCountCopy;
            if (remain > 0) {
                memmove(&_ackQueue[0], &_ackQueue[ackCountCopy], remain * sizeof(AckItem));
            }
            _ackCount = remain;
        } else {
            _ackCount = 0;
        }
        xSemaphoreGive(_mutex);
    }

    parseCommandsFromResponse(response);
    return true;
}

String RenderCloudSync::jsonEscape(const String& s) {
    String out;
    out.reserve(s.length() + 4);
    for (size_t i = 0; i < s.length(); i++) {
        char c = s[i];
        switch (c) {
            case '\"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(c) < 0x20) {
                    char hex[7];
                    snprintf(hex, sizeof(hex), "\\u%04x", static_cast<unsigned char>(c));
                    out += hex;
                } else {
                    out += c;
                }
                break;
        }
    }
    return out;
}

const char* RenderCloudSync::roofStateKey(RoofState state) {
    switch (state) {
        case RoofState::CLOSED:      return "closed";
        case RoofState::CLOSING:     return "closing";
        case RoofState::OPENING:     return "opening";
        case RoofState::STOPPED_MID: return "stopped";
        case RoofState::OPEN:
        default:                     return "open";
    }
}

String RenderCloudSync::buildSnapshotJson(const WebSnapshot& s) const {
    const bool isRaining = (s.data.rainRaw < s.settings.rainThreshold);

    String j;
    j.reserve(760);

    j += "{";
    j += "\"manual\":"; j += (s.manualBypass ? "true" : "false");
    j += ",\"hasSensorData\":"; j += (s.hasSensorData ? "true" : "false");
    j += ",\"pumpOn\":"; j += (s.pumpOn ? "true" : "false");
    j += ",\"lightOn\":"; j += (s.lightOn ? "true" : "false");
    j += ",\"tempHot\":" + String(s.tempHotThresholdC, 1);
    j += ",\"tempCool\":" + String(s.tempCoolThresholdC, 1);

    j += ",\"sensors\":{";
    j += "\"dhtValid\":"; j += (s.data.dhtValid ? "true" : "false");
    j += ",\"tempC\":" + String(s.data.tempC, 1);
    j += ",\"airHumi\":" + String(s.data.airHumi, 1);
    j += ",\"soilRaw\":" + String(s.data.soilRaw);
    j += ",\"soilPct\":" + String(s.data.soilPercent, 1);
    j += ",\"rainRaw\":" + String(s.data.rainRaw);
    j += ",\"isRaining\":"; j += (isRaining ? "true" : "false");
    j += ",\"lightRaw\":" + String(s.data.lightRaw);
    j += ",\"lightPct\":" + String(s.data.lightPercent, 1);
    j += "}";

    j += ",\"roof\":{";
    j += "\"state\":\"" + String(roofStateKey(s.roofState)) + "\"";
    j += ",\"label\":\"" + jsonEscape(String(s.roofStateText ? s.roofStateText : "")) + "\"";
    j += ",\"limitClose\":"; j += (s.limitClosePressed ? "true" : "false");
    j += ",\"limitOpen\":"; j += (s.limitOpenPressed ? "true" : "false");
    j += "}";

    j += ",\"settings\":{";
    j += "\"soilOn\":" + String(s.settings.soilOnThreshold, 1);
    j += ",\"soilOff\":" + String(s.settings.soilOffThreshold, 1);
    j += ",\"rainThreshold\":" + String(s.settings.rainThreshold);
    j += ",\"servoSpeed\":" + String(s.settings.servoSpeed);
    j += ",\"lightOn\":" + String(s.settings.lightOnThreshold, 1);
    j += "}";

    j += ",\"auto\":{";
    j += "\"title\":\"" + jsonEscape(s.autoTitle) + "\"";
    j += ",\"detail\":\"" + jsonEscape(s.autoDetail) + "\"";
    j += ",\"level\":\"" + jsonEscape(s.autoLevel) + "\"";
    j += "}";

    j += ",\"wifi\":{";
    j += "\"connected\":"; j += (s.wifiConnected ? "true" : "false");
    j += ",\"ssid\":\"" + jsonEscape(s.wifiSsid) + "\"";
    j += ",\"ip\":\"" + jsonEscape(s.wifiIp) + "\"";
    j += ",\"rssi\":" + String(s.wifiRssi);
    j += "}";

    j += ",\"blynk\":{";
    j += "\"enabled\":"; j += (s.blynkEnabled ? "true" : "false");
    j += ",\"connected\":"; j += (s.blynkConnected ? "true" : "false");
    j += "}";

    j += ",\"sys\":{";
    j += "\"uptimeSec\":" + String(s.uptimeSec);
    j += ",\"freeHeap\":" + String(s.freeHeap);
    j += "}";

    j += "}";
    return j;
}

String RenderCloudSync::appendAcksToBody(const String& baseSnapshotJson, const AckItem* acks, size_t count) const {
    if (count == 0 || !baseSnapshotJson.endsWith("}")) {
        return baseSnapshotJson;
    }

    String body = baseSnapshotJson.substring(0, baseSnapshotJson.length() - 1);
    body += ",\"acks\":[";
    for (size_t i = 0; i < count; i++) {
        if (i > 0) body += ",";
        body += "{\"id\":\"" + jsonEscape(String(acks[i].id)) + "\"";
        body += ",\"ok\":"; body += (acks[i].ok ? "true" : "false");
        body += ",\"message\":\"" + jsonEscape(String(acks[i].message)) + "\"}";
    }
    body += "]}";
    return body;
}

int RenderCloudSync::findJsonKeyValueStart(const String& obj, const char* key) {
    String needle = String("\"") + key + "\"";
    int len = obj.length();
    bool inStr = false;
    bool esc = false;
    int depth = 0;

    for (int i = 0; i < len; i++) {
        char c = obj[i];
        if (inStr) {
            if (esc) {
                esc = false;
            } else if (c == '\\') {
                esc = true;
            } else if (c == '\"') {
                inStr = false;
            }
            continue;
        }

        if (c == '\"') {
            if (depth == 1 && obj.startsWith(needle, i)) {
                int p = i + needle.length();
                while (p < len && (obj[p] == ' ' || obj[p] == '\t' || obj[p] == '\r' || obj[p] == '\n')) p++;
                if (p < len && obj[p] == ':') {
                    p++;
                    while (p < len && (obj[p] == ' ' || obj[p] == '\t' || obj[p] == '\r' || obj[p] == '\n')) p++;
                    return p;
                }
            }
            inStr = true;
        } else if (c == '{' || c == '[') {
            depth++;
        } else if (c == '}' || c == ']') {
            depth--;
        }
    }
    return -1;
}

bool RenderCloudSync::extractJsonString(const String& obj, const char* key, String& out) {
    int p = findJsonKeyValueStart(obj, key);
    if (p < 0 || p >= static_cast<int>(obj.length()) || obj[p] != '\"') return false;
    p++;
    out = "";
    bool esc = false;
    for (; p < static_cast<int>(obj.length()); p++) {
        char c = obj[p];
        if (esc) {
            out += c;
            esc = false;
        } else if (c == '\\') {
            esc = true;
        } else if (c == '\"') {
            return true;
        } else {
            out += c;
        }
    }
    return false;
}

bool RenderCloudSync::extractJsonBool(const String& obj, const char* key, bool& out) {
    int p = findJsonKeyValueStart(obj, key);
    if (p < 0) return false;
    if (obj.startsWith("true", p)) {
        out = true;
        return true;
    }
    if (obj.startsWith("false", p)) {
        out = false;
        return true;
    }
    if (p < static_cast<int>(obj.length()) && (obj[p] == '1' || obj[p] == '0')) {
        out = (obj[p] == '1');
        return true;
    }
    return false;
}

bool RenderCloudSync::extractJsonNumber(const String& obj, const char* key, float& out) {
    int p = findJsonKeyValueStart(obj, key);
    if (p < 0 || p >= static_cast<int>(obj.length())) return false;
    int end = p;
    while (end < static_cast<int>(obj.length())) {
        char c = obj[end];
        if ((c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.') {
            end++;
        } else {
            break;
        }
    }
    if (end == p) return false;
    out = obj.substring(p, end).toFloat();
    return !isnan(out);
}

bool RenderCloudSync::extractJsonObject(const String& obj, const char* key, String& out) {
    int p = findJsonKeyValueStart(obj, key);
    if (p < 0 || p >= static_cast<int>(obj.length()) || obj[p] != '{') return false;
    int start = p;
    int depth = 0;
    bool inStr = false;
    bool esc = false;
    for (; p < static_cast<int>(obj.length()); p++) {
        char c = obj[p];
        if (inStr) {
            if (esc) esc = false;
            else if (c == '\\') esc = true;
            else if (c == '\"') inStr = false;
            continue;
        }
        if (c == '\"') inStr = true;
        else if (c == '{') depth++;
        else if (c == '}') {
            depth--;
            if (depth == 0) {
                out = obj.substring(start, p + 1);
                return true;
            }
        }
    }
    return false;
}

void RenderCloudSync::parseCommandsFromResponse(const String& json) {
    int arrStart = findJsonKeyValueStart(json, "commands");
    if (arrStart < 0 || arrStart >= static_cast<int>(json.length()) || json[arrStart] != '[') {
        return;
    }

    int len = json.length();
    int p = arrStart + 1;
    bool inStr = false;
    bool esc = false;

    while (p < len) {
        char c = json[p];
        if (inStr) {
            if (esc) esc = false;
            else if (c == '\\') esc = true;
            else if (c == '\"') inStr = false;
            p++;
            continue;
        }
        if (c == '\"') {
            inStr = true;
            p++;
            continue;
        }
        if (c == ']') {
            break;
        }
        if (c == '{') {
            int objStart = p;
            int depth = 0;
            bool innerStr = false;
            bool innerEsc = false;
            while (p < len) {
                char ch = json[p];
                if (innerStr) {
                    if (innerEsc) innerEsc = false;
                    else if (ch == '\\') innerEsc = true;
                    else if (ch == '\"') innerStr = false;
                } else {
                    if (ch == '\"') innerStr = true;
                    else if (ch == '{') depth++;
                    else if (ch == '}') {
                        depth--;
                        if (depth == 0) {
                            p++;
                            break;
                        }
                    }
                }
                p++;
            }

            String cmdObj = json.substring(objStart, p);
            String idStr, typeStr, payloadObj;
            if (!extractJsonString(cmdObj, "id", idStr) || !extractJsonString(cmdObj, "type", typeStr)) {
                continue;
            }
            extractJsonObject(cmdObj, "payload", payloadObj);

            QueuedCommand q{};
            strncpy(q.id, idStr.c_str(), sizeof(q.id) - 1);
            q.id[sizeof(q.id) - 1] = '\0';

            if (typeStr == "mode") {
                q.type = CommandType::MODE;
                if (!extractJsonBool(payloadObj, "manual", q.boolValue)) continue;
            } else if (typeStr == "pump") {
                q.type = CommandType::PUMP;
                if (!extractJsonBool(payloadObj, "state", q.boolValue)) continue;
            } else if (typeStr == "light") {
                q.type = CommandType::LIGHT;
                if (!extractJsonBool(payloadObj, "state", q.boolValue)) continue;
            } else if (typeStr == "roof") {
                q.type = CommandType::ROOF;
                String act;
                if (!extractJsonString(payloadObj, "action", act)) continue;
                strncpy(q.action, act.c_str(), sizeof(q.action) - 1);
                q.action[sizeof(q.action) - 1] = '\0';
            } else if (typeStr == "settings") {
                q.type = CommandType::SETTINGS;
                float val = 0.0f;
                if (extractJsonNumber(payloadObj, "soilOn", val))        { q.hasSoilOn = true; q.soilOn = val; }
                if (extractJsonNumber(payloadObj, "soilOff", val))       { q.hasSoilOff = true; q.soilOff = val; }
                if (extractJsonNumber(payloadObj, "rainThreshold", val)) { q.hasRainThreshold = true; q.rainThreshold = static_cast<int>(val); }
                if (extractJsonNumber(payloadObj, "servoSpeed", val))    { q.hasServoSpeed = true; q.servoSpeed = static_cast<int>(val); }
                if (extractJsonNumber(payloadObj, "lightOn", val))       { q.hasLightOn = true; q.lightOn = val; }
            } else if (typeStr == "wifi_reset") {
                q.type = CommandType::WIFI_RESET;
            } else {
                continue;
            }

            if (xSemaphoreTake(_mutex, pdMS_TO_TICKS(20)) == pdTRUE) {
                if (_pendingCmdCount < MAX_PENDING_CMDS) {
                    _pendingCmds[_pendingCmdCount++] = q;
                }
                xSemaphoreGive(_mutex);
            }
            continue;
        }
        p++;
    }
}
