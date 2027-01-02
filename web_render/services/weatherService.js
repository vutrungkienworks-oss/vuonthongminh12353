'use strict';

const WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 phút
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
const FETCH_TIMEOUT_MS = 8500;

const weatherCache = new Map();
const geocodeCache = new Map();

const WMO_LABELS_VI = {
  0: 'Trời quang',
  1: 'Ít mây',
  2: 'Mây rải rác',
  3: 'Nhiều mây',
  45: 'Có sương mù',
  48: 'Sương mù dày',
  51: 'Mưa phùn nhẹ',
  53: 'Mưa phùn vừa',
  55: 'Mưa phùn dày',
  56: 'Mưa phùn lạnh nhẹ',
  57: 'Mưa phùn lạnh dày',
  61: 'Mưa nhẹ',
  63: 'Mưa vừa',
  65: 'Mưa to',
  66: 'Mưa lạnh nhẹ',
  67: 'Mưa lạnh lớn',
  71: 'Tuyết nhẹ',
  73: 'Tuyết vừa',
  75: 'Tuyết dày',
  77: 'Mưa hạt băng',
  80: 'Mưa rào nhẹ',
  81: 'Mưa rào vừa',
  82: 'Mưa rào rất to',
  85: 'Mưa tuyết nhẹ',
  86: 'Mưa tuyết dày',
  95: 'Mưa dông',
  96: 'Mưa dông kèm mưa đá nhẹ',
  99: 'Mưa dông kèm mưa đá lớn',
};

function describeWmoCode(code) {
  const n = Number(code);
  return WMO_LABELS_VI[n] || 'Thời tiết thay đổi';
}

function stripVietnameseTones(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim();
}

function parseCoord(val, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Number(n.toFixed(4));
}

async function fetchJsonWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'SmartGreenhouseIoT-Render/1.0',
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function geocodeLocationName(rawName) {
  const cleaned = String(rawName || '').trim().slice(0, 80);
  if (!cleaned) return null;

  const cacheKey = cleaned.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < GEOCODE_CACHE_TTL_MS) {
    return cached.data;
  }

  // Thử tìm bản gốc trước, nếu không thấy thì thử bỏ dấu hoặc tách lấy tên tỉnh/thành đầu tiên
  const candidates = [cleaned];
  const ascii = stripVietnameseTones(cleaned);
  if (ascii && ascii !== cleaned) candidates.push(ascii);
  if (cleaned.includes(',')) {
    const firstPart = cleaned.split(',')[0].trim();
    if (firstPart) {
      candidates.push(firstPart);
      const firstAscii = stripVietnameseTones(firstPart);
      if (firstAscii && firstAscii !== firstPart) candidates.push(firstAscii);
    }
  }

  for (const query of candidates) {
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&language=vi&format=json`;
      const json = await fetchJsonWithTimeout(url, 6500);
      const results = Array.isArray(json?.results) ? json.results : [];
      if (results.length === 0) continue;

      // Ưu tiên kết quả tại Việt Nam nếu có
      const picked = results.find((r) => r.country_code === 'VN') || results[0];
      const parts = [picked.name, picked.admin1].filter(Boolean);
      const resolved = {
        name: parts.length ? [...new Set(parts)].join(', ') : cleaned,
        lat: Number(Number(picked.latitude).toFixed(4)),
        lon: Number(Number(picked.longitude).toFixed(4)),
        country: picked.country || '',
      };
      geocodeCache.set(cacheKey, { ts: Date.now(), data: resolved });
      if (geocodeCache.size > 120) {
        const firstKey = geocodeCache.keys().next().value;
        geocodeCache.delete(firstKey);
      }
      return resolved;
    } catch {
      // Thử phương án truy vấn tiếp theo
    }
  }
  return null;
}

function buildForecastSummary(data) {
  const cur = data?.current || {};
  const hourly = data?.hourly || {};
  const daily = data?.daily || {};

  const times = Array.isArray(hourly.time) ? hourly.time : [];
  const currentIso = String(cur.time || '');
  let startIdx = times.findIndex((t) => t >= currentIso);
  if (startIdx < 0) startIdx = 0;

  const sliceRange = (arr, count) => (Array.isArray(arr) ? arr.slice(startIdx, startIdx + count) : []);

  const h6RainProb = sliceRange(hourly.precipitation_probability, 6).map(Number).filter(Number.isFinite);
  const h6RainMm = sliceRange(hourly.precipitation, 6).map(Number).filter(Number.isFinite);
  const h6Wind = sliceRange(hourly.wind_speed_10m, 6).map(Number).filter(Number.isFinite);
  const h6Gust = sliceRange(hourly.wind_gusts_10m, 6).map(Number).filter(Number.isFinite);
  const h6Temp = sliceRange(hourly.temperature_2m, 6).map(Number).filter(Number.isFinite);
  const h6Uv = sliceRange(hourly.uv_index, 6).map(Number).filter(Number.isFinite);

  const h24RainProb = sliceRange(hourly.precipitation_probability, 24).map(Number).filter(Number.isFinite);
  const h24RainMm = sliceRange(hourly.precipitation, 24).map(Number).filter(Number.isFinite);
  const h24Wind = sliceRange(hourly.wind_speed_10m, 24).map(Number).filter(Number.isFinite);
  const h24Gust = sliceRange(hourly.wind_gusts_10m, 24).map(Number).filter(Number.isFinite);
  const h24Temp = sliceRange(hourly.temperature_2m, 24).map(Number).filter(Number.isFinite);
  const h24Uv = sliceRange(hourly.uv_index, 24).map(Number).filter(Number.isFinite);

  const safeMax = (arr, fb = 0) => (arr.length ? Math.max(...arr) : fb);
  const safeMin = (arr, fb = 0) => (arr.length ? Math.min(...arr) : fb);
  const safeSum = (arr) => arr.reduce((a, b) => a + b, 0);

  const next6h = {
    maxRainProbPct: Math.round(safeMax(h6RainProb, 0)),
    totalRainMm: Number(safeSum(h6RainMm).toFixed(1)),
    maxWindKmh: Number(safeMax(h6Wind, Number(cur.wind_speed_10m) || 0).toFixed(1)),
    maxGustKmh: Number(safeMax(h6Gust, Number(cur.wind_gusts_10m) || 0).toFixed(1)),
    tempMinC: Number(safeMin(h6Temp, Number(cur.temperature_2m) || 0).toFixed(1)),
    tempMaxC: Number(safeMax(h6Temp, Number(cur.temperature_2m) || 0).toFixed(1)),
    maxUv: Number(safeMax(h6Uv, Number(cur.uv_index) || 0).toFixed(1)),
  };

  const next24h = {
    maxRainProbPct: Math.round(safeMax(h24RainProb, next6h.maxRainProbPct)),
    totalRainMm: Number(safeSum(h24RainMm).toFixed(1)),
    maxWindKmh: Number(safeMax(h24Wind, next6h.maxWindKmh).toFixed(1)),
    maxGustKmh: Number(safeMax(h24Gust, next6h.maxGustKmh).toFixed(1)),
    tempMinC: Number(safeMin(h24Temp, next6h.tempMinC).toFixed(1)),
    tempMaxC: Number(safeMax(h24Temp, next6h.tempMaxC).toFixed(1)),
    maxUv: Number(safeMax(h24Uv, next6h.maxUv).toFixed(1)),
  };

  const dailyList = [];
  const dTimes = Array.isArray(daily.time) ? daily.time : [];
  for (let i = 0; i < Math.min(3, dTimes.length); i++) {
    dailyList.push({
      date: dTimes[i],
      condition: describeWmoCode(daily.weather_code?.[i]),
      tempMinC: Number(Number(daily.temperature_2m_min?.[i] ?? 0).toFixed(1)),
      tempMaxC: Number(Number(daily.temperature_2m_max?.[i] ?? 0).toFixed(1)),
      rainSumMm: Number(Number(daily.precipitation_sum?.[i] ?? 0).toFixed(1)),
      rainProbMaxPct: Math.round(Number(daily.precipitation_probability_max?.[i] ?? 0)),
      windMaxKmh: Number(Number(daily.wind_speed_10m_max?.[i] ?? 0).toFixed(1)),
      gustMaxKmh: Number(Number(daily.wind_gusts_10m_max?.[i] ?? 0).toFixed(1)),
      uvMax: Number(Number(daily.uv_index_max?.[i] ?? 0).toFixed(1)),
    });
  }

  const currentTemp = Number(Number(cur.temperature_2m ?? 0).toFixed(1));
  const risks = [];
  if (next6h.totalRainMm >= 10 || next24h.totalRainMm >= 25 || next6h.maxRainProbPct >= 75) {
    risks.push('Mưa lớn / nguy cơ ngập úng hoặc rửa trôi phân');
  } else if (next6h.maxRainProbPct >= 50 || next6h.totalRainMm >= 2) {
    risks.push('Có khả năng mưa trong 6 giờ tới');
  }
  if (next24h.maxGustKmh >= 40 || next24h.maxWindKmh >= 28) {
    risks.push('Gió mạnh / gió giật — cần kiểm tra giàn, lưới che và mái');
  }
  if (currentTemp >= 36 || next24h.tempMaxC >= 37 || next24h.maxUv >= 9) {
    risks.push('Nắng gắt / bức xạ UV cao — dễ cháy lá và héo rũ');
  }
  if (currentTemp <= 14 || next24h.tempMinC <= 13) {
    risks.push('Trời lạnh — cần giữ ấm cho cây non và hạn chế tưới chiều muộn');
  }

  return {
    current: {
      observedAt: cur.time || null,
      tempC: currentTemp,
      apparentTempC: Number(Number(cur.apparent_temperature ?? currentTemp).toFixed(1)),
      humidityPct: Math.round(Number(cur.relative_humidity_2m ?? 0)),
      rainMm: Number(Number(cur.rain ?? cur.precipitation ?? 0).toFixed(1)),
      windKmh: Number(Number(cur.wind_speed_10m ?? 0).toFixed(1)),
      gustKmh: Number(Number(cur.wind_gusts_10m ?? 0).toFixed(1)),
      uvIndex: Number(Number(cur.uv_index ?? 0).toFixed(1)),
      isDay: cur.is_day === 1,
      weatherCode: Number(cur.weather_code ?? 0),
      condition: describeWmoCode(cur.weather_code),
    },
    next6h,
    next24h,
    daily: dailyList,
    risks,
  };
}

function getDefaultLocation() {
  const lat = parseCoord(process.env.DEFAULT_LAT, -90, 90) ?? 20.5453;
  const lon = parseCoord(process.env.DEFAULT_LON, -180, 180) ?? 105.9122;
  const name = (process.env.DEFAULT_LOCATION_NAME || 'Phủ Lý, Hà Nam').trim();
  return { name, lat, lon, source: 'default' };
}

async function getWeatherForProfile(profile = {}) {
  const defaults = getDefaultLocation();
  const explicitLat = parseCoord(profile.lat, -90, 90);
  const explicitLon = parseCoord(profile.lon, -180, 180);
  const rawName = String(profile.locationName || '').trim().slice(0, 80);

  let target = null;

  if (explicitLat !== null && explicitLon !== null) {
    target = {
      name: rawName || `GPS (${explicitLat.toFixed(3)}, ${explicitLon.toFixed(3)})`,
      lat: explicitLat,
      lon: explicitLon,
      source: 'gps',
    };
  } else if (rawName && rawName.toLowerCase() !== defaults.name.toLowerCase()) {
    const geocoded = await geocodeLocationName(rawName);
    if (geocoded) {
      target = { ...geocoded, source: 'geocoded' };
    } else {
      return {
        ok: false,
        unavailable: true,
        location: { name: rawName, lat: null, lon: null, source: 'not_found' },
        error: `Không tìm thấy tọa độ cho địa điểm "${rawName}". Hãy nhập tên tỉnh/thành rõ hơn (ví dụ: Phủ Lý, Hà Nam hoặc Đà Lạt) hoặc dùng nút Lấy GPS.`,
      };
    }
  } else {
    target = defaults;
  }

  // Làm tròn tọa độ 2 chữ số thập phân (~1.1 km) để tái sử dụng cache hiệu quả
  const cacheKey = `${target.lat.toFixed(2)},${target.lon.toFixed(2)}`;
  const now = Date.now();
  const cached = weatherCache.get(cacheKey);
  if (cached && now - cached.ts < WEATHER_CACHE_TTL_MS) {
    return {
      ...cached.data,
      location: { ...cached.data.location, name: target.name, source: target.source },
      cached: true,
    };
  }

  const url =
    'https://api.open-meteo.com/v1/forecast' +
    `?latitude=${target.lat}&longitude=${target.lon}` +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,uv_index,is_day' +
    '&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,uv_index,weather_code' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max' +
    '&forecast_days=3&timezone=Asia%2FHo_Chi_Minh';

  try {
    const raw = await fetchJsonWithTimeout(url);
    const summary = buildForecastSummary(raw);
    const result = {
      ok: true,
      unavailable: false,
      provider: 'Open-Meteo',
      fetchedAtMs: now,
      cached: false,
      location: target,
      ...summary,
    };
    weatherCache.set(cacheKey, { ts: now, data: result });
    if (weatherCache.size > 60) {
      const firstKey = weatherCache.keys().next().value;
      weatherCache.delete(firstKey);
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      unavailable: true,
      provider: 'Open-Meteo',
      location: target,
      error: `Không lấy được dữ liệu thời tiết Open-Meteo (${err?.name === 'AbortError' ? 'quá thời gian chờ' : (err?.message || 'lỗi mạng')}).`,
    };
  }
}

module.exports = {
  getDefaultLocation,
  getWeatherForProfile,
  describeWmoCode,
};
