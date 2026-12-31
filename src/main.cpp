#include "AppConfig.h"
#include "SystemStorage.h"
#include "Sensors.h"
#include "RoofController.h"
#include "DisplayUI.h"
#include "GreenhouseAuto.h"
#include "LocalWebServer.h"
#include "RenderCloudSync.h"

#include <WiFiConfig.h>
#include <BlynkSimpleEsp32.h>
#include <ESPmDNS.h>
#include <esp_system.h>

const char* resetReasonToString(esp_reset_reason_t r) {
    switch (r) {
        case ESP_RST_POWERON:  return "POWERON";
        case ESP_RST_EXT:      return "EXT_PIN";
        case ESP_RST_SW:       return "SOFTWARE";
        case ESP_RST_PANIC:    return "PANIC";
        case ESP_RST_INT_WDT:  return "INT_WDT";
        case ESP_RST_TASK_WDT: return "TASK_WDT";
        case ESP_RST_WDT:      return "WDT";
        case ESP_RST_DEEPSLEEP:return "DEEPSLEEP";
        case ESP_RST_BROWNOUT: return "BROWNOUT (SUT AP NGUON!)";
        default:               return "UNKNOWN";
    }
}

// Khoi tao cac module he thong
WiFiConfig     wifiConfig;
SystemStorage  storage;
SystemSettings settings;

Sensors        sensors(Pins::DHT22_DATA, Pins::SOIL_ADC, Pins::RAIN_ADC, Pins::LIGHT_ADC);
RoofController roof(Pins::SERVO_PWM, Pins::LIMIT_CLOSE, Pins::LIMIT_OPEN);
DisplayUI      display(Pins::TFT_CS, Pins::TFT_DC, Pins::TFT_MOSI, Pins::TFT_SCLK, Pins::TFT_RST);
GreenhouseAuto  greenhouse(Pins::PUMP_RELAY, Pins::LIGHT_RELAY, roof);
LocalWebServer  localWeb(80);
RenderCloudSync renderSync;

bool blynkEnabled = false;
bool manualBypass = false; // false la che do tu dong, true la che do thu cong
bool forceRainSync = true;
bool forceLightSync = true;
bool forceLightRelaySync = true;
bool forcePumpSync = true;
float lastLightPercent = 0.0f;
SensorData lastSensorData{};
bool hasSensorReading = false;
bool mdnsStarted = false;
bool pendingWifiReset = false;
unsigned long wifiResetAtMs = 0;
bool lastObservedPumpOn = false;

// Dong bo trang thai len Blynk
void syncRoofStatusToBlynk(bool force = false) {
    static RoofState lastSentState = static_cast<RoofState>(-1);
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    RoofState cur = roof.getState();
    if (!force && cur == lastSentState) {
        return;
    }
    lastSentState = cur;

    switch (cur) {
        case RoofState::CLOSED:
            Blynk.setProperty(V8, "label", "DONG (DA DONG)");
            Blynk.setProperty(V8, "color", "#F97316");
            Blynk.setProperty(V9, "label", "MO MAN CHAN");
            Blynk.setProperty(V9, "color", "#94A3B8");
            Blynk.setProperty(V12, "color", "#F97316");
            Blynk.virtualWrite(V12, "DA DONG");
            break;
        case RoofState::CLOSING:
            Blynk.setProperty(V8, "label", "DANG DONG...");
            Blynk.setProperty(V8, "color", "#F59E0B");
            Blynk.setProperty(V9, "label", "MO MAN CHAN");
            Blynk.setProperty(V9, "color", "#94A3B8");
            Blynk.setProperty(V12, "color", "#F59E0B");
            Blynk.virtualWrite(V12, "DANG DONG...");
            break;
        case RoofState::OPENING:
            Blynk.setProperty(V8, "label", "DONG MAN CHAN");
            Blynk.setProperty(V8, "color", "#94A3B8");
            Blynk.setProperty(V9, "label", "DANG MO...");
            Blynk.setProperty(V9, "color", "#38BDF8");
            Blynk.setProperty(V12, "color", "#38BDF8");
            Blynk.virtualWrite(V12, "DANG MO...");
            break;
        case RoofState::STOPPED_MID:
            Blynk.setProperty(V8, "label", "DONG MAN CHAN");
            Blynk.setProperty(V8, "color", "#94A3B8");
            Blynk.setProperty(V9, "label", "MO MAN CHAN");
            Blynk.setProperty(V9, "color", "#94A3B8");
            Blynk.setProperty(V12, "color", "#94A3B8");
            Blynk.virtualWrite(V12, "TAM DUNG");
            break;
        case RoofState::OPEN:
        default:
            Blynk.setProperty(V8, "label", "DONG MAN CHAN");
            Blynk.setProperty(V8, "color", "#94A3B8");
            Blynk.setProperty(V9, "label", "MO (DA MO)");
            Blynk.setProperty(V9, "color", "#22C55E");
            Blynk.setProperty(V12, "color", "#22C55E");
            Blynk.virtualWrite(V12, "DA MO");
            break;
    }
}

void syncPumpToBlynk(bool pumpOn, bool force = false, bool writeValueAlways = false) {
    static int lastSentPump = -1;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    int cur = pumpOn ? 1 : 0;
    const bool changed = (force || cur != lastSentPump);
    if (changed) {
        lastSentPump = cur;
        Blynk.setProperty(V23, "color", pumpOn ? "#22C55E" : "#94A3B8");
        Blynk.setProperty(V3, "label", pumpOn ? "BAT BOM (DANG BAT)" : "BAT MAY BOM");
        Blynk.setProperty(V3, "color", pumpOn ? "#22C55E" : "#94A3B8");
        Blynk.setProperty(V22, "label", pumpOn ? "TAT MAY BOM" : "TAT BOM (DANG TAT)");
        Blynk.setProperty(V22, "color", pumpOn ? "#94A3B8" : "#EF4444");
    }

    if (changed || writeValueAlways) {
        Blynk.virtualWrite(V23, pumpOn ? "DANG BAT" : "DANG TAT");
    }
}

void syncLightRelayToBlynk(bool lightOn, bool force = false, bool writeValueAlways = false) {
    static int lastSentLight = -1;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    int cur = lightOn ? 1 : 0;
    const bool changed = (force || cur != lastSentLight);
    if (changed) {
        lastSentLight = cur;
        Blynk.setProperty(V18, "color", lightOn ? "#F59E0B" : "#94A3B8");
        Blynk.setProperty(V19, "label", lightOn ? "BAT DEN (DANG BAT)" : "BAT DEN");
        Blynk.setProperty(V19, "color", lightOn ? "#F59E0B" : "#94A3B8");
        Blynk.setProperty(V20, "label", lightOn ? "TAT DEN" : "TAT DEN (DANG TAT)");
        Blynk.setProperty(V20, "color", lightOn ? "#94A3B8" : "#22C55E");
    }

    if (changed || writeValueAlways) {
        Blynk.virtualWrite(V18, lightOn ? "DANG BAT" : "DANG TAT");
    }
}

void syncLightStatusToBlynk(float lightPercent, bool lightOn, float lightThreshold, bool force = false) {
    static int lastSentState = -1;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    const bool isLowLight = (lightThreshold > 0.0f) && (lightPercent <= lightThreshold);
    const int cur = lightOn ? 2 : (isLowLight ? 1 : 0);
    if (force || cur != lastSentState) {
        lastSentState = cur;
        const char* color = (cur == 2) ? "#F59E0B" : ((cur == 1) ? "#EF4444" : "#22C55E");
        Blynk.setProperty(V14, "color", color);
    }

    const char* statusText = (cur == 2) ? "THAP - BAT DEN" : ((cur == 1) ? "THAP - CAN DEN" : "DU SANG");
    char buf[32];
    snprintf(buf, sizeof(buf), "%.0f%% (%s)", lightPercent, statusText);
    Blynk.virtualWrite(V14, buf);
}

void syncBypassToBlynk(bool force = false) {
    static int lastSentBypass = -1;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    int cur = manualBypass ? 1 : 0;
    if (!force && cur == lastSentBypass) {
        return;
    }
    lastSentBypass = cur;

    Blynk.setProperty(V10, "label", manualBypass ? "CHE DO | THU CONG" : "CHE DO | TU DONG");
    Blynk.setProperty(V10, "color", manualBypass ? "#F59E0B" : "#22C55E");
    Blynk.setProperty(V3, "isDisabled", !manualBypass);
    Blynk.setProperty(V22, "isDisabled", !manualBypass);
    Blynk.setProperty(V8, "isDisabled", !manualBypass);
    Blynk.setProperty(V9, "isDisabled", !manualBypass);
    Blynk.setProperty(V19, "isDisabled", !manualBypass);
    Blynk.setProperty(V20, "isDisabled", !manualBypass);
    Blynk.virtualWrite(V10, cur);
}

void syncRainToBlynk(bool isRaining, bool force = false) {
    static int lastSentRain = -1;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    int cur = isRaining ? 1 : 0;
    if (!force && cur == lastSentRain) {
        return;
    }
    lastSentRain = cur;

    Blynk.setProperty(V11, "color", isRaining ? "#38BDF8" : "#22C55E");
    Blynk.virtualWrite(V11, isRaining ? "DANG MUA!" : "KHONG MUA");
}

void syncWifiIpToBlynk(bool force = false) {
    static String lastSentIp;
    static String lastSentStatus;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    String ip = wifiConfig.getIP();
    if (force || ip != lastSentIp) {
        lastSentIp = ip;
        Blynk.virtualWrite(V13, ip);
    }

    String statusText = wifiConfig.isPortalActive()
        ? String("DANG MO AP: ") + wifiConfig.getAPName()
        : (wifiConfig.isConnected()
            ? String("DA KET NOI: ") + wifiConfig.getSSID()
            : String("CHUA KET NOI"));
    if (force || statusText != lastSentStatus) {
        lastSentStatus = statusText;
        Blynk.setProperty(V16, "color", wifiConfig.isConnected() ? "#22C55E" : "#F59E0B");
        Blynk.virtualWrite(V16, statusText);
    }
}

// Luu trang thai mai che khi cham cong tac hanh trinh
void onRoofEndStopReached(bool isClosed) {
    settings.roofClosed = isClosed;
    storage.saveRoofClosed(isClosed);
    syncRoofStatusToBlynk(true);
    renderSync.requestImmediateSync();
}

// Ham dieu khien dung chung cho Blynk, Web noi bo, Render va Serial
void applyManualMode(bool enable, const char* source) {
    manualBypass = enable;
    if (manualBypass) {
        greenhouse.resetAutoState();
        Serial.printf("[%s] Che do THU CONG: tat tu dong thoi tiet, mo khoa nut BOM, DEN va MAN CHAN.\n", source);
    } else {
        Serial.printf("[%s] Che do TU DONG: chay tu dong theo thoi tiet, khoa nut thu cong.\n", source);
    }
    syncBypassToBlynk(true);
    renderSync.requestImmediateSync();
}

bool applyManualPump(bool on, const char* source, String& err) {
    if (!manualBypass) {
        err = "Hay chuyen sang che do THU CONG de dieu khien may bom!";
        Serial.printf("[%s] Bi khoa: hay chuyen sang che do THU CONG (V10) de %s may bom!\n",
                      source, on ? "bat" : "tat");
        return false;
    }
    Serial.printf("[%s] Lenh %s may bom thu cong\n", source, on ? "BAT" : "TAT");
    greenhouse.setPump(on);
    syncPumpToBlynk(on, true);
    renderSync.requestImmediateSync();
    return true;
}

bool applyManualLight(bool on, const char* source, String& err) {
    if (!manualBypass) {
        err = "Hay chuyen sang che do THU CONG de dieu khien den!";
        Serial.printf("[%s] Bi khoa: hay chuyen sang che do THU CONG (V10) de %s den!\n",
                      source, on ? "bat" : "tat");
        return false;
    }
    Serial.printf("[%s] Lenh %s den thu cong\n", source, on ? "BAT" : "TAT");
    greenhouse.setLight(on);
    syncLightRelayToBlynk(on, true);
    syncLightStatusToBlynk(lastLightPercent, on, settings.lightOnThreshold, true);
    renderSync.requestImmediateSync();
    return true;
}

bool applyManualRoof(const String& action, const char* source, String& err) {
    if (!manualBypass) {
        err = "Hay chuyen sang che do THU CONG de dieu khien man chan!";
        Serial.printf("[%s] Bi khoa: hay bat nut BYPASS (V10) de dieu khien man chan!\n", source);
        return false;
    }
    if (action == "close") {
        Serial.printf("[%s] Lenh DONG man chan\n", source);
        roof.close();
    } else if (action == "open") {
        Serial.printf("[%s] Lenh MO man chan\n", source);
        roof.open();
    } else if (action == "stop") {
        Serial.printf("[%s] Lenh DUNG man chan\n", source);
        roof.stop();
    } else {
        err = "Lenh man chan khong hop le";
        return false;
    }
    syncRoofStatusToBlynk(true);
    renderSync.requestImmediateSync();
    return true;
}

void applySettingsFromWeb(const SystemSettings& next, const char* source = "WEB") {
    settings.soilOnThreshold  = constrain(next.soilOnThreshold, 0.0f, 100.0f);
    settings.soilOffThreshold = constrain(next.soilOffThreshold, 0.0f, 100.0f);
    settings.rainThreshold    = constrain(next.rainThreshold, 0, 4095);
    settings.servoSpeed       = constrain(next.servoSpeed, ServoCfg::MIN_SPEED_PCT, ServoCfg::MAX_SPEED_PCT);
    settings.lightOnThreshold = constrain(next.lightOnThreshold,
                                          SensorCfg::MIN_LIGHT_ON_PCT,
                                          SensorCfg::MAX_LIGHT_ON_PCT);
    storage.saveThresholds(settings);
    roof.setSpeed(settings.servoSpeed);
    forceRainSync = true;
    forceLightSync = true;

    if (blynkEnabled && Blynk.connected()) {
        Blynk.virtualWrite(V4, settings.soilOnThreshold);
        Blynk.virtualWrite(V5, settings.soilOffThreshold);
        Blynk.virtualWrite(V6, settings.rainThreshold);
        Blynk.virtualWrite(V7, settings.servoSpeed);
        Blynk.virtualWrite(V21, settings.lightOnThreshold);
    }
    syncLightStatusToBlynk(lastLightPercent, greenhouse.isLightOn(), settings.lightOnThreshold, true);
    renderSync.requestImmediateSync();
    Serial.printf("[%s] Cap nhat nguong: Soil=%.0f-%.0f%% | Rain=%d | Speed=%d%% | LightOn=%.0f%%\n",
                  source,
                  settings.soilOnThreshold, settings.soilOffThreshold,
                  settings.rainThreshold, settings.servoSpeed, settings.lightOnThreshold);
}

void requestWifiReset(const char* source) {
    if (pendingWifiReset) {
        return;
    }
    Serial.printf("[%s] Nhan lenh reset WiFi, dang chuyen sang che do AP...\n", source);
    if (blynkEnabled && Blynk.connected()) {
        Blynk.setProperty(V16, "color", "#F59E0B");
        Blynk.virtualWrite(V16, "DANG MO AP CAU HINH");
    }
    pendingWifiReset = true;
    wifiResetAtMs = millis() + 500;
}

// Xu ly su kien tu Blynk IoT (V0 den V23)
BLYNK_CONNECTED() {
    Serial.println("Da ket noi Blynk Cloud!");

    Blynk.virtualWrite(V4, settings.soilOnThreshold);
    Blynk.virtualWrite(V5, settings.soilOffThreshold);
    Blynk.virtualWrite(V6, settings.rainThreshold);
    Blynk.virtualWrite(V7, settings.servoSpeed);
    Blynk.virtualWrite(V21, settings.lightOnThreshold);
    Blynk.virtualWrite(V3, 0);
    Blynk.virtualWrite(V22, 0);
    Blynk.virtualWrite(V8, 0);
    Blynk.virtualWrite(V9, 0);
    Blynk.virtualWrite(V17, 0);
    Blynk.virtualWrite(V19, 0);
    Blynk.virtualWrite(V20, 0);

    forceRainSync = true;
    forceLightSync = true;
    forceLightRelaySync = true;
    forcePumpSync = true;
    syncBypassToBlynk(true);
    syncRoofStatusToBlynk(true);
    syncWifiIpToBlynk(true);
}

// V10 chuyen che do tu dong (0) hoac thu cong (1)
BLYNK_WRITE(V10) {
    applyManualMode(param.asInt() != 0, "BLYNK V10");
}

// V3 nut BAT MAY BOM thu cong (chi dung duoc o che do thu cong)
BLYNK_WRITE(V3) {
    if (param.asInt() == 1) {
        String err;
        applyManualPump(true, "BLYNK V3", err);
        Blynk.virtualWrite(V3, 0);
    }
}

// V22 nut TAT MAY BOM thu cong (chi dung duoc o che do thu cong)
BLYNK_WRITE(V22) {
    if (param.asInt() == 1) {
        String err;
        applyManualPump(false, "BLYNK V22", err);
        Blynk.virtualWrite(V22, 0);
    }
}

// V4 nguong dat kho bat bom
BLYNK_WRITE(V4) {
    settings.soilOnThreshold = constrain(param.asFloat(), 0.0f, 100.0f);
    storage.saveThresholds(settings);
    Serial.printf("Cap nhat nguong bat bom: %.1f %%\n", settings.soilOnThreshold);
}

// V5 nguong dat am tat bom
BLYNK_WRITE(V5) {
    settings.soilOffThreshold = constrain(param.asFloat(), 0.0f, 100.0f);
    storage.saveThresholds(settings);
    Serial.printf("Cap nhat nguong tat bom: %.1f %%\n", settings.soilOffThreshold);
}

// V6 nguong cam bien mua (tu 0 den 4095)
BLYNK_WRITE(V6) {
    settings.rainThreshold = constrain(param.asInt(), 0, 4095);
    storage.saveThresholds(settings);
    Serial.printf("Cap nhat nguong mua: %d\n", settings.rainThreshold);
}

// V7 toc do dong mo man chan (tu 10 den 100 phan tram)
BLYNK_WRITE(V7) {
    settings.servoSpeed = constrain(param.asInt(), ServoCfg::MIN_SPEED_PCT, ServoCfg::MAX_SPEED_PCT);
    storage.saveThresholds(settings);
    roof.setSpeed(settings.servoSpeed);
    Serial.printf("Cap nhat toc do man chan: %d %%\n", settings.servoSpeed);
}

// V8 nut dong man chan (chi dung duoc khi bat che do thu cong)
BLYNK_WRITE(V8) {
    if (param.asInt() == 1) {
        String err;
        applyManualRoof("close", "BLYNK V8", err);
        Blynk.virtualWrite(V8, 0);
    }
}

// V9 nut mo man chan (chi dung duoc khi bat che do thu cong)
BLYNK_WRITE(V9) {
    if (param.asInt() == 1) {
        String err;
        applyManualRoof("open", "BLYNK V9", err);
        Blynk.virtualWrite(V9, 0);
    }
}

// V17 nut reset WiFi tu xa tren Blynk (bam 1 se xoa WiFi va phat lai AP cau hinh)
BLYNK_WRITE(V17) {
    if (param.asInt() == 1) {
        Blynk.virtualWrite(V17, 0);
        requestWifiReset("BLYNK V17");
    }
}

// V19 nut BAT DEN thu cong (chi dung duoc khi bat che do thu cong)
BLYNK_WRITE(V19) {
    if (param.asInt() == 1) {
        String err;
        applyManualLight(true, "BLYNK V19", err);
        Blynk.virtualWrite(V19, 0);
    }
}

// V20 nut TAT DEN thu cong (chi dung duoc khi bat che do thu cong)
BLYNK_WRITE(V20) {
    if (param.asInt() == 1) {
        String err;
        applyManualLight(false, "BLYNK V20", err);
        Blynk.virtualWrite(V20, 0);
    }
}

// V21 nguong cuong do anh sang bat den (tu 0 den 100 phan tram)
BLYNK_WRITE(V21) {
    float raw = param.asFloat();
    settings.lightOnThreshold = isnan(raw)
        ? SensorCfg::DEFAULT_LIGHT_ON_PCT
        : constrain(raw, SensorCfg::MIN_LIGHT_ON_PCT, SensorCfg::MAX_LIGHT_ON_PCT);
    storage.saveThresholds(settings);
    syncLightStatusToBlynk(lastLightPercent, greenhouse.isLightOn(), settings.lightOnThreshold, true);
    Serial.printf("[BLYNK V21] Cap nhat nguong bat den: %.1f %%\n", settings.lightOnThreshold);
}

// Doc cam bien, xu ly tu dong, cap nhat LCD va gui Blynk dinh ky
void sendTelemetryToBlynk(const SensorData& data, bool pumpOn, bool lightOn) {
    static unsigned long lastSendMs = 0;
    if (!blynkEnabled || !Blynk.connected()) {
        return;
    }

    unsigned long now = millis();
    if (now - lastSendMs < SensorCfg::BLYNK_SEND_MS) {
        return;
    }
    lastSendMs = now;

    Blynk.virtualWrite(V0, data.soilPercent);
    if (data.dhtValid) {
        Blynk.virtualWrite(V1, data.tempC);
        Blynk.virtualWrite(V2, data.airHumi);
    }
    Blynk.virtualWrite(V15, data.lightRaw);
    bool isRaining = (data.rainRaw < settings.rainThreshold);
    syncRainToBlynk(isRaining, forceRainSync);
    forceRainSync = false;
    syncPumpToBlynk(pumpOn, forcePumpSync, true);
    forcePumpSync = false;
    syncLightRelayToBlynk(lightOn, forceLightRelaySync, true);
    forceLightRelaySync = false;
    syncLightStatusToBlynk(data.lightPercent, lightOn, settings.lightOnThreshold, forceLightSync);
    forceLightSync = false;
    syncRoofStatusToBlynk();
    syncWifiIpToBlynk();
}

DisplayInfo buildDisplayInfo(const SensorData& data, bool pumpOn, bool lightOn, unsigned long now) {
    DisplayInfo info{};
    info.data             = data;
    info.settings         = settings;
    info.pumpOn           = pumpOn;
    info.lightOn          = lightOn;
    info.roofState        = roof.getState();
    info.manualBypass     = manualBypass;
    info.wifiPortalActive     = wifiConfig.isPortalActive();
    info.wifiConnecting       = wifiConfig.isConnecting();
    info.wifiConnected        = wifiConfig.isConnected();
    info.blynkConnected       = (blynkEnabled && Blynk.connected());
    info.wifiConnectRemainSec = wifiConfig.getConnectRemainingSec();
    info.wifiRssi             = info.wifiConnected ? WiFi.RSSI() : 0;
    info.wifiIp               = wifiConfig.getIP();
    info.wifiApName           = wifiConfig.getAPName();

    if (manualBypass) {
        info.autoTitle  = "CHE DO THU CONG";
        info.autoDetail = "Tat dieu khien tu dong";
        info.autoColor  = ST77XX_ORANGE;
    } else if (!data.dhtValid) {
        info.autoTitle  = "LOI CAM BIEN DHT22";
        info.autoDetail = "Kiem tra day/nguon!";
        info.autoColor  = ST77XX_RED;
    } else if (greenhouse.isHeatProtectionActive()) {
        info.autoTitle  = "CHONG NANG (>38C)";
        info.autoDetail = "Dong mai & lam mat";
        info.autoColor  = ST77XX_RED;
    } else if (greenhouse.isHotTracking()) {
        char buf[24];
        snprintf(buf, sizeof(buf), "Dem nong: %lu/%lus",
                 greenhouse.getHotElapsedSec(now),
                 SensorCfg::HOT_DURATION_MS / 1000UL);
        info.autoTitle  = "CANH BAO NANG NONG";
        info.autoDetail = buf;
        info.autoColor  = ST77XX_YELLOW;
    } else if (greenhouse.isRainCloseActive()) {
        info.autoTitle  = "MUA + DAT AM CAO";
        info.autoDetail = "Dong mai chong ung";
        info.autoColor  = ST77XX_CYAN;
    } else if (greenhouse.isRainActive()) {
        info.autoTitle  = "MUA - HUNG NUOC";
        info.autoDetail = "Tat bom, giu mo mai";
        info.autoColor  = ST77XX_CYAN;
    } else if (greenhouse.isSafeTracking()) {
        char buf[24];
        snprintf(buf, sizeof(buf), "Mo mai sau %lu giay", greenhouse.getSafeRemainSec(now));
        info.autoTitle  = "THOI TIET ON DINH";
        info.autoDetail = buf;
        info.autoColor  = ST77XX_GREEN;
    } else if (pumpOn) {
        info.autoTitle  = "DANG TUOI TU DONG";
        info.autoDetail = "Do am dat thap";
        info.autoColor  = ST77XX_CYAN;
    } else if (lightOn) {
        info.autoTitle  = "DANG CHIEU SANG";
        info.autoDetail = "Anh sang thap";
        info.autoColor  = ST77XX_YELLOW;
    } else {
        info.autoTitle  = "HE THONG ON DINH";
        info.autoDetail = "Moi truong dat chuan";
        info.autoColor  = ST77XX_GREEN;
    }

    return info;
}

WebSnapshot buildWebSnapshot() {
    unsigned long now = millis();
    bool pumpOn = greenhouse.isPumpOn();
    bool lightOn = greenhouse.isLightOn();

    WebSnapshot snap{};
    snap.data               = lastSensorData;
    snap.hasSensorData      = hasSensorReading;
    snap.settings           = settings;
    snap.pumpOn             = pumpOn;
    snap.lightOn            = lightOn;
    snap.roofState          = roof.getState();
    snap.roofStateText      = roof.getStateText();
    snap.limitClosePressed  = roof.isLimitClosePressed();
    snap.limitOpenPressed   = roof.isLimitOpenPressed();
    snap.manualBypass       = manualBypass;
    snap.wifiConnected      = wifiConfig.isConnected();
    snap.wifiPortalActive   = wifiConfig.isPortalActive();
    snap.wifiRssi           = snap.wifiConnected ? WiFi.RSSI() : 0;
    snap.wifiSsid           = wifiConfig.getSSID();
    snap.wifiIp             = wifiConfig.getIP();
    snap.blynkEnabled       = blynkEnabled;
    snap.blynkConnected     = (blynkEnabled && Blynk.connected());
    snap.uptimeSec          = now / 1000UL;
    snap.freeHeap           = ESP.getFreeHeap();
    snap.tempHotThresholdC  = SensorCfg::TEMP_HOT_THRESHOLD_C;
    snap.tempCoolThresholdC = SensorCfg::TEMP_COOL_THRESHOLD_C;

    if (manualBypass) {
        snap.autoTitle  = "CHẾ ĐỘ THỦ CÔNG";
        snap.autoDetail = "Đã tắt tự động thời tiết — có thể điều khiển tay bơm, đèn và màn chắn";
        snap.autoLevel  = "manual";
    } else if (!hasSensorReading) {
        snap.autoTitle  = "ĐANG KHỞI ĐỘNG...";
        snap.autoDetail = "Chờ lần đọc cảm biến đầu tiên";
        snap.autoLevel  = "info";
    } else if (!lastSensorData.dhtValid) {
        snap.autoTitle  = "LỖI CẢM BIẾN DHT22";
        snap.autoDetail = "Kiểm tra dây tín hiệu hoặc nguồn cảm biến nhiệt - ẩm!";
        snap.autoLevel  = "danger";
    } else if (greenhouse.isHeatProtectionActive()) {
        char buf[48];
        snprintf(buf, sizeof(buf), "CHỐNG NẮNG (>%.0f°C)", SensorCfg::TEMP_HOT_THRESHOLD_C);
        snap.autoTitle  = buf;
        snap.autoDetail = "Đang đóng mái và bật bơm làm mát";
        snap.autoLevel  = "danger";
    } else if (greenhouse.isHotTracking()) {
        char buf[48];
        snprintf(buf, sizeof(buf), "Đếm nóng: %lu/%lus",
                 greenhouse.getHotElapsedSec(now),
                 SensorCfg::HOT_DURATION_MS / 1000UL);
        snap.autoTitle  = "CẢNH BÁO NẮNG NÓNG";
        snap.autoDetail = buf;
        snap.autoLevel  = "warn";
    } else if (greenhouse.isRainCloseActive()) {
        snap.autoTitle  = "MƯA + ĐẤT ẨM CAO";
        snap.autoDetail = "Đóng màn chắn để chống ngập úng";
        snap.autoLevel  = "info";
    } else if (greenhouse.isRainActive()) {
        snap.autoTitle  = "MƯA - HỨNG NƯỚC";
        snap.autoDetail = "Đã tắt bơm, giữ mở màn chắn";
        snap.autoLevel  = "info";
    } else if (greenhouse.isSafeTracking()) {
        char buf[48];
        snprintf(buf, sizeof(buf), "Mở lại màn chắn sau %lu giây", greenhouse.getSafeRemainSec(now));
        snap.autoTitle  = "THỜI TIẾT ỔN ĐỊNH";
        snap.autoDetail = buf;
        snap.autoLevel  = "ok";
    } else if (pumpOn) {
        snap.autoTitle  = "ĐANG TƯỚI TỰ ĐỘNG";
        snap.autoDetail = "Độ ẩm đất dưới ngưỡng bật bơm";
        snap.autoLevel  = "info";
    } else if (lightOn) {
        snap.autoTitle  = "ĐANG CHIẾU SÁNG";
        snap.autoDetail = "Cường độ ánh sáng dưới ngưỡng bật đèn";
        snap.autoLevel  = "warn";
    } else {
        snap.autoTitle  = "HỆ THỐNG ỔN ĐỊNH";
        snap.autoDetail = "Các thông số môi trường đạt chuẩn";
        snap.autoLevel  = "ok";
    }
    return snap;
}

void handleLcdRecovery() {
    const bool pumpOn = greenhouse.isPumpOn();
    if (pumpOn != lastObservedPumpOn) {
        lastObservedPumpOn = pumpOn;
        display.scheduleReinit(DisplayCfg::REINIT_PUMP_MS,
                               pumpOn ? "sau khi bat bom" : "sau khi tat bom");
    }

    // Khong reset LCD khi servo mai che dang quay de tranh tre cong tac hanh trinh
    const bool allowRecovery = !roof.isMoving();
    if (display.handleRecovery(allowRecovery) && hasSensorReading) {
        display.render(buildDisplayInfo(lastSensorData, pumpOn, greenhouse.isLightOn(), millis()));
    }
}

void handlePeriodicTasks() {
    static unsigned long lastReadMs = 0;
    unsigned long now = millis();
    if (now - lastReadMs < SensorCfg::READ_INTERVAL_MS) {
        return;
    }
    lastReadMs = now;

    SensorData data = sensors.readAll();
    lastSensorData = data;
    hasSensorReading = true;
    lastLightPercent = data.lightPercent;
    localWeb.recordHistory(data);
    if (data.dhtValid) {
        Serial.printf("DHT22: %.1f C | %.1f %% | Dat: %.1f %% (ADC %d) | Mua: %d | Anh sang: %.1f %% (ADC %d)\n",
                      data.tempC, data.airHumi, data.soilPercent, data.soilRaw, data.rainRaw,
                      data.lightPercent, data.lightRaw);
    } else {
        Serial.printf("Loi DHT22 | Dat: %.1f %% (ADC %d) | Mua: %d | Anh sang: %.1f %% (ADC %d)\n",
                      data.soilPercent, data.soilRaw, data.rainRaw,
                      data.lightPercent, data.lightRaw);
    }

    if (!manualBypass) {
        greenhouse.update(data, settings);
    }

    bool pumpOn  = greenhouse.isPumpOn();
    bool lightOn = greenhouse.isLightOn();
    Serial.printf("Che do: %s | Bom: %s | Den: %s (nguong %.0f%%) | Mai che: %s | CT Dong: %d | CT Mo: %d\n",
                  manualBypass ? "THU CONG" : "TU DONG",
                  pumpOn ? "BAT" : "TAT",
                  lightOn ? "BAT" : "TAT",
                  settings.lightOnThreshold,
                  roof.getStateText(),
                  roof.isLimitClosePressed() ? 0 : 1,
                  roof.isLimitOpenPressed() ? 0 : 1);

    display.render(buildDisplayInfo(data, pumpOn, lightOn, now));

    sendTelemetryToBlynk(data, pumpOn, lightOn);
}

// Lenh dieu khien va kiem tra qua Serial Monitor
void handleSerialCommands() {
    if (Serial.available() <= 0) {
        return;
    }

    String cmd = Serial.readStringUntil('\n');
    cmd.trim();
    if (cmd.isEmpty()) {
        return;
    }

    if (cmd.equalsIgnoreCase("wifi")) {
        wifiConfig.startConfigPortal();
    } else if (cmd.equalsIgnoreCase("resetwifi")) {
        wifiConfig.resetConfig();
        wifiConfig.startConfigPortal();
    } else if (cmd == "1") {
        roof.close();
    } else if (cmd == "2") {
        roof.open();
    } else if (cmd == "3") {
        roof.toggle();
    } else if (cmd == "0") {
        roof.stop();
    } else if (cmd.equalsIgnoreCase("bypass")) {
        manualBypass = !manualBypass;
        if (manualBypass) {
            greenhouse.resetAutoState();
        }
        syncBypassToBlynk(true);
        Serial.printf("Da chuyen che do: %s\n", manualBypass ? "BYPASS (THU CONG)" : "AUTO (TU DONG)");
    } else if (cmd.equalsIgnoreCase("light")) {
        bool nextOn = !greenhouse.isLightOn();
        greenhouse.setLight(nextOn);
        syncLightRelayToBlynk(nextOn, true);
        syncLightStatusToBlynk(lastLightPercent, nextOn, settings.lightOnThreshold, true);
        Serial.printf("Den chieu cay: %s\n", nextOn ? "BAT" : "TAT");
    } else if (cmd.equalsIgnoreCase("status")) {
        Serial.printf("Trang thai: Mode=%s | Mai che=%s | Toc do=%d%% | Bom=%s | Den=%s (nguong=%.0f%%) | CT_Dong=%d | CT_Mo=%d | WiFi=%s | Render=%s (HTTP %d)\n",
                      manualBypass ? "BYPASS" : "AUTO",
                      roof.getStateText(),
                      roof.getSpeed(),
                      greenhouse.isPumpOn() ? "BAT" : "TAT",
                      greenhouse.isLightOn() ? "BAT" : "TAT",
                      settings.lightOnThreshold,
                      roof.isLimitClosePressed() ? 0 : 1,
                      roof.isLimitOpenPressed() ? 0 : 1,
                      wifiConfig.getIP().c_str(),
                      renderSync.isEnabled() ? (renderSync.isConnected() ? "ON" : "RETRY") : "OFF",
                      renderSync.getLastHttpCode());
    } else {
        Serial.println("Lenh hop le: 1 (dong), 2 (mo), 3 (dao chieu), 0 (dung), light, bypass, status, wifi, resetwifi");
    }
}

// Xu ly lenh reset WiFi tu xa (qua Blynk V17 hoac Web noi bo)
void handlePendingWifiReset() {
    if (pendingWifiReset && millis() >= wifiResetAtMs) {
        pendingWifiReset = false;
        localWeb.stop();
        wifiConfig.resetConfig();
        wifiConfig.startConfigPortal();
    }
}

void setupLocalWeb() {
    WebCallbacks cb{};
    cb.getSnapshot = buildWebSnapshot;
    cb.setMode = [](bool manual) {
        applyManualMode(manual, "WEB");
        return true;
    };
    cb.setPump = [](bool on, String& err) {
        return applyManualPump(on, "WEB", err);
    };
    cb.setLight = [](bool on, String& err) {
        return applyManualLight(on, "WEB", err);
    };
    cb.controlRoof = [](const String& action, String& err) {
        return applyManualRoof(action, "WEB", err);
    };
    cb.updateSettings = [](const SystemSettings& next, String& err) {
        (void)err;
        applySettingsFromWeb(next);
        return true;
    };
    cb.resetWifi = []() {
        requestWifiReset("WEB");
    };
    localWeb.configure(cb);
}

void setupRenderSync() {
    RenderCallbacks cb{};
    cb.getSnapshot = buildWebSnapshot;
    cb.setMode = [](bool manual, String& err) {
        (void)err;
        applyManualMode(manual, "RENDER");
        return true;
    };
    cb.setPump = [](bool on, String& err) {
        return applyManualPump(on, "RENDER", err);
    };
    cb.setLight = [](bool on, String& err) {
        return applyManualLight(on, "RENDER", err);
    };
    cb.controlRoof = [](const String& action, String& err) {
        return applyManualRoof(action, "RENDER", err);
    };
    cb.updateSettings = [](const SystemSettings& next, String& err) {
        (void)err;
        applySettingsFromWeb(next, "RENDER");
        return true;
    };
    cb.resetWifi = []() {
        requestWifiReset("RENDER");
    };
    renderSync.configure(cb);
}

// Khoi tao va vong lap chinh
void setup() {
    Serial.begin(115200);
    Serial.printf("\nESP32 khoi dong, ly do reset: %s\n",
                  resetReasonToString(esp_reset_reason()));

    storage.load(settings);
    Serial.printf("Cau hinh: SoilOn=%.1f%% | SoilOff=%.1f%% | Rain=%d | LightOn=%.1f%% | Speed=%d%%\n",
                  settings.soilOnThreshold,
                  settings.soilOffThreshold,
                  settings.rainThreshold,
                  settings.lightOnThreshold,
                  settings.servoSpeed);
    sensors.begin();
    greenhouse.begin();
    lastObservedPumpOn = greenhouse.isPumpOn();
    roof.begin(settings.roofClosed, settings.servoSpeed, onRoofEndStopReached);

    display.begin();
    SensorData initData{};
    DisplayInfo initInfo = buildDisplayInfo(initData, false, false, millis());
    initInfo.autoTitle  = "DANG KHOI DONG...";
    initInfo.autoDetail = "Cho doc cam bien";
    initInfo.autoColor  = ST77XX_CYAN;
    display.render(initInfo);

    wifiConfig.begin(WifiCfg::AP_NAME, WifiCfg::AP_PASSWORD, WifiCfg::CONNECT_TIMEOUT_MS);
    setupLocalWeb();
    setupRenderSync();
    renderSync.begin(RenderCfg::BASE_URL, RenderCfg::API_KEY);

    if (strcmp(BLYNK_AUTH_TOKEN, "YourAuthToken") != 0 && strlen(BLYNK_AUTH_TOKEN) > 0) {
        Blynk.config(BLYNK_AUTH_TOKEN);
        blynkEnabled = true;
    } else {
        Serial.println("Chua dien BLYNK_AUTH_TOKEN, bo qua ket noi Blynk.");
    }

    Serial.println("Lenh Serial: 1 (dong), 2 (mo), 3 (dao chieu), 0 (dung), light, bypass, status, wifi, resetwifi");
}

void loop() {
    wifiConfig.handle();
    handlePendingWifiReset();
    roof.update();

    const bool wifiOnline = wifiConfig.isConnected() && !wifiConfig.isPortalActive();
    if (wifiOnline) {
        if (!localWeb.isRunning()) {
            localWeb.start();
            if (!mdnsStarted) {
                mdnsStarted = MDNS.begin("smartiot");
                if (mdnsStarted) {
                    MDNS.addService("http", "tcp", 80);
                    Serial.println("[WEB] mDNS san sang: http://smartiot.local");
                }
            }
        }
        localWeb.handle();
        if (blynkEnabled) {
            Blynk.run();
        }
    } else if (localWeb.isRunning()) {
        localWeb.stop();
    }

    renderSync.update(wifiOnline);

    handleLcdRecovery();
    handlePeriodicTasks();
    handleSerialCommands();
    syncRoofStatusToBlynk();
    syncPumpToBlynk(greenhouse.isPumpOn());
    syncLightRelayToBlynk(greenhouse.isLightOn());
}
