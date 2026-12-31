'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');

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

    const stateRes = await fetch(`${BASE}/api/state?hist=1&window=1h`);
    const stateJson = await stateRes.json();
    assert.strictEqual(stateJson.cloud.deviceOnline, true);
    assert.strictEqual(stateJson.manual, true);
    assert.ok(stateJson.history.length >= 1);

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
