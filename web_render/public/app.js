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

  // -------------------- Theme (Botanical Light mặc định + chuyển Dark mượt) --------------------
  const THEME_STORAGE_KEY = 'gh-render-theme-v2';

  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // ignore storage errors
    }
    $('icoSun').hidden = resolved === 'light';
    $('icoMoon').hidden = resolved === 'dark';
    const meta = $('metaThemeColor');
    if (meta) meta.content = resolved === 'dark' ? '#13181e' : '#ffffff';
    drawChart();
  }

  applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'light');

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
      setBar('barTemp', 0, '--muted-soft');
      setBar('barHumi', 0, '--muted-soft');
      $('tempTag').dataset.tone = 'muted';
      $('tempTag').textContent = 'Đang cập nhật';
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
        ? '<svg width="24" height="24" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 17h12.5a4.5 4.5 0 0 0 .5-8.97A6.5 6.5 0 0 0 8.5 6.8 5 5 0 0 0 8 17z"/><path d="M10 20.5L8.5 24M15 20.5L13.5 24M20 20.5L18.5 24"/></svg>'
        : '<svg width="24" height="24" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="14" cy="14" r="5"/><path d="M14 3v2.5M14 22.5V25M3 14h2.5M22.5 14H25M6.2 6.2l1.8 1.8M20 20l1.8 1.8M21.8 6.2L20 8M8 20l-1.8 1.8"/></svg>';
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
    $('btnRelayTest').disabled = !online;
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

    // Settings inputs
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

    // Command log
    renderCommandLog(cloud.commandLog || []);

    // Chart history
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
    syncAssistantLiveContext();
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
    const colDanger = cs.getPropertyValue('--danger').trim() || '#dc2626';
    const colInfo = cs.getPropertyValue('--info').trim() || '#0284c7';
    const colAccent = cs.getPropertyValue('--accent').trim() || '#15803d';
    const colWarn = cs.getPropertyValue('--warn').trim() || '#b45309';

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
    const gridCol = cs.getPropertyValue('--chart-grid').trim() || '#e2e8df';
    const txtCol = cs.getPropertyValue('--chart-text').trim() || '#506055';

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

    ctx.fillStyle = txtCol;
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(fmtClock(pts[0].ts), padL, h - 7);
    ctx.textAlign = 'right';
    ctx.fillText(fmtClock(pts[pts.length - 1].ts), w - padR, h - 7);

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
        const valTxt = invalid ? '--' : `${fmtNum(p[sr.k], 1)} ${sr.unit}`;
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

  // -------------------- API Calls (ESP32 IoT) --------------------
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

  $('btnAuto').addEventListener('click', () => {
    postCommand('/api/mode', { manual: false }, $('btnAuto'), 'Đã gửi lệnh chuyển sang TỰ ĐỘNG');
  });
  $('btnManual').addEventListener('click', () => {
    postCommand('/api/mode', { manual: true }, $('btnManual'), 'Đã gửi lệnh chuyển sang THỦ CÔNG');
  });

  $('bPumpOn').addEventListener('click', () => postCommand('/api/pump', { state: 'on' }, $('bPumpOn'), 'Đã gửi lệnh bật máy bơm'));
  $('bPumpOff').addEventListener('click', () => postCommand('/api/pump', { state: 'off' }, $('bPumpOff'), 'Đã gửi lệnh tắt máy bơm'));
  $('bLightOn').addEventListener('click', () => postCommand('/api/light', { state: 'on' }, $('bLightOn'), 'Đã gửi lệnh bật đèn chiếu cây'));
  $('bLightOff').addEventListener('click', () => postCommand('/api/light', { state: 'off' }, $('bLightOff'), 'Đã gửi lệnh tắt đèn chiếu cây'));
  $('bRoofClose').addEventListener('click', () => postCommand('/api/roof', { action: 'close' }, $('bRoofClose'), 'Đã gửi lệnh đóng màn chắn'));
  $('bRoofStop').addEventListener('click', () => postCommand('/api/roof', { action: 'stop' }, $('bRoofStop'), 'Đã gửi lệnh dừng màn chắn'));
  $('bRoofOpen').addEventListener('click', () => postCommand('/api/roof', { action: 'open' }, $('bRoofOpen'), 'Đã gửi lệnh mở màn chắn'));

  // Settings form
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

  // WiFi Reset Modal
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

  $('btnRelayTest').addEventListener('click', () => {
    postCommand('/api/relay/test', {}, $('btnRelayTest'), 'Bắt đầu test 2 relay (4 bước x 3 giây — xem trạng thái trên thanh thông báo)');
  });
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

  // ============================================================================
  // TRỢ LÝ NÔNG NGHIỆP THÔNG MINH (BONG BÓNG GÓC PHẢI + POPUP 2 TAB + HITL)
  // ============================================================================
  const PROFILE_STORAGE_KEY = 'gh-agri-profile-v1';

  const aiState = {
    config: {
      aiConfigured: false,
      model: 'gemini-3.5-flash-lite',
      searchEnabled: true,
      defaults: {
        locationName: 'Phủ Lý, Hà Nam',
        lat: 20.5453,
        lon: 105.9122,
        crop: 'Rau ăn lá / Cà chua',
        growthStage: 'Sinh trưởng phát triển',
      },
      limits: {
        briefCacheMs: 300000,
        rateLimitMax: 8,
        maxHistoryMessages: 10,
      },
    },
    profile: {
      locationName: 'Phủ Lý, Hà Nam',
      lat: null,
      lon: null,
      crop: 'Rau ăn lá / Cà chua',
      growthStage: 'Sinh trưởng phát triển',
    },
    weather: null,
    activeTab: 'chat',
    popupOpen: false,
    briefLoadedOnce: false,
    briefBusy: false,
    chatBusy: false,
    chatHistory: [],
    proposalsById: new Map(),
    briefProposalIds: [],
    drawerTrigger: null,
  };

  function updateFabStatusDot() {
    const dot = $('fabStatusDot');
    const badge = $('briefTabBadge');
    if (!dot) return;

    let pendingTotal = 0;
    for (const prop of aiState.proposalsById.values()) {
      if (prop && prop.status === 'pending') pendingTotal += 1;
    }

    let pendingBrief = 0;
    for (const pid of aiState.briefProposalIds) {
      const p = aiState.proposalsById.get(pid);
      if (p && p.status === 'pending') pendingBrief += 1;
    }

    if (badge) {
      badge.hidden = pendingBrief === 0;
      badge.textContent = pendingBrief > 0 ? String(pendingBrief) : '';
    }

    if (aiState.chatBusy || aiState.briefBusy) {
      dot.dataset.state = 'busy';
    } else if (pendingTotal > 0) {
      dot.dataset.state = 'pending';
    } else if (!aiState.config.aiConfigured) {
      dot.dataset.state = 'warn';
    } else {
      dot.dataset.state = 'ready';
    }
  }

  function loadSavedProfile(defaults) {
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          locationName: String(parsed.locationName || defaults.locationName).trim(),
          lat: parsed.lat !== undefined && parsed.lat !== null && parsed.lat !== '' ? Number(parsed.lat) : null,
          lon: parsed.lon !== undefined && parsed.lon !== null && parsed.lon !== '' ? Number(parsed.lon) : null,
          crop: String(parsed.crop || defaults.crop).trim(),
          growthStage: String(parsed.growthStage || defaults.growthStage).trim(),
        };
      }
    } catch {
      // ignore storage errors
    }
    return {
      locationName: defaults.locationName,
      lat: null,
      lon: null,
      crop: defaults.crop,
      growthStage: defaults.growthStage,
    };
  }

  function saveProfileToStorage() {
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(aiState.profile));
    } catch {
      // ignore storage errors
    }
  }

  function syncProfileInputs() {
    $('inLocation').value = aiState.profile.locationName || '';
    $('inCrop').value = aiState.profile.crop || '';
    const stageEl = $('inStage');
    const stageVal = aiState.profile.growthStage || 'Sinh trưởng phát triển';
    const hasOpt = Array.from(stageEl.options).some((o) => o.value === stageVal);
    if (!hasOpt && stageVal) {
      const opt = document.createElement('option');
      opt.value = stageVal;
      opt.textContent = stageVal;
      stageEl.appendChild(opt);
    }
    stageEl.value = stageVal;
    $('chatProfileSub').textContent = `${aiState.profile.locationName} · ${aiState.profile.crop} (${aiState.profile.growthStage})`;
  }

  function renderWeatherStrip(weather) {
    const strip = $('weatherStrip');
    const chip = $('wRiskChip');
    if (!weather) {
      strip.dataset.tone = 'muted';
      $('wHeadline').textContent = 'Đang tải thời tiết ngoài trời...';
      $('wSub').textContent = `Khu vực: ${aiState.profile.locationName}`;
      chip.dataset.tone = 'muted';
      chip.textContent = 'Open-Meteo';
      return;
    }

    if (!weather.ok) {
      strip.dataset.tone = 'warn';
      $('wHeadline').textContent = 'Chưa lấy được thời tiết ngoài trời';
      $('wSub').textContent = weather.error || 'Không thể kết nối Open-Meteo lúc này.';
      chip.dataset.tone = 'warn';
      chip.textContent = 'Thiếu thời tiết';
      syncAssistantLiveContext();
      return;
    }

    const c = weather.current;
    const n6 = weather.next6h;
    const hasRisk = Array.isArray(weather.risks) && weather.risks.length > 0;
    const highRain = n6.maxRainProbPct >= 70 || n6.totalRainMm >= 8;
    const highHeat = c.tempC >= 36 || n6.maxUv >= 9;
    const tone = highRain || highHeat ? 'warn' : 'ok';

    strip.dataset.tone = tone;
    $('wHeadline').textContent = `${weather.location?.name || aiState.profile.locationName}: ${fmtNum(c.tempC, 1)} °C · ${c.condition}`;
    $('wSub').textContent =
      `Ẩm ${c.humidityPct}% · Gió ${fmtNum(c.windKmh, 0)} km/h (giật ${fmtNum(c.gustKmh, 0)}) · UV ${fmtNum(c.uvIndex, 1)} · 6h tới: mưa ${n6.maxRainProbPct}% (${fmtNum(n6.totalRainMm, 1)} mm)`;
    chip.dataset.tone = hasRisk ? 'warn' : 'ok';
    chip.textContent = hasRisk ? 'Lưu ý thời tiết' : 'Thuận lợi';
    syncAssistantLiveContext();
  }

  const CLIENT_WMO_VI = {
    0: 'Trời quang', 1: 'Ít mây', 2: 'Mây rải rác', 3: 'Nhiều mây',
    45: 'Có sương mù', 48: 'Sương mù dày', 51: 'Mưa phùn nhẹ', 53: 'Mưa phùn vừa',
    55: 'Mưa phùn dày', 61: 'Mưa nhẹ', 63: 'Mưa vừa', 65: 'Mưa to',
    80: 'Mưa rào nhẹ', 81: 'Mưa rào vừa', 82: 'Mưa rào rất to', 95: 'Mưa dông',
  };

  async function fetchWeatherFromBrowserFallback(locationHint) {
    const lat = Number(locationHint?.lat ?? aiState.profile.lat ?? aiState.config.defaults.lat ?? 20.5453);
    const lon = Number(locationHint?.lon ?? aiState.profile.lon ?? aiState.config.defaults.lon ?? 105.9122);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    const url =
      'https://api.open-meteo.com/v1/forecast' +
      `?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,uv_index,is_day' +
      '&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,uv_index' +
      '&forecast_days=2&timezone=Asia%2FHo_Chi_Minh';

    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const raw = await res.json();
    const cur = raw?.current;
    if (!cur) return null;

    const hourly = raw.hourly || {};
    const times = Array.isArray(hourly.time) ? hourly.time : [];
    let startIdx = times.findIndex((t) => t >= String(cur.time || ''));
    if (startIdx < 0) startIdx = 0;
    const slice = (arr, n) => (Array.isArray(arr) ? arr.slice(startIdx, startIdx + n).map(Number).filter(Number.isFinite) : []);
    const sMax = (arr, fb = 0) => (arr.length ? Math.max(...arr) : fb);
    const sMin = (arr, fb = 0) => (arr.length ? Math.min(...arr) : fb);
    const sSum = (arr) => arr.reduce((a, b) => a + b, 0);

    const tempC = Number(Number(cur.temperature_2m ?? 0).toFixed(1));
    const next6h = {
      maxRainProbPct: Math.round(sMax(slice(hourly.precipitation_probability, 6), 0)),
      totalRainMm: Number(sSum(slice(hourly.precipitation, 6)).toFixed(1)),
      maxWindKmh: Number(sMax(slice(hourly.wind_speed_10m, 6), Number(cur.wind_speed_10m) || 0).toFixed(1)),
      maxGustKmh: Number(sMax(slice(hourly.wind_gusts_10m, 6), Number(cur.wind_gusts_10m) || 0).toFixed(1)),
      tempMinC: Number(sMin(slice(hourly.temperature_2m, 6), tempC).toFixed(1)),
      tempMaxC: Number(sMax(slice(hourly.temperature_2m, 6), tempC).toFixed(1)),
      maxUv: Number(sMax(slice(hourly.uv_index, 6), Number(cur.uv_index) || 0).toFixed(1)),
    };
    const next24h = {
      maxRainProbPct: Math.round(sMax(slice(hourly.precipitation_probability, 24), next6h.maxRainProbPct)),
      totalRainMm: Number(sSum(slice(hourly.precipitation, 24)).toFixed(1)),
      maxWindKmh: Number(sMax(slice(hourly.wind_speed_10m, 24), next6h.maxWindKmh).toFixed(1)),
      maxGustKmh: Number(sMax(slice(hourly.wind_gusts_10m, 24), next6h.maxGustKmh).toFixed(1)),
      tempMinC: Number(sMin(slice(hourly.temperature_2m, 24), next6h.tempMinC).toFixed(1)),
      tempMaxC: Number(sMax(slice(hourly.temperature_2m, 24), next6h.tempMaxC).toFixed(1)),
      maxUv: Number(sMax(slice(hourly.uv_index, 24), next6h.maxUv).toFixed(1)),
    };

    const risks = [];
    if (next6h.totalRainMm >= 10 || next6h.maxRainProbPct >= 75) risks.push('Mưa lớn trong 6 giờ tới');
    else if (next6h.maxRainProbPct >= 50) risks.push('Có khả năng mưa trong 6 giờ tới');
    if (next24h.maxGustKmh >= 40) risks.push('Gió giật mạnh');
    if (tempC >= 36 || next24h.maxUv >= 9) risks.push('Nắng gắt / UV cao');

    return {
      ok: true,
      unavailable: false,
      provider: 'Open-Meteo (trình duyệt)',
      fetchedAtMs: Date.now(),
      cached: false,
      clientFallback: true,
      location: {
        name: locationHint?.name || aiState.profile.locationName || 'Khu vực vườn',
        lat,
        lon,
        source: 'client_browser',
      },
      current: {
        observedAt: cur.time || null,
        tempC,
        apparentTempC: Number(Number(cur.apparent_temperature ?? tempC).toFixed(1)),
        humidityPct: Math.round(Number(cur.relative_humidity_2m ?? 0)),
        rainMm: Number(Number(cur.rain ?? cur.precipitation ?? 0).toFixed(1)),
        windKmh: Number(Number(cur.wind_speed_10m ?? 0).toFixed(1)),
        gustKmh: Number(Number(cur.wind_gusts_10m ?? 0).toFixed(1)),
        uvIndex: Number(Number(cur.uv_index ?? 0).toFixed(1)),
        isDay: cur.is_day === 1,
        weatherCode: Number(cur.weather_code ?? 0),
        condition: CLIENT_WMO_VI[Number(cur.weather_code)] || 'Thời tiết thay đổi',
      },
      next6h,
      next24h,
      daily: [],
      risks,
    };
  }

  async function fetchWeather(showErrorToast = false) {
    const btn = $('btnWeatherRefresh');
    btn.disabled = true;
    btn.classList.add('is-pending');
    try {
      const params = new URLSearchParams();
      if (aiState.profile.lat !== null && aiState.profile.lon !== null) {
        params.set('lat', String(aiState.profile.lat));
        params.set('lon', String(aiState.profile.lon));
      }
      if (aiState.profile.locationName) {
        params.set('location', aiState.profile.locationName);
      }
      const res = await fetch(`/api/weather?${params.toString()}`, { cache: 'no-store' });
      let data = await res.json().catch(() => ({ ok: false, error: 'Lỗi đọc dữ liệu thời tiết' }));

      // Lớp dự phòng phía trình duyệt: nếu toàn bộ nguồn trên server Render bị 429/lỗi mạng, gọi thẳng Open-Meteo bằng IP trình duyệt
      if (!data.ok && data.location?.source !== 'not_found') {
        try {
          const browserWeather = await fetchWeatherFromBrowserFallback(data.location);
          if (browserWeather && browserWeather.ok) {
            data = browserWeather;
          }
        } catch {
          // giữ nguyên lỗi server để báo trung thực
        }
      }

      aiState.weather = data;
      renderWeatherStrip(data);
      if (!data.ok && showErrorToast) {
        showToast(data.error || 'Không lấy được thời tiết', 'warn');
      }
    } catch {
      let fallbackData = null;
      try {
        fallbackData = await fetchWeatherFromBrowserFallback(null);
      } catch {
        // ignore
      }
      aiState.weather = fallbackData || { ok: false, error: 'Không kết nối được tới endpoint thời tiết.' };
      renderWeatherStrip(aiState.weather);
      if (!aiState.weather.ok && showErrorToast) showToast('Không thể cập nhật thời tiết lúc này', 'warn');
    } finally {
      btn.disabled = false;
      btn.classList.remove('is-pending');
    }
  }

  function syncAssistantLiveContext() {
    const latest = appState.latest;
    const online = Boolean(latest?.cloud?.deviceOnline);
    const hasSync = Boolean(latest?.cloud?.hasReceivedSync);
    const isManual = Boolean(latest?.manual);

    $('chatCtxEsp').textContent = online
      ? `ESP32: Online (${isManual ? 'Thủ công' : 'Tự động'})`
      : (hasSync ? 'ESP32: Ngoại tuyến' : 'ESP32: Chờ nối');

    if (hasSync && latest?.sensors) {
      const s = latest.sensors;
      const tStr = s.dhtValid ? `${fmtNum(s.tempC, 1)}°C` : '--°C';
      $('chatCtxSensor').textContent = `Đất ${fmtNum(s.soilPct, 0)}% · Nhiệt ${tStr} · ${s.isRaining ? 'Mưa' : 'Khô'}`;
    } else {
      $('chatCtxSensor').textContent = 'Cảm biến: Chưa đo';
    }

    if (aiState.weather?.ok) {
      const c = aiState.weather.current;
      $('chatCtxWeather').textContent = `Ngoài trời: ${fmtNum(c.tempC, 0)}°C, mưa 6h ${aiState.weather.next6h.maxRainProbPct}%`;
    } else {
      $('chatCtxWeather').textContent = 'Ngoài trời: --';
    }

    document.querySelectorAll('.proposal-card[data-proposal-id]').forEach((card) => {
      const pid = card.dataset.proposalId;
      const prop = aiState.proposalsById.get(pid);
      if (!prop || prop.status !== 'pending') return;
      updateProposalCardLiveState(card, prop);
    });
    updateFabStatusDot();
  }

  function updateProposalCardLiveState(card, prop) {
    const latest = appState.latest;
    const online = Boolean(latest?.cloud?.deviceOnline);
    const isManual = Boolean(latest?.manual);

    const notice = card.querySelector('.proposal-notice');
    const btnExec = card.querySelector('[data-prop-action="execute"]');
    const btnDismiss = card.querySelector('[data-prop-action="dismiss"]');
    const statusChip = card.querySelector('.proposal-status-chip');

    if (prop.status === 'executed') {
      card.dataset.status = 'executed';
      statusChip.dataset.tone = 'ok';
      statusChip.textContent = 'Đã xác nhận';
      if (notice) notice.hidden = true;
      if (btnExec) {
        btnExec.disabled = true;
        btnExec.textContent = 'Đã gửi lệnh';
      }
      if (btnDismiss) btnDismiss.disabled = true;
      return;
    }

    if (prop.status === 'dismissed') {
      card.dataset.status = 'dismissed';
      statusChip.dataset.tone = 'muted';
      statusChip.textContent = 'Đã bỏ qua';
      if (notice) notice.hidden = true;
      if (btnExec) btnExec.disabled = true;
      if (btnDismiss) {
        btnDismiss.disabled = true;
        btnDismiss.textContent = 'Đã bỏ qua';
      }
      return;
    }

    card.dataset.status = 'pending';
    statusChip.dataset.tone = online ? 'info' : 'danger';
    statusChip.textContent = online ? 'Chờ xác nhận' : 'ESP32 offline';

    if (!online) {
      if (notice) {
        notice.hidden = false;
        notice.dataset.tone = 'danger';
        notice.textContent = 'ESP32 đang ngoại tuyến — tạm khóa nút thực thi cho đến khi thiết bị nối lại.';
      }
      if (btnExec) btnExec.disabled = true;
    } else if (!isManual) {
      if (notice) {
        notice.hidden = false;
        notice.dataset.tone = 'warn';
        notice.textContent = 'Đang ở chế độ Tự động — bấm Đồng ý sẽ tự chuyển sang Thủ công rồi gửi lệnh này.';
      }
      if (btnExec) btnExec.disabled = false;
    } else {
      if (notice) notice.hidden = true;
      if (btnExec) btnExec.disabled = false;
    }
    if (btnDismiss) btnDismiss.disabled = false;
  }

  function createProposalCardEl(prop) {
    aiState.proposalsById.set(prop.id, prop);

    const card = document.createElement('div');
    card.className = 'proposal-card';
    card.dataset.proposalId = prop.id;
    card.dataset.status = prop.status || 'pending';

    const top = document.createElement('div');
    top.className = 'proposal-top';

    const info = document.createElement('div');
    const dev = document.createElement('div');
    dev.className = 'proposal-device';
    dev.textContent = `${prop.deviceLabel || prop.device} · ${prop.actionLabel || prop.action}`;

    const title = document.createElement('div');
    title.className = 'proposal-title';
    title.textContent = prop.title || prop.actionLabel;
    info.appendChild(dev);
    info.appendChild(title);

    const statusChip = document.createElement('span');
    statusChip.className = 'state-chip proposal-status-chip';
    statusChip.dataset.tone = 'info';
    statusChip.textContent = 'Chờ xác nhận';

    top.appendChild(info);
    top.appendChild(statusChip);

    const reason = document.createElement('p');
    reason.className = 'proposal-reason';
    reason.textContent = prop.reason || '';

    const notice = document.createElement('div');
    notice.className = 'proposal-notice';
    notice.hidden = true;

    const btns = document.createElement('div');
    btns.className = 'proposal-btns';

    const btnExec = document.createElement('button');
    btnExec.type = 'button';
    btnExec.className = 'btn btn-accent';
    btnExec.dataset.propAction = 'execute';
    btnExec.textContent = 'Đồng ý thực thi';

    const btnDismiss = document.createElement('button');
    btnDismiss.type = 'button';
    btnDismiss.className = 'btn btn-neutral';
    btnDismiss.dataset.propAction = 'dismiss';
    btnDismiss.textContent = 'Bỏ qua';

    btnExec.addEventListener('click', () => handleProposalDecision(prop.id, 'execute', btnExec));
    btnDismiss.addEventListener('click', () => handleProposalDecision(prop.id, 'dismiss', btnDismiss));

    btns.appendChild(btnExec);
    btns.appendChild(btnDismiss);

    card.appendChild(top);
    card.appendChild(reason);
    card.appendChild(notice);
    card.appendChild(btns);

    updateProposalCardLiveState(card, prop);
    updateFabStatusDot();
    return card;
  }

  async function handleProposalDecision(proposalId, decision, triggerBtn) {
    const prop = aiState.proposalsById.get(proposalId);
    if (!prop || prop.status !== 'pending') return;

    const endpoint = decision === 'execute' ? '/api/assistant/execute' : '/api/assistant/dismiss';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.classList.add('is-pending');
    }

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || `Thao tác thất bại (HTTP ${res.status})`, 'danger');
        if (triggerBtn) triggerBtn.disabled = false;
        return;
      }

      if (data.proposal) {
        aiState.proposalsById.set(proposalId, data.proposal);
      } else {
        prop.status = decision === 'execute' ? 'executed' : 'dismissed';
      }

      document.querySelectorAll(`.proposal-card[data-proposal-id="${proposalId}"]`).forEach((card) => {
        updateProposalCardLiveState(card, aiState.proposalsById.get(proposalId));
      });
      updateFabStatusDot();

      if (decision === 'execute' && data.cloud) {
        render(data);
        showToast(data.message || 'Đã gửi lệnh điều khiển tới ESP32', 'ok');
      } else {
        showToast(data.message || 'Đã bỏ qua đề xuất hành động', 'info');
      }
    } catch {
      showToast('Không thể kết nối máy chủ Render để xử lý xác nhận', 'danger');
      if (triggerBtn) triggerBtn.disabled = false;
    } finally {
      if (triggerBtn) triggerBtn.classList.remove('is-pending');
    }
  }

  function renderSourcesInto(containerEl, sources) {
    containerEl.innerHTML = '';
    if (!Array.isArray(sources) || !sources.length) return false;
    for (const src of sources) {
      if (!src || !src.url || !/^https?:\/\//i.test(src.url)) continue;
      const a = document.createElement('a');
      a.className = 'source-link';
      a.href = src.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = src.title || src.url;
      containerEl.appendChild(a);
    }
    return containerEl.childElementCount > 0;
  }

  // -------------------- Quick Brief (Tab 2 trong Popup) --------------------
  function setBriefView(mode) {
    $('briefIdle').hidden = mode !== 'idle';
    $('briefLoading').hidden = mode !== 'loading';
    $('briefError').hidden = mode !== 'error';
    $('briefContent').hidden = mode !== 'content';
  }

  async function requestQuickBrief(forceRefresh) {
    if (aiState.briefBusy) return;
    aiState.briefBusy = true;
    updateFabStatusDot();

    const btn = $('btnRefreshBrief');
    btn.disabled = true;
    btn.classList.add('is-pending');
    btn.textContent = 'Đang phân tích...';
    $('briefToneChip').dataset.tone = 'info';
    $('briefToneChip').textContent = 'Đang phân tích';
    setBriefView('loading');

    try {
      const res = await fetch('/api/assistant/brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: aiState.profile,
          forceRefresh: Boolean(forceRefresh),
          clientWeather: aiState.weather?.ok ? aiState.weather : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.weather) {
        aiState.weather = data.weather;
        renderWeatherStrip(data.weather);
      }

      if (!res.ok || !data.ok) {
        const isCfg = data.code === 'AI_NOT_CONFIGURED';
        $('briefError').dataset.tone = isCfg ? 'warn' : 'danger';
        $('briefErrorTitle').textContent = isCfg ? 'Chưa bật GEMINI_API_KEY trên Render.com' : 'Chưa thể tạo tư vấn nhanh';
        $('briefErrorMsg').textContent = data.error || `Yêu cầu thất bại (HTTP ${res.status}).`;
        $('briefToneChip').dataset.tone = isCfg ? 'warn' : 'danger';
        $('briefToneChip').textContent = isCfg ? 'Chờ API Key' : 'Tạm lỗi';
        setBriefView('error');
        return;
      }

      aiState.briefLoadedOnce = true;
      const b = data.brief || {};
      const toneMap = {
        ok: { label: 'Ổn định', tone: 'ok' },
        info: { label: 'Theo dõi', tone: 'info' },
        warn: { label: 'Cần lưu ý', tone: 'warn' },
        danger: { label: 'Cảnh báo', tone: 'danger' },
      };
      const tm = toneMap[b.overallTone] || toneMap.info;
      $('briefToneChip').dataset.tone = tm.tone;
      $('briefToneChip').textContent = tm.label;
      $('briefSummaryBox').dataset.tone = tm.tone;

      $('briefHeadline').textContent = b.headline || 'Tư vấn nhanh tình trạng nhà kính';
      $('briefSummary').textContent = b.summary || '';
      $('briefWeatherAlert').textContent = b.weatherAlert || 'Không có cảnh báo thời tiết bất thường.';
      $('briefFertilizerTip').textContent = b.fertilizerTip || 'Chưa có gợi ý phân bón bổ sung.';

      const checkList = $('briefChecklist');
      checkList.innerHTML = '';
      const items = Array.isArray(b.careChecklist) ? b.careChecklist : [];
      if (items.length) {
        for (const text of items) {
          const li = document.createElement('li');
          li.textContent = text;
          checkList.appendChild(li);
        }
        $('briefChecklistWrap').hidden = false;
      } else {
        $('briefChecklistWrap').hidden = true;
      }

      const propList = $('briefProposalList');
      propList.innerHTML = '';
      const props = Array.isArray(data.proposals) ? data.proposals : [];
      aiState.briefProposalIds = props.map((p) => p.id);
      if (props.length) {
        for (const p of props) {
          propList.appendChild(createProposalCardEl(p));
        }
        $('briefProposalWrap').hidden = false;
      } else {
        $('briefProposalWrap').hidden = true;
      }

      const hasSources = renderSourcesInto($('briefSourcesList'), data.sources);
      $('briefSourcesWrap').hidden = !hasSources;

      if (data.searchFallbackNote) {
        $('briefFallbackNote').textContent = data.searchFallbackNote;
        $('briefFallbackNote').hidden = false;
      } else {
        $('briefFallbackNote').hidden = true;
      }

      const cacheTxt = data.cached ? ' (cache 5 phút)' : '';
      const searchTxt = data.searchGrounded ? ' · Có tra cứu Internet' : '';
      $('briefStamp').textContent = `Cập nhật ${fmtClock(data.generatedAtMs)}${cacheTxt}${searchTxt}`;

      setBriefView('content');
    } catch {
      $('briefError').dataset.tone = 'danger';
      $('briefErrorTitle').textContent = 'Mất kết nối tới máy chủ Render';
      $('briefErrorMsg').textContent = 'Không gọi được API tư vấn nhanh. Vui lòng thử lại sau vài giây.';
      $('briefToneChip').dataset.tone = 'danger';
      $('briefToneChip').textContent = 'Lỗi kết nối';
      setBriefView('error');
    } finally {
      aiState.briefBusy = false;
      btn.disabled = false;
      btn.classList.remove('is-pending');
      btn.textContent = aiState.briefLoadedOnce ? 'Làm mới tư vấn' : 'Phân tích tư vấn';
      updateFabStatusDot();
    }
  }

  // -------------------- Safe Markdown DOM Renderer for Chat --------------------
  function appendInlineFormatted(parent, text) {
    const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
    for (const part of parts) {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        const strong = document.createElement('strong');
        strong.textContent = part.slice(2, -2);
        parent.appendChild(strong);
      } else if (part) {
        parent.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderSafeMarkdown(container, rawText) {
    container.innerHTML = '';
    const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
    let currentList = null;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        currentList = null;
        continue;
      }
      const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
      if (bulletMatch) {
        if (!currentList) {
          currentList = document.createElement('ul');
          container.appendChild(currentList);
        }
        const li = document.createElement('li');
        appendInlineFormatted(li, bulletMatch[1]);
        currentList.appendChild(li);
      } else {
        currentList = null;
        const p = document.createElement('p');
        appendInlineFormatted(p, line.replace(/^#{1,4}\s+/, ''));
        container.appendChild(p);
      }
    }
  }

  // -------------------- Popup Open/Close, Tabs & Chat --------------------
  function appendWelcomeMessage() {
    const box = $('chatMessages');
    box.innerHTML = '';
    appendChatBubble({
      role: 'assistant',
      text: 'Chào bạn! Tôi đọc trực tiếp cảm biến nhà kính ESP32 và thời tiết khu vực để hỗ trợ canh tác.\n- Hỏi nhanh về **phân bón**, **che chắn mưa nắng**, **tưới tiêu** hoặc **sâu bệnh**.\n- Khi cần bật/tắt bơm, đèn hoặc đóng/mở mái che, tôi luôn hiện **Thẻ Đề xuất** để bạn tự bấm **Đồng ý thực thi** hoặc **Bỏ qua**.',
      meta: 'Sẵn sàng hỗ trợ',
    });
  }

  function appendChatBubble({ role, text, proposals = [], sources = [], fallbackNote = '', meta = '', isError = false }) {
    const box = $('chatMessages');
    const wrap = document.createElement('div');
    wrap.className = `chat-msg ${role === 'user' ? 'is-user' : 'is-assistant'}${isError ? ' is-error' : ''}`;

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    if (role === 'user') {
      bubble.textContent = text;
    } else {
      renderSafeMarkdown(bubble, text);
    }
    wrap.appendChild(bubble);

    if (Array.isArray(proposals) && proposals.length) {
      const pWrap = document.createElement('div');
      pWrap.className = 'chat-proposals';
      for (const p of proposals) {
        pWrap.appendChild(createProposalCardEl(p));
      }
      wrap.appendChild(pWrap);
    }

    if (Array.isArray(sources) && sources.length) {
      const sWrap = document.createElement('div');
      sWrap.className = 'sources-wrap';
      const sLbl = document.createElement('span');
      sLbl.className = 'sources-label';
      sLbl.textContent = 'Nguồn:';
      const sList = document.createElement('div');
      sList.className = 'sources-list';
      if (renderSourcesInto(sList, sources)) {
        sWrap.appendChild(sLbl);
        sWrap.appendChild(sList);
        wrap.appendChild(sWrap);
      }
    }

    if (fallbackNote) {
      const fn = document.createElement('p');
      fn.className = 'fallback-note';
      fn.textContent = fallbackNote;
      wrap.appendChild(fn);
    }

    if (meta) {
      const m = document.createElement('span');
      m.className = 'chat-meta';
      m.textContent = meta;
      wrap.appendChild(m);
    }

    box.appendChild(wrap);
    box.scrollTop = box.scrollHeight;
    return wrap;
  }

  function appendTypingIndicator() {
    const box = $('chatMessages');
    const wrap = document.createElement('div');
    wrap.className = 'chat-msg is-assistant';
    wrap.id = 'chatTypingMsg';
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.innerHTML = '<span class="typing-dots" aria-label="Trợ lý đang soạn câu trả lời"><span></span><span></span><span></span></span>';
    wrap.appendChild(bubble);
    box.appendChild(wrap);
    box.scrollTop = box.scrollHeight;
    return wrap;
  }

  function setPopupTab(tab) {
    aiState.activeTab = tab === 'brief' ? 'brief' : 'chat';
    const isChat = aiState.activeTab === 'chat';
    $('tabAiChat').classList.toggle('is-active', isChat);
    $('tabAiChat').setAttribute('aria-selected', String(isChat));
    $('tabAiBrief').classList.toggle('is-active', !isChat);
    $('tabAiBrief').setAttribute('aria-selected', String(!isChat));
    $('paneChat').hidden = !isChat;
    $('paneBrief').hidden = isChat;
  }

  function setProfilePanelOpen(open) {
    const panel = $('popupProfilePanel');
    const btn = $('btnToggleProfile');
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  }

  function openAssistantPopup(triggerEl) {
    if (aiState.popupOpen) {
      closeAssistantPopup();
      return;
    }
    aiState.drawerTrigger = triggerEl || document.activeElement;
    aiState.popupOpen = true;
    const popup = $('chatDrawer');
    const backdrop = $('chatDrawerBackdrop');
    popup.classList.add('is-open');
    popup.setAttribute('aria-hidden', 'false');
    backdrop.classList.add('is-open');
    backdrop.setAttribute('aria-hidden', 'false');
    $('btnChatFab').setAttribute('aria-expanded', 'true');
    syncAssistantLiveContext();
    if (aiState.activeTab === 'chat') {
      setTimeout(() => $('chatInput').focus(), 80);
    }
  }

  function closeAssistantPopup() {
    if (!aiState.popupOpen) return;
    aiState.popupOpen = false;
    const popup = $('chatDrawer');
    const backdrop = $('chatDrawerBackdrop');
    popup.classList.remove('is-open');
    popup.setAttribute('aria-hidden', 'true');
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
    $('btnChatFab').setAttribute('aria-expanded', 'false');
    setProfilePanelOpen(false);
    if (aiState.drawerTrigger && typeof aiState.drawerTrigger.focus === 'function') {
      aiState.drawerTrigger.focus();
    }
  }

  async function sendChatMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || aiState.chatBusy) return;

    aiState.chatBusy = true;
    updateFabStatusDot();
    const sendBtn = $('btnSendChat');
    const inputEl = $('chatInput');
    sendBtn.disabled = true;
    inputEl.value = '';
    inputEl.style.height = 'auto';

    appendChatBubble({ role: 'user', text, meta: fmtClock(Date.now()) });
    const historyToSend = aiState.chatHistory.slice(-aiState.config.limits.maxHistoryMessages);
    const typingEl = appendTypingIndicator();

    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: historyToSend,
          profile: aiState.profile,
          clientWeather: aiState.weather?.ok ? aiState.weather : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      typingEl.remove();

      if (!res.ok || !data.ok) {
        appendChatBubble({
          role: 'assistant',
          text: data.error || `Không nhận được phản hồi từ Trợ lý AI (HTTP ${res.status}).`,
          meta: 'Lỗi phản hồi',
          isError: true,
        });
        return;
      }

      aiState.chatHistory.push({ role: 'user', text });
      aiState.chatHistory.push({ role: 'assistant', text: data.reply });
      const maxH = aiState.config.limits.maxHistoryMessages || 10;
      if (aiState.chatHistory.length > maxH) {
        aiState.chatHistory = aiState.chatHistory.slice(-maxH);
      }

      const metaParts = [fmtClock(data.generatedAtMs)];
      if (data.fallbackUsed && data.model) metaParts.push(`Dự phòng: ${data.model}`);
      if (data.searchGrounded) metaParts.push('Có tra cứu Internet');
      appendChatBubble({
        role: 'assistant',
        text: data.reply,
        proposals: data.proposals || [],
        sources: data.sources || [],
        fallbackNote: data.searchFallbackNote || '',
        meta: metaParts.join(' · '),
      });
    } catch {
      typingEl.remove();
      appendChatBubble({
        role: 'assistant',
        text: 'Không kết nối được tới máy chủ Render lúc này. Vui lòng thử lại sau vài giây.',
        meta: 'Lỗi mạng',
        isError: true,
      });
    } finally {
      aiState.chatBusy = false;
      sendBtn.disabled = false;
      updateFabStatusDot();
    }
  }

  // -------------------- Event Bindings for Popup, Profile & Weather --------------------
  $('btnWeatherRefresh').addEventListener('click', () => fetchWeather(true));

  $('btnChatFab').addEventListener('click', () => openAssistantPopup($('btnChatFab')));
  $('btnCloseChat').addEventListener('click', closeAssistantPopup);
  $('chatDrawerBackdrop').addEventListener('click', closeAssistantPopup);

  $('tabAiChat').addEventListener('click', () => setPopupTab('chat'));
  $('tabAiBrief').addEventListener('click', () => setPopupTab('brief'));

  $('btnToggleProfile').addEventListener('click', () => {
    const isHidden = $('popupProfilePanel').hidden;
    setProfilePanelOpen(isHidden);
    if (isHidden) $('inLocation').focus();
  });
  $('btnCloseProfile').addEventListener('click', () => setProfilePanelOpen(false));

  $('agriProfileForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const nextLoc = $('inLocation').value.trim() || aiState.config.defaults.locationName;
    const locChanged = nextLoc.toLowerCase() !== (aiState.profile.locationName || '').toLowerCase();
    aiState.profile.locationName = nextLoc;
    if (locChanged) {
      aiState.profile.lat = null;
      aiState.profile.lon = null;
    }
    aiState.profile.crop = $('inCrop').value.trim() || aiState.config.defaults.crop;
    aiState.profile.growthStage = $('inStage').value || aiState.config.defaults.growthStage;
    saveProfileToStorage();
    syncProfileInputs();
    setProfilePanelOpen(false);
    showToast('Đã cập nhật hồ sơ vườn', 'ok');
    fetchWeather(true);
  });

  $('btnGetGps').addEventListener('click', () => {
    if (!navigator.geolocation) {
      showToast('Trình duyệt không hỗ trợ định vị GPS', 'warn');
      return;
    }
    const gpsBtn = $('btnGetGps');
    gpsBtn.disabled = true;
    gpsBtn.textContent = 'Đang định vị...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        aiState.profile.lat = lat;
        aiState.profile.lon = lon;
        aiState.profile.locationName = `GPS (${lat}, ${lon})`;
        saveProfileToStorage();
        syncProfileInputs();
        gpsBtn.disabled = false;
        gpsBtn.textContent = 'Lấy GPS';
        showToast('Đã lấy tọa độ GPS thành công', 'ok');
        fetchWeather(true);
      },
      (err) => {
        gpsBtn.disabled = false;
        gpsBtn.textContent = 'Lấy GPS';
        const msg = err.code === 1
          ? 'Bạn chưa cấp quyền vị trí GPS cho trình duyệt.'
          : 'Không lấy được tọa độ GPS lúc này. Hãy nhập tên tỉnh/thành thủ công.';
        showToast(msg, 'warn');
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  });

  $('btnRefreshBrief').addEventListener('click', () => {
    requestQuickBrief(aiState.briefLoadedOnce);
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && aiState.popupOpen) {
      closeAssistantPopup();
    }
  });

  $('btnClearChat').addEventListener('click', () => {
    aiState.chatHistory = [];
    appendWelcomeMessage();
    showToast('Đã xóa lịch sử trò chuyện phiên này', 'info');
  });

  document.querySelectorAll('.quick-chip[data-prompt]').forEach((chip) => {
    chip.addEventListener('click', () => {
      setPopupTab('chat');
      sendChatMessage(chip.dataset.prompt);
    });
  });

  $('chatForm').addEventListener('submit', (ev) => {
    ev.preventDefault();
    sendChatMessage($('chatInput').value);
  });

  $('chatInput').addEventListener('input', (ev) => {
    const el = ev.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, el.scrollHeight)}px`;
  });

  $('chatInput').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      sendChatMessage($('chatInput').value);
    }
  });

  async function initAssistant() {
    appendWelcomeMessage();
    try {
      const res = await fetch('/api/assistant/config', { cache: 'no-store' });
      if (res.ok) {
        const cfg = await res.json();
        aiState.config = { ...aiState.config, ...cfg };
        const shortModel = String(cfg.model || 'gemini-3.5-flash-lite').replace(/^gemini-/, '');
        $('aiModelTag').textContent = shortModel;
        if (!cfg.aiConfigured) {
          $('briefToneChip').dataset.tone = 'warn';
          $('briefToneChip').textContent = 'Chờ API Key';
        }
      }
    } catch {
      // keep defaults
    }
    aiState.profile = loadSavedProfile(aiState.config.defaults);
    syncProfileInputs();
    syncAssistantLiveContext();
    updateFabStatusDot();
    fetchWeather(false);
  }

  // Boot
  fetchState(true);
  startSse();
  startFallbackPolling();
  initAssistant();
})();
