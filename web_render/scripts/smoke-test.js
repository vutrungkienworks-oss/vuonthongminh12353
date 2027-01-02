'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const { createAgriAssistantService } = require('../services/agriAssistantService');
const { createWeatherService, lookupBuiltinVnLocation, sanitizeClientWeather } = require('../services/weatherService');

const TEST_PORT = 3456;
const TEST_KEY = 'test-render-api-key-1234567890';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

async function waitForHealth(retries = 20) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return res.json();
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not become healthy in time');
}

async function run() {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DEVICE_API_KEY: TEST_KEY,
      DEVICE_OFFLINE_MS: '10000',
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let logs = '';
  proc.stdout.on('data', (d) => { logs += d.toString(); });
  proc.stderr.on('data', (d) => { logs += d.toString(); });

  try {
    const health1 = await waitForHealth();
    assert.strictEqual(health1.ok, true);
    assert.strictEqual(health1.deviceOnline, false);
    assert.strictEqual(health1.apiKeyConfigured, true);
    assert.strictEqual(health1.aiConfigured, false);
    assert.strictEqual(health1.aiModel, 'gemini-3.5-flash-lite');

    // 1. Reject bad API key
    const badRes = await fetch(`${BASE}/api/device/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': 'wrong' },
      body: JSON.stringify({}),
    });
    assert.strictEqual(badRes.status, 401);

    // 2. Reject control when ESP32 is offline
    const offRes = await fetch(`${BASE}/api/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ manual: true }),
    });
    assert.strictEqual(offRes.status, 503);

    // 3. Simulate ESP32 telemetry sync (AUTO mode)
    const syncPayload = {
      manual: false,
      hasSensorData: true,
      pumpOn: false,
      lightOn: true,
      tempHot: 36.0,
      tempCool: 35.0,
      sensors: {
        dhtValid: true,
        tempC: 29.4,
        airHumi: 68.5,
        soilRaw: 3050,
        soilPct: 52.4,
        rainRaw: 4095,
        isRaining: false,
        lightRaw: 3600,
        lightPct: 23.1,
      },
      roof: { state: 'open', label: 'MO', limitClose: false, limitOpen: true },
      settings: { soilOn: 35, soilOff: 68, rainThreshold: 2500, servoSpeed: 45, lightOn: 30 },
      auto: { title: 'ĐANG CHIẾU SÁNG', detail: 'Cường độ ánh sáng dưới ngưỡng bật đèn', level: 'warn' },
      wifi: { connected: true, ssid: 'GreenhouseWiFi', ip: '192.168.1.55', rssi: -56 },
      blynk: { enabled: true, connected: true },
      sys: { uptimeSec: 320, freeHeap: 185000 },
    };

    const sync1 = await fetch(`${BASE}/api/device/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': TEST_KEY },
      body: JSON.stringify(syncPayload),
    });
    assert.strictEqual(sync1.status, 200);
    const sync1Json = await sync1.json();
    assert.strictEqual(sync1Json.ok, true);
    assert.deepStrictEqual(sync1Json.commands, []);

    // 4. Guardrail: pump control blocked in AUTO mode (409)
    const pumpBlocked = await fetch(`${BASE}/api/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'on' }),
    });
    assert.strictEqual(pumpBlocked.status, 409);

    // 5. Queue mode switch -> manual
    const modeRes = await fetch(`${BASE}/api/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ manual: true }),
    });
    assert.strictEqual(modeRes.status, 202);
    const modeJson = await modeRes.json();
    assert.ok(modeJson.queuedCommand.id);

    // 6. ESP32 receives queued command on next sync
    const sync2 = await fetch(`${BASE}/api/device/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': TEST_KEY },
      body: JSON.stringify(syncPayload),
    });
    const sync2Json = await sync2.json();
    assert.strictEqual(sync2Json.commands.length, 1);
    assert.strictEqual(sync2Json.commands[0].type, 'mode');
    assert.strictEqual(sync2Json.commands[0].payload.manual, true);

    // 7. ESP32 sends ack + manual=true
    const sync3 = await fetch(`${BASE}/api/device/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': TEST_KEY },
      body: JSON.stringify({
        ...syncPayload,
        manual: true,
        acks: [{ id: sync2Json.commands[0].id, ok: true, message: 'Da chuyen sang THU CONG' }],
      }),
    });
    assert.strictEqual(sync3.status, 200);

    // 8. Now pump command succeeds (202)
    const pumpOk = await fetch(`${BASE}/api/pump`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'on' }),
    });
    assert.strictEqual(pumpOk.status, 202);

    // 9. Verify dashboard HTML & state endpoint
    const htmlRes = await fetch(`${BASE}/`);
    assert.strictEqual(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Smart Greenhouse IoT'));
    assert.ok(html.includes('Trợ lý Nông nghiệp Thông minh'));
    assert.ok(html.includes('btnRefreshBrief'));
    assert.ok(html.includes('chatDrawer'));
    assert.ok(html.includes('btnChatFab'));

    const stateRes = await fetch(`${BASE}/api/state?hist=1&window=1h`);
    const stateJson = await stateRes.json();
    assert.strictEqual(stateJson.cloud.deviceOnline, true);
    assert.strictEqual(stateJson.manual, true);
    assert.ok(stateJson.history.length >= 1);

    // 10. Verify Assistant config never leaks secret key
    const cfgRes = await fetch(`${BASE}/api/assistant/config`);
    assert.strictEqual(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.strictEqual(cfgJson.aiConfigured, false);
    assert.strictEqual(cfgJson.model, 'gemini-3.5-flash-lite');
    assert.strictEqual('apiKey' in cfgJson, false);
    assert.strictEqual('GEMINI_API_KEY' in cfgJson, false);

    // 11. Graceful 503 when GEMINI_API_KEY is missing (no crash, no auto-commands)
    const briefNoKey = await fetch(`${BASE}/api/assistant/brief`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: { locationName: 'Phủ Lý, Hà Nam', crop: 'Cà chua' } }),
    });
    assert.strictEqual(briefNoKey.status, 503);
    const briefNoKeyJson = await briefNoKey.json();
    assert.strictEqual(briefNoKeyJson.code, 'AI_NOT_CONFIGURED');

    const chatNoKey = await fetch(`${BASE}/api/assistant/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Bón phân gì hôm nay?', history: [] }),
    });
    assert.strictEqual(chatNoKey.status, 503);
    const chatNoKeyJson = await chatNoKey.json();
    assert.strictEqual(chatNoKeyJson.code, 'AI_NOT_CONFIGURED');

    // 12. Reject forged/unregistered proposal execution (Human-in-the-Loop guardrail)
    const badExec = await fetch(`${BASE}/api/assistant/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposalId: 'forged_id_999' }),
    });
    assert.strictEqual(badExec.status, 404);

    // 13. Weather endpoint returns clean Open-Meteo JSON (or clean unavailable object if offline)
    const weatherRes = await fetch(`${BASE}/api/weather?lat=20.5453&lon=105.9122&location=Phu+Ly`);
    const weatherJson = await weatherRes.json();
    assert.ok(weatherRes.status === 200 || weatherRes.status === 502);
    assert.strictEqual(typeof weatherJson.ok, 'boolean');
    if (weatherJson.ok) {
      assert.ok(['MET Norway', 'Open-Meteo', 'wttr.in'].includes(weatherJson.provider));
      assert.strictEqual(typeof weatherJson.current.tempC, 'number');
      assert.strictEqual(typeof weatherJson.next6h.maxRainProbPct, 'number');
      console.log(`[WEATHER OK · ${weatherJson.provider}] ${weatherJson.location.name}: ${weatherJson.current.tempC}°C, ${weatherJson.current.condition}, mưa 6h: ${weatherJson.next6h.maxRainProbPct}%`);
    }

    // 14. Unit test Human-in-the-Loop confirmation, Auto->Manual auto-switch, dismiss & offline guardrails
    let mockOnline = true;
    let mockState = {
      manual: false,
      pumpOn: false,
      lightOn: false,
      roof: { state: 'open', label: 'MO' },
      sensors: { dhtValid: true, tempC: 31, airHumi: 65, soilPct: 24, lightPct: 60, isRaining: false },
      settings: { soilOn: 35, soilOff: 68, rainThreshold: 2500, servoSpeed: 45, lightOn: 30 },
      cloud: { deviceOnline: true, hasReceivedSync: true, lastSeenMs: Date.now() },
    };
    const mockQueued = [];
    const mockSvc = createAgriAssistantService({
      getDeviceSnapshot: () => mockState,
      getRecentHistory: () => [],
      isDeviceOnline: () => mockOnline,
      enqueueCommand: (type, payload) => {
        const cmd = { id: `mock_${mockQueued.length + 1}`, type, payload, label: `${type}:${JSON.stringify(payload)}` };
        mockQueued.push(cmd);
        return cmd;
      },
    });

    assert.strictEqual(mockSvc.createProposalForTest('fan', 'on', 'invalid device'), null);
    assert.strictEqual(mockSvc.createProposalForTest('pump', 'off', 'already off'), null);

    const prop1 = mockSvc.createProposalForTest('pump', 'on', 'Độ ẩm đất 24% thấp hơn ngưỡng 35%');
    assert.ok(prop1 && prop1.id);
    assert.strictEqual(prop1.status, 'pending');
    assert.strictEqual(prop1.requiresManualSwitch, true);
    assert.strictEqual(mockQueued.length, 0);

    mockOnline = false;
    const offExec = mockSvc.executeConfirmedProposal(prop1.id);
    assert.strictEqual(offExec.ok, false);
    assert.strictEqual(offExec.statusCode, 503);
    assert.strictEqual(mockQueued.length, 0);

    mockOnline = true;
    const okExec = mockSvc.executeConfirmedProposal(prop1.id);
    assert.strictEqual(okExec.ok, true);
    assert.strictEqual(okExec.statusCode, 202);
    assert.strictEqual(okExec.autoSwitchedToManual, true);
    assert.strictEqual(mockQueued.length, 2);
    assert.strictEqual(mockQueued[0].type, 'mode');
    assert.strictEqual(mockQueued[0].payload.manual, true);
    assert.strictEqual(mockQueued[1].type, 'pump');
    assert.strictEqual(mockQueued[1].payload.state, true);

    const dupExec = mockSvc.executeConfirmedProposal(prop1.id);
    assert.strictEqual(dupExec.ok, false);
    assert.strictEqual(dupExec.statusCode, 409);

    const prop2 = mockSvc.createProposalForTest('roof', 'close', 'Dự báo mưa to 6 giờ tới');
    assert.ok(prop2 && prop2.id);
    const disRes = mockSvc.dismissProposal(prop2.id);
    assert.strictEqual(disRes.ok, true);
    assert.strictEqual(disRes.proposal.status, 'dismissed');
    const execAfterDismiss = mockSvc.executeConfirmedProposal(prop2.id);
    assert.strictEqual(execAfterDismiss.ok, false);
    assert.strictEqual(execAfterDismiss.statusCode, 409);

    // 15. Simulate Open-Meteo HTTP 429 -> auto-failover to MET Norway + builtin VN province lookup + clientWeather sanitizer
    const vnDalat = lookupBuiltinVnLocation('Đà Lạt, Lâm Đồng');
    assert.ok(vnDalat && Math.abs(vnDalat.lat - 11.9404) < 0.01);

    const weatherCalls = [];
    const mockWeatherSvc = createWeatherService({
      providerOrder: ['open_meteo', 'met_norway', 'wttr'],
      fetchFn: async (url) => {
        weatherCalls.push(url);
        if (url.includes('open-meteo.com')) {
          return { ok: false, status: 429, json: async () => ({ reason: 'Too many requests' }) };
        }
        if (url.includes('api.met.no')) {
          const nowIso = new Date().toISOString();
          return {
            ok: true,
            status: 200,
            json: async () => ({
              properties: {
                timeseries: [
                  {
                    time: nowIso,
                    data: {
                      instant: { details: { air_temperature: 22.4, relative_humidity: 76, wind_speed: 3.0 } },
                      next_1_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { precipitation_amount: 0 } },
                      next_6_hours: { summary: { symbol_code: 'lightrain_day' }, details: { precipitation_amount: 1.8 } },
                    },
                  },
                ],
              },
            }),
          };
        }
        throw new Error('Unexpected URL');
      },
    });
    const failoverWeather = await mockWeatherSvc.getWeatherForProfile({ locationName: 'Đà Lạt' });
    assert.strictEqual(failoverWeather.ok, true);
    assert.strictEqual(failoverWeather.provider, 'MET Norway');
    assert.strictEqual(failoverWeather.current.tempC, 22.4);
    assert.ok(mockWeatherSvc.getCooldownState().openMeteoCooldownUntil > Date.now());
    assert.ok(weatherCalls.some((u) => u.includes('open-meteo.com')));
    assert.ok(weatherCalls.some((u) => u.includes('api.met.no')));
    console.log('[SIMULATION OK] Open-Meteo HTTP 429 -> MET Norway failover + Open-Meteo cooldown verified');

    const cleanedClientWeather = sanitizeClientWeather({
      ok: true,
      provider: 'Open-Meteo (trình duyệt)',
      location: { name: 'Phủ Lý, Hà Nam', lat: 20.5453, lon: 105.9122 },
      current: { tempC: 24.5, humidityPct: 70, windKmh: 12, condition: 'Ít mây' },
      next6h: { maxRainProbPct: 20, totalRainMm: 0.4, maxWindKmh: 15, maxGustKmh: 22, tempMinC: 22, tempMaxC: 26, maxUv: 5 },
    });
    assert.ok(cleanedClientWeather && cleanedClientWeather.ok && cleanedClientWeather.clientFallback === true);

    // 16. Simulate Gemini 429 on google_search -> auto-disable search + succeed on primary model without search
    const searchCalls = [];
    const mockSearchFallbackSvc = createAgriAssistantService({
      getDeviceSnapshot: () => mockState,
      getRecentHistory: () => [],
      isDeviceOnline: () => true,
      enqueueCommand: () => ({ id: 'x', type: 'pump', label: 'pump' }),
      logger: { warn: () => {} },
      createInteractionFn: async (payload) => {
        searchCalls.push({ model: payload.model, hasSearch: Boolean(payload.tools?.length) });
        if (payload.tools && payload.tools.length > 0) {
          const e = new Error('RESOURCE_EXHAUSTED: Quota exceeded for google_search grounding, limit: 0');
          e.status = 429;
          throw e;
        }
        return {
          output_text: JSON.stringify({
            reply: 'Độ ẩm đất đang 24%, nên tưới bổ sung và theo dõi mưa.',
            proposals: [{ device: 'pump', action: 'on', title: 'Bật máy bơm', reason: 'Đất khô 24%' }],
          }),
          steps: [],
        };
      },
    });

    const chatRes1 = await mockSearchFallbackSvc.chatWithAssistant({
      message: 'Đất khô có nên bật bơm không?',
      history: [],
      profile: { locationName: 'Phủ Lý, Hà Nam', crop: 'Cà chua' },
      weather: failoverWeather,
    });
    assert.strictEqual(chatRes1.ok, true);
    assert.strictEqual(chatRes1.model, 'gemini-3.5-flash-lite');
    assert.strictEqual(chatRes1.fallbackUsed, false);
    assert.strictEqual(chatRes1.searchGrounded, false);
    assert.strictEqual(searchCalls.length, 2);
    assert.strictEqual(searchCalls[0].hasSearch, true);
    assert.strictEqual(searchCalls[1].hasSearch, false);
    assert.ok(mockSearchFallbackSvc.getDiagnosticsState().searchDisabledUntil > Date.now());
    assert.strictEqual(chatRes1.proposals.length, 1);
    console.log('[SIMULATION OK] Gemini google_search 429 -> instant fallback without search + cooldown verified');

    // 17. Simulate primary model 429 (limit: 0) -> auto-fallback to gemini-3.1-flash-lite & skip cooling model on next turn
    const modelCalls = [];
    const mockModelFallbackSvc = createAgriAssistantService({
      getDeviceSnapshot: () => mockState,
      getRecentHistory: () => [],
      isDeviceOnline: () => true,
      enqueueCommand: () => ({ id: 'x', type: 'pump', label: 'pump' }),
      logger: { warn: () => {} },
      createInteractionFn: async (payload) => {
        modelCalls.push({ model: payload.model, hasSearch: Boolean(payload.tools?.length) });
        if (payload.model === 'gemini-3.5-flash-lite') {
          const e = new Error('429 RESOURCE_EXHAUSTED: Quota exceeded for metric generate_content_free_tier_requests, limit: 0, retryDelay: 45s');
          e.status = 429;
          throw e;
        }
        return {
          output_text: JSON.stringify({
            reply: 'Đã chuyển sang model dự phòng và phân tích xong: trời mát, chưa cần đóng mái.',
            proposals: [],
          }),
          steps: [],
        };
      },
    });

    const fbTurn1 = await mockModelFallbackSvc.chatWithAssistant({
      message: 'Trời sắp mưa có cần đóng mái không?',
      history: [],
      profile: { locationName: 'Phủ Lý, Hà Nam', crop: 'Rau ăn lá' },
      weather: failoverWeather,
    });
    assert.strictEqual(fbTurn1.ok, true);
    assert.strictEqual(fbTurn1.model, 'gemini-3.1-flash-lite');
    assert.strictEqual(fbTurn1.fallbackUsed, true);

    // Turn 2: gemini-3.5-flash-lite đang cooldown -> gọi thẳng gemini-3.1-flash-lite ngay lần đầu!
    const beforeTurn2 = modelCalls.length;
    const fbTurn2 = await mockModelFallbackSvc.chatWithAssistant({
      message: 'Bón phân gì hôm nay?',
      history: [],
      profile: { locationName: 'Phủ Lý, Hà Nam', crop: 'Rau ăn lá' },
      weather: failoverWeather,
    });
    assert.strictEqual(fbTurn2.ok, true);
    assert.strictEqual(fbTurn2.model, 'gemini-3.1-flash-lite');
    assert.strictEqual(modelCalls[beforeTurn2].model, 'gemini-3.1-flash-lite');
    console.log('[SIMULATION OK] Gemini primary 429 -> fallback gemini-3.1-flash-lite + skip cooling model verified');

    console.log('ALL SMOKE TESTS PASSED');
  } finally {
    proc.kill('SIGTERM');
    if (logs.trim()) {
      console.log('--- Server Logs ---\n' + logs.trim());
    }
  }
}

run().catch((err) => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});
