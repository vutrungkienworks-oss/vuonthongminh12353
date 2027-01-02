'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const compression = require('compression');
const helmet = require('helmet');
const { getWeatherForProfile, sanitizeClientWeather } = require('./services/weatherService');
const { createAgriAssistantService } = require('./services/agriAssistantService');

// Tải file .env khi chạy cục bộ (không phụ thuộc thêm gói dotenv)
function loadLocalEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadLocalEnv();

const PORT = Number(process.env.PORT) || 3000;
const DEVICE_API_KEY = (process.env.DEVICE_API_KEY || '').trim();
const DEVICE_OFFLINE_MS = Math.max(5000, Number(process.env.DEVICE_OFFLINE_MS) || 15000);
const HISTORY_MAX_POINTS = Math.max(60, Number(process.env.HISTORY_MAX_POINTS) || 4320);
const HISTORY_MIN_INTERVAL_MS = Math.max(1000, Number(process.env.HISTORY_MIN_INTERVAL_MS) || 5000);
const COMMAND_TTL_MS = Math.max(5000, Number(process.env.COMMAND_TTL_MS) || 30000);
const MAX_COMMAND_LOG = 16;

const startedAtMs = Date.now();
let cmdSeq = 0;

// Trạng thái thiết bị mới nhất nhận từ ESP32 (khớp 100% schema LocalWebServer.cpp)
const deviceStore = {
  hasReceivedSync: false,
  lastSeenMs: 0,
  lastOnlineBroadcast: false,
  state: {
    manual: false,
    hasSensorData: false,
    pumpOn: false,
    lightOn: false,
    tempHot: 36.0,
    tempCool: 35.0,
    sensors: {
      dhtValid: false,
      tempC: 0,
      airHumi: 0,
      soilRaw: 0,
      soilPct: 0,
      rainRaw: 4095,
      isRaining: false,
      lightRaw: 0,
      lightPct: 0,
    },
    roof: {
      state: 'open',
      label: 'MO',
      limitClose: false,
      limitOpen: false,
    },
    settings: {
      soilOn: 35,
      soilOff: 68,
      rainThreshold: 2500,
      servoSpeed: 45,
      lightOn: 30,
    },
    auto: {
      title: 'CHỜ KẾT NỐI ESP32',
      detail: 'Máy chủ Render đã sẵn sàng, đang đợi gói dữ liệu đầu tiên từ ESP32',
      level: 'info',
    },
    wifi: {
      connected: false,
      ssid: '',
      ip: '0.0.0.0',
      rssi: 0,
    },
    blynk: {
      enabled: false,
      connected: false,
    },
    sys: {
      uptimeSec: 0,
      freeHeap: 0,
    },
  },
};

// Lịch sử đo lưu trên RAM (mỗi điểm cách nhau tối thiểu HISTORY_MIN_INTERVAL_MS)
const history = [];
let lastHistoryMs = 0;

// Hàng đợi lệnh chờ ESP32 lấy về và nhật ký lệnh gần đây
const pendingCommands = [];
const commandLog = [];
const sseClients = new Set();

function clamp(val, minVal, maxVal) {
  return Math.min(maxVal, Math.max(minVal, val));
}

function toFiniteNumber(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function parseBoolParam(raw) {
  if (typeof raw === 'boolean') return { ok: true, value: raw };
  if (typeof raw === 'number') {
    if (raw === 1) return { ok: true, value: true };
    if (raw === 0) return { ok: true, value: false };
    return { ok: false, value: false };
  }
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'on' || s === 'manual') return { ok: true, value: true };
  if (s === '0' || s === 'false' || s === 'off' || s === 'auto') return { ok: true, value: false };
  return { ok: false, value: false };
}

function safeEqualKey(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isDeviceOnline(now = Date.now()) {
  return deviceStore.hasReceivedSync && (now - deviceStore.lastSeenMs) <= DEVICE_OFFLINE_MS;
}

function pruneExpiredCommands(now = Date.now()) {
  let changed = false;
  for (let i = pendingCommands.length - 1; i >= 0; i--) {
    const cmd = pendingCommands[i];
    if (now - cmd.createdAt > COMMAND_TTL_MS) {
      pendingCommands.splice(i, 1);
      updateCommandLog(cmd.id, 'expired', 'Hết thời gian chờ ESP32 phản hồi');
      changed = true;
    }
  }
  return changed;
}

function pushCommandLog(entry) {
  commandLog.unshift(entry);
  if (commandLog.length > MAX_COMMAND_LOG) {
    commandLog.length = MAX_COMMAND_LOG;
  }
}

function updateCommandLog(id, status, detail) {
  const item = commandLog.find((c) => c.id === id);
  if (!item) return;
  item.status = status;
  if (detail !== undefined) item.detail = detail;
  item.updatedAt = Date.now();
}

function describeCommand(type, payload) {
  switch (type) {
    case 'mode':
      return payload.manual ? 'Chuyển sang THỦ CÔNG' : 'Chuyển sang TỰ ĐỘNG';
    case 'pump':
      return payload.state ? 'Bật máy bơm nước' : 'Tắt máy bơm nước';
    case 'light':
      return payload.state ? 'Bật đèn chiếu cây' : 'Tắt đèn chiếu cây';
    case 'roof':
      if (payload.action === 'close') return 'Đóng màn chắn';
      if (payload.action === 'open') return 'Mở màn chắn';
      return 'Dừng màn chắn';
    case 'settings':
      return `Lưu ngưỡng (${payload.soilOn}–${payload.soilOff}%, mưa <${payload.rainThreshold}, đèn ≤${payload.lightOn}%)`;
    case 'relay_test':
      return 'Chạy test 2 relay (4 bước x 3 giây)';
    case 'wifi_reset':
      return 'Reset cấu hình WiFi (mở AP)';
    default:
      return type;
  }
}

function enqueueCommand(type, payload) {
  const now = Date.now();
  pruneExpiredCommands(now);

  // Ghi đè lệnh cùng loại chưa gửi để tránh xếp hàng thừa khi người dùng bấm liên tiếp
  for (let i = pendingCommands.length - 1; i >= 0; i--) {
    if (pendingCommands[i].type === type && !pendingCommands[i].sentAt) {
      const replaced = pendingCommands.splice(i, 1)[0];
      updateCommandLog(replaced.id, 'superseded', 'Đã thay thế bằng lệnh mới hơn');
    }
  }

  cmdSeq += 1;
  const id = `c${now.toString(36)}_${cmdSeq}`;
  const label = describeCommand(type, payload);
  const cmd = {
    id,
    type,
    payload,
    label,
    createdAt: now,
    sentAt: 0,
  };
  pendingCommands.push(cmd);
  pushCommandLog({
    id,
    type,
    label,
    status: 'queued',
    detail: 'Đang chờ ESP32 đồng bộ',
    createdAt: now,
    updatedAt: now,
  });

  broadcastSse('state', buildPublicState({ includeHistory: false }));
  return cmd;
}

function filterHistoryByWindow(windowKey) {
  if (!history.length) return [];
  const now = Date.now();
  const windowMap = {
    '15m': 15 * 60 * 1000,
    '1h': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
  };
  const ms = windowMap[windowKey] || windowMap['1h'];
  const cutoff = now - ms;
  const filtered = history.filter((pt) => pt.ts >= cutoff);

  // Giới hạn tối đa 240 điểm vẽ mượt trên canvas
  if (filtered.length <= 240) return filtered;
  const step = Math.ceil(filtered.length / 240);
  const sampled = [];
  for (let i = 0; i < filtered.length; i += step) {
    sampled.push(filtered[i]);
  }
  if (sampled[sampled.length - 1] !== filtered[filtered.length - 1]) {
    sampled.push(filtered[filtered.length - 1]);
  }
  return sampled;
}

function buildPublicState({ includeHistory = false, windowKey = '1h', message = null } = {}) {
  const now = Date.now();
  pruneExpiredCommands(now);
  const online = isDeviceOnline(now);
  const s = deviceStore.state;

  const payload = {
    ...s,
    cloud: {
      deviceOnline: online,
      hasReceivedSync: deviceStore.hasReceivedSync,
      lastSeenMs: deviceStore.lastSeenMs,
      lastSeenAgoMs: deviceStore.hasReceivedSync ? Math.max(0, now - deviceStore.lastSeenMs) : null,
      offlineThresholdMs: DEVICE_OFFLINE_MS,
      serverTimeMs: now,
      serverUptimeSec: Math.floor((now - startedAtMs) / 1000),
      historyCount: history.length,
      pendingCount: pendingCommands.length,
      pendingCommands: pendingCommands.map((c) => ({
        id: c.id,
        type: c.type,
        label: c.label,
        sent: Boolean(c.sentAt),
        createdAt: c.createdAt,
      })),
      commandLog: commandLog.slice(0, 8),
    },
  };

  if (message) {
    payload.message = message;
  }
  if (includeHistory) {
    payload.history = filterHistoryByWindow(windowKey);
  }
  return payload;
}

function broadcastSse(eventName, data) {
  if (sseClients.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(serialized);
    } catch {
      sseClients.delete(res);
    }
  }
}

function sanitizeIncomingSync(body) {
  const prev = deviceStore.state;
  const sensorsIn = body.sensors && typeof body.sensors === 'object' ? body.sensors : {};
  const roofIn = body.roof && typeof body.roof === 'object' ? body.roof : {};
  const settingsIn = body.settings && typeof body.settings === 'object' ? body.settings : {};
  const autoIn = body.auto && typeof body.auto === 'object' ? body.auto : {};
  const wifiIn = body.wifi && typeof body.wifi === 'object' ? body.wifi : {};
  const blynkIn = body.blynk && typeof body.blynk === 'object' ? body.blynk : {};
  const sysIn = body.sys && typeof body.sys === 'object' ? body.sys : {};

  const validRoofStates = new Set(['open', 'closed', 'opening', 'closing', 'stopped']);
  const roofState = validRoofStates.has(roofIn.state) ? roofIn.state : prev.roof.state;
  const validLevels = new Set(['ok', 'info', 'warn', 'danger', 'manual']);
  const autoLevel = validLevels.has(autoIn.level) ? autoIn.level : prev.auto.level;

  const rainThreshold = Math.round(clamp(toFiniteNumber(settingsIn.rainThreshold, prev.settings.rainThreshold), 0, 4095));
  const rainRaw = Math.round(clamp(toFiniteNumber(sensorsIn.rainRaw, prev.sensors.rainRaw), 0, 4095));

  return {
    manual: Boolean(body.manual),
    hasSensorData: body.hasSensorData !== undefined ? Boolean(body.hasSensorData) : true,
    pumpOn: Boolean(body.pumpOn),
    lightOn: Boolean(body.lightOn),
    tempHot: toFiniteNumber(body.tempHot, prev.tempHot),
    tempCool: toFiniteNumber(body.tempCool, prev.tempCool),
    sensors: {
      dhtValid: Boolean(sensorsIn.dhtValid),
      tempC: Number(toFiniteNumber(sensorsIn.tempC, prev.sensors.tempC).toFixed(1)),
      airHumi: Number(clamp(toFiniteNumber(sensorsIn.airHumi, prev.sensors.airHumi), 0, 100).toFixed(1)),
      soilRaw: Math.round(clamp(toFiniteNumber(sensorsIn.soilRaw, prev.sensors.soilRaw), 0, 4095)),
      soilPct: Number(clamp(toFiniteNumber(sensorsIn.soilPct, prev.sensors.soilPct), 0, 100).toFixed(1)),
      rainRaw,
      isRaining: sensorsIn.isRaining !== undefined ? Boolean(sensorsIn.isRaining) : rainRaw < rainThreshold,
      lightRaw: Math.round(clamp(toFiniteNumber(sensorsIn.lightRaw, prev.sensors.lightRaw), 0, 4095)),
      lightPct: Number(clamp(toFiniteNumber(sensorsIn.lightPct, prev.sensors.lightPct), 0, 100).toFixed(1)),
    },
    roof: {
      state: roofState,
      label: String(roofIn.label || prev.roof.label).trim().slice(0, 24),
      limitClose: Boolean(roofIn.limitClose),
      limitOpen: Boolean(roofIn.limitOpen),
    },
    settings: {
      soilOn: Number(clamp(toFiniteNumber(settingsIn.soilOn, prev.settings.soilOn), 0, 100).toFixed(1)),
      soilOff: Number(clamp(toFiniteNumber(settingsIn.soilOff, prev.settings.soilOff), 0, 100).toFixed(1)),
      rainThreshold,
      servoSpeed: Math.round(clamp(toFiniteNumber(settingsIn.servoSpeed, prev.settings.servoSpeed), 10, 100)),
      lightOn: Number(clamp(toFiniteNumber(settingsIn.lightOn, prev.settings.lightOn), 0, 100).toFixed(1)),
    },
    auto: {
      title: String(autoIn.title || prev.auto.title).slice(0, 64),
      detail: String(autoIn.detail || prev.auto.detail).slice(0, 140),
      level: autoLevel,
    },
    wifi: {
      connected: Boolean(wifiIn.connected),
      ssid: String(wifiIn.ssid || '').slice(0, 64),
      ip: String(wifiIn.ip || '0.0.0.0').slice(0, 45),
      rssi: Math.round(toFiniteNumber(wifiIn.rssi, 0)),
    },
    blynk: {
      enabled: Boolean(blynkIn.enabled),
      connected: Boolean(blynkIn.connected),
    },
    sys: {
      uptimeSec: Math.max(0, Math.floor(toFiniteNumber(sysIn.uptimeSec, 0))),
      freeHeap: Math.max(0, Math.floor(toFiniteNumber(sysIn.freeHeap, 0))),
    },
  };
}

function recordHistoryPoint(state, now) {
  if (!state.hasSensorData) return;
  if (history.length > 0 && now - lastHistoryMs < HISTORY_MIN_INTERVAL_MS) return;
  lastHistoryMs = now;
  history.push({
    ts: now,
    t: state.sensors.tempC,
    h: state.sensors.airHumi,
    s: state.sensors.soilPct,
    l: state.sensors.lightPct,
    v: state.sensors.dhtValid,
    u: state.sys.uptimeSec,
  });
  if (history.length > HISTORY_MAX_POINTS) {
    history.shift();
  }
}

function requireDeviceKey(req, res, next) {
  if (!DEVICE_API_KEY) {
    return res.status(503).json({
      error: 'Máy chủ chưa cấu hình biến môi trường DEVICE_API_KEY',
    });
  }
  const headerKey = req.get('x-api-key');
  const authHeader = req.get('authorization') || '';
  const bearerKey = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const provided = headerKey || bearerKey;

  if (!safeEqualKey(provided, DEVICE_API_KEY)) {
    return res.status(401).json({ error: 'Sai hoặc thiếu DEVICE_API_KEY' });
  }
  return next();
}

function requireDeviceOnline(req, res, next) {
  if (!isDeviceOnline()) {
    return res.status(503).json({
      error: 'ESP32 đang ngoại tuyến — hãy kiểm tra nguồn, WiFi hoặc dùng Web nội bộ LAN.',
    });
  }
  return next();
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));
app.use(compression({
  filter: (req, res) => {
    if (req.path === '/api/events') return false;
    return compression.filter(req, res);
  },
}));
app.use(express.json({ limit: '64kb' }));
app.use(express.urlencoded({ extended: false }));

const agriAssistant = createAgriAssistantService({
  getDeviceSnapshot: () => buildPublicState({ includeHistory: false }),
  getRecentHistory: () => filterHistoryByWindow('1h'),
  enqueueCommand,
  isDeviceOnline,
});

function getClientRateKey(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

// Health check cho Render.com & kiểm thử nhanh
app.get('/health', (req, res) => {
  const now = Date.now();
  const aiCfg = agriAssistant.getConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    status: 'ok',
    service: 'smart-greenhouse-iot-render',
    uptimeSec: Math.floor((now - startedAtMs) / 1000),
    deviceOnline: isDeviceOnline(now),
    hasReceivedSync: deviceStore.hasReceivedSync,
    lastSeenAgoMs: deviceStore.hasReceivedSync ? Math.max(0, now - deviceStore.lastSeenMs) : null,
    historyCount: history.length,
    pendingCommands: pendingCommands.length,
    sseClients: sseClients.size,
    apiKeyConfigured: Boolean(DEVICE_API_KEY),
    aiConfigured: aiCfg.aiConfigured,
    aiModel: aiCfg.model,
    aiFallbackModels: aiCfg.fallbackModels,
    aiSearchPaused: aiCfg.searchTemporarilyPaused,
  });
});

// Endpoint đồng bộ 2 chiều dành riêng cho ESP32 (yêu cầu X-API-Key)
app.post('/api/device/sync', requireDeviceKey, (req, res) => {
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ error: 'Payload JSON không hợp lệ' });
  }

  const now = Date.now();
  pruneExpiredCommands(now);

  // Xử lý phản hồi xác nhận lệnh (acks) từ ESP32
  if (Array.isArray(req.body.acks)) {
    for (const ack of req.body.acks) {
      if (!ack || !ack.id) continue;
      const idx = pendingCommands.findIndex((c) => c.id === ack.id);
      if (idx >= 0) pendingCommands.splice(idx, 1);
      const ok = Boolean(ack.ok);
      const detail = String(ack.message || (ok ? 'ESP32 đã thực thi' : 'ESP32 từ chối lệnh')).slice(0, 120);
      updateCommandLog(ack.id, ok ? 'ok' : 'error', detail);
    }
  }

  // Cập nhật trạng thái thiết bị & lịch sử RAM
  const nextState = sanitizeIncomingSync(req.body);
  deviceStore.state = nextState;
  deviceStore.hasReceivedSync = true;
  deviceStore.lastSeenMs = now;
  deviceStore.lastOnlineBroadcast = true;
  recordHistoryPoint(nextState, now);

  // Thu gom lệnh cần gửi xuống ESP32 (gửi mới hoặc gửi lại nếu quá 6 giây chưa thấy ack)
  const commandsToDeliver = [];
  for (const cmd of pendingCommands) {
    if (!cmd.sentAt || now - cmd.sentAt >= 6000) {
      cmd.sentAt = now;
      updateCommandLog(cmd.id, 'sent', 'Đã gửi xuống ESP32, chờ xác nhận');
      commandsToDeliver.push({
        id: cmd.id,
        type: cmd.type,
        payload: cmd.payload,
      });
    }
  }

  // Phát trạng thái mới nhất tới mọi trình duyệt đang mở qua SSE
  broadcastSse('state', buildPublicState({ includeHistory: false }));

  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    ok: true,
    serverTimeMs: now,
    commands: commandsToDeliver,
  });
});

// Lấy trạng thái hiện tại (+ lịch sử nếu có ?hist=1&window=15m|1h|6h)
app.get('/api/state', (req, res) => {
  const includeHistory = req.query.hist === '1' || req.query.hist === 'true';
  const windowKey = String(req.query.window || '1h');
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildPublicState({ includeHistory, windowKey }));
});

// Luồng SSE thời gian thực cho trình duyệt
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  sseClients.add(res);
  res.write(`retry: 3000\n`);
  res.write(`event: state\ndata: ${JSON.stringify(buildPublicState({ includeHistory: false }))}\n\n`);

  req.on('close', () => {
    sseClients.delete(res);
  });
});

// Điều khiển chế độ TỰ ĐỘNG / THỦ CÔNG (V10)
app.post('/api/mode', requireDeviceOnline, (req, res) => {
  const raw = req.body?.manual ?? req.body?.mode ?? req.query.manual ?? req.query.mode;
  const parsed = parseBoolParam(raw);
  if (!parsed.ok) {
    return res.status(400).json({ error: 'Tham số manual/mode phải là 1/0, true/false hoặc manual/auto' });
  }
  const cmd = enqueueCommand('mode', { manual: parsed.value });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: cmd.label }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// Điều khiển máy bơm nước (GPIO 33 — chỉ mở khi đang ở chế độ THỦ CÔNG)
app.post('/api/pump', requireDeviceOnline, (req, res) => {
  if (!deviceStore.state.manual) {
    return res.status(409).json({
      error: 'Hãy chuyển sang chế độ THỦ CÔNG trước khi bật/tắt máy bơm.',
    });
  }
  const raw = req.body?.state ?? req.query.state;
  const parsed = parseBoolParam(raw);
  if (!parsed.ok) {
    return res.status(400).json({ error: 'Tham số state phải là on hoặc off' });
  }
  const cmd = enqueueCommand('pump', { state: parsed.value });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: cmd.label }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// Điều khiển đèn chiếu cây (GPIO 27 — chỉ mở khi đang ở chế độ THỦ CÔNG)
app.post('/api/light', requireDeviceOnline, (req, res) => {
  if (!deviceStore.state.manual) {
    return res.status(409).json({
      error: 'Hãy chuyển sang chế độ THỦ CÔNG trước khi bật/tắt đèn chiếu cây.',
    });
  }
  const raw = req.body?.state ?? req.query.state;
  const parsed = parseBoolParam(raw);
  if (!parsed.ok) {
    return res.status(400).json({ error: 'Tham số state phải là on hoặc off' });
  }
  const cmd = enqueueCommand('light', { state: parsed.value });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: cmd.label }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// Điều khiển màn chắn trượt (GPIO 14 + CT 25/18 — chỉ mở khi đang ở chế độ THỦ CÔNG)
app.post('/api/roof', requireDeviceOnline, (req, res) => {
  if (!deviceStore.state.manual) {
    return res.status(409).json({
      error: 'Hãy chuyển sang chế độ THỦ CÔNG trước khi điều khiển màn chắn.',
    });
  }
  const action = String(req.body?.action ?? req.query.action ?? '').trim().toLowerCase();
  if (!['open', 'close', 'stop'].includes(action)) {
    return res.status(400).json({ error: 'Tham số action phải là open, close hoặc stop' });
  }
  const cmd = enqueueCommand('roof', { action });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: cmd.label }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// Cập nhật 5 ngưỡng tự động lưu vào NVS của ESP32
app.post('/api/settings', requireDeviceOnline, (req, res) => {
  const cur = deviceStore.state.settings;
  const src = { ...req.query, ...(req.body && typeof req.body === 'object' ? req.body : {}) };

  const soilOn = Number(clamp(toFiniteNumber(src.soilOn, cur.soilOn), 0, 100).toFixed(1));
  const soilOff = Number(clamp(toFiniteNumber(src.soilOff, cur.soilOff), 0, 100).toFixed(1));
  const rainThreshold = Math.round(clamp(toFiniteNumber(src.rainThreshold, cur.rainThreshold), 0, 4095));
  const servoSpeed = Math.round(clamp(toFiniteNumber(src.servoSpeed, cur.servoSpeed), 10, 100));
  const lightOn = Number(clamp(toFiniteNumber(src.lightOn, cur.lightOn), 0, 100).toFixed(1));

  const cmd = enqueueCommand('settings', {
    soilOn,
    soilOff,
    rainThreshold,
    servoSpeed,
    lightOn,
  });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: 'Đã xếp hàng lưu cài đặt xuống ESP32' }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// Chạy chuỗi test 2 relay (4 bước x 3 giây) để kiểm tra phần cứng
app.post('/api/relay/test', requireDeviceOnline, (req, res) => {
  const cmd = enqueueCommand('relay_test', {});
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: 'Đã gửi lệnh test 2 relay xuống ESP32' }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// Reset WiFi từ xa (ESP32 sẽ phát lại AP SMART_SYSTEM_IOT_AP)
app.post('/api/wifi/reset', requireDeviceOnline, (req, res) => {
  const cmd = enqueueCommand('wifi_reset', {});
  res.setHeader('Cache-Control', 'no-store');
  return res.status(202).json({
    ...buildPublicState({ includeHistory: false, message: 'Đã gửi lệnh reset WiFi xuống ESP32' }),
    queuedCommand: { id: cmd.id, type: cmd.type, label: cmd.label },
  });
});

// -------------------- Trợ lý Nông nghiệp Thông minh (Gemini API + Open-Meteo) --------------------

// Trả về cấu hình công khai (tuyệt đối KHÔNG gửi GEMINI_API_KEY xuống trình duyệt)
app.get('/api/assistant/config', (req, res) => {
  const cfg = agriAssistant.getConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    aiConfigured: cfg.aiConfigured,
    model: cfg.model,
    fallbackModels: cfg.fallbackModels,
    searchEnabled: cfg.enableSearch,
    searchTemporarilyPaused: cfg.searchTemporarilyPaused,
    defaults: cfg.defaults,
    limits: {
      briefCacheMs: cfg.briefCacheMs,
      rateLimitMax: cfg.rateLimitMax,
      rateLimitWindowMs: cfg.rateLimitWindowMs,
      maxHistoryMessages: cfg.maxHistoryMessages,
    },
  });
});

// Lấy thời tiết thực tế & dự báo ngắn hạn đa nguồn (MET Norway -> wttr.in -> Open-Meteo)
app.get('/api/weather', async (req, res) => {
  const profile = {
    locationName: req.query.location || req.query.locationName || '',
    lat: req.query.lat,
    lon: req.query.lon,
  };
  const weather = await getWeatherForProfile(profile);
  res.setHeader('Cache-Control', 'no-store');
  return res.status(weather.ok ? 200 : 502).json(weather);
});

async function resolveWeatherWithClientFallback(profile, rawClientWeather) {
  const serverWeather = await getWeatherForProfile(profile);
  if (serverWeather && serverWeather.ok) return serverWeather;
  const fallback = sanitizeClientWeather(rawClientWeather);
  return fallback || serverWeather;
}

// Thẻ Tư vấn nhanh theo cảm biến ESP32 + thời tiết + Google Search grounding
app.post('/api/assistant/brief', async (req, res) => {
  const rawProfile = req.body?.profile && typeof req.body.profile === 'object' ? req.body.profile : {};
  const forceRefresh = Boolean(req.body?.forceRefresh);
  const profile = agriAssistant.sanitizeProfile(rawProfile);
  const weather = await resolveWeatherWithClientFallback(profile, req.body?.clientWeather);

  const result = await agriAssistant.generateQuickBrief({
    profile,
    weather,
    forceRefresh,
    clientKey: getClientRateKey(req),
  });

  res.setHeader('Cache-Control', 'no-store');
  if (!result.ok) {
    if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
    return res.status(result.statusCode || 500).json(result);
  }
  return res.json(result);
});

// Chat Trợ lý Nông nghiệp đa năng (lịch sử tối đa 10 tin nhắn, kèm thẻ đề xuất hành động)
app.post('/api/assistant/chat', async (req, res) => {
  const message = req.body?.message;
  const historyIn = Array.isArray(req.body?.history) ? req.body.history : [];
  const rawProfile = req.body?.profile && typeof req.body.profile === 'object' ? req.body.profile : {};
  const profile = agriAssistant.sanitizeProfile(rawProfile);
  const weather = await resolveWeatherWithClientFallback(profile, req.body?.clientWeather);

  const result = await agriAssistant.chatWithAssistant({
    message,
    history: historyIn,
    profile,
    weather,
    clientKey: getClientRateKey(req),
  });

  res.setHeader('Cache-Control', 'no-store');
  if (!result.ok) {
    if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec));
    return res.status(result.statusCode || 500).json(result);
  }
  return res.json(result);
});

// Xác nhận Human-in-the-Loop: CHỈ thực thi lệnh thiết bị khi người dùng bấm "Đồng ý thực thi"
app.post('/api/assistant/execute', (req, res) => {
  const proposalId = req.body?.proposalId;
  const result = agriAssistant.executeConfirmedProposal(proposalId);
  res.setHeader('Cache-Control', 'no-store');
  if (!result.ok) {
    return res.status(result.statusCode || 400).json(result);
  }
  return res.status(result.statusCode || 202).json({
    ...buildPublicState({ includeHistory: false, message: result.message }),
    ok: true,
    autoSwitchedToManual: result.autoSwitchedToManual,
    queuedCommands: result.queuedCommands,
    proposal: result.proposal,
  });
});

// Người dùng bấm "Bỏ qua" đề xuất hành động
app.post('/api/assistant/dismiss', (req, res) => {
  const proposalId = req.body?.proposalId;
  const result = agriAssistant.dismissProposal(proposalId);
  res.setHeader('Cache-Control', 'no-store');
  if (!result.ok) {
    return res.status(result.statusCode || 400).json(result);
  }
  return res.json(result);
});

// Phục vụ giao diện Dashboard tĩnh
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint API không tồn tại' });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Giám sát trạng thái offline của ESP32 và giữ kết nối SSE sống trên Render proxy
const heartbeatInterval = setInterval(() => {
  const now = Date.now();
  const expiredChanged = pruneExpiredCommands(now);
  const onlineNow = isDeviceOnline(now);
  if (deviceStore.lastOnlineBroadcast && !onlineNow) {
    deviceStore.lastOnlineBroadcast = false;
    broadcastSse('state', buildPublicState({ includeHistory: false }));
  } else if (expiredChanged) {
    broadcastSse('state', buildPublicState({ includeHistory: false }));
  }
}, 2500);

const ssePingInterval = setInterval(() => {
  if (sseClients.size === 0) return;
  const ping = `: ping ${Date.now()}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(ping);
    } catch {
      sseClients.delete(res);
    }
  }
}, 20000);

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[SERVER] Smart Greenhouse IoT đang chạy tại http://0.0.0.0:${PORT}`);
  if (!DEVICE_API_KEY) {
    console.warn('[WARN] DEVICE_API_KEY chưa được cấu hình! Endpoint /api/device/sync sẽ trả về 503 cho đến khi bạn thiết lập biến môi trường này.');
  }
  const aiCfg = agriAssistant.getConfig();
  if (!aiCfg.aiConfigured) {
    console.warn('[WARN] GEMINI_API_KEY chưa được cấu hình! Các tính năng Trợ lý Nông nghiệp AI sẽ tạm chờ cho đến khi bạn thêm biến này.');
  } else {
    console.log(`[AI] Trợ lý Nông nghiệp đã sẵn sàng với mô hình ${aiCfg.model} (Google Search grounding: ${aiCfg.enableSearch ? 'Bật' : 'Tắt'})`);
  }
});

function shutdown() {
  clearInterval(heartbeatInterval);
  clearInterval(ssePingInterval);
  for (const res of sseClients) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
