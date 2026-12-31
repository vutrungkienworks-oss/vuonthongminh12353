#ifndef WIFI_CONFIG_H
#define WIFI_CONFIG_H

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>

class WiFiConfig {
public:
    WiFiConfig();

    // Khoi tao WiFi: doc SSID/mat khau da luu va thu ket noi trong connectTimeoutMs.
    // Neu chua co WiFi da luu hoac het thoi gian cho ma khong ket noi duoc, tu dong phat AP cau hinh.
    void begin(const char* apName = "ESP32_WiFi_Config",
               const char* apPassword = nullptr,
               unsigned long connectTimeoutMs = 20000);

    // Goi trong loop() de xu ly trang web cau hinh va tu dong ket noi lai khi mat mang.
    void handle();

    // Bat che do phat WiFi (AP) va mo trang web nhap mat khau.
    void startConfigPortal();

    // Tat che do phat WiFi (AP).
    void stopConfigPortal();

    // Xoa ten WiFi va mat khau da luu trong bo nho.
    void resetConfig();

    // Luu ten WiFi va mat khau moi vao bo nho.
    void saveCredentials(const String& ssid, const String& password);

    bool isConnected() const;
    bool isConnecting() const;
    bool isPortalActive() const;
    unsigned long getConnectRemainingSec() const;
    String getIP() const;
    String getSSID() const;
    String getAPName() const;

private:
    String _apName;
    String _apPassword;
    String _savedSsid;
    String _savedPass;
    unsigned long _connectTimeoutMs;

    bool _portalActive;
    bool _initialConnecting;
    bool _pendingRestart;
    unsigned long _connectStartMs;
    unsigned long _lastRetryMs;
    unsigned long _restartAtMs;
    unsigned long _lastReconnectAttemptMs;

    WebServer _server;
    DNSServer _dnsServer;
    Preferences _prefs;

    void startSavedWiFiConnect();
    void loadCredentials(String& ssid, String& password);

    void handleRoot();
    void handleScan();
    void handleSave();
    void handleNotFound();
    String buildHtmlPage(const String& savedSsid);
};

#endif // WIFI_CONFIG_H
