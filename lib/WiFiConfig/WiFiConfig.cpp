#include "WiFiConfig.h"

namespace {
constexpr const char* PREFS_NAMESPACE = "wifi_cfg";
constexpr const char* KEY_SSID = "ssid";
constexpr const char* KEY_PASS = "pass";
constexpr byte DNS_PORT = 53;
constexpr unsigned long RECONNECT_INTERVAL_MS = 10000;
constexpr unsigned long INITIAL_RETRY_INTERVAL_MS = 5000;

String htmlEscape(const String& s) {
    String out = s;
    out.replace("&", "&amp;");
    out.replace("<", "&lt;");
    out.replace(">", "&gt;");
    out.replace("\"", "&quot;");
    return out;
}
} // namespace

WiFiConfig::WiFiConfig()
    : _apName("ESP32_WiFi_Config"),
      _apPassword(""),
      _savedSsid(""),
      _savedPass(""),
      _connectTimeoutMs(20000),
      _portalActive(false),
      _initialConnecting(false),
      _pendingRestart(false),
      _connectStartMs(0),
      _lastRetryMs(0),
      _restartAtMs(0),
      _lastReconnectAttemptMs(0),
      _server(80) {}

void WiFiConfig::begin(const char* apName, const char* apPassword, unsigned long connectTimeoutMs) {
    _apName = (apName && strlen(apName) > 0) ? String(apName) : String("ESP32_WiFi_Config");
    _apPassword = (apPassword != nullptr) ? String(apPassword) : String("");
    _connectTimeoutMs = connectTimeoutMs;

    WiFi.persistent(false);
    WiFi.setSleep(false);

    startSavedWiFiConnect();
}

void WiFiConfig::handle() {
    if (_pendingRestart && millis() >= _restartAtMs) {
        _pendingRestart = false;
        Serial.println("Dang khoi dong lai ESP32 de ket noi WiFi moi...");
        ESP.restart();
    }

    if (_portalActive) {
        _dnsServer.processNextRequest();
        _server.handleClient();
        return;
    }

    if (_initialConnecting) {
        if (WiFi.status() == WL_CONNECTED) {
            _initialConnecting = false;
            Serial.printf("Da ket noi WiFi: %s, IP: %s\n",
                          WiFi.SSID().c_str(),
                          WiFi.localIP().toString().c_str());
            return;
        }

        unsigned long now = millis();
        if (now - _connectStartMs >= _connectTimeoutMs) {
            _initialConnecting = false;
            Serial.printf("Qua %lu giay khong tim thay/ket noi duoc WiFi '%s', chuyen sang phat AP cau hinh!\n",
                          _connectTimeoutMs / 1000UL,
                          _savedSsid.c_str());
            startConfigPortal();
            return;
        }

        wl_status_t status = WiFi.status();
        if ((status == WL_NO_SSID_AVAIL || status == WL_CONNECT_FAILED) &&
            (now - _lastRetryMs >= INITIAL_RETRY_INTERVAL_MS)) {
            _lastRetryMs = now;
            Serial.printf("Chua tim thay WiFi '%s', dang thu lai...\n", _savedSsid.c_str());
            WiFi.begin(_savedSsid.c_str(), _savedPass.c_str());
        }
        return;
    }

    // Tu dong ket noi lai neu mat mang khi dang chay che do STA
    if (WiFi.status() != WL_CONNECTED) {
        unsigned long now = millis();
        if (now - _lastReconnectAttemptMs >= RECONNECT_INTERVAL_MS) {
            _lastReconnectAttemptMs = now;
            String ssid, pass;
            loadCredentials(ssid, pass);
            if (ssid.length() > 0) {
                Serial.printf("Mat ket noi WiFi, dang thu ket noi lai %s...\n", ssid.c_str());
                WiFi.disconnect();
                WiFi.begin(ssid.c_str(), pass.c_str());
            }
        }
    }
}

void WiFiConfig::startSavedWiFiConnect() {
    loadCredentials(_savedSsid, _savedPass);

    if (_savedSsid.length() == 0) {
        Serial.println("Chua co ten WiFi duoc luu, chuyen sang che do phat AP cau hinh.");
        startConfigPortal();
        return;
    }

    Serial.printf("Dang tim va ket noi toi WiFi: %s (phat AP sau %lu giay neu khong tim thay)...\n",
                  _savedSsid.c_str(),
                  _connectTimeoutMs / 1000UL);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(_savedSsid.c_str(), _savedPass.c_str());

    _initialConnecting = true;
    _connectStartMs = millis();
    _lastRetryMs = _connectStartMs;
}

void WiFiConfig::startConfigPortal() {
    if (_portalActive) {
        return;
    }

    _initialConnecting = false;
    WiFi.setAutoReconnect(false);
    if (WiFi.getMode() != WIFI_OFF) {
        WiFi.disconnect(true);
        delay(100);
    }
    WiFi.mode(WIFI_AP);

    bool apStarted = false;
    if (_apPassword.length() >= 8) {
        apStarted = WiFi.softAP(_apName.c_str(), _apPassword.c_str());
    } else {
        apStarted = WiFi.softAP(_apName.c_str());
    }

    if (!apStarted) {
        Serial.println("Loi: Khong the bat che do phat WiFi.");
        return;
    }

    delay(200);
    IPAddress apIP = WiFi.softAPIP();
    _dnsServer.start(DNS_PORT, "*", apIP);

    _server.on("/", HTTP_GET, [this]() { handleRoot(); });
    _server.on("/scan", HTTP_GET, [this]() { handleScan(); });
    _server.on("/save", HTTP_POST, [this]() { handleSave(); });
    _server.onNotFound([this]() { handleNotFound(); });
    _server.begin();

    _portalActive = true;

    Serial.println("Da bat che do cau hinh WiFi");
    Serial.printf("Ten WiFi de ket noi: %s\n", _apName.c_str());
    if (_apPassword.length() >= 8) {
        Serial.printf("Mat khau: %s\n", _apPassword.c_str());
    } else {
        Serial.println("Mat khau: khong co");
    }
    Serial.printf("Dia chi trang cau hinh: http://%s\n", apIP.toString().c_str());
}

void WiFiConfig::stopConfigPortal() {
    if (!_portalActive) {
        return;
    }

    _server.stop();
    _dnsServer.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    _portalActive = false;
    Serial.println("Da tat che do cau hinh WiFi.");
}

void WiFiConfig::resetConfig() {
    _savedSsid = "";
    _savedPass = "";
    _prefs.begin(PREFS_NAMESPACE, false);
    _prefs.clear();
    _prefs.end();
    Serial.println("Da xoa thong tin WiFi da luu.");
}

void WiFiConfig::saveCredentials(const String& ssid, const String& password) {
    _savedSsid = ssid;
    _savedPass = password;
    _prefs.begin(PREFS_NAMESPACE, false);
    _prefs.putString(KEY_SSID, ssid);
    _prefs.putString(KEY_PASS, password);
    _prefs.end();
}

void WiFiConfig::loadCredentials(String& ssid, String& password) {
    ssid = "";
    password = "";
    if (!_prefs.begin(PREFS_NAMESPACE, false)) {
        return;
    }
    if (_prefs.isKey(KEY_SSID)) ssid = _prefs.getString(KEY_SSID, "");
    if (_prefs.isKey(KEY_PASS)) password = _prefs.getString(KEY_PASS, "");
    _prefs.end();
}

bool WiFiConfig::isConnected() const {
    return WiFi.status() == WL_CONNECTED;
}

bool WiFiConfig::isConnecting() const {
    return _initialConnecting;
}

bool WiFiConfig::isPortalActive() const {
    return _portalActive;
}

unsigned long WiFiConfig::getConnectRemainingSec() const {
    if (!_initialConnecting) {
        return 0;
    }
    unsigned long elapsed = millis() - _connectStartMs;
    if (elapsed >= _connectTimeoutMs) {
        return 0;
    }
    return (_connectTimeoutMs - elapsed + 999UL) / 1000UL;
}

String WiFiConfig::getIP() const {
    if (_portalActive) {
        return WiFi.softAPIP().toString();
    }
    if (WiFi.status() == WL_CONNECTED) {
        return WiFi.localIP().toString();
    }
    return String("0.0.0.0");
}

String WiFiConfig::getSSID() const {
    if (WiFi.status() == WL_CONNECTED) {
        return WiFi.SSID();
    }
    return String("");
}

String WiFiConfig::getAPName() const {
    return _apName;
}

void WiFiConfig::handleRoot() {
    String savedSsid, savedPass;
    loadCredentials(savedSsid, savedPass);
    _server.send(200, "text/html; charset=utf-8", buildHtmlPage(savedSsid));
}

void WiFiConfig::handleScan() {
    WiFi.mode(WIFI_AP_STA);
    int n = WiFi.scanNetworks();
    String json = "[";
    for (int i = 0; i < n; i++) {
        if (i > 0) {
            json += ",";
        }
        String ssid = WiFi.SSID(i);
        ssid.replace("\\", "\\\\");
        ssid.replace("\"", "\\\"");
        json += "{\"ssid\":\"" + ssid + "\",\"rssi\":" + String(WiFi.RSSI(i)) +
                ",\"secure\":" + String(WiFi.encryptionType(i) != WIFI_AUTH_OPEN ? "true" : "false") + "}";
    }
    json += "]";
    WiFi.scanDelete();
    _server.send(200, "application/json", json);
}

void WiFiConfig::handleSave() {
    String ssid = _server.hasArg("ssid") ? _server.arg("ssid") : "";
    String pass = _server.hasArg("pass") ? _server.arg("pass") : "";
    ssid.trim();

    if (ssid.length() == 0) {
        _server.send(400, "text/html; charset=utf-8",
                     "<html><body style='font-family:sans-serif;text-align:center;padding:40px'>"
                     "<h3>Ten WiFi (SSID) khong duoc de trong!</h3>"
                     "<a href='/'>Quay lai</a></body></html>");
        return;
    }

    saveCredentials(ssid, pass);
    Serial.printf("Da luu WiFi: %s. Dang khoi dong lai...\n", ssid.c_str());

    String html = R"rawliteral(
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Da luu cau hinh WiFi</title>
  <style>
    body{font-family:Arial,sans-serif;background:#f0f4f8;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;padding:16px;}
    .card{background:#fff;padding:28px;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,0.1);max-width:380px;width:100%;text-align:center;}
    h2{color:#16a34a;margin-top:0;}
    p{color:#475569;line-height:1.5;}
  </style>
</head>
<body>
  <div class="card">
    <h2>Da luu thong tin WiFi!</h2>
    <p>ESP32 se khoi dong lai va ket noi toi mang <b>)rawliteral" + htmlEscape(ssid) + R"rawliteral(</b>.</p>
    <p>Ban co the dong trang nay.</p>
  </div>
</body>
</html>
)rawliteral";

    _server.send(200, "text/html; charset=utf-8", html);
    _pendingRestart = true;
    _restartAtMs = millis() + 1500;
}

void WiFiConfig::handleNotFound() {
    // Captive portal: chuyen huong moi request la ve trang cau hinh
    _server.sendHeader("Location", String("http://") + WiFi.softAPIP().toString(), true);
    _server.send(302, "text/plain", "");
}

String WiFiConfig::buildHtmlPage(const String& savedSsid) {
    String html = R"rawliteral(
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Cau hinh WiFi ESP32</title>
  <style>
    *{box-sizing:border-box;}
    body{font-family:Arial,sans-serif;background:#f0f4f8;margin:0;padding:16px;display:flex;justify-content:center;align-items:center;min-height:100vh;}
    .card{background:#fff;padding:24px;border-radius:12px;box-shadow:0 4px 16px rgba(0,0,0,0.1);max-width:400px;width:100%;}
    h2{margin:0 0 8px;color:#0f172a;text-align:center;}
    .sub{color:#64748b;font-size:13px;text-align:center;margin-bottom:18px;}
    label{display:block;font-size:14px;font-weight:bold;color:#334155;margin:12px 0 6px;}
    input[type=text],input[type=password]{width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px;}
    .row{display:flex;justify-content:space-between;align-items:center;margin-top:8px;font-size:13px;color:#475569;}
    button{width:100%;padding:12px;margin-top:16px;background:#2563eb;color:#fff;border:none;border-radius:8px;font-size:15px;font-weight:bold;cursor:pointer;}
    button:hover{background:#1d4ed8;}
    .btn-sec{background:#e2e8f0;color:#1e293b;margin-top:8px;padding:8px;font-size:13px;}
    .btn-sec:hover{background:#cbd5e1;}
    #nets{margin-top:10px;max-height:160px;overflow-y:auto;border:1px solid #e2e8f0;border-radius:8px;display:none;}
    .net{padding:9px 12px;border-bottom:1px solid #f1f5f9;cursor:pointer;display:flex;justify-content:space-between;font-size:14px;}
    .net:last-child{border-bottom:none;}
    .net:hover{background:#eff6ff;}
    .rssi{color:#64748b;font-size:12px;}
  </style>
</head>
<body>
  <div class="card">
    <h2>Cau hinh WiFi ESP32</h2>
    <div class="sub">Chon mang WiFi hoac nhap thu cong de ket noi</div>
    <button type="button" class="btn-sec" onclick="scanWiFi()">Quet mang WiFi xung quanh</button>
    <div id="nets"></div>
    <form method="POST" action="/save">
      <label for="ssid">Ten WiFi (SSID)</label>
      <input id="ssid" name="ssid" type="text" value=")rawliteral" + htmlEscape(savedSsid) + R"rawliteral(" placeholder="Nhap ten WiFi..." required>
      <label for="pass">Mat khau WiFi</label>
      <input id="pass" name="pass" type="password" placeholder="Nhap mat khau WiFi...">
      <div class="row">
        <label style="font-weight:normal;margin:0;cursor:pointer;">
          <input type="checkbox" onclick="togglePass()"> Hien mat khau
        </label>
      </div>
      <button type="submit">Luu va Ket noi</button>
    </form>
  </div>
  <script>
    function togglePass(){
      var p=document.getElementById('pass');
      p.type=(p.type==='password')?'text':'password';
    }
    function scanWiFi(){
      var box=document.getElementById('nets');
      box.style.display='block';
      box.innerHTML='<div class="net">Dang quet...</div>';
      fetch('/scan').then(r=>r.json()).then(list=>{
        if(!list.length){box.innerHTML='<div class="net">Khong tim thay mang nao</div>';return;}
        box.innerHTML='';
        list.sort((a,b)=>b.rssi-a.rssi);
        list.forEach(n=>{
          var d=document.createElement('div');
          d.className='net';
          d.innerHTML='<span>'+n.ssid+(n.secure?' (co mat khau)':'')+'</span><span class="rssi">'+n.rssi+' dBm</span>';
          d.onclick=function(){document.getElementById('ssid').value=n.ssid;};
          box.appendChild(d);
        });
      }).catch(()=>{box.innerHTML='<div class="net">Loi quet WiFi</div>';});
    }
  </script>
</body>
</html>
)rawliteral";
    return html;
}
