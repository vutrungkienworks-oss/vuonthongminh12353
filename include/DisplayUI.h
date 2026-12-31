#ifndef DISPLAY_UI_H
#define DISPLAY_UI_H

#include <Arduino.h>
#include <SPI.h>
#include <Adafruit_GFX.h>
#include <Adafruit_ST7735.h>
#include "Sensors.h"
#include "RoofController.h"
#include "SystemStorage.h"

struct DisplayInfo {
    SensorData     data;
    SystemSettings settings;
    bool           pumpOn;
    bool           lightOn;
    RoofState      roofState;
    bool           manualBypass;
    bool           wifiPortalActive;
    bool           wifiConnecting;
    bool           wifiConnected;
    bool           blynkConnected;
    unsigned long  wifiConnectRemainSec;
    int            wifiRssi;
    String         wifiIp;
    String         wifiApName;
    String         autoTitle;
    String         autoDetail;
    uint16_t       autoColor;
};

class DisplayUI {
public:
    DisplayUI(int cs, int dc, int mosi, int sclk, int rst);

    void begin();
    void reinit(const char* reason = "thu cong");
    void scheduleReinit(unsigned long delayMs, const char* reason = "bom doi trang thai");
    bool handleRecovery(bool allowRecovery);
    void render(const DisplayInfo& info);

private:
    Adafruit_ST7735 _tft;
    int _mosi;
    int _sclk;
    int _currentSlide;
    int _lastDrawnSlide;
    bool _forceFullRedraw;
    bool _reinitPending;
    unsigned long _lastSlideChangeMs;
    unsigned long _lastInitMs;
    unsigned long _reinitAtMs;
    const char* _reinitReason;
    String _lastQrPayload;

    void initPanel();
    void drawFrame(const char* title, uint16_t headerColor);
    void drawDots();
    void drawCard(int x, int y, int w, int h);

    void drawSlideAir(const DisplayInfo& info, bool fullRedraw);
    void drawSlideSoilRain(const DisplayInfo& info, bool fullRedraw);
    void drawSlideLight(const DisplayInfo& info, bool fullRedraw);
    void drawSlideDevices(const DisplayInfo& info, bool fullRedraw);
    void drawSlideAuto(const DisplayInfo& info, bool fullRedraw);
    void drawSlideSystem(const DisplayInfo& info, bool fullRedraw);
    void drawSlideQr(const DisplayInfo& info, bool fullRedraw);
};

#endif // DISPLAY_UI_H
