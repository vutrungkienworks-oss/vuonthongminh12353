'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const { createAgriAssistantService } = require('../services/agriAssistantService');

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
      assert.strictEqual(weatherJson.provider, 'Open-Meteo');
      assert.strictEqual(typeof weatherJson.current.tempC, 'number');
      assert.strictEqual(typeof weatherJson.next6h.maxRainProbPct, 'number');
      console.log(`[WEATHER OK] ${weatherJson.location.name}: ${weatherJson.current.tempC}°C, ${weatherJson.current.condition}, mưa 6h: ${weatherJson.next6h.maxRainProbPct}%`);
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

    // Invalid device & redundant off must be rejected
    assert.strictEqual(mockSvc.createProposalForTest('fan', 'on', 'invalid device'), null);
    assert.strictEqual(mockSvc.createProposalForTest('pump', 'off', 'already off'), null);

    // Valid proposal creates pending card WITHOUT auto-executing any command
    const prop1 = mockSvc.createProposalForTest('pump', 'on', 'Độ ẩm đất 24% thấp hơn ngưỡng 35%');
    assert.ok(prop1 && prop1.id);
    assert.strictEqual(prop1.status, 'pending');
    assert.strictEqual(prop1.requiresManualSwitch, true);
    assert.strictEqual(mockQueued.length, 0);

    // Executing when offline must fail 503 and enqueue nothing
    mockOnline = false;
    const offExec = mockSvc.executeConfirmedProposal(prop1.id);
    assert.strictEqual(offExec.ok, false);
    assert.strictEqual(offExec.statusCode, 503);
    assert.strictEqual(mockQueued.length, 0);

    // Executing when online in AUTO mode switches to Manual first, then sends pump:on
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

    // Double execution is blocked (409)
    const dupExec = mockSvc.executeConfirmedProposal(prop1.id);
    assert.strictEqual(dupExec.ok, false);
    assert.strictEqual(dupExec.statusCode, 409);

    // Dismissing blocks subsequent execution (409)
    const prop2 = mockSvc.createProposalForTest('roof', 'close', 'Dự báo mưa to 6 giờ tới');
    assert.ok(prop2 && prop2.id);
    const disRes = mockSvc.dismissProposal(prop2.id);
    assert.strictEqual(disRes.ok, true);
    assert.strictEqual(disRes.proposal.status, 'dismissed');
    const execAfterDismiss = mockSvc.executeConfirmedProposal(prop2.id);
    assert.strictEqual(execAfterDismiss.ok, false);
    assert.strictEqual(execAfterDismiss.statusCode, 409);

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
