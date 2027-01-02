'use strict';

const crypto = require('crypto');
const { GoogleGenAI } = require('@google/genai');

const PROPOSAL_TTL_MS = 15 * 60 * 1000; // 15 phút
const MAX_PROPOSALS = 200;
const MAX_BRIEF_CACHE_ENTRIES = 30;

const VALID_ACTIONS = {
  pump: new Set(['on', 'off']),
  light: new Set(['on', 'off']),
  roof: new Set(['open', 'close', 'stop']),
};

const DEVICE_LABELS = {
  pump: 'Máy bơm nước',
  light: 'Đèn chiếu cây',
  roof: 'Màn chắn trượt',
};

const ACTION_LABELS = {
  pump: { on: 'Bật máy bơm', off: 'Tắt máy bơm' },
  light: { on: 'Bật đèn chiếu cây', off: 'Tắt đèn chiếu cây' },
  roof: { open: 'Mở màn chắn', close: 'Đóng màn chắn', stop: 'Dừng màn chắn' },
};

// JSON Schema phẳng, tối giản theo chuẩn Structured Outputs của Gemini Interactions API
const PROPOSAL_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    device: { type: 'string', enum: ['pump', 'light', 'roof'] },
    action: { type: 'string', enum: ['on', 'off', 'open', 'close', 'stop'] },
    title: { type: 'string', description: 'Tên thao tác ngắn gọn bằng tiếng Việt, ví dụ: Bật máy bơm tưới bổ sung' },
    reason: { type: 'string', description: 'Lý do ngắn gọn dựa trực tiếp trên số liệu cảm biến hoặc thời tiết thực tế' },
  },
  required: ['device', 'action', 'title', 'reason'],
};

const BRIEF_JSON_SCHEMA = {
  type: 'object',
  properties: {
    overallTone: { type: 'string', enum: ['ok', 'info', 'warn', 'danger'] },
    headline: { type: 'string', description: 'Tiêu đề tóm tắt tình trạng vườn hiện tại trong 1 câu ngắn' },
    summary: { type: 'string', description: 'Nhận định thực tế 2-3 câu dựa trên cảm biến và thời tiết; ghi rõ nếu dữ liệu cảm biến hoặc thời tiết đang thiếu' },
    weatherAlert: { type: 'string', description: 'Cảnh báo thời tiết và gợi ý che chắn, phủ bạt, thoát nước hoặc giữ ẩm cụ thể' },
    fertilizerTip: { type: 'string', description: 'Gợi ý bón phân NPK/hữu cơ/vi lượng và thời điểm bón an toàn theo loại cây, giai đoạn, độ ẩm đất và mưa nắng; kèm lưu ý đọc kỹ nhãn sản phẩm' },
    careChecklist: {
      type: 'array',
      items: { type: 'string' },
      description: '2 đến 4 việc cụ thể nhà nông nên làm trong hôm nay',
    },
    proposals: {
      type: 'array',
      items: PROPOSAL_ITEM_SCHEMA,
      description: 'Danh sách 0 đến 3 đề xuất thao tác thiết bị nếu thực sự cần thiết; để mảng rỗng nếu không cần bật/tắt thiết bị ngay',
    },
  },
  required: ['overallTone', 'headline', 'summary', 'weatherAlert', 'fertilizerTip', 'careChecklist', 'proposals'],
};

const CHAT_JSON_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description: 'Câu trả lời tiếng Việt gần gũi, rõ ý, có gạch đầu dòng từng bước thực hành cho nhà nông',
    },
    proposals: {
      type: 'array',
      items: PROPOSAL_ITEM_SCHEMA,
      description: 'Đề xuất 0 đến 2 thao tác thiết bị (pump/light/roof) chỉ khi phù hợp với câu hỏi và điều kiện thực tế; không tự khẳng định đã thực thi lệnh',
    },
  },
  required: ['reply', 'proposals'],
};

function createAgriAssistantService({
  getDeviceSnapshot,
  getRecentHistory,
  enqueueCommand,
  isDeviceOnline,
}) {
  const proposalStore = new Map();
  const briefCache = new Map();
  const rateLimitStore = new Map();
  let genaiClient = null;
  let cachedApiKey = null;

  function getConfig() {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    const model = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
    const enableSearch = String(process.env.GEMINI_ENABLE_SEARCH ?? 'true').trim().toLowerCase() !== 'false';
    const timeoutMs = Math.max(8000, Number(process.env.GEMINI_TIMEOUT_MS) || 28000);
    const briefCacheMs = Math.max(0, Number(process.env.AI_BRIEF_CACHE_MS) || 300000);
    const rateLimitMax = Math.max(2, Number(process.env.AI_RATE_LIMIT_MAX) || 8);
    const rateLimitWindowMs = Math.max(10000, Number(process.env.AI_RATE_LIMIT_WINDOW_MS) || 60000);
    const maxHistoryMessages = Math.max(2, Math.min(20, Number(process.env.AI_MAX_HISTORY_MESSAGES) || 10));

    return {
      apiKey,
      aiConfigured: Boolean(apiKey),
      model,
      enableSearch,
      timeoutMs,
      briefCacheMs,
      rateLimitMax,
      rateLimitWindowMs,
      maxHistoryMessages,
      defaults: {
        locationName: (process.env.DEFAULT_LOCATION_NAME || 'Phủ Lý, Hà Nam').trim(),
        lat: Number(process.env.DEFAULT_LAT) || 20.5453,
        lon: Number(process.env.DEFAULT_LON) || 105.9122,
        crop: (process.env.DEFAULT_CROP || 'Rau ăn lá / Cà chua').trim(),
        growthStage: (process.env.DEFAULT_GROWTH_STAGE || 'Sinh trưởng phát triển').trim(),
      },
    };
  }

  function getClient() {
    const cfg = getConfig();
    if (!cfg.apiKey) return null;
    if (!genaiClient || cachedApiKey !== cfg.apiKey) {
      genaiClient = new GoogleGenAI({
        apiKey: cfg.apiKey,
        httpOptions: { timeout: cfg.timeoutMs },
      });
      cachedApiKey = cfg.apiKey;
    }
    return genaiClient;
  }

  function checkRateLimit(clientKey) {
    const cfg = getConfig();
    const now = Date.now();
    const key = String(clientKey || 'global');
    const timestamps = (rateLimitStore.get(key) || []).filter((ts) => now - ts < cfg.rateLimitWindowMs);
    if (timestamps.length >= cfg.rateLimitMax) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((cfg.rateLimitWindowMs - (now - oldest)) / 1000));
      rateLimitStore.set(key, timestamps);
      return { allowed: false, retryAfterSec, remaining: 0, limit: cfg.rateLimitMax };
    }
    timestamps.push(now);
    rateLimitStore.set(key, timestamps);
    if (rateLimitStore.size > 500) {
      const firstKey = rateLimitStore.keys().next().value;
      rateLimitStore.delete(firstKey);
    }
    return { allowed: true, retryAfterSec: 0, remaining: cfg.rateLimitMax - timestamps.length, limit: cfg.rateLimitMax };
  }

  function pruneProposals(now = Date.now()) {
    for (const [id, p] of proposalStore.entries()) {
      if (now > p.expiresAt) {
        proposalStore.delete(id);
      }
    }
    while (proposalStore.size > MAX_PROPOSALS) {
      const oldestKey = proposalStore.keys().next().value;
      proposalStore.delete(oldestKey);
    }
  }

  function isRedundantProposal(device, action, deviceState) {
    if (!deviceState) return false;
    if (device === 'pump') {
      if (action === 'on' && deviceState.pumpOn) return true;
      if (action === 'off' && !deviceState.pumpOn) return true;
    }
    if (device === 'light') {
      if (action === 'on' && deviceState.lightOn) return true;
      if (action === 'off' && !deviceState.lightOn) return true;
    }
    if (device === 'roof') {
      const r = deviceState.roof?.state;
      if (action === 'open' && (r === 'open' || r === 'opening')) return true;
      if (action === 'close' && (r === 'closed' || r === 'closing')) return true;
      if (action === 'stop' && (r === 'stopped' || r === 'open' || r === 'closed')) return true;
    }
    return false;
  }

  function registerProposals(rawProposals, snapshot) {
    const now = Date.now();
    pruneProposals(now);
    if (!Array.isArray(rawProposals)) return [];

    const online = isDeviceOnline(now);
    const seenKeys = new Set();
    const registered = [];

    for (const item of rawProposals) {
      if (registered.length >= 3) break;
      if (!item || typeof item !== 'object') continue;
      const device = String(item.device || '').trim().toLowerCase();
      const action = String(item.action || '').trim().toLowerCase();
      if (!VALID_ACTIONS[device] || !VALID_ACTIONS[device].has(action)) continue;

      const dedupKey = `${device}:${action}`;
      if (seenKeys.has(dedupKey)) continue;
      if (online && isRedundantProposal(device, action, snapshot)) continue;
      seenKeys.add(dedupKey);

      const id = `prop_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const defaultTitle = ACTION_LABELS[device][action];
      const proposal = {
        id,
        device,
        deviceLabel: DEVICE_LABELS[device],
        action,
        actionLabel: defaultTitle,
        title: String(item.title || defaultTitle).trim().slice(0, 96) || defaultTitle,
        reason: String(item.reason || 'Đề xuất dựa trên dữ liệu cảm biến và thời tiết hiện tại.').trim().slice(0, 260),
        status: 'pending',
        deviceOnlineAtProposal: online,
        requiresManualSwitch: online ? !snapshot.manual : false,
        createdAt: now,
        expiresAt: now + PROPOSAL_TTL_MS,
      };
      proposalStore.set(id, proposal);
      registered.push(serializeProposal(proposal, snapshot));
    }

    return registered;
  }

  function serializeProposal(proposal, snapshot) {
    const online = isDeviceOnline();
    return {
      id: proposal.id,
      device: proposal.device,
      deviceLabel: proposal.deviceLabel,
      action: proposal.action,
      actionLabel: proposal.actionLabel,
      title: proposal.title,
      reason: proposal.reason,
      status: proposal.status,
      deviceOnline: online,
      requiresManualSwitch: online ? !snapshot.manual : false,
      expiresAt: proposal.expiresAt,
      executedCommands: proposal.executedCommands || null,
    };
  }

  // Tạo đề xuất an toàn trong kịch bản kiểm thử nội bộ (không dùng từ client bên ngoài)
  function createProposalForTest(device, action, reason) {
    const snap = getDeviceSnapshot();
    const list = registerProposals([{ device, action, title: ACTION_LABELS[device]?.[action] || action, reason }], snap);
    return list[0] || null;
  }

  // Cổng xác nhận Human-in-the-Loop: CHỈ thực thi khi người dùng bấm "Đồng ý thực thi"
  function executeConfirmedProposal(proposalId) {
    const now = Date.now();
    pruneProposals(now);
    const id = String(proposalId || '').trim();
    const proposal = proposalStore.get(id);
    if (!proposal) {
      return { ok: false, statusCode: 404, error: 'Đề xuất hành động không tồn tại hoặc đã hết hạn (quá 15 phút). Hãy yêu cầu AI phân tích lại.' };
    }
    if (proposal.status === 'executed') {
      return { ok: false, statusCode: 409, error: 'Đề xuất này đã được xác nhận thực thi trước đó.' };
    }
    if (proposal.status === 'dismissed') {
      return { ok: false, statusCode: 409, error: 'Đề xuất này đã được bạn bỏ qua trước đó.' };
    }
    if (!isDeviceOnline(now)) {
      return {
        ok: false,
        statusCode: 503,
        error: 'ESP32 đang ngoại tuyến nên không thể gửi lệnh điều khiển. Hãy kiểm tra WiFi/nguồn hoặc dùng Web nội bộ LAN.',
      };
    }

    const snap = getDeviceSnapshot();
    const queuedCommands = [];
    let autoSwitchedToManual = false;

    // Theo lựa chọn Pha 1 của người dùng: tự chuyển sang Thủ công rồi gửi lệnh thiết bị trong 1 thao tác
    if (!snap.manual) {
      const modeCmd = enqueueCommand('mode', { manual: true });
      queuedCommands.push({ id: modeCmd.id, type: modeCmd.type, label: modeCmd.label });
      autoSwitchedToManual = true;
    }

    let deviceCmd;
    if (proposal.device === 'pump') {
      deviceCmd = enqueueCommand('pump', { state: proposal.action === 'on' });
    } else if (proposal.device === 'light') {
      deviceCmd = enqueueCommand('light', { state: proposal.action === 'on' });
    } else if (proposal.device === 'roof') {
      deviceCmd = enqueueCommand('roof', { action: proposal.action });
    } else {
      return { ok: false, statusCode: 400, error: 'Thiết bị đề xuất không hợp lệ.' };
    }

    queuedCommands.push({ id: deviceCmd.id, type: deviceCmd.type, label: deviceCmd.label });
    proposal.status = 'executed';
    proposal.executedAt = now;
    proposal.executedCommands = queuedCommands;

    const msg = autoSwitchedToManual
      ? `Đã chuyển sang Thủ công và gửi lệnh: ${deviceCmd.label}`
      : `Đã gửi lệnh theo xác nhận của bạn: ${deviceCmd.label}`;

    return {
      ok: true,
      statusCode: 202,
      message: msg,
      autoSwitchedToManual,
      queuedCommands,
      proposal: serializeProposal(proposal, getDeviceSnapshot()),
    };
  }

  function dismissProposal(proposalId) {
    const now = Date.now();
    pruneProposals(now);
    const id = String(proposalId || '').trim();
    const proposal = proposalStore.get(id);
    if (!proposal) {
      return { ok: false, statusCode: 404, error: 'Không tìm thấy đề xuất hoặc đề xuất đã hết hạn.' };
    }
    if (proposal.status === 'executed') {
      return { ok: false, statusCode: 409, error: 'Đề xuất này đã được thực thi rồi.' };
    }
    proposal.status = 'dismissed';
    return {
      ok: true,
      statusCode: 200,
      message: 'Đã bỏ qua đề xuất hành động.',
      proposal: serializeProposal(proposal, getDeviceSnapshot()),
    };
  }

  function sanitizeProfile(raw = {}) {
    const defaults = getConfig().defaults;
    const locationName = String(raw.locationName || defaults.locationName).trim().slice(0, 80) || defaults.locationName;
    const crop = String(raw.crop || defaults.crop).trim().slice(0, 64) || defaults.crop;
    const growthStage = String(raw.growthStage || defaults.growthStage).trim().slice(0, 64) || defaults.growthStage;
    const lat = raw.lat !== undefined && raw.lat !== null && raw.lat !== '' && Number.isFinite(Number(raw.lat))
      ? Number(Number(raw.lat).toFixed(4))
      : null;
    const lon = raw.lon !== undefined && raw.lon !== null && raw.lon !== '' && Number.isFinite(Number(raw.lon))
      ? Number(Number(raw.lon).toFixed(4))
      : null;
    return { locationName, crop, growthStage, lat, lon };
  }

  function summarizeRecentTrend(historyPts) {
    if (!Array.isArray(historyPts) || historyPts.length < 2) {
      return 'Chưa có đủ lịch sử đo để tính xu hướng.';
    }
    const recent = historyPts.slice(-36); // tối đa ~3 phút đến 1 giờ gần nhất
    const first = recent[0];
    const last = recent[recent.length - 1];
    const mins = Math.max(1, Math.round((last.ts - first.ts) / 60000));
    const dTemp = Number((last.t - first.t).toFixed(1));
    const dSoil = Number((last.s - first.s).toFixed(1));
    const dLight = Number((last.l - first.l).toFixed(1));
    return `Xu hướng ${mins} phút gần đây (${recent.length} mẫu): nhiệt độ ${dTemp >= 0 ? '+' : ''}${dTemp}°C, độ ẩm đất ${dSoil >= 0 ? '+' : ''}${dSoil}%, ánh sáng ${dLight >= 0 ? '+' : ''}${dLight}%.`;
  }

  function buildContextBlock(profile, snapshot, weather, historyPts) {
    const now = Date.now();
    const online = isDeviceOnline(now);
    const hasSync = Boolean(snapshot.cloud?.hasReceivedSync);
    const s = snapshot.sensors || {};
    const cfg = snapshot.settings || {};
    const roof = snapshot.roof || {};

    const lines = [];
    lines.push(`=== HỒ SƠ CANH TÁC ===`);
    lines.push(`- Địa điểm: ${profile.locationName}`);
    lines.push(`- Cây trồng: ${profile.crop}`);
    lines.push(`- Giai đoạn sinh trưởng: ${profile.growthStage}`);
    lines.push(`- Thời điểm hiện tại (giờ VN): ${new Date(now).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}`);

    lines.push(`\n=== CẢM BIẾN & THIẾT BỊ NHÀ KÍNH ESP32 ===`);
    if (!hasSync) {
      lines.push(`- Trạng thái ESP32: CHƯA KẾT NỐI (chưa từng nhận gói cảm biến nào). KHÔNG ĐƯỢC tự bịa số liệu cảm biến!`);
    } else {
      const agoSec = Math.round(Math.max(0, now - (snapshot.cloud?.lastSeenMs || now)) / 1000);
      lines.push(`- Trạng thái ESP32: ${online ? 'TRỰC TUYẾN (ONLINE)' : `NGOẠI TUYẾN (OFFLINE — dữ liệu cũ cách đây ${agoSec} giây, không thể điều khiển từ xa lúc này)`}`);
      lines.push(`- Chế độ vận hành hiện tại: ${snapshot.manual ? 'THỦ CÔNG (Manual)' : 'TỰ ĐỘNG (Auto)'}`);
      lines.push(`- Nhiệt độ không khí: ${s.dhtValid ? `${s.tempC} °C (ngưỡng nóng > ${snapshot.tempHot} °C)` : 'Chưa có số đo hợp lệ'}`);
      lines.push(`- Độ ẩm không khí: ${s.dhtValid ? `${s.airHumi} %` : 'Chưa có số đo hợp lệ'}`);
      lines.push(`- Độ ẩm đất: ${s.soilPct} % (ngưỡng tự bật bơm < ${cfg.soilOn}%, tự tắt bơm >= ${cfg.soilOff}%)`);
      lines.push(`- Ánh sáng trong vườn: ${s.lightPct} % (ngưỡng tự bật đèn <= ${cfg.lightOn}%)`);
      lines.push(`- Cảm biến mưa tại vườn: ${s.isRaining ? 'ĐANG CÓ MƯA' : 'Không mưa'} (ADC=${s.rainRaw}, ngưỡng mưa < ${cfg.rainThreshold})`);
      lines.push(`- Máy bơm nước: ${snapshot.pumpOn ? 'ĐANG BẬT' : 'ĐANG TẮT'}`);
      lines.push(`- Đèn chiếu cây: ${snapshot.lightOn ? 'ĐANG BẬT' : 'ĐANG TẮT'}`);
      lines.push(`- Màn chắn trượt (mái che): ${roof.state} (${roof.label})`);
      lines.push(`- Cảnh báo tự động hiện tại: ${snapshot.auto?.title || '--'} — ${snapshot.auto?.detail || '--'}`);
      lines.push(`- ${summarizeRecentTrend(historyPts)}`);
    }

    lines.push(`\n=== THỜI TIẾT THỰC TẾ & DỰ BÁO NGẮN HẠN ===`);
    if (!weather || !weather.ok) {
      lines.push(`- Trạng thái thời tiết: KHÔNG LẤY ĐƯỢC (${weather?.error || 'lỗi kết nối'}). Hãy nói rõ với nông dân là dữ liệu thời tiết tạm thiếu, không tự bịa số liệu thời tiết!`);
    } else {
      const c = weather.current;
      const n6 = weather.next6h;
      const n24 = weather.next24h;
      lines.push(`- Nguồn: ${weather.provider} · Vị trí: ${weather.location?.name}`);
      lines.push(`- Hiện tại: ${c.condition}, ${c.tempC}°C (cảm giác ${c.apparentTempC}°C), ẩm ${c.humidityPct}%, mưa hiện tại ${c.rainMm} mm, gió ${c.windKmh} km/h (giật ${c.gustKmh} km/h), UV ${c.uvIndex}`);
      lines.push(`- Dự báo 6 giờ tới: xác suất mưa tối đa ${n6.maxRainProbPct}%, tổng lượng mưa ${n6.totalRainMm} mm, nhiệt độ ${n6.tempMinC}–${n6.tempMaxC}°C, gió tối đa ${n6.maxWindKmh} km/h (giật ${n6.maxGustKmh} km/h), UV tối đa ${n6.maxUv}`);
      lines.push(`- Dự báo 24 giờ tới: xác suất mưa tối đa ${n24.maxRainProbPct}%, tổng lượng mưa ${n24.totalRainMm} mm, nhiệt độ ${n24.tempMinC}–${n24.tempMaxC}°C, gió giật tới ${n24.maxGustKmh} km/h`);
      if (Array.isArray(weather.daily) && weather.daily.length) {
        const dStr = weather.daily
          .map((d) => `${d.date}: ${d.condition} (${d.tempMinC}–${d.tempMaxC}°C, mưa ${d.rainSumMm}mm / ${d.rainProbMaxPct}%, gió giật ${d.gustMaxKmh}km/h)`)
          .join(' | ');
        lines.push(`- Dự báo 3 ngày: ${dStr}`);
      }
      if (weather.risks?.length) {
        lines.push(`- Rủi ro thời tiết nổi bật: ${weather.risks.join('; ')}`);
      }
    }

    return lines.join('\n');
  }

  function buildSystemInstruction(mode) {
    const base = [
      'Bạn là Trợ lý Nông nghiệp Thông minh đồng hành cùng nhà nông Việt Nam vận hành nhà kính IoT ESP32.',
      'NGUYÊN TẮC BẮT BUỘC:',
      '1. Ngôn ngữ: Tiếng Việt tự nhiên, gần gũi, dễ hiểu, thực tế, đi thẳng vào bước làm cụ thể; tránh thuật ngữ học thuật khó hiểu.',
      '2. Trung thực tuyệt đối với dữ liệu: Chỉ dựa vào số liệu cảm biến và thời tiết có trong bối cảnh. Nếu ESP32 đang ngoại tuyến/chưa có dữ liệu hoặc thời tiết bị lỗi, PHẢI nói rõ dữ liệu đó đang thiếu/cũ — tuyệt đối không bịa số đo.',
      '3. An toàn nông học: Khi tư vấn phân bón (NPK, hữu cơ, vi lượng, phân bón lá) hoặc phòng trừ sâu bệnh, luôn căn cứ vào loại cây, giai đoạn sinh trưởng, độ ẩm đất và dự báo mưa nắng (ví dụ: không bón phân/phun thuốc ngay trước mưa to hoặc lúc nắng gắt), nhắc kiểm tra nhãn bao bì/hướng dẫn khuyến nông địa phương, không khuyến cáo pha trộn hóa chất nguy hiểm.',
      '4. Ứng phó thời tiết: Đưa lời khuyên rõ ràng về che lưới, phủ bạt, đóng/mở mái che, gia cố giàn, thoát nước hoặc giữ ẩm khi có mưa lớn, gió mạnh, nắng nóng hoặc rét đậm.',
      '5. Điều khiển thiết bị CÓ XÁC NHẬN (Human-in-the-Loop):',
      '   - Các thiết bị nhà kính duy nhất có thể đề xuất là: "pump" (on/off), "light" (on/off), "roof" (open/close/stop).',
      '   - KHÔNG BAO GIỜ nói rằng bạn đã tự bật/tắt thiết bị. Chỉ đưa vào mảng "proposals" để hiển thị Thẻ Đề xuất cho người dùng bấm "Đồng ý thực thi" hoặc "Bỏ qua".',
      '   - Nếu ESP32 đang ngoại tuyến hoặc chưa kết nối, để mảng "proposals" rỗng [].',
      '   - Không đề xuất lệnh trùng với trạng thái hiện tại của thiết bị (ví dụ bơm đang bật thì không đề xuất bật bơm).',
    ];
    if (mode === 'brief') {
      base.push('6. Với chế độ Tư vấn nhanh: Trả về JSON đúng schema đã khai báo, súc tích, rõ ý, mỗi mục gọn gàng để nông dân đọc lướt được trong 15 giây.');
    } else {
      base.push('6. Với chế độ Hỏi đáp: Trả về JSON đúng schema đã khai báo gồm "reply" (Markdown nhẹ: gạch đầu dòng, in đậm ý chính) và "proposals" (chỉ đề xuất thao tác thiết bị khi thật sự liên quan và cần thiết).');
    }
    return base.join('\n');
  }

  function extractCitations(interaction) {
    const sources = [];
    const seen = new Set();
    const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];

    for (const step of steps) {
      if (step?.type !== 'model_output') continue;
      for (const block of step.content || []) {
        if (block?.type !== 'text' || !Array.isArray(block.annotations)) continue;
        for (const ann of block.annotations) {
          if (ann?.type !== 'url_citation' || !ann.url) continue;
          const url = String(ann.url).trim();
          if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
          seen.add(url);
          let fallbackTitle = url;
          try {
            fallbackTitle = new URL(url).hostname.replace(/^www\./, '');
          } catch {
            // ignore
          }
          sources.push({
            title: String(ann.title || fallbackTitle).trim().slice(0, 80),
            url,
          });
          if (sources.length >= 6) return sources;
        }
      }
    }
    return sources;
  }

  function extractSearchQueries(interaction) {
    const queries = [];
    const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
    for (const step of steps) {
      if (step?.type === 'google_search_call' && Array.isArray(step.arguments?.queries)) {
        for (const q of step.arguments.queries) {
          if (typeof q === 'string' && q.trim()) queries.push(q.trim());
        }
      }
    }
    return queries.slice(0, 4);
  }

  function parseJsonSafely(text) {
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();
    try {
      return JSON.parse(trimmed);
    } catch {
      const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fenced && fenced[1]) {
        try {
          return JSON.parse(fenced[1].trim());
        } catch {
          // ignore
        }
      }
      const firstBrace = trimmed.indexOf('{');
      const lastBrace = trimmed.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        try {
          return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
        } catch {
          // ignore
        }
      }
      return null;
    }
  }

  function isSearchToolUnavailableError(err) {
    const msg = String(err?.message || err || '').toLowerCase();
    const status = Number(err?.status || err?.statusCode || 0);
    if (msg.includes('google_search') || msg.includes('search grounding') || msg.includes('grounding')) {
      return true;
    }
    if ((status === 400 || status === 403) && (msg.includes('tool') || msg.includes('not supported') || msg.includes('free tier') || msg.includes('billing'))) {
      return true;
    }
    return false;
  }

  function classifyGeminiError(err) {
    const msg = String(err?.message || err || '');
    const lower = msg.toLowerCase();
    const status = Number(err?.status || err?.statusCode || 0);

    if (status === 429 || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
      return {
        statusCode: 429,
        code: 'GEMINI_QUOTA',
        error: 'Gemini API đang tạm chạm giới hạn lượt gọi (quota). Hãy đợi khoảng 30–60 giây rồi thử lại.',
      };
    }
    if (status === 401 || status === 403 || lower.includes('api key') || lower.includes('permission_denied') || lower.includes('unauthenticated')) {
      return {
        statusCode: 502,
        code: 'GEMINI_AUTH',
        error: 'GEMINI_API_KEY không hợp lệ hoặc chưa đủ quyền truy cập mô hình. Hãy kiểm tra lại biến môi trường trên Render.com.',
      };
    }
    if (lower.includes('timeout') || lower.includes('aborted') || err?.name === 'AbortError') {
      return {
        statusCode: 504,
        code: 'GEMINI_TIMEOUT',
        error: 'Trợ lý AI phản hồi quá chậm do mạng hoặc dịch vụ đang bận. Vui lòng thử lại.',
      };
    }
    return {
      statusCode: 502,
      code: 'GEMINI_ERROR',
      error: 'Không thể kết nối tới Gemini API lúc này. Dữ liệu cảm biến và điều khiển trực tiếp vẫn hoạt động bình thường.',
    };
  }

  async function callGeminiInteraction({ input, systemInstruction, schema }) {
    const cfg = getConfig();
    const client = getClient();
    if (!client) {
      const err = new Error('GEMINI_API_KEY chưa được cấu hình');
      err.isNotConfigured = true;
      throw err;
    }

    const basePayload = {
      model: cfg.model,
      input,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    };

    let searchGrounded = false;
    let searchFallbackNote = null;

    if (cfg.enableSearch) {
      try {
        const interaction = await client.interactions.create({
          ...basePayload,
          tools: [{ type: 'google_search' }],
        });
        const sources = extractCitations(interaction);
        const queries = extractSearchQueries(interaction);
        searchGrounded = sources.length > 0 || queries.length > 0;
        return {
          interaction,
          text: interaction.output_text || '',
          sources,
          queries,
          searchRequested: true,
          searchGrounded,
          searchFallbackNote: null,
          model: cfg.model,
        };
      } catch (err) {
        if (!isSearchToolUnavailableError(err)) {
          throw err;
        }
        // Tự động fallback không dùng google_search (thường gặp trên Free Tier của gemini-3.5-flash-lite)
        searchFallbackNote = 'Tài khoản Gemini API hiện tại chưa bật Google Search grounding; đã chuyển sang tư vấn trực tiếp bằng cảm biến + thời tiết thực tế.';
      }
    }

    const interaction = await client.interactions.create(basePayload);
    return {
      interaction,
      text: interaction.output_text || '',
      sources: [],
      queries: [],
      searchRequested: cfg.enableSearch,
      searchGrounded: false,
      searchFallbackNote,
      model: cfg.model,
    };
  }

  function makeBriefCacheKey(profile, snapshot, weather) {
    const online = isDeviceOnline();
    const s = snapshot.sensors || {};
    const tempBucket = s.dhtValid ? Math.round(Number(s.tempC) / 2) : 'na';
    const soilBucket = Math.round(Number(s.soilPct || 0) / 5);
    const lightBucket = Math.round(Number(s.lightPct || 0) / 10);
    const wKey = weather?.ok
      ? `${weather.location?.lat?.toFixed(2)},${weather.location?.lon?.toFixed(2)},${weather.current?.weatherCode},${Math.round((weather.next6h?.maxRainProbPct || 0) / 15)}`
      : 'w-err';
    return [
      profile.locationName.toLowerCase(),
      profile.crop.toLowerCase(),
      profile.growthStage.toLowerCase(),
      online ? 'on' : 'off',
      snapshot.manual ? 'm' : 'a',
      snapshot.pumpOn ? 'p1' : 'p0',
      snapshot.lightOn ? 'l1' : 'l0',
      snapshot.roof?.state || 'u',
      s.isRaining ? 'r1' : 'r0',
      tempBucket,
      soilBucket,
      lightBucket,
      wKey,
    ].join('|');
  }

  async function generateQuickBrief({ profile: rawProfile, weather, forceRefresh = false, clientKey = 'global' }) {
    const cfg = getConfig();
    const profile = sanitizeProfile(rawProfile);
    const snapshot = getDeviceSnapshot();
    const cacheKey = makeBriefCacheKey(profile, snapshot, weather);
    const now = Date.now();

    if (!forceRefresh && cfg.briefCacheMs > 0) {
      const cached = briefCache.get(cacheKey);
      if (cached && now - cached.ts < cfg.briefCacheMs) {
        // Re-serialize proposals để cập nhật trạng thái pending/executed/online mới nhất
        const freshProposals = cached.proposalIds
          .map((pid) => proposalStore.get(pid))
          .filter(Boolean)
          .map((p) => serializeProposal(p, snapshot));
        return {
          ok: true,
          cached: true,
          cacheExpiresInSec: Math.max(1, Math.ceil((cfg.briefCacheMs - (now - cached.ts)) / 1000)),
          ...cached.data,
          proposals: freshProposals,
        };
      }
    }

    if (!cfg.aiConfigured) {
      return {
        ok: false,
        statusCode: 503,
        code: 'AI_NOT_CONFIGURED',
        error: 'Máy chủ chưa cấu hình biến môi trường GEMINI_API_KEY trên Render.com. Hãy thêm khóa API từ Google AI Studio để bật Trợ lý Nông nghiệp AI.',
        weather,
        profile,
      };
    }

    const rl = checkRateLimit(clientKey);
    if (!rl.allowed) {
      return {
        ok: false,
        statusCode: 429,
        code: 'RATE_LIMITED',
        retryAfterSec: rl.retryAfterSec,
        error: `Bạn đang gửi yêu cầu AI hơi nhanh (tối đa ${rl.limit} lượt/phút). Vui lòng đợi ${rl.retryAfterSec} giây rồi thử lại.`,
      };
    }

    const contextBlock = buildContextBlock(profile, snapshot, weather, getRecentHistory());
    const prompt = [
      contextBlock,
      '',
      'Hãy phân tích toàn diện tình trạng nhà kính hiện tại kết hợp dự báo thời tiết ngắn hạn và đưa ra bản Tư vấn nhanh cho nhà nông:',
      '- Đánh giá rõ nhiệt độ, độ ẩm đất, ánh sáng, mưa tại vườn so với thời tiết bên ngoài.',
      '- Cảnh báo sớm mưa lớn, gió giật, nắng gắt/UV hoặc rét đậm và gợi ý che lưới, phủ bạt, đóng/mở mái hoặc thoát nước.',
      '- Gợi ý phân bón (NPK, hữu cơ, vi lượng) và thời điểm bón an toàn phù hợp loại cây + giai đoạn sinh trưởng + độ ẩm đất + khả năng mưa.',
      '- Chỉ đề xuất thao tác thiết bị (pump/light/roof) khi thật sự cần thiết và ESP32 đang online.',
    ].join('\n');

    try {
      const res = await callGeminiInteraction({
        input: prompt,
        systemInstruction: buildSystemInstruction('brief'),
        schema: BRIEF_JSON_SCHEMA,
      });

      const parsed = parseJsonSafely(res.text);
      if (!parsed || typeof parsed !== 'object') {
        return {
          ok: false,
          statusCode: 502,
          code: 'AI_PARSE_ERROR',
          error: 'Phản hồi từ AI chưa đúng định dạng mong đợi. Vui lòng bấm làm mới để thử lại.',
        };
      }

      const validTones = new Set(['ok', 'info', 'warn', 'danger']);
      const brief = {
        overallTone: validTones.has(parsed.overallTone) ? parsed.overallTone : 'info',
        headline: String(parsed.headline || 'Tư vấn nhanh tình trạng nhà kính').trim().slice(0, 180),
        summary: String(parsed.summary || '').trim().slice(0, 800),
        weatherAlert: String(parsed.weatherAlert || '').trim().slice(0, 700),
        fertilizerTip: String(parsed.fertilizerTip || '').trim().slice(0, 700),
        careChecklist: Array.isArray(parsed.careChecklist)
          ? parsed.careChecklist.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 5)
          : [],
      };

      const proposals = registerProposals(parsed.proposals, snapshot);

      const responseData = {
        generatedAtMs: now,
        model: res.model,
        profile,
        weather,
        brief,
        proposals,
        sources: res.sources,
        searchGrounded: res.searchGrounded,
        searchFallbackNote: res.searchFallbackNote,
        deviceOnline: isDeviceOnline(now),
      };

      if (cfg.briefCacheMs > 0) {
        briefCache.set(cacheKey, {
          ts: now,
          proposalIds: proposals.map((p) => p.id),
          data: responseData,
        });
        while (briefCache.size > MAX_BRIEF_CACHE_ENTRIES) {
          const oldest = briefCache.keys().next().value;
          briefCache.delete(oldest);
        }
      }

      return {
        ok: true,
        cached: false,
        cacheExpiresInSec: Math.round(cfg.briefCacheMs / 1000),
        ...responseData,
      };
    } catch (err) {
      if (err?.isNotConfigured) {
        return {
          ok: false,
          statusCode: 503,
          code: 'AI_NOT_CONFIGURED',
          error: 'Máy chủ chưa cấu hình biến môi trường GEMINI_API_KEY.',
        };
      }
      const mapped = classifyGeminiError(err);
      return { ok: false, ...mapped };
    }
  }

  async function chatWithAssistant({ message, history = [], profile: rawProfile, weather, clientKey = 'global' }) {
    const cfg = getConfig();
    const userMessage = String(message || '').trim().slice(0, 1200);
    if (!userMessage) {
      return { ok: false, statusCode: 400, error: 'Vui lòng nhập câu hỏi trước khi gửi.' };
    }

    if (!cfg.aiConfigured) {
      return {
        ok: false,
        statusCode: 503,
        code: 'AI_NOT_CONFIGURED',
        error: 'Máy chủ chưa cấu hình GEMINI_API_KEY trên Render.com nên Trợ lý AI chưa thể trả lời. Hãy thêm GEMINI_API_KEY trong phần Environment của Render.',
      };
    }

    const rl = checkRateLimit(clientKey);
    if (!rl.allowed) {
      return {
        ok: false,
        statusCode: 429,
        code: 'RATE_LIMITED',
        retryAfterSec: rl.retryAfterSec,
        error: `Bạn đang hỏi hơi nhanh (tối đa ${rl.limit} lượt/phút). Vui lòng đợi ${rl.retryAfterSec} giây rồi gửi tiếp.`,
      };
    }

    const profile = sanitizeProfile(rawProfile);
    const snapshot = getDeviceSnapshot();
    const contextBlock = buildContextBlock(profile, snapshot, weather, getRecentHistory());

    // Cắt lịch sử chat tối đa AI_MAX_HISTORY_MESSAGES (10 tin nhắn) để tiết kiệm token & bảo vệ quota
    const cleanHistory = Array.isArray(history)
      ? history
          .slice(-cfg.maxHistoryMessages)
          .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
          .map((m) => ({
            role: m.role === 'assistant' ? 'Trợ lý' : 'Nhà nông',
            text: m.text.trim().slice(0, 700),
          }))
      : [];

    const promptParts = [contextBlock];
    if (cleanHistory.length > 0) {
      promptParts.push('\n=== HỘI THOẠI GẦN ĐÂY ===');
      for (const h of cleanHistory) {
        promptParts.push(`${h.role}: ${h.text}`);
      }
    }
    promptParts.push('\n=== CÂU HỎI MỚI CỦA NHÀ NÔNG ===');
    promptParts.push(userMessage);

    try {
      const res = await callGeminiInteraction({
        input: promptParts.join('\n'),
        systemInstruction: buildSystemInstruction('chat'),
        schema: CHAT_JSON_SCHEMA,
      });

      const parsed = parseJsonSafely(res.text);
      const replyText = parsed && typeof parsed.reply === 'string' && parsed.reply.trim()
        ? parsed.reply.trim()
        : String(res.text || 'Xin lỗi, tôi chưa nhận được nội dung phản hồi rõ ràng. Bạn thử hỏi lại ngắn gọn hơn nhé.').trim();

      const proposals = registerProposals(parsed?.proposals, snapshot);

      return {
        ok: true,
        generatedAtMs: Date.now(),
        model: res.model,
        reply: replyText,
        proposals,
        sources: res.sources,
        searchGrounded: res.searchGrounded,
        searchFallbackNote: res.searchFallbackNote,
        deviceOnline: isDeviceOnline(),
      };
    } catch (err) {
      if (err?.isNotConfigured) {
        return {
          ok: false,
          statusCode: 503,
          code: 'AI_NOT_CONFIGURED',
          error: 'Máy chủ chưa cấu hình GEMINI_API_KEY.',
        };
      }
      const mapped = classifyGeminiError(err);
      return { ok: false, ...mapped };
    }
  }

  return {
    getConfig,
    sanitizeProfile,
    generateQuickBrief,
    chatWithAssistant,
    executeConfirmedProposal,
    dismissProposal,
    createProposalForTest,
  };
}

module.exports = {
  createAgriAssistantService,
};
