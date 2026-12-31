#include "LocalWebServer.h"
#include "AppConfig.h"
#include <WiFi.h>
#include <math.h>

namespace {
const char DASHBOARD_HTML[] PROGMEM = R"rawliteral(<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SMART SYSTEM IOT</title>
<style>
:root{
  --bg:#f1f5f9;--card:#fff;--card2:#f8fafc;--border:#e2e8f0;
  --text:#0f172a;--muted:#64748b;--accent:#10b981;--accent-d:#059669;
  --warn:#f59e0b;--danger:#ef4444;--info:#0ea5e9;--purple:#6366f1;
  --shadow:0 1px 3px rgba(15,23,42,.06),0 4px 12px rgba(15,23,42,.04);
  --r:14px;
}
[data-theme="dark"]{
  --bg:#0b1120;--card:#111827;--card2:#1e293b;--border:#293548;
  --text:#f1f5f9;--muted:#94a3b8;
  --shadow:0 2px 8px rgba(0,0,0,.35);
}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:var(--bg);color:var(--text);line-height:1.45;padding-bottom:36px}
.top{position:sticky;top:0;z-index:20;background:var(--card);border-bottom:1px solid var(--border);backdrop-filter:blur(8px)}
.top-in{max-width:1280px;margin:0 auto;padding:12px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:11px}
.logo{width:38px;height:38px;border-radius:10px;background:linear-gradient(135deg,#10b981,#0d9488);color:#fff;font-weight:800;font-size:19px;display:grid;place-items:center;box-shadow:0 4px 10px rgba(16,185,129,.3)}
.brand h1{font-size:16px;font-weight:700;letter-spacing:.2px}
.brand small{display:block;font-size:11.5px;color:var(--muted)}
.pills{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid var(--border);background:var(--card2);color:var(--muted)}
.pill .dot{width:8px;height:8px;border-radius:50%;background:#94a3b8}
.pill.ok{color:#047857;border-color:rgba(16,185,129,.35);background:rgba(16,185,129,.1)}
[data-theme="dark"] .pill.ok{color:#34d399}
.pill.ok .dot{background:var(--accent);box-shadow:0 0 0 3px rgba(16,185,129,.22)}
.pill.warn{color:#b45309;border-color:rgba(245,158,11,.35);background:rgba(245,158,11,.12)}
[data-theme="dark"] .pill.warn{color:#fbbf24}
.pill.warn .dot{background:var(--warn)}
.pill.err{color:#b91c1c;border-color:rgba(239,68,68,.35);background:rgba(239,68,68,.12)}
[data-theme="dark"] .pill.err{color:#f87171}
.pill.err .dot{background:var(--danger)}
.ibtn{width:34px;height:34px;border-radius:9px;border:1px solid var(--border);background:var(--card2);color:var(--text);cursor:pointer;font-size:15px;display:grid;place-items:center;transition:.15s}
.ibtn:hover{border-color:var(--accent)}
.wrap{max-width:1280px;margin:0 auto;padding:18px}
.banner{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:var(--card);border:1px solid var(--border);border-left:5px solid var(--accent);border-radius:var(--r);padding:13px 18px;box-shadow:var(--shadow);margin-bottom:16px}
.banner.info{border-left-color:var(--info)}
.banner.warn,.banner.manual{border-left-color:var(--warn)}
.banner.danger{border-left-color:var(--danger)}
.b-title{font-size:14.5px;font-weight:700}
.b-sub{font-size:12.5px;color:var(--muted)}
.b-tag{font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:999px;background:rgba(16,185,129,.12);color:#047857}
[data-theme="dark"] .b-tag{color:#34d399}
.banner.manual .b-tag,.banner.warn .b-tag{background:rgba(245,158,11,.15);color:#b45309}
[data-theme="dark"] .banner.manual .b-tag,[data-theme="dark"] .banner.warn .b-tag{color:#fbbf24}
.banner.danger .b-tag{background:rgba(239,68,68,.15);color:#b91c1c}
.banner.info .b-tag{background:rgba(14,165,233,.15);color:#0369a1}
.sec-h{display:flex;align-items:center;justify-content:space-between;margin:18px 0 10px;gap:10px;flex-wrap:wrap}
.sec-h h2{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.7px;color:var(--muted)}
.grid-s{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:14px}
.grid-d{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.grid-2{display:grid;grid-template-columns:1.45fr 1fr;gap:14px;margin-top:16px}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--r);padding:16px;box-shadow:var(--shadow)}
.c-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px}
.c-title{font-size:12.5px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.45px}
.pin{font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:6px;background:var(--card2);border:1px solid var(--border);color:var(--muted)}
.gauge-wrap{position:relative;width:100%;max-width:190px;margin:2px auto 0}
.gauge-wrap svg{width:100%;height:auto;display:block}
.g-track{fill:none;stroke:var(--border);stroke-width:11;stroke-linecap:round}
.g-arc{fill:none;stroke:var(--accent);stroke-width:11;stroke-linecap:round;transition:stroke-dashoffset .45s ease,stroke .3s ease}
.g-val{position:absolute;left:0;right:0;bottom:8px;text-align:center}
.g-val strong{font-size:25px;font-weight:800;letter-spacing:-.5px}
.g-val span{font-size:13px;color:var(--muted);margin-left:2px;font-weight:600}
.s-foot{margin-top:8px;padding-top:8px;border-top:1px dashed var(--border);display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--muted);gap:6px;flex-wrap:wrap}
.sbadge{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:700;background:var(--card2);color:var(--muted)}
.sbadge.ok{background:rgba(16,185,129,.14);color:#047857}
[data-theme="dark"] .sbadge.ok{color:#34d399}
.sbadge.warn{background:rgba(245,158,11,.15);color:#b45309}
[data-theme="dark"] .sbadge.warn{color:#fbbf24}
.sbadge.err{background:rgba(239,68,68,.14);color:#b91c1c}
[data-theme="dark"] .sbadge.err{color:#f87171}
.sbadge.info{background:rgba(14,165,233,.15);color:#0369a1}
[data-theme="dark"] .sbadge.info{color:#38bdf8}
.rain-box{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:10px 0 4px;text-align:center;min-height:112px}
.rain-ico{width:54px;height:54px;margin-bottom:6px}
.rain-st{font-size:18px;font-weight:800}
.mode-bar{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:14px}
.mode-info b{font-size:14px}
.mode-info div{font-size:12px;color:var(--muted)}
.seg{display:inline-flex;background:var(--card2);border:1px solid var(--border);border-radius:11px;padding:4px;gap:4px}
.seg button{border:0;background:transparent;color:var(--muted);font-weight:700;font-size:12.5px;padding:8px 16px;border-radius:8px;cursor:pointer;transition:.18s}
.seg button.active.auto{background:var(--accent);color:#fff;box-shadow:0 2px 8px rgba(16,185,129,.35)}
.seg button.active.manual{background:var(--warn);color:#fff;box-shadow:0 2px 8px rgba(245,158,11,.35)}
.dev-state{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:11px;background:var(--card2);border:1px solid var(--border);margin:8px 0 12px}
.dev-state .st-txt{font-size:19px;font-weight:800;letter-spacing:.2px}
.dev-dot{width:14px;height:14px;border-radius:50%;background:#94a3b8;flex-shrink:0;transition:.2s}
.dev-dot.on-green{background:var(--accent);box-shadow:0 0 0 5px rgba(16,185,129,.22)}
.dev-dot.on-amber{background:var(--warn);box-shadow:0 0 0 5px rgba(245,158,11,.24)}
.dev-dot.on-blue{background:var(--info);box-shadow:0 0 0 5px rgba(14,165,233,.24)}
.dev-dot.on-orange{background:#f97316;box-shadow:0 0 0 5px rgba(249,115,22,.22)}
.btns{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.btns.tri{grid-template-columns:1fr 1fr 1fr}
.btn{border:1px solid var(--border);background:var(--card2);color:var(--text);font-weight:700;font-size:12.5px;padding:10px 8px;border-radius:10px;cursor:pointer;transition:.15s}
.btn:hover:not(:disabled){transform:translateY(-1px);filter:brightness(.98)}
.btn:disabled{opacity:.42;cursor:not-allowed;transform:none}
.btn.g{background:#10b981;border-color:#10b981;color:#fff}
.btn.r{background:#ef4444;border-color:#ef4444;color:#fff}
.btn.a{background:#f59e0b;border-color:#f59e0b;color:#fff}
.btn.o{background:#f97316;border-color:#f97316;color:#fff}
.btn.b{background:#0ea5e9;border-color:#0ea5e9;color:#fff}
.btn.s{background:var(--card2);border-color:var(--border);color:var(--text)}
.limits{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
.lim{font-size:11px;font-weight:600;padding:3px 8px;border-radius:7px;background:var(--card2);border:1px solid var(--border);color:var(--muted)}
.lim.hit{background:rgba(14,165,233,.14);border-color:rgba(14,165,233,.4);color:#0369a1}
[data-theme="dark"] .lim.hit{color:#38bdf8}
.rbar{height:6px;border-radius:999px;background:var(--border);overflow:hidden;margin:-4px 0 10px}
.rbar i{display:block;height:100%;width:0;background:var(--accent);transition:width .4s ease,background .3s}
.tabs{display:flex;gap:6px;flex-wrap:wrap}
.tab{border:1px solid var(--border);background:var(--card2);color:var(--muted);font-size:11.5px;font-weight:700;padding:5px 10px;border-radius:8px;cursor:pointer}
.tab.active{background:var(--accent);border-color:var(--accent);color:#fff}
.chart-box{position:relative;height:220px;margin-top:10px}
.chart-box canvas{width:100%;height:100%;display:block}
.legend{display:flex;gap:14px;font-size:12px;color:var(--muted);margin-top:8px;flex-wrap:wrap}
.legend span{display:inline-flex;align-items:center;gap:6px}
.legend i{width:10px;height:10px;border-radius:3px;display:inline-block}
.srow{margin-bottom:13px}
.srow:last-of-type{margin-bottom:10px}
.srow-top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;font-size:12.5px}
.srow-top label{font-weight:600}
.srow-top input[type=number]{width:74px;padding:4px 7px;border-radius:7px;border:1px solid var(--border);background:var(--card2);color:var(--text);font-weight:700;text-align:right;font-size:12.5px}
input[type=range]{width:100%;accent-color:var(--accent);cursor:pointer;height:6px}
.shints{font-size:11px;color:var(--muted);margin-top:2px}
.save-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
.sys-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.kv{background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:10px 12px}
.kv span{display:block;font-size:11px;color:var(--muted);font-weight:600}
.kv b{font-size:13.5px;word-break:break-all}
.toast{position:fixed;right:18px;bottom:18px;z-index:50;display:flex;flex-direction:column;gap:8px;pointer-events:none}
.t-item{background:#0f172a;color:#fff;padding:10px 14px;border-radius:10px;font-size:13px;font-weight:600;box-shadow:0 8px 24px rgba(0,0,0,.22);border-left:4px solid var(--accent)}
.t-item.err{border-left-color:var(--danger)}
.t-item.warn{border-left-color:var(--warn)}
.modal-bg{position:fixed;inset:0;background:rgba(15,23,42,.55);display:none;align-items:center;justify-content:center;z-index:60;padding:16px}
.modal-bg.open{display:flex}
.modal{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:22px;max-width:380px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.28)}
.modal h3{font-size:16px;margin-bottom:8px}
.modal p{font-size:13px;color:var(--muted);margin-bottom:16px}
@media(max-width:1100px){.grid-s{grid-template-columns:repeat(3,minmax(0,1fr))}.grid-2{grid-template-columns:1fr}}
@media(max-width:820px){.grid-d{grid-template-columns:1fr}.sys-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){.grid-s{grid-template-columns:repeat(2,minmax(0,1fr))}.wrap{padding:12px}.top-in{padding:10px 12px}}
</style>
</head>
<body>
<header class="top">
  <div class="top-in">
    <div class="brand">
      <div class="logo">S</div>
      <div>
        <h1>SMART SYSTEM IOT</h1>
        <small>Web nội bộ dự phòng Blynk · TMPL61E4MEbkT</small>
      </div>
    </div>
    <div class="pills">
      <span class="pill" id="pEsp"><i class="dot"></i><span>ESP32</span></span>
      <span class="pill" id="pWifi"><i class="dot"></i><span>WiFi --</span></span>
      <span class="pill" id="pBlynk"><i class="dot"></i><span>Blynk --</span></span>
      <button class="ibtn" id="btnRefresh" title="Làm mới dữ liệu">↻</button>
      <button class="ibtn" id="btnTheme" title="Đổi giao diện sáng/tối">🌙</button>
    </div>
  </div>
</header>

<main class="wrap">
  <section class="banner" id="autoBanner">
    <div>
      <div class="b-title" id="autoTitle">Đang kết nối ESP32...</div>
      <div class="b-sub" id="autoDetail">Chờ dữ liệu cảm biến</div>
    </div>
    <span class="b-tag" id="autoTag">--</span>
  </section>

  <div class="sec-h"><h2>Cảm biến môi trường</h2><span id="lastUpd" style="font-size:11.5px;color:var(--muted)">Chưa cập nhật</span></div>
  <section class="grid-s">
    <div class="card">
      <div class="c-head"><span class="c-title">Nhiệt độ</span><span class="pin">V1</span></div>
      <div class="gauge-wrap">
        <svg viewBox="0 0 180 105">
          <path class="g-track" d="M20 92 A70 70 0 0 1 160 92"/>
          <path class="g-arc" id="gTemp" d="M20 92 A70 70 0 0 1 160 92" stroke-dasharray="220" stroke-dashoffset="220"/>
        </svg>
        <div class="g-val"><strong id="vTemp">--.-</strong><span>°C</span></div>
      </div>
      <div class="s-foot"><span id="tempTag" class="sbadge">--</span><span id="tempLim">Nóng &gt;36°C</span></div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Độ ẩm KK</span><span class="pin">V2</span></div>
      <div class="gauge-wrap">
        <svg viewBox="0 0 180 105">
          <path class="g-track" d="M20 92 A70 70 0 0 1 160 92"/>
          <path class="g-arc" id="gHumi" d="M20 92 A70 70 0 0 1 160 92" stroke-dasharray="220" stroke-dashoffset="220"/>
        </svg>
        <div class="g-val"><strong id="vHumi">--.-</strong><span>%</span></div>
      </div>
      <div class="s-foot"><span id="vpdVal" class="sbadge info">VPD: --</span><span>DHT22</span></div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Độ ẩm đất</span><span class="pin">V0</span></div>
      <div class="gauge-wrap">
        <svg viewBox="0 0 180 105">
          <path class="g-track" d="M20 92 A70 70 0 0 1 160 92"/>
          <path class="g-arc" id="gSoil" d="M20 92 A70 70 0 0 1 160 92" stroke-dasharray="220" stroke-dashoffset="220"/>
        </svg>
        <div class="g-val"><strong id="vSoil">--.-</strong><span>%</span></div>
      </div>
      <div class="s-foot"><span id="soilRaw">ADC: --</span><span id="soilLim">Ngưỡng: --</span></div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Ánh sáng</span><span class="pin">V14 / V15</span></div>
      <div class="gauge-wrap">
        <svg viewBox="0 0 180 105">
          <path class="g-track" d="M20 92 A70 70 0 0 1 160 92"/>
          <path class="g-arc" id="gLight" d="M20 92 A70 70 0 0 1 160 92" stroke-dasharray="220" stroke-dashoffset="220"/>
        </svg>
        <div class="g-val"><strong id="vLight">--</strong><span>%</span></div>
      </div>
      <div class="s-foot"><span id="lightTag" class="sbadge">--</span><span id="lightRaw">ADC: --</span></div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Cảm biến mưa</span><span class="pin">V11</span></div>
      <div class="rain-box">
        <svg class="rain-ico" id="rainIco" viewBox="0 0 64 64"></svg>
        <div class="rain-st" id="vRain">--</div>
      </div>
      <div class="s-foot"><span id="rainRaw">ADC: --</span><span id="rainLim">Ngưỡng: &lt;--</span></div>
    </div>
  </section>

  <div class="sec-h"><h2>Chế độ &amp; Điều khiển thiết bị</h2></div>
  <section class="card mode-bar">
    <div class="mode-info">
      <b>Chế độ vận hành (<span style="color:var(--muted)">V10</span>)</b>
      <div id="modeHint">Ở chế độ TỰ ĐỘNG, các nút điều khiển tay được khóa để tránh xung đột với thuật toán bảo vệ.</div>
    </div>
    <div class="seg">
      <button id="btnAuto" class="auto" onclick="setMode(false)">TỰ ĐỘNG</button>
      <button id="btnManual" class="manual" onclick="setMode(true)">THỦ CÔNG</button>
    </div>
  </section>

  <section class="grid-d">
    <div class="card">
      <div class="c-head"><span class="c-title">Máy bơm nước</span><span class="pin">V23 · V3 / V22</span></div>
      <div class="dev-state">
        <div>
          <div class="st-txt" id="stPump">--</div>
          <small style="color:var(--muted)">Relay GPIO 33</small>
        </div>
        <i class="dev-dot" id="dotPump"></i>
      </div>
      <div class="btns">
        <button class="btn g" id="bPumpOn" onclick="cmd('/api/pump?state=on','Đã bật máy bơm')">BẬT BƠM</button>
        <button class="btn r" id="bPumpOff" onclick="cmd('/api/pump?state=off','Đã tắt máy bơm')">TẮT BƠM</button>
      </div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Màn chắn</span><span class="pin">V12 · V8 / V9</span></div>
      <div class="dev-state">
        <div>
          <div class="st-txt" id="stRoof">--</div>
          <small style="color:var(--muted)" id="roofSpd">Tốc độ: --%</small>
        </div>
        <i class="dev-dot" id="dotRoof"></i>
      </div>
      <div class="rbar"><i id="roofBar"></i></div>
      <div class="btns tri">
        <button class="btn o" id="bRoofClose" onclick="cmd('/api/roof?action=close','Gửi lệnh đóng màn chắn')">ĐÓNG</button>
        <button class="btn s" id="bRoofStop" onclick="cmd('/api/roof?action=stop','Đã dừng màn chắn')">DỪNG</button>
        <button class="btn b" id="bRoofOpen" onclick="cmd('/api/roof?action=open','Gửi lệnh mở màn chắn')">MỞ</button>
      </div>
      <div class="limits">
        <span class="lim" id="limClose">CT Đóng (25): --</span>
        <span class="lim" id="limOpen">CT Mở (18): --</span>
      </div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Đèn chiếu cây</span><span class="pin">V18 · V19 / V20</span></div>
      <div class="dev-state">
        <div>
          <div class="st-txt" id="stLight">--</div>
          <small style="color:var(--muted)" id="lightThrHint">Ngưỡng auto: --%</small>
        </div>
        <i class="dev-dot" id="dotLight"></i>
      </div>
      <div class="btns">
        <button class="btn a" id="bLightOn" onclick="cmd('/api/light?state=on','Đã bật đèn chiếu cây')">BẬT ĐÈN</button>
        <button class="btn s" id="bLightOff" onclick="cmd('/api/light?state=off','Đã tắt đèn chiếu cây')">TẮT ĐÈN</button>
      </div>
    </div>
  </section>

  <section class="grid-2">
    <div class="card">
      <div class="c-head">
        <span class="c-title">Biểu đồ thời gian thực</span>
        <div class="tabs">
          <button class="tab active" id="tAir" onclick="setChartMode('air')">Nhiệt &amp; Ẩm KK</button>
          <button class="tab" id="tEnv" onclick="setChartMode('env')">Đất &amp; Ánh sáng</button>
        </div>
      </div>
      <div class="chart-box"><canvas id="chart"></canvas></div>
      <div class="legend" id="cLegend"></div>
    </div>

    <div class="card">
      <div class="c-head"><span class="c-title">Cài đặt ngưỡng tự động</span><span class="pin">NVS + Blynk</span></div>
      <div class="srow">
        <div class="srow-top"><label>Đất khô bật bơm (V4)</label><input type="number" id="nSoilOn" min="0" max="100" step="1"></div>
        <input type="range" id="rSoilOn" min="0" max="100" step="1">
      </div>
      <div class="srow">
        <div class="srow-top"><label>Đất ẩm tắt bơm (V5)</label><input type="number" id="nSoilOff" min="0" max="100" step="1"></div>
        <input type="range" id="rSoilOff" min="0" max="100" step="1">
      </div>
      <div class="srow">
        <div class="srow-top"><label>Ngưỡng mưa ADC (V6)</label><input type="number" id="nRain" min="0" max="4095" step="10"></div>
        <input type="range" id="rRain" min="0" max="4095" step="10">
        <div class="shints">ADC nhỏ hơn ngưỡng = đang mưa</div>
      </div>
      <div class="srow">
        <div class="srow-top"><label>Tốc độ màn chắn % (V7)</label><input type="number" id="nSpeed" min="10" max="100" step="1"></div>
        <input type="range" id="rSpeed" min="10" max="100" step="1">
      </div>
      <div class="srow">
        <div class="srow-top"><label>Ánh sáng bật đèn % (V21)</label><input type="number" id="nLightOn" min="0" max="100" step="1"></div>
        <input type="range" id="rLightOn" min="0" max="100" step="1">
        <div class="shints">0% = tắt auto đèn · 100% = luôn bật</div>
      </div>
      <div class="save-row">
        <span id="dirtyLbl" style="font-size:12px;color:var(--muted)">Đã đồng bộ với ESP32</span>
        <button class="btn g" id="btnSave" onclick="saveSettings()" style="padding:9px 16px">Lưu cài đặt</button>
      </div>
    </div>
  </section>

  <div class="sec-h"><h2>Hệ thống &amp; Kết nối</h2></div>
  <section class="card">
    <div class="sys-grid">
      <div class="kv"><span>Địa chỉ IP (V13)</span><b id="sysIp">--</b></div>
      <div class="kv"><span>Tên miền nội bộ</span><b>http://smartiot.local</b></div>
      <div class="kv"><span>WiFi SSID (V16)</span><b id="sysSsid">--</b></div>
      <div class="kv"><span>Cường độ sóng</span><b id="sysRssi">--</b></div>
      <div class="kv"><span>Trạng thái Blynk</span><b id="sysBlynk">--</b></div>
      <div class="kv"><span>Thời gian chạy</span><b id="sysUp">--</b></div>
      <div class="kv"><span>Bộ nhớ Heap trống</span><b id="sysHeap">--</b></div>
      <div class="kv" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div><span>WiFi AP (V17)</span><b>Cấu hình lại</b></div>
        <button class="btn r" style="padding:7px 10px;font-size:11.5px" onclick="openModal()">Reset WiFi</button>
      </div>
    </div>
  </section>
</main>

<div class="toast" id="toast"></div>
<div class="modal-bg" id="wifiModal">
  <div class="modal">
    <h3>Reset cấu hình WiFi?</h3>
    <p>ESP32 sẽ xóa WiFi đã lưu và phát lại mạng AP <b>SMART_SYSTEM_IOT_AP</b> (truy cập <b>192.168.4.1</b>) để cấu hình mạng mới.</p>
    <div class="btns">
      <button class="btn s" onclick="closeModal()">Hủy</button>
      <button class="btn r" onclick="doWifiReset()">Xác nhận reset</button>
    </div>
  </div>
</div>

<script>
const $ = id => document.getElementById(id);
const ARC = 220;
let chartMode = 'air';
let hist = [];
let dirty = false;
let busy = false;
let initHistDone = false;

(function initTheme(){
  const t = localStorage.getItem('iot-theme') || 'light';
  document.documentElement.dataset.theme = t;
  $('btnTheme').textContent = t === 'dark' ? '☀️' : '🌙';
})();
$('btnTheme').onclick = () => {
  const n = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = n;
  localStorage.setItem('iot-theme', n);
  $('btnTheme').textContent = n === 'dark' ? '☀️' : '🌙';
  drawChart();
};
$('btnRefresh').onclick = () => fetchState(false);

const pairs = [['SoilOn','soilOn'],['SoilOff','soilOff'],['Rain','rainThreshold'],['Speed','servoSpeed'],['LightOn','lightOn']];
pairs.forEach(([k]) => {
  const r = $('r'+k), n = $('n'+k);
  r.addEventListener('input', () => { n.value = r.value; setDirty(true); });
  n.addEventListener('input', () => {
    const v = Number(n.value);
    if (!Number.isNaN(v)) r.value = Math.min(Number(r.max), Math.max(Number(r.min), v));
    setDirty(true);
  });
});

function setDirty(v){
  dirty = v;
  $('dirtyLbl').textContent = v ? 'Có thay đổi chưa lưu' : 'Đã đồng bộ với ESP32';
  $('dirtyLbl').style.color = v ? 'var(--warn)' : 'var(--muted)';
}

function toast(msg, kind=''){
  const d = document.createElement('div');
  d.className = 't-item ' + kind;
  d.textContent = msg;
  $('toast').appendChild(d);
  setTimeout(() => d.remove(), 3200);
}

function setArc(id, pct, color){
  const p = Math.max(0, Math.min(100, pct));
  const el = $(id);
  el.style.strokeDashoffset = (ARC - (ARC * p / 100)).toFixed(1);
  el.style.stroke = color;
}

function setRainIcon(rain){
  $('rainIco').innerHTML = rain
    ? '<path d="M18 36h28a10 10 0 0 0 1-20 14 14 0 0 0-27-3A11 11 0 0 0 18 36z" fill="#38bdf8"/><path d="M22 42l-3 8M32 42l-3 8M42 42l-3 8" stroke="#0284c7" stroke-width="3.5" stroke-linecap="round"/>'
    : '<circle cx="32" cy="32" r="12" fill="#f59e0b"/><path d="M32 10v6M32 48v6M10 32h6M48 32h6M16.4 16.4l4.3 4.3M43.3 43.3l4.3 4.3M47.6 16.4l-4.3 4.3M20.7 43.3l-4.3 4.3" stroke="#f59e0b" stroke-width="3.5" stroke-linecap="round"/>';
}

function fmtUp(s){
  const d = Math.floor(s/86400), h = Math.floor((s%86400)/3600), m = Math.floor((s%3600)/60), sec = s%60;
  return (d?d+'n ':'') + String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(sec).padStart(2,'0');
}

function vpdKpa(t, rh){
  const es = 0.6108 * Math.exp((17.27 * t) / (t + 237.3));
  return Math.max(0, es * (1 - Math.max(0, Math.min(100, rh)) / 100));
}

function render(s){
  // Header pills
  const pEsp = $('pEsp'); pEsp.className = 'pill ok'; pEsp.querySelector('span').textContent = 'ESP32 Online';
  const pWifi = $('pWifi');
  pWifi.className = 'pill ' + (s.wifi.connected ? 'ok' : 'err');
  pWifi.querySelector('span').textContent = s.wifi.connected ? (s.wifi.ssid + ' · ' + s.wifi.rssi + ' dBm') : 'WiFi mất kết nối';
  const pBlynk = $('pBlynk');
  pBlynk.className = 'pill ' + (s.blynk.connected ? 'ok' : 'warn');
  pBlynk.querySelector('span').textContent = s.blynk.connected ? 'Blynk Online' : (s.blynk.enabled ? 'Blynk Offline' : 'Blynk Tắt');

  // Auto Banner
  const bn = $('autoBanner');
  bn.className = 'banner ' + (s.auto.level || 'ok');
  $('autoTitle').textContent = s.auto.title;
  $('autoDetail').textContent = s.auto.detail;
  $('autoTag').textContent = s.manual ? 'THỦ CÔNG' : 'TỰ ĐỘNG';

  // Sensors
  const d = s.sensors, cfg = s.settings;
  if (d.dhtValid){
    $('vTemp').textContent = d.tempC.toFixed(1);
    const tc = d.tempC > s.tempHot ? '#ef4444' : (d.tempC >= 32 ? '#f59e0b' : '#10b981');
    setArc('gTemp', (d.tempC / 50) * 100, tc);
    const tt = $('tempTag');
    tt.textContent = d.tempC > s.tempHot ? 'NẮNG NÓNG' : (d.tempC >= 32 ? 'HƠI NÓNG' : 'ỔN ĐỊNH');
    tt.className = 'sbadge ' + (d.tempC > s.tempHot ? 'err' : (d.tempC >= 32 ? 'warn' : 'ok'));
    $('vHumi').textContent = d.airHumi.toFixed(1);
    setArc('gHumi', d.airHumi, '#0ea5e9');
    const vpd = vpdKpa(d.tempC, d.airHumi);
    const vp = $('vpdVal'); vp.textContent = 'VPD: ' + vpd.toFixed(2) + ' kPa';
    vp.className = 'sbadge ' + ((vpd >= 0.4 && vpd <= 1.6) ? 'ok' : 'warn');
  } else {
    $('vTemp').textContent = '--.-'; $('vHumi').textContent = '--.-';
    setArc('gTemp', 0, '#ef4444'); setArc('gHumi', 0, '#ef4444');
    $('tempTag').textContent = 'LỖI DHT22'; $('tempTag').className = 'sbadge err';
    $('vpdVal').textContent = 'VPD: --';
  }
  $('tempLim').textContent = 'Nóng >' + s.tempHot.toFixed(0) + '°C';

  $('vSoil').textContent = d.soilPct.toFixed(1);
  const sc = d.soilPct < cfg.soilOn ? '#ef4444' : (d.soilPct >= cfg.soilOff ? '#0ea5e9' : '#10b981');
  setArc('gSoil', d.soilPct, sc);
  $('soilRaw').textContent = 'ADC: ' + d.soilRaw;
  $('soilLim').textContent = cfg.soilOn.toFixed(0) + '–' + cfg.soilOff.toFixed(0) + '%';

  $('vLight').textContent = d.lightPct.toFixed(0);
  const lowL = cfg.lightOn > 0 && d.lightPct <= cfg.lightOn;
  setArc('gLight', d.lightPct, s.lightOn ? '#f59e0b' : (lowL ? '#ef4444' : '#10b981'));
  const lt = $('lightTag');
  if (s.lightOn){ lt.textContent = 'BẬT ĐÈN'; lt.className = 'sbadge warn'; }
  else if (lowL){ lt.textContent = 'CẦN ĐÈN'; lt.className = 'sbadge err'; }
  else { lt.textContent = 'ĐỦ SÁNG'; lt.className = 'sbadge ok'; }
  $('lightRaw').textContent = 'ADC: ' + d.lightRaw;

  setRainIcon(d.isRaining);
  $('vRain').textContent = d.isRaining ? 'ĐANG MƯA!' : 'KHÔNG MƯA';
  $('vRain').style.color = d.isRaining ? '#0ea5e9' : '#10b981';
  $('rainRaw').textContent = 'ADC: ' + d.rainRaw;
  $('rainLim').textContent = 'Ngưỡng <' + cfg.rainThreshold;

  // Mode
  $('btnAuto').className = !s.manual ? 'active auto' : '';
  $('btnManual').className = s.manual ? 'active manual' : '';
  $('modeHint').textContent = s.manual
    ? 'Đang ở chế độ THỦ CÔNG: đã mở khóa nút điều khiển tay cho bơm, đèn và màn chắn.'
    : 'Ở chế độ TỰ ĐỘNG, các nút điều khiển tay được khóa để tránh xung đột với thuật toán bảo vệ.';
  ['bPumpOn','bPumpOff','bRoofClose','bRoofStop','bRoofOpen','bLightOn','bLightOff'].forEach(id => {
    $(id).disabled = !s.manual;
  });

  // Pump
  $('stPump').textContent = s.pumpOn ? 'ĐANG BẬT' : 'ĐANG TẮT';
  $('stPump').style.color = s.pumpOn ? '#10b981' : 'var(--muted)';
  $('dotPump').className = 'dev-dot' + (s.pumpOn ? ' on-green' : '');

  // Roof
  const rMap = {
    open:['ĐÃ MỞ','#10b981','on-green',100,'#10b981'],
    closed:['ĐÃ ĐÓNG','#f97316','on-orange',100,'#f97316'],
    opening:['ĐANG MỞ...','#0ea5e9','on-blue',65,'#0ea5e9'],
    closing:['ĐANG ĐÓNG...','#f59e0b','on-amber',65,'#f59e0b'],
    stopped:['TẠM DỪNG','var(--muted)','',50,'#94a3b8']
  };
  const rm = rMap[s.roof.state] || rMap.open;
  $('stRoof').textContent = rm[0];
  $('stRoof').style.color = rm[1];
  $('dotRoof').className = 'dev-dot ' + rm[2];
  $('roofBar').style.width = rm[3] + '%';
  $('roofBar').style.background = rm[4];
  $('roofSpd').textContent = 'Tốc độ: ' + cfg.servoSpeed + '%';
  $('limClose').textContent = 'CT Đóng (25): ' + (s.roof.limitClose ? 'CHẠM (0)' : 'HỞ (1)');
  $('limClose').className = 'lim' + (s.roof.limitClose ? ' hit' : '');
  $('limOpen').textContent = 'CT Mở (18): ' + (s.roof.limitOpen ? 'CHẠM (0)' : 'HỞ (1)');
  $('limOpen').className = 'lim' + (s.roof.limitOpen ? ' hit' : '');

  // Light
  $('stLight').textContent = s.lightOn ? 'ĐANG BẬT' : 'ĐANG TẮT';
  $('stLight').style.color = s.lightOn ? '#f59e0b' : 'var(--muted)';
  $('dotLight').className = 'dev-dot' + (s.lightOn ? ' on-amber' : '');
  $('lightThrHint').textContent = cfg.lightOn <= 0 ? 'Auto đèn: TẮT' : (cfg.lightOn >= 100 ? 'Auto đèn: LUÔN BẬT' : ('Auto bật ≤ ' + cfg.lightOn.toFixed(0) + '%'));

  // Sliders (do not overwrite while user editing)
  if (!dirty){
    pairs.forEach(([k, f]) => {
      const val = Math.round(cfg[f]);
      $('r'+k).value = val;
      $('n'+k).value = val;
    });
  }

  // System
  $('sysIp').textContent = s.wifi.ip;
  $('sysSsid').textContent = s.wifi.connected ? s.wifi.ssid : 'Chưa kết nối';
  $('sysRssi').textContent = s.wifi.connected ? (s.wifi.rssi + ' dBm') : '--';
  $('sysBlynk').textContent = s.blynk.connected ? 'Đã kết nối' : (s.blynk.enabled ? 'Mất kết nối / Limit' : 'Đang tắt');
  $('sysBlynk').style.color = s.blynk.connected ? '#10b981' : '#f59e0b';
  $('sysUp').textContent = fmtUp(s.sys.uptimeSec);
  $('sysHeap').textContent = Math.round(s.sys.freeHeap / 1024) + ' KB';

  // History
  if (Array.isArray(s.history) && s.history.length){
    hist = s.history.slice(-120);
  } else if (s.hasSensorData){
    hist.push({t:d.tempC, h:d.airHumi, s:d.soilPct, l:d.lightPct, v:d.dhtValid, u:s.sys.uptimeSec});
    if (hist.length > 120) hist.shift();
  }
  drawChart();
  $('lastUpd').textContent = 'Cập nhật lúc ' + new Date().toLocaleTimeString('vi-VN');
}

function setChartMode(m){
  chartMode = m;
  $('tAir').className = 'tab' + (m === 'air' ? ' active' : '');
  $('tEnv').className = 'tab' + (m === 'env' ? ' active' : '');
  drawChart();
}

function drawChart(){
  const cv = $('chart'), ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 500, h = cv.clientHeight || 220;
  cv.width = w * dpr; cv.height = h * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  const dark = document.documentElement.dataset.theme === 'dark';
  const gridCol = dark ? '#293548' : '#e2e8f0';
  const txtCol = dark ? '#94a3b8' : '#64748b';
  const padL = 34, padR = 12, padT = 12, padB = 22;
  const pw = w - padL - padR, ph = h - padT - padB;

  const series = chartMode === 'air'
    ? [{k:'t',label:'Nhiệt độ (°C)',col:'#ef4444',max:50},{k:'h',label:'Độ ẩm KK (%)',col:'#0ea5e9',max:100}]
    : [{k:'s',label:'Độ ẩm đất (%)',col:'#10b981',max:100},{k:'l',label:'Ánh sáng (%)',col:'#f59e0b',max:100}];
  $('cLegend').innerHTML = series.map(x => `<span><i style="background:${x.col}"></i>${x.label}</span>`).join('');

  ctx.strokeStyle = gridCol; ctx.lineWidth = 1; ctx.fillStyle = txtCol; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++){
    const y = padT + ph * (i / 4);
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
    ctx.fillText(String(Math.round(100 - i * 25)), padL - 6, y + 4);
  }
  if (hist.length < 2){
    ctx.textAlign = 'center'; ctx.fillText('Đang thu thập dữ liệu biểu đồ...', padL + pw/2, padT + ph/2);
    return;
  }
  series.forEach(sr => {
    ctx.beginPath(); ctx.strokeStyle = sr.col; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
    let started = false;
    hist.forEach((p, idx) => {
      if ((sr.k === 't' || sr.k === 'h') && !p.v){ started = false; return; }
      const x = padL + pw * (idx / (hist.length - 1));
      const norm = Math.max(0, Math.min(1, p[sr.k] / sr.max));
      const y = padT + ph * (1 - norm);
      if (!started){ ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
  });
  ctx.textAlign = 'left'; ctx.fillStyle = txtCol;
  ctx.fillText('Trước', padL, h - 5);
  ctx.textAlign = 'right'; ctx.fillText('Hiện tại (' + hist.length + ' mẫu)', w - padR, h - 5);
}

async function fetchState(withHist){
  if (busy) return;
  busy = true;
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), 3500);
  try {
    const res = await fetch('/api/state' + (withHist ? '?hist=1' : ''), {signal: ctrl.signal, cache:'no-store'});
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    render(data);
    if (withHist) initHistDone = true;
  } catch (e) {
    const pEsp = $('pEsp'); pEsp.className = 'pill err'; pEsp.querySelector('span').textContent = 'Mất kết nối';
  } finally {
    clearTimeout(tm);
    busy = false;
  }
}

async function cmd(url, okMsg){
  try {
    const res = await fetch(url, {method:'POST'});
    const data = await res.json();
    if (!res.ok){ toast(data.error || 'Thao tác thất bại', 'err'); return; }
    render(data);
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast('Không gửi được lệnh tới ESP32', 'err');
  }
}

function setMode(manual){
  cmd('/api/mode?manual=' + (manual ? '1' : '0'),
      manual ? 'Đã chuyển sang chế độ THỦ CÔNG' : 'Đã chuyển sang chế độ TỰ ĐỘNG');
}

async function saveSettings(){
  const soilOn = Number($('nSoilOn').value);
  const soilOff = Number($('nSoilOff').value);
  if (soilOn > soilOff){
    toast('Lưu ý: Ngưỡng bật bơm đang lớn hơn ngưỡng tắt bơm!', 'warn');
  }
  const q = new URLSearchParams({
    soilOn: $('nSoilOn').value,
    soilOff: $('nSoilOff').value,
    rainThreshold: $('nRain').value,
    servoSpeed: $('nSpeed').value,
    lightOn: $('nLightOn').value
  });
  try {
    const res = await fetch('/api/settings?' + q.toString(), {method:'POST'});
    const data = await res.json();
    if (!res.ok){ toast(data.error || 'Lưu thất bại', 'err'); return; }
    setDirty(false);
    render(data);
    toast('Đã lưu cài đặt vào ESP32 (NVS)');
  } catch (e) {
    toast('Lỗi khi lưu cài đặt', 'err');
  }
}

function openModal(){ $('wifiModal').classList.add('open'); }
function closeModal(){ $('wifiModal').classList.remove('open'); }
async function doWifiReset(){
  closeModal();
  try {
    await fetch('/api/wifi/reset', {method:'POST'});
    toast('ESP32 đang phát AP SMART_SYSTEM_IOT_AP', 'warn');
  } catch (e) {
    toast('Đã gửi yêu cầu reset WiFi', 'warn');
  }
}

window.addEventListener('resize', drawChart);
document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchState(!initHistDone); });
fetchState(true);
setInterval(() => { if (!document.hidden) fetchState(false); }, 1500);
</script>
</body>
</html>)rawliteral";
} // namespace

LocalWebServer::LocalWebServer(uint16_t port)
    : _server(port),
      _running(false),
      _routesRegistered(false),
      _histHead(0),
      _histCount(0),
      _lastHistMs(0) {}

void LocalWebServer::configure(const WebCallbacks& callbacks) {
    _cb = callbacks;
}

void LocalWebServer::registerRoutes() {
    if (_routesRegistered) {
        return;
    }
    _server.on("/", HTTP_GET, [this]() { handleRoot(); });
    _server.on("/api/state", HTTP_GET, [this]() { handleGetState(); });
    _server.on("/api/mode", HTTP_POST, [this]() { handlePostMode(); });
    _server.on("/api/pump", HTTP_POST, [this]() { handlePostPump(); });
    _server.on("/api/light", HTTP_POST, [this]() { handlePostLight(); });
    _server.on("/api/roof", HTTP_POST, [this]() { handlePostRoof(); });
    _server.on("/api/settings", HTTP_POST, [this]() { handlePostSettings(); });
    _server.on("/api/wifi/reset", HTTP_POST, [this]() { handlePostWifiReset(); });
    _server.onNotFound([this]() { handleNotFound(); });
    _routesRegistered = true;
}

void LocalWebServer::start() {
    if (_running) {
        return;
    }
    registerRoutes();
    _server.begin();
    _running = true;
    Serial.println("[WEB] Local dashboard san sang tai http://" + WiFi.localIP().toString());
}

void LocalWebServer::stop() {
    if (!_running) {
        return;
    }
    _server.stop();
    _running = false;
    Serial.println("[WEB] Da tam dung web server noi bo.");
}

void LocalWebServer::handle() {
    if (!_running) {
        return;
    }
    _server.handleClient();
}

void LocalWebServer::recordHistory(const SensorData& data) {
    unsigned long now = millis();
    if (_histCount > 0 && (now - _lastHistMs < HISTORY_INTERVAL_MS)) {
        return;
    }
    _lastHistMs = now;

    HistoryPoint& p = _history[_histHead];
    p.tempC     = data.tempC;
    p.airHumi   = data.airHumi;
    p.soilPct   = data.soilPercent;
    p.lightPct  = data.lightPercent;
    p.dhtValid  = data.dhtValid;
    p.uptimeSec = now / 1000UL;

    _histHead = (_histHead + 1) % HISTORY_CAPACITY;
    if (_histCount < HISTORY_CAPACITY) {
        _histCount++;
    }
}

bool LocalWebServer::parseBoolParam(const String& raw, bool& out) {
    String v = raw;
    v.trim();
    v.toLowerCase();
    if (v == "1" || v == "true" || v == "on" || v == "manual") {
        out = true;
        return true;
    }
    if (v == "0" || v == "false" || v == "off" || v == "auto") {
        out = false;
        return true;
    }
    return false;
}

String LocalWebServer::jsonEscape(const String& s) {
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

const char* LocalWebServer::roofStateKey(RoofState state) {
    switch (state) {
        case RoofState::CLOSED:      return "closed";
        case RoofState::CLOSING:     return "closing";
        case RoofState::OPENING:     return "opening";
        case RoofState::STOPPED_MID: return "stopped";
        case RoofState::OPEN:
        default:                     return "open";
    }
}

String LocalWebServer::buildStateJson(bool includeHistory, const char* message) const {
    if (!_cb.getSnapshot) {
        return String("{\"error\":\"Server chua duoc cau hinh\"}");
    }

    WebSnapshot s = _cb.getSnapshot();
    const bool isRaining = (s.data.rainRaw < s.settings.rainThreshold);

    String j;
    j.reserve(includeHistory ? 2400 : 760);

    j += "{";
    if (message && strlen(message) > 0) {
        j += "\"message\":\"" + jsonEscape(String(message)) + "\",";
    }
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

    if (includeHistory) {
        j += ",\"history\":[";
        size_t start = (_histCount < HISTORY_CAPACITY) ? 0 : _histHead;
        for (size_t i = 0; i < _histCount; i++) {
            if (i > 0) j += ",";
            const HistoryPoint& p = _history[(start + i) % HISTORY_CAPACITY];
            j += "{\"t\":" + String(p.tempC, 1) +
                 ",\"h\":" + String(p.airHumi, 1) +
                 ",\"s\":" + String(p.soilPct, 1) +
                 ",\"l\":" + String(p.lightPct, 1) +
                 ",\"v\":" + (p.dhtValid ? "true" : "false") +
                 ",\"u\":" + String(p.uptimeSec) + "}";
        }
        j += "]";
    }

    j += "}";
    return j;
}

void LocalWebServer::sendJsonState(bool includeHistory, const char* message) {
    _server.sendHeader("Cache-Control", "no-store");
    _server.send(200, "application/json; charset=utf-8", buildStateJson(includeHistory, message));
}

void LocalWebServer::sendJsonError(int code, const char* message) {
    String body = "{\"error\":\"" + jsonEscape(String(message)) + "\"}";
    _server.sendHeader("Cache-Control", "no-store");
    _server.send(code, "application/json; charset=utf-8", body);
}

void LocalWebServer::handleRoot() {
    _server.sendHeader("Cache-Control", "no-cache");
    _server.send_P(200, "text/html; charset=utf-8", DASHBOARD_HTML);
}

void LocalWebServer::handleGetState() {
    const bool includeHist = _server.hasArg("hist") && _server.arg("hist") == "1";
    sendJsonState(includeHist);
}

void LocalWebServer::handlePostMode() {
    if (!_cb.setMode) {
        sendJsonError(500, "Chua cau hinh ham chuyen che do");
        return;
    }

    bool manual = false;
    String raw = _server.hasArg("manual") ? _server.arg("manual")
               : (_server.hasArg("mode") ? _server.arg("mode") : "");
    if (!parseBoolParam(raw, manual)) {
        sendJsonError(400, "Tham so manual/mode khong hop le");
        return;
    }

    _cb.setMode(manual);
    sendJsonState(false, manual ? "THU CONG" : "TU DONG");
}

void LocalWebServer::handlePostPump() {
    if (!_cb.setPump) {
        sendJsonError(500, "Chua cau hinh dieu khien bom");
        return;
    }

    bool on = false;
    if (!_server.hasArg("state") || !parseBoolParam(_server.arg("state"), on)) {
        sendJsonError(400, "Tham so state phai la on/off");
        return;
    }

    String err;
    if (!_cb.setPump(on, err)) {
        sendJsonError(409, err.isEmpty() ? "Khong the dieu khien bom luc nay" : err.c_str());
        return;
    }
    sendJsonState();
}

void LocalWebServer::handlePostLight() {
    if (!_cb.setLight) {
        sendJsonError(500, "Chua cau hinh dieu khien den");
        return;
    }

    bool on = false;
    if (!_server.hasArg("state") || !parseBoolParam(_server.arg("state"), on)) {
        sendJsonError(400, "Tham so state phai la on/off");
        return;
    }

    String err;
    if (!_cb.setLight(on, err)) {
        sendJsonError(409, err.isEmpty() ? "Khong the dieu khien den luc nay" : err.c_str());
        return;
    }
    sendJsonState();
}

void LocalWebServer::handlePostRoof() {
    if (!_cb.controlRoof) {
        sendJsonError(500, "Chua cau hinh dieu khien man chan");
        return;
    }

    if (!_server.hasArg("action")) {
        sendJsonError(400, "Thieu tham so action (open/close/stop)");
        return;
    }

    String action = _server.arg("action");
    action.trim();
    action.toLowerCase();
    if (action != "open" && action != "close" && action != "stop") {
        sendJsonError(400, "Tham so action phai la open, close hoac stop");
        return;
    }

    String err;
    if (!_cb.controlRoof(action, err)) {
        sendJsonError(409, err.isEmpty() ? "Khong the dieu khien man chan luc nay" : err.c_str());
        return;
    }
    sendJsonState();
}

void LocalWebServer::handlePostSettings() {
    if (!_cb.updateSettings || !_cb.getSnapshot) {
        sendJsonError(500, "Chua cau hinh luu cai dat");
        return;
    }

    SystemSettings next = _cb.getSnapshot().settings;
    if (_server.hasArg("soilOn")) {
        float v = _server.arg("soilOn").toFloat();
        if (!isnan(v)) next.soilOnThreshold = constrain(v, 0.0f, 100.0f);
    }
    if (_server.hasArg("soilOff")) {
        float v = _server.arg("soilOff").toFloat();
        if (!isnan(v)) next.soilOffThreshold = constrain(v, 0.0f, 100.0f);
    }
    if (_server.hasArg("rainThreshold")) {
        next.rainThreshold = constrain(_server.arg("rainThreshold").toInt(), 0, 4095);
    }
    if (_server.hasArg("servoSpeed")) {
        next.servoSpeed = constrain(_server.arg("servoSpeed").toInt(),
                                    ServoCfg::MIN_SPEED_PCT,
                                    ServoCfg::MAX_SPEED_PCT);
    }
    if (_server.hasArg("lightOn")) {
        float v = _server.arg("lightOn").toFloat();
        if (!isnan(v)) {
            next.lightOnThreshold = constrain(v,
                                              SensorCfg::MIN_LIGHT_ON_PCT,
                                              SensorCfg::MAX_LIGHT_ON_PCT);
        }
    }

    String err;
    if (!_cb.updateSettings(next, err)) {
        sendJsonError(400, err.isEmpty() ? "Khong luu duoc cai dat" : err.c_str());
        return;
    }
    sendJsonState(false, "Da luu cai dat");
}

void LocalWebServer::handlePostWifiReset() {
    _server.sendHeader("Cache-Control", "no-store");
    _server.send(200, "application/json; charset=utf-8", "{\"ok\":true,\"message\":\"Dang chuyen sang AP cau hinh\"}");
    if (_cb.resetWifi) {
        _cb.resetWifi();
    }
}

void LocalWebServer::handleNotFound() {
    if (_server.uri().startsWith("/api/")) {
        sendJsonError(404, "Endpoint khong ton tai");
        return;
    }
    _server.sendHeader("Location", "/", true);
    _server.send(302, "text/plain", "");
}
