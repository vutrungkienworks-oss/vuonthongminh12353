(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const appState = {
    latest: null,
    chartMode: 'air',
    chartWindow: '1h',
    history: [],
    hoverIndex: -1,
    settingsDirty: false,
    sse: null,
    sseConnected: false,
    pollTimer: null,
    lastToastCmdIds: new Set(),
    modalTrigger: null,
  };

  const SETTING_FIELDS = [
    ['SoilOn', 'soilOn'],
    ['SoilOff', 'soilOff'],
    ['Rain', 'rainThreshold'],
    ['Speed', 'servoSpeed'],
    ['LightOn', 'lightOn'],
  ];

  // -------------------- Theme (Industrial Dark default) --------------------
  function applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem('gh-render-theme', resolved);
    $('icoSun').hidden = resolved === 'light';
    $('icoMoon').hidden = resolved === 'dark';
    const meta = $('metaThemeColor');
    if (meta) meta.content = resolved === 'dark' ? '#12161b' : '#ffffff';
    drawChart();
  }

  applyTheme(localStorage.getItem('gh-render-theme') || 'dark');

  $('btnTheme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });

  // -------------------- Toast (pause auto-dismiss when tab hidden) --------------------
  function showToast(message, tone = 'ok') {
    const region = $('toastRegion');
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.tone = tone;
    el.textContent = message;
    region.appendChild(el);

    let remaining = 3400;
    let startedAt = Date.now();
    let timer = null;

    const dismiss = () => {
      document.removeEventListener('visibilitychange', onVis);
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 260);
    };

    const schedule = () => {
      startedAt = Date.now();
      timer = setTimeout(dismiss, remaining);
    };

    const onVis = () => {
      if (document.hidden) {
        clearTimeout(timer);
        remaining = Math.max(600, remaining - (Date.now() - startedAt));
      } else {
        schedule();
      }
    };

    document.addEventListener('visibilitychange', onVis);
    schedule();
  }

  // -------------------- Formatting helpers --------------------
  function fmtNum(n, digits = 1) {
    return Number(n).toFixed(digits).replace('.', ',');
  }

  function fmtUptime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    return (d ? `${d}n ` : '') +
      `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function fmtClock(ts) {
    if (!ts) return '--';
    return new Date(ts).toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function fmtAgo(ms) {
    if (ms === null || ms === undefined) return 'Chưa có tín hiệu';
    const sec = Math.floor(ms / 1000);
    if (sec < 3) return 'Vừa xong';
    if (sec < 60) return `${sec} giây trước`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} phút trước`;
    const hr = Math.floor(min / 60);
    return `${hr} giờ trước`;
  }

  function calcVpdKpa(tempC, rhPct) {
    const es = 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3));
    const clampedRh = Math.max(0, Math.min(100, rhPct));
    return Math.max(0, es * (1 - clampedRh / 100));
  }

  function setBar(id, pct, colorVar) {
    const el = $(id);
    if (!el) return;
    const ratio = Math.max(0, Math.min(1, pct / 100));
    el.style.transform = `scaleX(${ratio.toFixed(4)})`;
    if (colorVar) el.style.backgroundColor = `var(${colorVar})`;
  }

  function setPill(id, tone, text) {
    const el = $(id);
    if (!el) return;
    el.dataset.tone = tone;
    const span = el.querySelector('span');
    if (span) span.textContent = text;
  }

  // -------------------- Render full UI from server snapshot --------------------
  function render(state) {
    if (!state) return;
    appState.latest = state;

    const cloud = state.cloud || {};
    const online = Boolean(cloud.deviceOnline);
    const hasSync = Boolean(cloud.hasReceivedSync);
    const d = state.sensors || {};
    const cfg = state.settings || {};

    document.body.classList.toggle('is-offline', !online);

    // Header pills
    setPill('pillServer', appState.sseConnected ? 'ok' : 'warn',
      appState.sseConnected ? 'Render: trực tuyến' : 'Render: đồng bộ HTTP');

    if (online) {
      setPill('pillEsp', 'ok', 'ESP32: Online');
    } else if (hasSync) {
      setPill('pillEsp', 'danger', 'ESP32: Ngoại tuyến');
    } else {
      setPill('pillEsp', 'warn', 'ESP32: Chờ kết nối');
    }

    if (online && state.wifi && state.wifi.connected) {
      setPill('pillWifi', 'ok', `${state.wifi.ssid || 'WiFi'} · ${state.wifi.rssi} dBm`);
    } else {
      setPill('pillWifi', hasSync ? 'danger' : 'muted', 'WiFi: --');
    }

    if (online && state.blynk) {
      setPill(
        'pillBlynk',
        state.blynk.connected ? 'ok' : 'warn',
        state.blynk.connected ? 'Blynk: Online' : (state.blynk.enabled ? 'Blynk: Offline' : 'Blynk: Tắt')
      );
    } else {
      setPill('pillBlynk', 'muted', 'Blynk: --');
    }

    // Banner
    const banner = $('autoBanner');
    if (!hasSync) {
      banner.dataset.level = 'info';
      $('autoTitle').textContent = 'Máy chủ Render đã sẵn sàng — chờ ESP32 đồng bộ';
      $('autoDetail').textContent = 'Hãy nạp firmware đã cấu hình URL Render và DEVICE_API_KEY cho ESP32. Dữ liệu sẽ tự xuất hiện ngay khi gói đầu tiên gửi lên.';
      $('autoTag').textContent = 'CHỜ ESP32';
    } else if (!online) {
      banner.dataset.level = 'danger';
      $('autoTitle').textContent = 'Mất tín hiệu ESP32 trên máy chủ Render';
      $('autoDetail').textContent = `Nhịp cuối nhận lúc ${fmtClock(cloud.lastSeenMs)} (${fmtAgo(cloud.lastSeenAgoMs)}). Dữ liệu bên dưới là giá trị gần nhất; bạn có thể điều khiển qua Web nội bộ LAN nếu đang cùng mạng WiFi.`;
      $('autoTag').textContent = 'NGOẠI TUYẾN';
    } else {
      banner.dataset.level = state.auto?.level || 'ok';
      $('autoTitle').textContent = state.auto?.title || 'HỆ THỐNG ỔN ĐỊNH';
      $('autoDetail').textContent = state.auto?.detail || '';
      $('autoTag').textContent = state.manual ? 'THỦ CÔNG' : 'TỰ ĐỘNG';
    }

    $('lastSyncText').textContent = hasSync
      ? `Nhịp cuối: ${fmtClock(cloud.lastSeenMs)} (${fmtAgo(cloud.lastSeenAgoMs)})`
      : 'Chưa có nhịp đồng bộ';

    const lanUrl = (state.wifi && state.wifi.ip && state.wifi.ip !== '0.0.0.0')
      ? `http://${state.wifi.ip}`
      : 'http://smartiot.local';
    $('lanFallbackLink').href = lanUrl;

    // Sensors
    const tempHot = Number(state.tempHot) || 36;
    $('tempLim').textContent = `Ngưỡng nóng >${Math.round(tempHot)} °C`;
    $('sensorStamp').textContent = hasSync
      ? (online ? `Cập nhật lúc ${fmtClock(cloud.lastSeenMs)}` : `Giá trị cuối lúc ${fmtClock(cloud.lastSeenMs)}`)
      : 'Đợi dữ liệu từ ESP32';

    if (hasSync && d.dhtValid) {
      $('vTemp').textContent = fmtNum(d.tempC, 1);
      const tempTone = d.tempC > tempHot ? 'danger' : (d.tempC >= 32 ? 'warn' : 'ok');
      const tempColor = tempTone === 'danger' ? '--danger' : (tempTone === 'warn' ? '--warn' : '--accent');
      setBar('barTemp', (d.tempC / 50) * 100, tempColor);
      const tt = $('tempTag');
      tt.dataset.tone = tempTone;
      tt.textContent = tempTone === 'danger' ? 'Nắng nóng' : (tempTone === 'warn' ? 'Hơi nóng' : 'Ổn định');

      $('vHumi').textContent = fmtNum(d.airHumi, 1);
      setBar('barHumi', d.airHumi, '--info');
      const vpd = calcVpdKpa(d.tempC, d.airHumi);
      const vp = $('vpdVal');
      vp.textContent = `VPD: ${fmtNum(vpd, 2)} kPa`;
      vp.dataset.tone = (vpd >= 0.4 && vpd <= 1.6) ? 'ok' : 'warn';
    } else if (hasSync) {
      $('vTemp').textContent = '--,-';
      $('vHumi').textContent = '--,-';
      setBar('barTemp', 0, '--danger');
      setBar('barHumi', 0, '--danger');
      $('tempTag').dataset.tone = 'danger';
      $('tempTag').textContent = 'Lỗi DHT22';
      $('vpdVal').dataset.tone = 'muted';
      $('vpdVal').textContent = 'VPD: --';
    }

    if (hasSync) {
      $('vSoil').textContent = fmtNum(d.soilPct, 1);
      const soilColor = d.soilPct < cfg.soilOn ? '--danger' : (d.soilPct >= cfg.soilOff ? '--info' : '--accent');
      setBar('barSoil', d.soilPct, soilColor);
      $('soilRaw').textContent = `ADC: ${d.soilRaw}`;
      $('soilLim').textContent = `Tưới ${Math.round(cfg.soilOn)}–${Math.round(cfg.soilOff)} %`;

      $('vLight').textContent = String(Math.round(d.lightPct));
      const lowLight = cfg.lightOn > 0 && d.lightPct <= cfg.lightOn;
      const lightColor = state.lightOn ? '--warn' : (lowLight ? '--danger' : '--accent');
      setBar('barLight', d.lightPct, lightColor);
      const lt = $('lightTag');
      if (state.lightOn) {
        lt.dataset.tone = 'warn';
        lt.textContent = 'Đang bật đèn';
      } else if (lowLight) {
        lt.dataset.tone = 'danger';
        lt.textContent = 'Thiếu sáng';
      } else {
        lt.dataset.tone = 'ok';
        lt.textContent = 'Đủ sáng';
      }
      $('lightRaw').textContent = `ADC: ${d.lightRaw}`;

      const raining = Boolean(d.isRaining);
      $('rainIcon').dataset.rain = String(raining);
      $('rainIcon').innerHTML = raining
        ? '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 17h12.5a4.5 4.5 0 0 0 .5-8.97A6.5 6.5 0 0 0 8.5 6.8 5 5 0 0 0 8 17z"/><path d="M10 20.5L8.5 24M15 20.5L13.5 24M20 20.5L18.5 24"/></svg>'
        : '<svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="14" cy="14" r="5"/><path d="M14 3v2.5M14 22.5V25M3 14h2.5M22.5 14H25M6.2 6.2l1.8 1.8M20 20l1.8 1.8M21.8 6.2L20 8M8 20l-1.8 1.8"/></svg>';
      $('vRain').textContent = raining ? 'Đang mưa' : 'Không mưa';
      $('vRain').style.color = raining ? 'var(--info)' : 'var(--accent)';
      $('rainSub').textContent = raining ? 'Tự tắt bơm; đóng mái nếu đất ẩm cao' : 'Trời khô ráo';
      $('rainRaw').textContent = `ADC: ${d.rainRaw}`;
      $('rainLim').textContent = `Mưa <${cfg.rainThreshold}`;
    }

    // Mode & Controls
    const isManual = Boolean(state.manual);
    $('modeSegment').dataset.mode = isManual ? 'manual' : 'auto';
    $('btnAuto').setAttribute('aria-pressed', String(!isManual));
    $('btnManual').setAttribute('aria-pressed', String(isManual));
    $('btnAuto').disabled = !online;
    $('btnManual').disabled = !online;

    $('modeHint').textContent = !online
      ? 'ESP32 đang ngoại tuyến nên tạm khóa gửi lệnh điều khiển từ xa.'
      : (isManual
          ? 'Đang ở chế độ Thủ công: các nút bật/tắt bơm, đèn và đóng/mở màn chắn đã được mở khóa.'
          : 'Ở chế độ Tự động, các nút điều khiển tay được khóa để bảo vệ thuật toán chống nắng, chống úng và tưới theo ngưỡng.');

    const canManualControl = online && isManual;
    ['bPumpOn', 'bPumpOff', 'bRoofClose', 'bRoofStop', 'bRoofOpen', 'bLightOn', 'bLightOff'].forEach((id) => {
      $(id).disabled = !canManualControl;
    });
    $('btnSaveSettings').disabled = !online;
    $('btnOpenWifiModal').disabled = !online;

    // Queue indicator
    const pendingCount = Number(cloud.pendingCount) || 0;
    $('queueIndicator').textContent = pendingCount > 0
      ? `Đang chờ ESP32 thực thi: ${pendingCount} lệnh`
      : 'Hàng đợi lệnh: 0';

    // Pump card
    const pumpOn = Boolean(state.pumpOn);
    $('stPump').textContent = pumpOn ? 'Đang bật' : 'Đang tắt';
    $('chipPump').textContent = pumpOn ? 'ĐANG BẬT' : 'ĐANG TẮT';
    $('chipPump').dataset.tone = pumpOn ? 'ok' : 'muted';
    $('dotPump').dataset.tone = pumpOn ? 'ok' : 'muted';

    // Roof card
    const roofMap = {
      open: { txt: 'Đã mở', chip: 'ĐÃ MỞ', tone: 'ok', pct: 100, col: '--accent' },
      closed: { txt: 'Đã đóng', chip: 'ĐÃ ĐÓNG', tone: 'warn', pct: 100, col: '--warn' },
      opening: { txt: 'Đang mở...', chip: 'ĐANG MỞ', tone: 'info', pct: 62, col: '--info' },
      closing: { txt: 'Đang đóng...', chip: 'ĐANG ĐÓNG', tone: 'warn', pct: 62, col: '--warn' },
      stopped: { txt: 'Tạm dừng giữa hành trình', chip: 'TẠM DỪNG', tone: 'muted', pct: 50, col: '--muted-soft' },
    };
    const rState = state.roof?.state || 'open';
    const rm = roofMap[rState] || roofMap.open;
    $('stRoof').textContent = rm.txt;
    $('chipRoof').textContent = rm.chip;
    $('chipRoof').dataset.tone = rm.tone;
    $('dotRoof').dataset.tone = rm.tone;
    setBar('roofBar', rm.pct, rm.col);
    $('roofSpd').textContent = `Tốc độ: ${cfg.servoSpeed ?? 45}%`;

    const limCloseHit = Boolean(state.roof?.limitClose);
    const limOpenHit = Boolean(state.roof?.limitOpen);
    $('limClose').textContent = `CT Đóng (25): ${limCloseHit ? 'Chạm (0)' : 'Hở (1)'}`;
    $('limClose').classList.toggle('is-hit', limCloseHit);
    $('limOpen').textContent = `CT Mở (18): ${limOpenHit ? 'Chạm (0)' : 'Hở (1)'}`;
    $('limOpen').classList.toggle('is-hit', limOpenHit);

    // Light card
    const lightOn = Boolean(state.lightOn);
    $('stLight').textContent = lightOn ? 'Đang bật' : 'Đang tắt';
    $('chipLight').textContent = lightOn ? 'ĐANG BẬT' : 'ĐANG TẮT';
    $('chipLight').dataset.tone = lightOn ? 'warn' : 'muted';
    $('dotLight').dataset.tone = lightOn ? 'warn' : 'muted';
    const lightThr = Number(cfg.lightOn ?? 30);
    $('lightThrHint').textContent = lightThr <= 0
      ? 'Tự động đèn: Tắt'
      : (lightThr >= 100 ? 'Tự động đèn: Luôn bật' : `Tự bật khi ≤ ${Math.round(lightThr)}%`);

    // Settings inputs (do not overwrite while user is editing)
    if (!appState.settingsDirty && hasSync) {
      SETTING_FIELDS.forEach(([key, field]) => {
        const val = Math.round(Number(cfg[field] ?? 0));
        $('r' + key).value = val;
        $('n' + key).value = val;
      });
      checkSoilWarn();
    }

    // System Diagnostics
    $('sysIp').textContent = state.wifi?.ip || '--';
    $('sysLan').textContent = lanUrl;
    $('sysSsid').textContent = state.wifi?.connected ? (state.wifi.ssid || '--') : 'Chưa kết nối';
    $('sysRssi').textContent = state.wifi?.connected ? `${state.wifi.rssi} dBm` : '--';
    $('sysBlynk').textContent = state.blynk?.connected
      ? 'Đã kết nối'
      : (state.blynk?.enabled ? 'Mất kết nối / Limit' : 'Đang tắt');
    $('sysUp').textContent = hasSync ? fmtUptime(state.sys?.uptimeSec) : '--';
    $('sysHeap').textContent = hasSync ? `${Math.round((state.sys?.freeHeap || 0) / 1024)} KB` : '--';
    $('sysLastSeen').textContent = hasSync ? fmtClock(cloud.lastSeenMs) : '--';

    // Command log + toast when an in-flight command completes with ok/error
    renderCommandLog(cloud.commandLog || []);

    // Append live point to chart history
    if (Array.isArray(state.history)) {
      appState.history = state.history;
    } else if (online && state.hasSensorData) {
      const ts = cloud.lastSeenMs || Date.now();
      const lastPt = appState.history[appState.history.length - 1];
      if (!lastPt || ts - lastPt.ts >= 4500) {
        appState.history.push({
          ts,
          t: d.tempC,
          h: d.airHumi,
          s: d.soilPct,
          l: d.lightPct,
          v: d.dhtValid,
          u: state.sys?.uptimeSec || 0,
        });
        if (appState.history.length > 260) appState.history.shift();
      }
    }
    drawChart();
  }

  function renderCommandLog(list) {
    const ul = $('cmdLogList');
    if (!list.length) {
      ul.innerHTML = '<li class="cmd-empty">Chưa có lệnh điều khiển nào được gửi từ phiên này.</li>';
      return;
    }

    const statusMeta = {
      queued: { label: 'Chờ ESP32', tone: 'warn' },
      sent: { label: 'Đã gửi', tone: 'info' },
      ok: { label: 'Đã thực thi', tone: 'ok' },
      error: { label: 'Từ chối', tone: 'danger' },
      expired: { label: 'Hết hạn', tone: 'danger' },
      superseded: { label: 'Đã ghi đè', tone: 'muted' },
    };

    ul.innerHTML = '';
    for (const item of list) {
      const meta = statusMeta[item.status] || { label: item.status, tone: 'muted' };
      const li = document.createElement('li');
      li.className = 'cmd-item';
      li.innerHTML = `
        <div class="cmd-main">
          <div class="cmd-title"></div>
          <div class="cmd-detail"></div>
        </div>
        <div class="cmd-right">
          <span class="state-chip" data-tone="${meta.tone}">${meta.label}</span>
          <span class="cmd-time">${fmtClock(item.updatedAt || item.createdAt)}</span>
        </div>
      `;
      li.querySelector('.cmd-title').textContent = item.label || item.type;
      li.querySelector('.cmd-detail').textContent = item.detail || '';
      ul.appendChild(li);

      // Thông báo 1 lần khi lệnh mới được ESP32 từ chối hoặc hết hạn
      const key = `${item.id}:${item.status}`;
      if ((item.status === 'error' || item.status === 'expired') && !appState.lastToastCmdIds.has(key)) {
        appState.lastToastCmdIds.add(key);
        showToast(`${item.label}: ${item.detail}`, 'danger');
      }
    }
  }

  // -------------------- Interactive Canvas Telemetry Chart --------------------
  function getSeriesConfig() {
    const cs = getComputedStyle(document.documentElement);
    const colDanger = cs.getPropertyValue('--danger').trim() || '#ef4444';
    const colInfo = cs.getPropertyValue('--info').trim() || '#38bdf8';
    const colAccent = cs.getPropertyValue('--accent').trim() || '#22c55e';
    const colWarn = cs.getPropertyValue('--warn').trim() || '#f59e0b';

    if (appState.chartMode === 'air') {
      return [
        { k: 't', label: 'Nhiệt độ (°C, thang 0–50)', unit: '°C', color: colDanger, max: 50 },
        { k: 'h', label: 'Độ ẩm KK (%, thang 0–100)', unit: '%', color: colInfo, max: 100 },
      ];
    }
    return [
      { k: 's', label: 'Độ ẩm đất (%)', unit: '%', color: colAccent, max: 100 },
      { k: 'l', label: 'Ánh sáng (%)', unit: '%', color: colWarn, max: 100 },
    ];
  }

  function drawChart() {
    const canvas = $('chartCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width));
    const h = Math.max(180, Math.round(rect.height));

    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cs = getComputedStyle(document.documentElement);
    const gridCol = cs.getPropertyValue('--chart-grid').trim() || '#222b35';
    const txtCol = cs.getPropertyValue('--chart-text').trim() || '#8f9dab';

    const series = getSeriesConfig();
    $('chartLegend').innerHTML = series
      .map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`)
      .join('');

    const pts = appState.history;
    $('chartCount').textContent = `${pts.length} mẫu`;

    const padL = 38;
    const padR = appState.chartMode === 'air' ? 38 : 16;
    const padT = 16;
    const padB = 26;
    const pw = w - padL - padR;
    const ph = h - padT - padB;

    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.fillStyle = txtCol;
    ctx.font = '11px "IBM Plex Mono", monospace';

    for (let i = 0; i <= 4; i++) {
      const y = Math.round(padT + ph * (i / 4)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();

      ctx.textAlign = 'right';
      const leftVal = appState.chartMode === 'air' ? Math.round(50 - i * 12.5) : Math.round(100 - i * 25);
      ctx.fillText(String(leftVal), padL - 7, y + 4);

      if (appState.chartMode === 'air') {
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.round(100 - i * 25)}%`, w - padR + 6, y + 4);
      }
    }

    if (pts.length < 2) {
      ctx.textAlign = 'center';
      ctx.font = '13px "IBM Plex Sans", sans-serif';
      ctx.fillStyle = txtCol;
      ctx.fillText('Đang chờ tối thiểu 2 mẫu dữ liệu từ ESP32...', padL + pw / 2, padT + ph / 2);
      $('chartTooltip').hidden = true;
      return;
    }

    // Draw lines
    for (const sr of series) {
      ctx.beginPath();
      ctx.strokeStyle = sr.color;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      let started = false;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if ((sr.k === 't' || sr.k === 'h') && !p.v) {
          started = false;
          continue;
        }
        const x = padL + (pw * i) / (pts.length - 1);
        const norm = Math.max(0, Math.min(1, Number(p[sr.k]) / sr.max));
        const y = padT + ph * (1 - norm);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // Time axis labels
    ctx.fillStyle = txtCol;
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(fmtClock(pts[0].ts), padL, h - 7);
    ctx.textAlign = 'right';
    ctx.fillText(fmtClock(pts[pts.length - 1].ts), w - padR, h - 7);

    // Crosshair inspection
    const idx = appState.hoverIndex;
    const tip = $('chartTooltip');
    if (idx >= 0 && idx < pts.length) {
      const p = pts[idx];
      const x = padL + (pw * idx) / (pts.length - 1);
      ctx.save();
      ctx.strokeStyle = txtCol;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + ph);
      ctx.stroke();
      ctx.restore();

      const lines = [`<strong>${fmtClock(p.ts)}</strong>`];
      for (const sr of series) {
        const invalid = (sr.k === 't' || sr.k === 'h') && !p.v;
        if (!invalid) {
          const norm = Math.max(0, Math.min(1, Number(p[sr.k]) / sr.max));
          const y = padT + ph * (1 - norm);
          ctx.beginPath();
          ctx.fillStyle = sr.color;
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
        const valTxt = invalid ? 'Lỗi DHT22' : `${fmtNum(p[sr.k], 1)} ${sr.unit}`;
        lines.push(`<span style="color:${sr.color}">●</span> ${valTxt}`);
      }
      tip.innerHTML = lines.join('<br>');
      tip.hidden = false;
    } else {
      tip.hidden = true;
    }
  }

  function handleChartPointer(ev) {
    const pts = appState.history;
    if (pts.length < 2) return;
    const rect = $('chartCanvas').getBoundingClientRect();
    const padL = 38;
    const padR = appState.chartMode === 'air' ? 38 : 16;
    const relX = ev.clientX - rect.left - padL;
    const usableW = Math.max(1, rect.width - padL - padR);
    const ratio = Math.max(0, Math.min(1, relX / usableW));
    const idx = Math.round(ratio * (pts.length - 1));
    if (idx !== appState.hoverIndex) {
      appState.hoverIndex = idx;
      drawChart();
    }
  }

  $('chartCanvas').addEventListener('pointermove', handleChartPointer);
  $('chartCanvas').addEventListener('pointerdown', handleChartPointer);
  $('chartCanvas').addEventListener('pointerleave', () => {
    if (appState.hoverIndex !== -1) {
      appState.hoverIndex = -1;
      drawChart();
    }
  });

  // Chart tabs & window selector
  $('tAir').addEventListener('click', () => {
    appState.chartMode = 'air';
    $('tAir').classList.add('is-active');
    $('tAir').setAttribute('aria-selected', 'true');
    $('tEnv').classList.remove('is-active');
    $('tEnv').setAttribute('aria-selected', 'false');
    drawChart();
  });

  $('tEnv').addEventListener('click', () => {
    appState.chartMode = 'env';
    $('tEnv').classList.add('is-active');
    $('tEnv').setAttribute('aria-selected', 'true');
    $('tAir').classList.remove('is-active');
    $('tAir').setAttribute('aria-selected', 'false');
    drawChart();
  });

  document.querySelectorAll('[data-win]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.chartWindow = btn.dataset.win;
      document.querySelectorAll('[data-win]').forEach((b) => b.classList.toggle('is-active', b === btn));
      fetchState(true);
    });
  });

  // -------------------- API Calls --------------------
  async function fetchState(withHistory = false) {
    const refreshBtn = $('btnRefresh');
    refreshBtn.classList.add('is-spinning');
    try {
      const qs = withHistory ? `?hist=1&window=${encodeURIComponent(appState.chartWindow)}` : '';
      const res = await fetch('/api/state' + qs, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      render(data);
    } catch {
      setPill('pillServer', 'danger', 'Render: mất kết nối');
    } finally {
      setTimeout(() => refreshBtn.classList.remove('is-spinning'), 260);
    }
  }

  async function postCommand(url, body, triggerBtn, okMsg) {
    if (triggerBtn) triggerBtn.classList.add('is-pending');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || `Lệnh thất bại (HTTP ${res.status})`, 'danger');
        return false;
      }
      render(data);
      showToast(okMsg || data.message || 'Đã gửi lệnh tới ESP32', 'info');
      return true;
    } catch {
      showToast('Không thể gửi lệnh tới máy chủ Render', 'danger');
      return false;
    } finally {
      if (triggerBtn) triggerBtn.classList.remove('is-pending');
    }
  }

  // Mode buttons
  $('btnAuto').addEventListener('click', () => {
    postCommand('/api/mode', { manual: false }, $('btnAuto'), 'Đã gửi lệnh chuyển sang TỰ ĐỘNG');
  });
  $('btnManual').addEventListener('click', () => {
    postCommand('/api/mode', { manual: true }, $('btnManual'), 'Đã gửi lệnh chuyển sang THỦ CÔNG');
  });

  // Device buttons
  $('bPumpOn').addEventListener('click', () => postCommand('/api/pump', { state: 'on' }, $('bPumpOn'), 'Đã gửi lệnh bật máy bơm'));
  $('bPumpOff').addEventListener('click', () => postCommand('/api/pump', { state: 'off' }, $('bPumpOff'), 'Đã gửi lệnh tắt máy bơm'));
  $('bLightOn').addEventListener('click', () => postCommand('/api/light', { state: 'on' }, $('bLightOn'), 'Đã gửi lệnh bật đèn chiếu cây'));
  $('bLightOff').addEventListener('click', () => postCommand('/api/light', { state: 'off' }, $('bLightOff'), 'Đã gửi lệnh tắt đèn chiếu cây'));
  $('bRoofClose').addEventListener('click', () => postCommand('/api/roof', { action: 'close' }, $('bRoofClose'), 'Đã gửi lệnh đóng màn chắn'));
  $('bRoofStop').addEventListener('click', () => postCommand('/api/roof', { action: 'stop' }, $('bRoofStop'), 'Đã gửi lệnh dừng màn chắn'));
  $('bRoofOpen').addEventListener('click', () => postCommand('/api/roof', { action: 'open' }, $('bRoofOpen'), 'Đã gửi lệnh mở màn chắn'));

  // Settings form bindings
  function setDirty(dirty) {
    appState.settingsDirty = dirty;
    const lbl = $('dirtyLbl');
    lbl.dataset.dirty = String(dirty);
    lbl.textContent = dirty ? 'Có thay đổi chưa lưu' : 'Đã đồng bộ với ESP32';
  }

  function checkSoilWarn() {
    const onVal = Number($('nSoilOn').value);
    const offVal = Number($('nSoilOff').value);
    $('soilRangeWarn').hidden = !(Number.isFinite(onVal) && Number.isFinite(offVal) && onVal >= offVal);
  }

  SETTING_FIELDS.forEach(([key]) => {
    const rangeEl = $('r' + key);
    const numEl = $('n' + key);
    rangeEl.addEventListener('input', () => {
      numEl.value = rangeEl.value;
      setDirty(true);
      checkSoilWarn();
    });
    numEl.addEventListener('input', () => {
      const val = Number(numEl.value);
      if (!Number.isNaN(val)) {
        rangeEl.value = Math.min(Number(rangeEl.max), Math.max(Number(rangeEl.min), val));
      }
      setDirty(true);
      checkSoilWarn();
    });
  });

  $('settingsForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const payload = {
      soilOn: Number($('nSoilOn').value),
      soilOff: Number($('nSoilOff').value),
      rainThreshold: Number($('nRain').value),
      servoSpeed: Number($('nSpeed').value),
      lightOn: Number($('nLightOn').value),
    };
    const ok = await postCommand('/api/settings', payload, $('btnSaveSettings'), 'Đã gửi cài đặt ngưỡng xuống ESP32');
    if (ok) setDirty(false);
  });

  // WiFi Reset Modal (accessible Escape + focus restore)
  function openModal() {
    appState.modalTrigger = document.activeElement;
    const modal = $('wifiModal');
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    $('btnCancelWifi').focus();
  }

  function closeModal() {
    const modal = $('wifiModal');
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    if (appState.modalTrigger && typeof appState.modalTrigger.focus === 'function') {
      appState.modalTrigger.focus();
    }
  }

  $('btnOpenWifiModal').addEventListener('click', openModal);
  $('btnCancelWifi').addEventListener('click', closeModal);
  $('wifiModal').addEventListener('click', (ev) => {
    if (ev.target === $('wifiModal')) closeModal();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && $('wifiModal').classList.contains('is-open')) {
      closeModal();
    }
  });
  $('btnConfirmWifi').addEventListener('click', async () => {
    closeModal();
    await postCommand('/api/wifi/reset', {}, null, 'Đã gửi lệnh reset WiFi — ESP32 sẽ phát AP SMART_SYSTEM_IOT_AP');
  });

  $('btnRefresh').addEventListener('click', () => fetchState(true));

  // -------------------- Real-time SSE + Fallback Polling --------------------
  function startSse() {
    if (typeof EventSource === 'undefined') {
      startFallbackPolling();
      return;
    }
    if (appState.sse) {
      appState.sse.close();
    }
    const es = new EventSource('/api/events');
    appState.sse = es;

    es.addEventListener('open', () => {
      appState.sseConnected = true;
      setPill('pillServer', 'ok', 'Render: trực tuyến');
    });

    es.addEventListener('state', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        render(data);
      } catch {
        // ignore malformed chunk
      }
    });

    es.addEventListener('error', () => {
      appState.sseConnected = false;
      setPill('pillServer', 'warn', 'Render: đang nối lại...');
    });
  }

  function startFallbackPolling() {
    if (appState.pollTimer) return;
    appState.pollTimer = setInterval(() => {
      if (!document.hidden && !appState.sseConnected) {
        fetchState(false);
      }
    }, 4000);
  }

  // Refresh relative "last seen" labels smoothly every 3s
  setInterval(() => {
    if (!appState.latest || document.hidden) return;
    const cloud = appState.latest.cloud;
    if (cloud && cloud.hasReceivedSync && cloud.lastSeenMs) {
      const ago = Math.max(0, Date.now() - cloud.lastSeenMs);
      $('lastSyncText').textContent = `Nhịp cuối: ${fmtClock(cloud.lastSeenMs)} (${fmtAgo(ago)})`;
    }
  }, 3000);

  window.addEventListener('resize', drawChart);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) fetchState(true);
  });

  // Boot
  fetchState(true);
  startSse();
  startFallbackPolling();
})();
