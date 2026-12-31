#ifndef APP_CONFIG_H
#define APP_CONFIG_H

#include <Arduino.h>

// Thong tin ket noi Blynk Cloud
#define BLYNK_PRINT         Serial
#define BLYNK_TEMPLATE_ID   "TMPL61E4MEbkT"
#define BLYNK_TEMPLATE_NAME "SMART SYSTEM IOT"
#define BLYNK_AUTH_TOKEN    "xM-JiM0tUgdhlaWOLQDrZwOZWE5_bMHS"

// Cau hinh phat WiFi de nhap mat khau (AP mode)
namespace WifiCfg {
constexpr const char* AP_NAME = "SMART_SYSTEM_IOT_AP";
constexpr const char* AP_PASSWORD = nullptr; // de nullptr la khong dat mat khau
constexpr unsigned long CONNECT_TIMEOUT_MS = 20000; // sau 20 giay khong ket noi duoc WiFi da luu thi tu dong phat AP
}

// So do chan GPIO ESP32
namespace Pins {
// Man hinh LCD ST7735
constexpr int TFT_MOSI = 23; // SDA man hinh
constexpr int TFT_SCLK = 22; // SCK man hinh
constexpr int TFT_CS   = 2;  // CS man hinh
constexpr int TFT_DC   = 4;  // DC man hinh
constexpr int TFT_RST  = 21; // RST man hinh

// Cam bien
constexpr int DHT22_DATA = 32; // Cam bien nhiet do - do am DHT22
constexpr int RAIN_ADC   = 34; // Cam bien mua
constexpr int SOIL_ADC   = 35; // Cam bien do am dat
constexpr int LIGHT_ADC  = 36; // Cam bien anh sang (VP)

// Co cau chap hanh
constexpr int PUMP_RELAY     = 33; // Relay may bom
constexpr int LIGHT_RELAY    = 27; // Relay den chieu cay
constexpr int SERVO_PWM      = 14; // Servo man chan
constexpr int LIMIT_CLOSE    = 25; // Cong tac hanh trinh dong
constexpr int LIMIT_OPEN     = 18; // Cong tac hanh trinh mo
}

// Cau hinh servo 360 do keo mai truot 270 mm
namespace ServoCfg {
constexpr int PWM_FREQ_HZ       = 50;
constexpr int PWM_RES_BITS      = 14;
constexpr int STOP_US           = 1500;
constexpr int MIN_DELTA_US      = 80;   // muc toi thieu de vuot vung chet cua SG90 360
constexpr int MAX_DELTA_US      = 500;  // do lech xung toi da tu 1000 den 2000 us
constexpr int MIN_SPEED_PCT     = 10;
constexpr int MAX_SPEED_PCT     = 100;
constexpr int DEFAULT_SPEED_PCT = 45;
constexpr bool INVERT_DIRECTION = true;  // da dao chieu de khop dong mo voi Blynk va cong tac 18, 25
constexpr unsigned long LIMIT_DEBOUNCE_MS = 40;
constexpr unsigned long MAX_MOVE_MS       = 20000; // dung an toan sau 20 giay neu khong cham cong tac
}

// Hieu chuan cam bien va cac nguong tu dong mac dinh
namespace SensorCfg {
constexpr int SOIL_DRY_ADC = 4095; // moc kho ngoai khong khi 0 phan tram
constexpr int SOIL_WET_ADC = 2100; // moc uot toi da 100 phan tram
constexpr int SOIL_SAMPLES = 10;

// Cam bien quang tro dau ra AO (hieu chuan theo mach thuc te: toi >= 3000, max sang <= 2600)
constexpr int   LIGHT_SAMPLES        = 10;
constexpr int   LIGHT_DARK_ADC       = 3900;  // moc toi 0 phan tram
constexpr int   LIGHT_BRIGHT_ADC     = 2600;  // moc rat sang 100 phan tram
constexpr float MIN_LIGHT_ON_PCT     = 0.0f;   // nguong bat den toi thieu (0% = tat tu dong bat den)
constexpr float MAX_LIGHT_ON_PCT     = 100.0f; // nguong bat den toi da (100% = luon bat den)
constexpr float DEFAULT_LIGHT_ON_PCT = 30.0f;  // anh sang tu 30 phan tram tro xuong thi bat den chieu cay
constexpr float LIGHT_HYSTERESIS_PCT = 10.0f; // anh sang tang cao hon nguong 10 phan tram moi tat den

constexpr float DEFAULT_SOIL_ON_PCT      = 35.0f;  // dat kho duoi 35 phan tram thi bat bom
constexpr float DEFAULT_SOIL_OFF_PCT     = 68.0f;  // dat am tu 68 phan tram tro len thi tat bom
constexpr int   DEFAULT_RAIN_ADC         = 2500;   // ADC nho hon 2500 la dang mua
constexpr int   RAIN_HYSTERESIS_ADC      = 250;    // ADC lon hon nguong cong 250 la tanh mua han
constexpr float RAIN_SOIL_HYSTERESIS_PCT = 5.0f;   // do am dat giam thap hon nguong 5% moi thoat khoa mua

constexpr float TEMP_HOT_THRESHOLD_C     = 36.0f;  // tren 38 do C lien tuc thi dong man chan
constexpr float TEMP_COOL_THRESHOLD_C    = 35.0f;  // tu 35 do C tro xuong on dinh thi mo lai
constexpr unsigned long HOT_DURATION_MS  = 120000; // nang nong lien tuc 2 phut
constexpr unsigned long COOL_DURATION_MS = 15000;  // mat va tanh mua on dinh 15 giay moi mo lai
constexpr int   DHT_MAX_CONSECUTIVE_FAIL = 5;      // bo qua loi DHT22 thoang qua duoi 5 lan
constexpr unsigned long READ_INTERVAL_MS = 1000;
constexpr unsigned long BLYNK_SEND_MS    = 2000;
}

// Cau hinh chong nhieu va tu khoi phuc man hinh LCD ST7735
namespace DisplayCfg {
constexpr uint32_t      SPI_SPEED_HZ       = 4000000; // Giam tu 12 MHz xuong 4 MHz de giam nhieu tren day noi
constexpr unsigned long REINIT_PUMP_MS     = 350;     // Cho 350 ms sau khi bom bat/tat roi tu reset lai LCD
constexpr unsigned long AUTO_REINIT_MS     = 30000;   // Tu reset lai LCD dinh ky moi 30 giay de tranh treo trang
}

// Cau hinh dong bo tu xa voi Render.com (tao include/RenderSecrets.h tu RenderSecrets.example.h)
#if __has_include("RenderSecrets.h")
#include "RenderSecrets.h"
#endif

#ifndef RENDER_SERVER_URL
#define RENDER_SERVER_URL ""
#endif

#ifndef RENDER_API_KEY
#define RENDER_API_KEY ""
#endif

namespace RenderCfg {
constexpr const char*   BASE_URL           = RENDER_SERVER_URL;
constexpr const char*   API_KEY            = RENDER_API_KEY;
constexpr unsigned long SYNC_INTERVAL_MS   = 2500;  // Dong bo dinh ky moi 2.5 giay khi on dinh
constexpr unsigned long QUICK_SYNC_MS      = 350;   // Day lai trang thai nhanh sau khi thuc thi lenh
constexpr unsigned long RETRY_MIN_MS       = 5000;  // Cho 5 giay roi thu lai neu server dang ngu dong / mat mang
constexpr unsigned long RETRY_MAX_MS       = 15000; // Gian cach thu lai toi da
constexpr uint16_t      HTTP_TIMEOUT_MS    = 6000;  // Timeout ket noi va doc phan hoi HTTPS
constexpr uint32_t      TASK_STACK_BYTES   = 10240; // Stack FreeRTOS cho mbedTLS + HTTPClient tren Core 0
}

#endif 
