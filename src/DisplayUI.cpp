#include "DisplayUI.h"
#include "AppConfig.h"
#include <qrcode.h>
#include <math.h>

namespace {
constexpr unsigned long SLIDE_INTERVAL_MS    = 5000;
constexpr unsigned long QR_SLIDE_INTERVAL_MS = 8000;
constexpr int TOTAL_SLIDES = 7;
constexpr int QR_SLIDE_INDEX = 6;

// Bang mau RGB565 cho giao dien toi hien dai
constexpr uint16_t COL_BG           = 0x0841; // Nen toi
constexpr uint16_t COL_CARD         = 0x18E3; // Nen khung the
constexpr uint16_t COL_BORDER       = 0x39E7; // Vien khung
constexpr uint16_t COL_LABEL        = 0xBDF7; // Chu nhan xam sang
constexpr uint16_t COL_DOT_OFF      = 0x4208; // Cham trang an
constexpr uint16_t COL_HEADER_AIR   = 0x0359; // Xanh duong dam
constexpr uint16_t COL_HEADER_SOIL  = 0x03A9; // Xanh la dam
constexpr uint16_t COL_HEADER_LIGHT = 0x8320; // Vang nau dam
constexpr uint16_t COL_HEADER_DEV   = 0xB260; // Cam dam
constexpr uint16_t COL_HEADER_AUTO  = 0x0410; // Xanh ngoc dam
constexpr uint16_t COL_HEADER_SYS   = 0x5194; // Tim dam
constexpr uint16_t COL_HEADER_QR    = 0x02F3; // Xanh lam ngoc dam

float calcVpdKpa(float tempC, float rhPct) {
    float es = 0.6108f * expf((17.27f * tempC) / (tempC + 237.3f));
    float vpd = es * (1.0f - constrain(rhPct, 0.0f, 100.0f) / 100.0f);
    return max(0.0f, vpd);
}
} // namespace

DisplayUI::DisplayUI(int cs, int dc, int mosi, int sclk, int rst)
    : _tft(&SPI, cs, dc, rst),
      _mosi(mosi),
      _sclk(sclk),
      _currentSlide(0),
      _lastDrawnSlide(-1),
      _forceFullRedraw(true),
      _reinitPending(false),
      _lastSlideChangeMs(0),
      _lastInitMs(0),
      _reinitAtMs(0),
      _reinitReason(nullptr) {}

void DisplayUI::initPanel() {
    SPI.begin(_sclk, -1, _mosi, -1);
    _tft.initR(INITR_BLACKTAB);
    _tft.setSPISpeed(DisplayCfg::SPI_SPEED_HZ);
    _tft.setRotation(1); // Xoay ngang man hinh 160x128
    _tft.fillScreen(COL_BG);
    _lastInitMs = millis();
}

void DisplayUI::begin() {
    initPanel();
    _currentSlide = 0;
    _lastDrawnSlide = -1;
    _forceFullRedraw = true;
    _reinitPending = false;
    _reinitReason = nullptr;
    _lastQrPayload = "";
    _lastSlideChangeMs = _lastInitMs;
}

void DisplayUI::reinit(const char* reason) {
    Serial.printf("[LCD] Tu reset va khoi tao lai ST7735 (%s)\n", reason ? reason : "auto");
    initPanel();
    _reinitPending = false;
    _reinitReason = nullptr;
    _forceFullRedraw = true;
    _lastQrPayload = "";
    _lastSlideChangeMs = _lastInitMs;
}

void DisplayUI::scheduleReinit(unsigned long delayMs, const char* reason) {
    _reinitPending = true;
    _reinitAtMs = millis() + delayMs;
    _reinitReason = reason;
}

bool DisplayUI::handleRecovery(bool allowRecovery) {
    if (!allowRecovery) {
        return false;
    }

    const unsigned long now = millis();
    if (_reinitPending && static_cast<long>(now - _reinitAtMs) >= 0) {
        reinit(_reinitReason ? _reinitReason : "bom doi trang thai");
        return true;
    }

    if (DisplayCfg::AUTO_REINIT_MS > 0 &&
        (now - _lastInitMs >= DisplayCfg::AUTO_REINIT_MS)) {
        reinit("dinh ky chong treo");
        return true;
    }

    return false;
}

void DisplayUI::drawFrame(const char* title, uint16_t headerColor) {
    // Thanh tieu de tren cung
    _tft.fillRect(0, 0, 160, 20, headerColor);
    _tft.setTextSize(1);
    _tft.setTextColor(ST77XX_WHITE, headerColor);
    _tft.setCursor(8, 6);
    _tft.print(title);

    // So thu tu slide goc phai
    _tft.setCursor(134, 6);
    _tft.printf("%d/%d", _currentSlide + 1, TOTAL_SLIDES);

    // Xoa vung noi dung giua
    _tft.fillRect(0, 20, 160, 96, COL_BG);

    drawDots();
}

void DisplayUI::drawDots() {
    _tft.fillRect(32, 116, 96, 11, COL_BG);
    const int gap = 11;
    const int startX = 80 - ((TOTAL_SLIDES - 1) * gap) / 2;
    const int y = 121;
    for (int i = 0; i < TOTAL_SLIDES; i++) {
        int cx = startX + i * gap;
        if (i == _currentSlide) {
            _tft.fillCircle(cx, y, 3, ST77XX_CYAN);
        } else {
            _tft.fillCircle(cx, y, 2, COL_DOT_OFF);
        }
    }
}

void DisplayUI::drawCard(int x, int y, int w, int h) {
    _tft.fillRoundRect(x, y, w, h, 5, COL_CARD);
    _tft.drawRoundRect(x, y, w, h, 5, COL_BORDER);
}

void DisplayUI::drawSlideAir(const DisplayInfo& info, bool fullRedraw) {
    const SensorData& data = info.data;
    if (fullRedraw) {
        drawFrame("KHONG KHI", COL_HEADER_AIR);
        drawCard(6, 24, 148, 42);
        drawCard(6, 70, 148, 42);

        _tft.setTextSize(1);
        _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
        _tft.setCursor(12, 28);
        _tft.print("NHIET DO");

        _tft.setTextColor(ST77XX_CYAN, COL_CARD);
        _tft.setCursor(12, 74);
        _tft.print("DO AM KK");
    }

    if (!data.dhtValid) {
        _tft.setTextSize(1);
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.setCursor(92, 28);
        _tft.print("LOI DHT! ");
        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.setCursor(86, 74);
        _tft.print("VPD: --   ");

        _tft.setTextSize(3);
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.setCursor(16, 39);
        _tft.print(" --.-C");
        _tft.setCursor(16, 85);
        _tft.print(" --.-%");
        return;
    }

    // Nhan trang thai nhiet do goc phai
    uint16_t tempCol = ST77XX_WHITE;
    const char* tempTag = "ON DINH  ";
    if (data.tempC >= SensorCfg::TEMP_HOT_THRESHOLD_C) {
        tempCol = ST77XX_RED;
        tempTag = "NANG NONG";
    } else if (data.tempC >= 32.0f) {
        tempCol = ST77XX_YELLOW;
        tempTag = "HOI NONG ";
    }
    _tft.setTextSize(1);
    _tft.setTextColor(tempCol, COL_CARD);
    _tft.setCursor(92, 28);
    _tft.print(tempTag);

    // Gia tri VPD (kPa) tinh tu nhiet do & do am khong khi
    float vpd = calcVpdKpa(data.tempC, data.airHumi);
    uint16_t vpdCol = (vpd >= 0.4f && vpd <= 1.6f) ? ST77XX_GREEN : ST77XX_YELLOW;
    _tft.setTextColor(vpdCol, COL_CARD);
    _tft.setCursor(86, 74);
    _tft.printf("VPD:%3.1fkPa", vpd);

    // Gia tri nhiet do co chu lon (size 3)
    _tft.setTextSize(3);
    _tft.setTextColor(tempCol, COL_CARD);
    _tft.setCursor(16, 39);
    _tft.printf("%5.1fC", data.tempC);

    // Gia tri do am khong khi co chu lon (size 3)
    _tft.setTextColor(ST77XX_CYAN, COL_CARD);
    _tft.setCursor(16, 85);
    _tft.printf("%5.1f%%", data.airHumi);
}

void DisplayUI::drawSlideSoilRain(const DisplayInfo& info, bool fullRedraw) {
    const SensorData& data = info.data;
    const SystemSettings& s = info.settings;

    if (fullRedraw) {
        drawFrame("DAT & MUA", COL_HEADER_SOIL);
        drawCard(6, 24, 148, 50);
        drawCard(6, 78, 148, 34);

        _tft.setTextSize(1);
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.setCursor(12, 28);
        _tft.print("DO AM DAT");

        _tft.setTextColor(ST77XX_CYAN, COL_CARD);
        _tft.setCursor(12, 82);
        _tft.print("MUA");
    }

    // Hien thi nguong bat-tat bom thuc te goc phai
    _tft.setTextSize(1);
    _tft.setTextColor(COL_LABEL, COL_CARD);
    _tft.setCursor(94, 28);
    _tft.printf("%3.0f-%3.0f%%", s.soilOnThreshold, s.soilOffThreshold);

    // So lon do am dat theo nguong dang cai dat
    uint16_t soilCol = ST77XX_GREEN;
    if (data.soilPercent < s.soilOnThreshold) {
        soilCol = ST77XX_RED;
    } else if (data.soilPercent >= s.soilOffThreshold) {
        soilCol = ST77XX_CYAN;
    }

    _tft.setTextSize(3);
    _tft.setTextColor(soilCol, COL_CARD);
    _tft.setCursor(16, 38);
    _tft.printf("%5.1f%%", data.soilPercent);

    // Thanh tien trinh do am dat
    const int barX = 14;
    const int barY = 65;
    const int barW = 132;
    const int barH = 5;
    int fillW = static_cast<int>((constrain(data.soilPercent, 0.0f, 100.0f) / 100.0f) * barW);
    _tft.fillRect(barX, barY, barW, barH, COL_BG);
    if (fillW > 0) {
        _tft.fillRect(barX, barY, fillW, barH, soilCol);
    }

    // Gia tri ADC mua / nguong mua
    _tft.setTextSize(1);
    _tft.setTextColor(COL_LABEL, COL_CARD);
    _tft.setCursor(62, 82);
    _tft.printf("ADC:%4d/%4d", data.rainRaw, s.rainThreshold);

    // Trang thai mua
    bool isRaining = (data.rainRaw < s.rainThreshold);
    _tft.setTextSize(2);
    _tft.setCursor(14, 93);
    if (isRaining) {
        _tft.setTextColor(ST77XX_CYAN, COL_CARD);
        _tft.print("DANG MUA! ");
    } else {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.print("KHONG MUA ");
    }
}

void DisplayUI::drawSlideLight(const DisplayInfo& info, bool fullRedraw) {
    const SensorData& data = info.data;
    const float lightThreshold = info.settings.lightOnThreshold;

    if (fullRedraw) {
        drawFrame("ANH SANG & DEN", COL_HEADER_LIGHT);
        drawCard(6, 24, 148, 50);
        drawCard(6, 78, 148, 34);

        _tft.setTextSize(1);
        _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
        _tft.setCursor(12, 28);
        _tft.print("ANH SANG");

        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.setCursor(12, 82);
        _tft.print("DEN CHIEU CAY");
    }

    // Hien thi nguong bat den hien tai goc phai
    _tft.setTextSize(1);
    _tft.setTextColor(COL_LABEL, COL_CARD);
    _tft.setCursor(86, 28);
    if (lightThreshold <= 0.0f) {
        _tft.print("TAT AUTO  ");
    } else if (lightThreshold >= 100.0f) {
        _tft.print("LUON BAT  ");
    } else {
        _tft.printf("BAT<=%3.0f%% ", lightThreshold);
    }

    const bool isLowLight = (lightThreshold > 0.0f && data.lightPercent <= lightThreshold);
    uint16_t lightCol = isLowLight ? ST77XX_RED : ST77XX_YELLOW;

    _tft.setTextSize(3);
    _tft.setTextColor(lightCol, COL_CARD);
    _tft.setCursor(16, 38);
    _tft.printf("%5.1f%%", data.lightPercent);

    // Thanh muc anh sang
    const int barX = 14;
    const int barY = 65;
    const int barW = 132;
    const int barH = 5;
    int fillW = static_cast<int>((constrain(data.lightPercent, 0.0f, 100.0f) / 100.0f) * barW);
    _tft.fillRect(barX, barY, barW, barH, COL_BG);
    if (fillW > 0) {
        _tft.fillRect(barX, barY, fillW, barH, lightCol);
    }

    // Trang thai den chieu cay + goi y thieu/du sang
    _tft.setTextSize(2);
    _tft.setCursor(14, 93);
    if (info.lightOn) {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.print("BAT ");
        _tft.fillCircle(134, 96, 7, ST77XX_GREEN);
    } else {
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.print("TAT ");
        _tft.fillCircle(134, 96, 7, ST77XX_RED);
    }

    _tft.setTextSize(1);
    _tft.setCursor(66, 97);
    if (isLowLight) {
        _tft.setTextColor(ST77XX_ORANGE, COL_CARD);
        _tft.print(info.lightOn ? "THIEU SG" : "CAN DEN ");
    } else {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.print("DU SANG ");
    }
}

void DisplayUI::drawSlideDevices(const DisplayInfo& info, bool fullRedraw) {
    if (fullRedraw) {
        drawFrame("THIET BI", COL_HEADER_DEV);
        drawCard(6, 24, 148, 42);
        drawCard(6, 70, 148, 42);

        _tft.setTextSize(1);
        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.setCursor(12, 28);
        _tft.print("MAY BOM NUOC");

        _tft.setCursor(12, 74);
        _tft.print("MAN CHAN");
    }

    // Trang thai may bom co chu lon + den bao
    _tft.setTextSize(3);
    _tft.setCursor(16, 39);
    if (info.pumpOn) {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.print("BAT");
        _tft.fillCircle(134, 48, 9, ST77XX_GREEN);
    } else {
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.print("TAT");
        _tft.fillCircle(134, 48, 9, ST77XX_RED);
    }

    // Toc do dong mo man chan goc phai
    _tft.setTextSize(1);
    _tft.setTextColor(COL_LABEL, COL_CARD);
    _tft.setCursor(88, 74);
    _tft.printf("TOC:%3d%%", info.settings.servoSpeed);

    // Trang thai man chan co chu lon
    _tft.setTextSize(2);
    _tft.setCursor(14, 88);
    switch (info.roofState) {
        case RoofState::CLOSED:
            _tft.setTextColor(ST77XX_ORANGE, COL_CARD);
            _tft.print("DA DONG   ");
            break;
        case RoofState::CLOSING:
            _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
            _tft.print("DANG DONG.");
            break;
        case RoofState::OPENING:
            _tft.setTextColor(ST77XX_CYAN, COL_CARD);
            _tft.print("DANG MO...");
            break;
        case RoofState::STOPPED_MID:
            _tft.setTextColor(ST77XX_WHITE, COL_CARD);
            _tft.print("TAM DUNG  ");
            break;
        case RoofState::OPEN:
        default:
            _tft.setTextColor(ST77XX_GREEN, COL_CARD);
            _tft.print("DA MO     ");
            break;
    }
}

void DisplayUI::drawSlideAuto(const DisplayInfo& info, bool fullRedraw) {
    const SystemSettings& s = info.settings;

    if (fullRedraw) {
        drawFrame("TU DONG & NGUONG", COL_HEADER_AUTO);
        drawCard(6, 24, 148, 42);
        drawCard(6, 70, 148, 42);

        _tft.setTextSize(1);
        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.setCursor(12, 28);
        _tft.print("TRANG THAI BAO VE");

        _tft.setCursor(12, 74);
        _tft.print("NGUONG CAI DAT");
    }

    // Trang thai tu dong / canh bao hien tai
    _tft.setTextSize(1);
    _tft.setTextColor(info.autoColor, COL_CARD);
    _tft.setCursor(12, 41);
    _tft.printf("%-21.21s", info.autoTitle.c_str());

    _tft.setTextColor(ST77XX_WHITE, COL_CARD);
    _tft.setCursor(12, 53);
    _tft.printf("%-21.21s", info.autoDetail.c_str());

    // Tom tat tat ca nguong cai dat dang hoat dong
    char line1[24];
    char line2[24];
    snprintf(line1, sizeof(line1), "Bom:%2.0f-%2.0f%% Den:<=%2.0f%%",
             s.soilOnThreshold, s.soilOffThreshold, s.lightOnThreshold);
    snprintf(line2, sizeof(line2), "Mua:<%-4d  Nong:>%.0fC",
             s.rainThreshold, SensorCfg::TEMP_HOT_THRESHOLD_C);

    _tft.setTextColor(ST77XX_CYAN, COL_CARD);
    _tft.setCursor(12, 87);
    _tft.printf("%-21.21s", line1);

    _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
    _tft.setCursor(12, 99);
    _tft.printf("%-21.21s", line2);
}

void DisplayUI::drawSlideSystem(const DisplayInfo& info, bool fullRedraw) {
    if (fullRedraw) {
        drawFrame("HE THONG", COL_HEADER_SYS);
        drawCard(6, 24, 148, 42);
        drawCard(6, 70, 148, 42);

        _tft.setTextSize(1);
        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.setCursor(12, 28);
        _tft.print("CHE DO");

        _tft.setCursor(12, 74);
        _tft.print("WIFI");
    }

    // Trang thai Blynk Cloud goc phai
    _tft.setTextSize(1);
    _tft.setCursor(86, 28);
    if (info.blynkConnected) {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.print("BLYNK:ON ");
    } else {
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.print("BLYNK:OFF");
    }

    // Che do Tu dong / Thu cong
    _tft.setTextSize(2);
    _tft.setCursor(14, 42);
    if (info.manualBypass) {
        _tft.setTextColor(ST77XX_ORANGE, COL_CARD);
        _tft.print("THU CONG  ");
    } else {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.print("TU DONG   ");
    }

    // Cuong do song WiFi (RSSI) goc phai
    _tft.setTextSize(1);
    _tft.setCursor(88, 74);
    if (info.wifiPortalActive) {
        _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
        _tft.print("AP MODE ");
    } else if (info.wifiConnected) {
        uint16_t rssiCol = (info.wifiRssi >= -65) ? ST77XX_GREEN
                         : ((info.wifiRssi >= -78) ? ST77XX_YELLOW : ST77XX_RED);
        _tft.setTextColor(rssiCol, COL_CARD);
        _tft.printf("%4ddBm ", info.wifiRssi);
    } else if (info.wifiConnecting) {
        _tft.setTextColor(ST77XX_CYAN, COL_CARD);
        _tft.printf("TIM %2lus ", info.wifiConnectRemainSec);
    } else {
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.print("OFFLINE ");
    }

    // Trang thai WiFi & IP
    if (info.wifiPortalActive) {
        _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
        _tft.setCursor(12, 87);
        _tft.print("PHAT WIFI CAU HINH   ");
        _tft.setCursor(12, 99);
        _tft.setTextColor(ST77XX_WHITE, COL_CARD);
        _tft.print("IP: 192.168.4.1      ");
    } else if (info.wifiConnected) {
        _tft.setTextColor(ST77XX_GREEN, COL_CARD);
        _tft.setCursor(12, 87);
        _tft.print("DA KET NOI           ");
        _tft.setCursor(12, 99);
        _tft.setTextColor(ST77XX_WHITE, COL_CARD);
        _tft.printf("%-21.21s", info.wifiIp.c_str());
    } else if (info.wifiConnecting) {
        _tft.setTextColor(ST77XX_CYAN, COL_CARD);
        _tft.setCursor(12, 87);
        _tft.print("DANG TIM WIFI...     ");
        _tft.setCursor(12, 99);
        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.printf("AP sau %2lus neu loi   ", info.wifiConnectRemainSec);
    } else {
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.setCursor(12, 87);
        _tft.print("MAT KET NOI WIFI     ");
        _tft.setCursor(12, 99);
        _tft.setTextColor(COL_LABEL, COL_CARD);
        _tft.print("Dang thu ket noi lai ");
    }
}

void DisplayUI::drawSlideQr(const DisplayInfo& info, bool fullRedraw) {
    if (fullRedraw) {
        drawFrame("WEB QR", COL_HEADER_QR);
        _lastQrPayload = "";
    }

    String payload;
    bool isApMode = false;
    if (info.wifiPortalActive) {
        isApMode = true;
        String apName = info.wifiApName.isEmpty() ? String(WifiCfg::AP_NAME) : info.wifiApName;
        payload = "WIFI:T:nopass;S:" + apName + ";;";
    } else if (info.wifiConnected && !info.wifiIp.isEmpty() && info.wifiIp != "0.0.0.0") {
        payload = "http://" + info.wifiIp;
    }

    if (payload.isEmpty()) {
        if (fullRedraw || _lastQrPayload != "__NONE__") {
            _lastQrPayload = "__NONE__";
            _tft.fillRect(0, 20, 160, 96, COL_BG);
            drawCard(10, 30, 140, 74);
            _tft.setTextSize(1);
            _tft.setTextColor(ST77XX_YELLOW, COL_CARD);
            _tft.setCursor(32, 48);
            _tft.print("CHUA CO KET NOI");
            _tft.setTextColor(COL_LABEL, COL_CARD);
            _tft.setCursor(26, 66);
            _tft.print("Cho WiFi de tao QR");
            _tft.setCursor(34, 80);
            _tft.print("mo web noi bo...");
        }
        return;
    }

    if (!fullRedraw && payload == _lastQrPayload) {
        return;
    }
    _lastQrPayload = payload;
    _tft.fillRect(0, 20, 160, 96, COL_BG);

    // Chon version QR phu hop voi do dai noi dung de vua man 160x128
    uint8_t version = 2;
    uint8_t ecc = ECC_MEDIUM;
    if (payload.length() > 26) {
        version = 3;
        ecc = ECC_LOW;
    }
    if (payload.length() > 53) {
        version = 4;
        ecc = ECC_LOW;
    }

    QRCode qrcode;
    uint8_t qrcodeData[qrcode_getBufferSize(4)];
    if (qrcode_initText(&qrcode, qrcodeData, version, ecc, payload.c_str()) != 0) {
        drawCard(10, 30, 140, 74);
        _tft.setTextSize(1);
        _tft.setTextColor(ST77XX_RED, COL_CARD);
        _tft.setCursor(36, 60);
        _tft.print("LOI TAO MA QR!");
        return;
    }

    const int modules = qrcode.size;
    // Version 2 (25x25): scale 3 = 75px + vien trang 6px => 87x87 px (nam dep trong 96px)
    // Version 3+ (29x29+): scale 2 + vien trang rong de quet chuan tren LCD nho
    const int scale = (modules <= 25) ? 3 : 2;
    const int qrPx = modules * scale;
    const int pad = (modules <= 25) ? 6 : 8;
    const int boxPx = qrPx + pad * 2;
    const int boxX = 5;
    const int boxY = 20 + (96 - boxPx) / 2;

    _tft.fillRect(boxX, boxY, boxPx, boxPx, ST77XX_WHITE);
    const int startX = boxX + pad;
    const int startY = boxY + pad;
    for (int y = 0; y < modules; y++) {
        for (int x = 0; x < modules; x++) {
            if (qrcode_getModule(&qrcode, x, y)) {
                _tft.fillRect(startX + x * scale, startY + y * scale, scale, scale, ST77XX_BLACK);
            }
        }
    }

    // Chu thich ngan gon ben phai ma QR
    const int tx = boxX + boxPx + 6;
    _tft.setTextSize(1);
    if (isApMode) {
        _tft.setTextColor(ST77XX_YELLOW, COL_BG);
        _tft.setCursor(tx, 30);
        _tft.print("QUET WIFI");
        _tft.setTextColor(ST77XX_WHITE, COL_BG);
        _tft.setCursor(tx, 42);
        _tft.print("CAU HINH");
        _tft.drawFastHLine(tx, 56, 156 - tx, COL_BORDER);
        _tft.setTextColor(ST77XX_CYAN, COL_BG);
        _tft.setCursor(tx, 66);
        _tft.print("192.168.");
        _tft.setCursor(tx, 77);
        _tft.print("4.1");
        _tft.setTextColor(COL_LABEL, COL_BG);
        _tft.setCursor(tx, 94);
        _tft.print("Khong MK");
    } else {
        _tft.setTextColor(ST77XX_CYAN, COL_BG);
        _tft.setCursor(tx, 28);
        _tft.print("QUET QR");
        _tft.setTextColor(ST77XX_WHITE, COL_BG);
        _tft.setCursor(tx, 40);
        _tft.print("MO WEB");
        _tft.drawFastHLine(tx, 53, 156 - tx, COL_BORDER);

        // Tach IP thanh 2 dong de khong bi tran mep phai
        String line1 = info.wifiIp;
        String line2 = "";
        int dot1 = info.wifiIp.indexOf('.');
        int dot2 = (dot1 >= 0) ? info.wifiIp.indexOf('.', dot1 + 1) : -1;
        if (dot2 > 0) {
            line1 = info.wifiIp.substring(0, dot2 + 1);
            line2 = info.wifiIp.substring(dot2 + 1);
        }
        _tft.setTextColor(ST77XX_GREEN, COL_BG);
        _tft.setCursor(tx, 62);
        _tft.print(line1);
        if (!line2.isEmpty()) {
            _tft.setCursor(tx, 73);
            _tft.print(line2);
        }
        _tft.setTextColor(COL_LABEL, COL_BG);
        _tft.setCursor(tx, 90);
        _tft.print("smartiot");
        _tft.setCursor(tx, 100);
        _tft.print(".local");
    }
}

void DisplayUI::render(const DisplayInfo& info) {
    unsigned long now = millis();
    unsigned long interval = (_currentSlide == QR_SLIDE_INDEX) ? QR_SLIDE_INTERVAL_MS : SLIDE_INTERVAL_MS;
    if (_lastDrawnSlide < 0) {
        _currentSlide = 0;
        _lastSlideChangeMs = now;
    } else if (now - _lastSlideChangeMs >= interval) {
        _currentSlide = (_currentSlide + 1) % TOTAL_SLIDES;
        _lastSlideChangeMs = now;
    }

    bool fullRedraw = (_forceFullRedraw || _currentSlide != _lastDrawnSlide);
    _forceFullRedraw = false;
    _lastDrawnSlide = _currentSlide;

    switch (_currentSlide) {
        case 0:
            drawSlideAir(info, fullRedraw);
            break;
        case 1:
            drawSlideSoilRain(info, fullRedraw);
            break;
        case 2:
            drawSlideLight(info, fullRedraw);
            break;
        case 3:
            drawSlideDevices(info, fullRedraw);
            break;
        case 4:
            drawSlideAuto(info, fullRedraw);
            break;
        case 5:
            drawSlideSystem(info, fullRedraw);
            break;
        case 6:
        default:
            drawSlideQr(info, fullRedraw);
            break;
    }
}
