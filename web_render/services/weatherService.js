'use strict';

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000; // 15 phút cache tươi
const WEATHER_STALE_MAX_MS = 6 * 60 * 60 * 1000; // 6 giờ dự phòng nếu tất cả API lỗi tạm thời
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
const OPEN_METEO_429_COOLDOWN_MS = 15 * 60 * 1000; // Tạm nghỉ 15 phút nếu Open-Meteo báo 429
const FETCH_TIMEOUT_MS = 8500;

const APP_USER_AGENT = 'SmartGreenhouseIoT-Render/1.1 (+https://smart-greenhouse-iot-0swf.onrender.com)';

// Bảng tọa độ sẵn cho các tỉnh/thành phổ biến ở Việt Nam (không phụ thuộc geocoding bên ngoài)
const VN_LOCATIONS = [
  { keys: ['phu ly', 'ha nam'], name: 'Phủ Lý, Hà Nam', lat: 20.5453, lon: 105.9122 },
  { keys: ['ha noi', 'hanoi'], name: 'Hà Nội', lat: 21.0285, lon: 105.8542 },
  { keys: ['ho chi minh', 'tp hcm', 'tphcm', 'sai gon', 'hcm'], name: 'TP. Hồ Chí Minh', lat: 10.8231, lon: 106.6297 },
  { keys: ['da lat', 'lam dong'], name: 'Đà Lạt, Lâm Đồng', lat: 11.9404, lon: 108.4583 },
  { keys: ['da nang'], name: 'Đà Nẵng', lat: 16.0544, lon: 108.2022 },
  { keys: ['hai phong'], name: 'Hải Phòng', lat: 20.8449, lon: 106.6881 },
  { keys: ['can tho'], name: 'Cần Thơ', lat: 10.0452, lon: 105.7469 },
  { keys: ['nam dinh'], name: 'Nam Định', lat: 20.4388, lon: 106.1621 },
  { keys: ['ninh binh'], name: 'Ninh Bình', lat: 20.2506, lon: 105.9745 },
  { keys: ['thai binh'], name: 'Thái Bình', lat: 20.4463, lon: 106.3366 },
  { keys: ['hung yen'], name: 'Hưng Yên', lat: 20.6464, lon: 106.0511 },
  { keys: ['hai duong'], name: 'Hải Dương', lat: 20.9373, lon: 106.3146 },
  { keys: ['bac ninh'], name: 'Bắc Ninh', lat: 21.1861, lon: 106.0763 },
  { keys: ['bac giang'], name: 'Bắc Giang', lat: 21.2731, lon: 106.1946 },
  { keys: ['thai nguyen'], name: 'Thái Nguyên', lat: 21.5942, lon: 105.8482 },
  { keys: ['vinh phuc', 'vinh yen'], name: 'Vĩnh Phúc', lat: 21.3089, lon: 105.6049 },
  { keys: ['phu tho', 'viet tri'], name: 'Phú Thọ', lat: 21.3227, lon: 105.402 },
  { keys: ['quang ninh', 'ha long'], name: 'Hạ Long, Quảng Ninh', lat: 20.9599, lon: 107.0425 },
  { keys: ['thanh hoa'], name: 'Thanh Hóa', lat: 19.8067, lon: 105.7852 },
  { keys: ['nghe an', 'vinh'], name: 'Vinh, Nghệ An', lat: 18.6796, lon: 105.6813 },
  { keys: ['ha tinh'], name: 'Hà Tĩnh', lat: 18.3428, lon: 105.9057 },
  { keys: ['hue', 'thua thien hue'], name: 'Huế', lat: 16.4637, lon: 107.5909 },
  { keys: ['quang nam', 'tam ky', 'hoi an'], name: 'Quảng Nam', lat: 15.5736, lon: 108.474 },
  { keys: ['nha trang', 'khanh hoa'], name: 'Nha Trang, Khánh Hòa', lat: 12.2388, lon: 109.1967 },
  { keys: ['quy nhon', 'binh dinh'], name: 'Quy Nhơn, Bình Định', lat: 13.783, lon: 109.2197 },
  { keys: ['buon ma thuot', 'dak lak'], name: 'Buôn Ma Thuột, Đắk Lắk', lat: 12.6667, lon: 108.05 },
  { keys: ['pleiku', 'gia lai'], name: 'Pleiku, Gia Lai', lat: 13.9833, lon: 108.0 },
  { keys: ['vung tau', 'ba ria'], name: 'Vũng Tàu', lat: 10.346, lon: 107.0843 },
  { keys: ['bien hoa', 'dong nai'], name: 'Đồng Nai', lat: 10.9574, lon: 106.8427 },
  { keys: ['binh duong', 'thu dau mot'], name: 'Bình Dương', lat: 10.9804, lon: 106.6519 },
  { keys: ['long an', 'tan an'], name: 'Long An', lat: 10.5359, lon: 106.4137 },
  { keys: ['tien giang', 'my tho'], name: 'Tiền Giang', lat: 10.36, lon: 106.36 },
  { keys: ['ben tre'], name: 'Bến Tre', lat: 10.2433, lon: 106.3756 },
  { keys: ['dong thap', 'cao lanh', 'sa dec'], name: 'Đồng Tháp', lat: 10.4592, lon: 105.6329 },
  { keys: ['an giang', 'long xuyen'], name: 'An Giang', lat: 10.3864, lon: 105.4352 },
  { keys: ['kien giang', 'rach gia', 'phu quoc'], name: 'Kiên Giang', lat: 10.0125, lon: 105.0809 },
  { keys: ['ca mau'], name: 'Cà Mau', lat: 9.1768, lon: 105.1524 },
  { keys: ['sa pa', 'sapa', 'lao cai'], name: 'Sa Pa, Lào Cai', lat: 22.3364, lon: 103.8438 },
  { keys: ['moc chau', 'son la'], name: 'Mộc Châu, Sơn La', lat: 20.8489, lon: 104.6406 },
  { keys: ['hoa binh'], name: 'Hòa Bình', lat: 20.8172, lon: 105.3376 },
];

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

function describeMetSymbol(rawSymbol) {
  const sym = String(rawSymbol || '').toLowerCase().replace(/_(day|night|polartwilight)$/, '');
  if (!sym) return 'Thời tiết thay đổi';
  if (sym.includes('thunder')) return 'Mưa dông';
  if (sym.includes('heavyrain')) return 'Mưa to';
  if (sym.includes('lightrainshowers')) return 'Mưa rào nhẹ';
  if (sym.includes('rainshowers')) return 'Mưa rào';
  if (sym.includes('lightrain')) return 'Mưa nhẹ';
  if (sym.includes('rain')) return 'Có mưa';
  if (sym.includes('sleet')) return 'Mưa lạnh';
  if (sym.includes('snow')) return 'Có tuyết';
  if (sym === 'fog') return 'Có sương mù';
  if (sym === 'clearsky') return 'Trời quang';
  if (sym === 'fair') return 'Ít mây';
  if (sym === 'partlycloudy') return 'Mây rải rác';
  if (sym === 'cloudy') return 'Nhiều mây';
  return 'Thời tiết thay đổi';
}

function estimateRainProbFromMmAndSymbol(mm, symbol) {
  const s = String(symbol || '').toLowerCase();
  if (mm >= 10) return 95;
  if (mm >= 4) return 85;
  if (mm >= 1) return 70;
  if (mm >= 0.2) return 55;
  if (s.includes('thunder') || s.includes('heavyrain')) return 85;
  if (s.includes('rain')) return 60;
  return 0;
}

function stripVietnameseTones(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[.,;:/\-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function lookupBuiltinVnLocation(rawName) {
  const norm = stripVietnameseTones(rawName);
  if (!norm) return null;
  for (const item of VN_LOCATIONS) {
    if (item.keys.some((k) => norm === k || norm.includes(k))) {
      return { name: item.name, lat: item.lat, lon: item.lon, country: 'Vietnam', source: 'builtin_vn' };
    }
  }
  return null;
}

function parseCoord(val, min, max) {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Number(n.toFixed(4));
}

function buildRisks({ currentTemp, next6h, next24h }) {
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
  return risks;
}

function getDefaultLocation() {
  const lat = parseCoord(process.env.DEFAULT_LAT, -90, 90) ?? 20.5453;
  const lon = parseCoord(process.env.DEFAULT_LON, -180, 180) ?? 105.9122;
  const name = (process.env.DEFAULT_LOCATION_NAME || 'Phủ Lý, Hà Nam').trim();
  return { name, lat, lon, source: 'default' };
}

function sanitizeClientWeather(raw) {
  if (!raw || typeof raw !== 'object' || !raw.ok || !raw.current) return null;
  const c = raw.current;
  const tempC = Number(c.tempC);
  if (!Number.isFinite(tempC) || tempC < -40 || tempC > 65) return null;

  const num = (v, fb = 0) => (Number.isFinite(Number(v)) ? Number(Number(v).toFixed(1)) : fb);
  const int = (v, fb = 0) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : fb);

  const current = {
    observedAt: typeof c.observedAt === 'string' ? c.observedAt.slice(0, 40) : null,
    tempC: num(tempC, 0),
    apparentTempC: num(c.apparentTempC, num(tempC, 0)),
    humidityPct: Math.max(0, Math.min(100, int(c.humidityPct, 0))),
    rainMm: Math.max(0, num(c.rainMm, 0)),
    windKmh: Math.max(0, num(c.windKmh, 0)),
    gustKmh: Math.max(0, num(c.gustKmh, num(c.windKmh, 0))),
    uvIndex: Math.max(0, num(c.uvIndex, 0)),
    isDay: c.isDay !== false,
    weatherCode: c.weatherCode ?? 0,
    condition: String(c.condition || 'Thời tiết thay đổi').trim().slice(0, 60),
  };

  const normWindow = (w) => ({
    maxRainProbPct: Math.max(0, Math.min(100, int(w?.maxRainProbPct, 0))),
    totalRainMm: Math.max(0, num(w?.totalRainMm, 0)),
    maxWindKmh: Math.max(0, num(w?.maxWindKmh, current.windKmh)),
    maxGustKmh: Math.max(0, num(w?.maxGustKmh, current.gustKmh)),
    tempMinC: num(w?.tempMinC, current.tempC),
    tempMaxC: num(w?.tempMaxC, current.tempC),
    maxUv: Math.max(0, num(w?.maxUv, current.uvIndex)),
  });

  const next6h = normWindow(raw.next6h);
  const next24h = normWindow(raw.next24h || raw.next6h);
  const daily = Array.isArray(raw.daily)
    ? raw.daily.slice(0, 3).map((d) => ({
        date: String(d?.date || '').slice(0, 16),
        condition: String(d?.condition || 'Thời tiết thay đổi').slice(0, 60),
        tempMinC: num(d?.tempMinC, current.tempC),
        tempMaxC: num(d?.tempMaxC, current.tempC),
        rainSumMm: Math.max(0, num(d?.rainSumMm, 0)),
        rainProbMaxPct: Math.max(0, Math.min(100, int(d?.rainProbMaxPct, 0))),
        windMaxKmh: Math.max(0, num(d?.windMaxKmh, current.windKmh)),
        gustMaxKmh: Math.max(0, num(d?.gustMaxKmh, current.gustKmh)),
        uvMax: Math.max(0, num(d?.uvMax, current.uvIndex)),
      }))
    : [];

  return {
    ok: true,
    unavailable: false,
    provider: String(raw.provider || 'Trình duyệt (Open-Meteo)').slice(0, 48),
    fetchedAtMs: Number.isFinite(Number(raw.fetchedAtMs)) ? Number(raw.fetchedAtMs) : Date.now(),
    cached: Boolean(raw.cached),
    clientFallback: true,
    location: {
      name: String(raw.location?.name || 'Khu vực vườn').trim().slice(0, 80),
      lat: parseCoord(raw.location?.lat, -90, 90),
      lon: parseCoord(raw.location?.lon, -180, 180),
      source: 'client_browser',
    },
    current,
    next6h,
    next24h,
    daily,
    risks: buildRisks({ currentTemp: current.tempC, next6h, next24h }),
  };
}

function createWeatherService({ fetchFn = global.fetch, providerOrder = null } = {}) {
  const weatherCache = new Map();
  const geocodeCache = new Map();
  const inflightWeather = new Map();
  let openMeteoCooldownUntil = 0;

  async function fetchJsonWithTimeout(url, timeoutMs = FETCH_TIMEOUT_MS, extraHeaders = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': APP_USER_AGENT,
          Accept: 'application/json',
          ...extraHeaders,
        },
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.httpStatus = res.status;
        throw err;
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function geocodeViaNominatim(query) {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=3&accept-language=vi&countrycodes=vn`;
    const results = await fetchJsonWithTimeout(url, 6500);
    if (!Array.isArray(results) || results.length === 0) return null;
    const picked = results[0];
    const shortName = String(picked.display_name || query).split(',').slice(0, 2).map((s) => s.trim()).join(', ');
    return {
      name: shortName || query,
      lat: Number(Number(picked.lat).toFixed(4)),
      lon: Number(Number(picked.lon).toFixed(4)),
      country: 'Vietnam',
    };
  }

  async function geocodeLocationName(rawName) {
    const cleaned = String(rawName || '').trim().slice(0, 80);
    if (!cleaned) return null;

    // 0. Tra cứu tức thì trong bảng tỉnh/thành Việt Nam nội bộ (0 lượt gọi mạng, không bao giờ 429)
    const builtin = lookupBuiltinVnLocation(cleaned);
    if (builtin) return builtin;

    const cacheKey = cleaned.toLowerCase();
    const cached = geocodeCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < GEOCODE_CACHE_TTL_MS) {
      return cached.data;
    }

    const saveGeo = (resolved) => {
      geocodeCache.set(cacheKey, { ts: Date.now(), data: resolved });
      if (geocodeCache.size > 120) {
        const firstKey = geocodeCache.keys().next().value;
        geocodeCache.delete(firstKey);
      }
      return resolved;
    };

    // 1. Thử Nominatim (OpenStreetMap) trước để tránh 429 IP dùng chung Open-Meteo
    try {
      const nom = await geocodeViaNominatim(cleaned);
      if (nom) return saveGeo(nom);
    } catch {
      // Fallback sang Open-Meteo Geocoding
    }

    // 2. Thử Open-Meteo Geocoding nếu chưa bị 429 cooldown
    if (Date.now() >= openMeteoCooldownUntil) {
      const candidates = [cleaned];
      const ascii = stripVietnameseTones(cleaned);
      if (ascii && ascii !== cleaned.toLowerCase()) candidates.push(ascii);
      for (const query of candidates) {
        try {
          const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=5&language=vi&format=json`;
          const json = await fetchJsonWithTimeout(url, 6000);
          const results = Array.isArray(json?.results) ? json.results : [];
          if (results.length === 0) continue;
          const picked = results.find((r) => r.country_code === 'VN') || results[0];
          const parts = [picked.name, picked.admin1].filter(Boolean);
          return saveGeo({
            name: parts.length ? [...new Set(parts)].join(', ') : cleaned,
            lat: Number(Number(picked.latitude).toFixed(4)),
            lon: Number(Number(picked.longitude).toFixed(4)),
            country: picked.country || '',
          });
        } catch (err) {
          if (err?.httpStatus === 429) {
            openMeteoCooldownUntil = Date.now() + OPEN_METEO_429_COOLDOWN_MS;
            break;
          }
        }
      }
    }

    return null;
  }

  async function fetchFromMetNorway(target) {
    const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${target.lat}&lon=${target.lon}`;
    const raw = await fetchJsonWithTimeout(url, FETCH_TIMEOUT_MS);
    const series = Array.isArray(raw?.properties?.timeseries) ? raw.properties.timeseries : [];
    if (series.length === 0) throw new Error('MET Norway trả về dữ liệu rỗng');

    const nowMs = Date.now();
    const curEntry = series[0];
    const det = curEntry?.data?.instant?.details || {};
    const next1 = curEntry?.data?.next_1_hours || {};
    const next6 = curEntry?.data?.next_6_hours || {};

    const currentTemp = Number(Number(det.air_temperature ?? 0).toFixed(1));
    const currentHum = Math.round(Number(det.relative_humidity ?? 0));
    const windKmh = Number((Number(det.wind_speed ?? 0) * 3.6).toFixed(1));
    const gustKmh = Number((Number(det.wind_speed_of_gust ?? (Number(det.wind_speed ?? 0) * 1.45)) * 3.6).toFixed(1));
    const curSymbol = next1?.summary?.symbol_code || next6?.summary?.symbol_code || '';
    const curRainMm = Number(Number(next1?.details?.precipitation_amount ?? 0).toFixed(1));
    const curUv = Number(Number(det.ultraviolet_index_clear_sky ?? 0).toFixed(1));

    const withinHours = (hrs) => series.filter((e) => {
      const t = Date.parse(e.time);
      return Number.isFinite(t) && t >= nowMs - 3600000 && t <= nowMs + hrs * 3600000;
    });

    const calcWindow = (list, fallbackRainMm) => {
      const temps = [];
      const winds = [];
      const gusts = [];
      const uvs = [];
      let rainMm = 0;
      let maxProb = 0;
      for (const item of list) {
        const d = item?.data?.instant?.details || {};
        if (Number.isFinite(Number(d.air_temperature))) temps.push(Number(d.air_temperature));
        if (Number.isFinite(Number(d.wind_speed))) {
          const wk = Number(d.wind_speed) * 3.6;
          winds.push(wk);
          gusts.push(Number.isFinite(Number(d.wind_speed_of_gust)) ? Number(d.wind_speed_of_gust) * 3.6 : wk * 1.45);
        }
        if (Number.isFinite(Number(d.ultraviolet_index_clear_sky))) uvs.push(Number(d.ultraviolet_index_clear_sky));
        const p1 = item?.data?.next_1_hours;
        if (p1) {
          const mm = Number(p1.details?.precipitation_amount ?? 0);
          if (Number.isFinite(mm)) rainMm += mm;
          maxProb = Math.max(maxProb, estimateRainProbFromMmAndSymbol(mm, p1.summary?.symbol_code));
        }
      }
      if (rainMm === 0 && Number.isFinite(fallbackRainMm)) {
        rainMm = fallbackRainMm;
        maxProb = Math.max(maxProb, estimateRainProbFromMmAndSymbol(rainMm, curSymbol));
      }
      return {
        maxRainProbPct: Math.round(maxProb),
        totalRainMm: Number(rainMm.toFixed(1)),
        maxWindKmh: Number((winds.length ? Math.max(...winds) : windKmh).toFixed(1)),
        maxGustKmh: Number((gusts.length ? Math.max(...gusts) : gustKmh).toFixed(1)),
        tempMinC: Number((temps.length ? Math.min(...temps) : currentTemp).toFixed(1)),
        tempMaxC: Number((temps.length ? Math.max(...temps) : currentTemp).toFixed(1)),
        maxUv: Number((uvs.length ? Math.max(...uvs) : curUv).toFixed(1)),
      };
    };

    const next6h = calcWindow(withinHours(6), Number(next6?.details?.precipitation_amount ?? 0));
    const next24h = calcWindow(withinHours(24), next6h.totalRainMm);

    const dayMap = new Map();
    for (const item of series.slice(0, 72)) {
      const dt = new Date(item.time);
      const vnDate = new Date(dt.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      if (!dayMap.has(vnDate)) {
        dayMap.set(vnDate, { temps: [], winds: [], rainMm: 0, maxProb: 0, symbol: '' });
      }
      const bucket = dayMap.get(vnDate);
      const d = item?.data?.instant?.details || {};
      if (Number.isFinite(Number(d.air_temperature))) bucket.temps.push(Number(d.air_temperature));
      if (Number.isFinite(Number(d.wind_speed))) bucket.winds.push(Number(d.wind_speed) * 3.6);
      const p1 = item?.data?.next_1_hours;
      const p6 = item?.data?.next_6_hours;
      if (p1) {
        const mm = Number(p1.details?.precipitation_amount ?? 0);
        if (Number.isFinite(mm)) bucket.rainMm += mm;
        bucket.maxProb = Math.max(bucket.maxProb, estimateRainProbFromMmAndSymbol(mm, p1.summary?.symbol_code));
        if (!bucket.symbol) bucket.symbol = p1.summary?.symbol_code || '';
      } else if (p6 && !bucket.symbol) {
        bucket.symbol = p6.summary?.symbol_code || '';
      }
    }

    const daily = Array.from(dayMap.entries()).slice(0, 3).map(([date, b]) => ({
      date,
      condition: describeMetSymbol(b.symbol || curSymbol),
      tempMinC: Number((b.temps.length ? Math.min(...b.temps) : currentTemp).toFixed(1)),
      tempMaxC: Number((b.temps.length ? Math.max(...b.temps) : currentTemp).toFixed(1)),
      rainSumMm: Number(b.rainMm.toFixed(1)),
      rainProbMaxPct: Math.round(b.maxProb),
      windMaxKmh: Number((b.winds.length ? Math.max(...b.winds) : windKmh).toFixed(1)),
      gustMaxKmh: Number(((b.winds.length ? Math.max(...b.winds) : windKmh) * 1.45).toFixed(1)),
      uvMax: next24h.maxUv,
    }));

    return {
      provider: 'MET Norway',
      current: {
        observedAt: curEntry.time || null,
        tempC: currentTemp,
        apparentTempC: currentTemp,
        humidityPct: currentHum,
        rainMm: curRainMm,
        windKmh,
        gustKmh,
        uvIndex: curUv,
        isDay: !String(curSymbol).includes('_night'),
        weatherCode: curSymbol,
        condition: describeMetSymbol(curSymbol),
      },
      next6h,
      next24h,
      daily,
      risks: buildRisks({ currentTemp, next6h, next24h }),
    };
  }

  function parseOpenMeteoSummary(data) {
    const cur = data?.current || {};
    const hourly = data?.hourly || {};
    const daily = data?.daily || {};

    const times = Array.isArray(hourly.time) ? hourly.time : [];
    const currentIso = String(cur.time || '');
    let startIdx = times.findIndex((t) => t >= currentIso);
    if (startIdx < 0) startIdx = 0;

    const sliceRange = (arr, count) => (Array.isArray(arr) ? arr.slice(startIdx, startIdx + count) : []);
    const toNums = (arr) => arr.map(Number).filter(Number.isFinite);
    const safeMax = (arr, fb = 0) => (arr.length ? Math.max(...arr) : fb);
    const safeMin = (arr, fb = 0) => (arr.length ? Math.min(...arr) : fb);
    const safeSum = (arr) => arr.reduce((a, b) => a + b, 0);

    const next6h = {
      maxRainProbPct: Math.round(safeMax(toNums(sliceRange(hourly.precipitation_probability, 6)), 0)),
      totalRainMm: Number(safeSum(toNums(sliceRange(hourly.precipitation, 6))).toFixed(1)),
      maxWindKmh: Number(safeMax(toNums(sliceRange(hourly.wind_speed_10m, 6)), Number(cur.wind_speed_10m) || 0).toFixed(1)),
      maxGustKmh: Number(safeMax(toNums(sliceRange(hourly.wind_gusts_10m, 6)), Number(cur.wind_gusts_10m) || 0).toFixed(1)),
      tempMinC: Number(safeMin(toNums(sliceRange(hourly.temperature_2m, 6)), Number(cur.temperature_2m) || 0).toFixed(1)),
      tempMaxC: Number(safeMax(toNums(sliceRange(hourly.temperature_2m, 6)), Number(cur.temperature_2m) || 0).toFixed(1)),
      maxUv: Number(safeMax(toNums(sliceRange(hourly.uv_index, 6)), Number(cur.uv_index) || 0).toFixed(1)),
    };

    const next24h = {
      maxRainProbPct: Math.round(safeMax(toNums(sliceRange(hourly.precipitation_probability, 24)), next6h.maxRainProbPct)),
      totalRainMm: Number(safeSum(toNums(sliceRange(hourly.precipitation, 24))).toFixed(1)),
      maxWindKmh: Number(safeMax(toNums(sliceRange(hourly.wind_speed_10m, 24)), next6h.maxWindKmh).toFixed(1)),
      maxGustKmh: Number(safeMax(toNums(sliceRange(hourly.wind_gusts_10m, 24)), next6h.maxGustKmh).toFixed(1)),
      tempMinC: Number(safeMin(toNums(sliceRange(hourly.temperature_2m, 24)), next6h.tempMinC).toFixed(1)),
      tempMaxC: Number(safeMax(toNums(sliceRange(hourly.temperature_2m, 24)), next6h.tempMaxC).toFixed(1)),
      maxUv: Number(safeMax(toNums(sliceRange(hourly.uv_index, 24)), next6h.maxUv).toFixed(1)),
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
    return {
      provider: 'Open-Meteo',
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
      risks: buildRisks({ currentTemp, next6h, next24h }),
    };
  }

  async function fetchFromOpenMeteo(target) {
    if (Date.now() < openMeteoCooldownUntil) {
      throw new Error('Open-Meteo đang tạm nghỉ sau HTTP 429');
    }
    const url =
      'https://api.open-meteo.com/v1/forecast' +
      `?latitude=${target.lat}&longitude=${target.lon}` +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,uv_index,is_day' +
      '&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,uv_index,weather_code' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,uv_index_max' +
      '&forecast_days=3&timezone=Asia%2FHo_Chi_Minh';
    try {
      const raw = await fetchJsonWithTimeout(url, FETCH_TIMEOUT_MS);
      return parseOpenMeteoSummary(raw);
    } catch (err) {
      if (err?.httpStatus === 429) {
        openMeteoCooldownUntil = Date.now() + OPEN_METEO_429_COOLDOWN_MS;
      }
      throw err;
    }
  }

  async function fetchFromWttr(target) {
    const url = `https://wttr.in/${target.lat},${target.lon}?format=j1`;
    const raw = await fetchJsonWithTimeout(url, FETCH_TIMEOUT_MS);
    const cur = raw?.current_condition?.[0];
    if (!cur) throw new Error('wttr.in trả về dữ liệu rỗng');

    const currentTemp = Number(Number(cur.temp_C ?? 0).toFixed(1));
    const apparentTemp = Number(Number(cur.FeelsLikeC ?? currentTemp).toFixed(1));
    const humidityPct = Math.round(Number(cur.humidity ?? 0));
    const windKmh = Number(Number(cur.windspeedKmph ?? 0).toFixed(1));
    const uvIndex = Number(Number(cur.uvIndex ?? 0).toFixed(1));
    const rainMm = Number(Number(cur.precipMM ?? 0).toFixed(1));

    const days = Array.isArray(raw.weather) ? raw.weather : [];
    const todayHourly = Array.isArray(days[0]?.hourly) ? days[0].hourly : [];
    const probs = todayHourly.map((h) => Number(h.chanceofrain || 0)).filter(Number.isFinite);
    const gusts = todayHourly.map((h) => Number(h.WindGustKmph || windKmh)).filter(Number.isFinite);
    const rains = todayHourly.map((h) => Number(h.precipMM || 0)).filter(Number.isFinite);

    const maxProb = probs.length ? Math.max(...probs) : 0;
    const maxGust = gusts.length ? Math.max(...gusts) : Number((windKmh * 1.4).toFixed(1));
    const sumRain = Number(rains.reduce((a, b) => a + b, 0).toFixed(1));

    const next6h = {
      maxRainProbPct: Math.round(maxProb),
      totalRainMm: Number((sumRain / 2).toFixed(1)),
      maxWindKmh: windKmh,
      maxGustKmh: Number(maxGust.toFixed(1)),
      tempMinC: Number(Number(days[0]?.mintempC ?? currentTemp).toFixed(1)),
      tempMaxC: Number(Number(days[0]?.maxtempC ?? currentTemp).toFixed(1)),
      maxUv: uvIndex,
    };
    const next24h = { ...next6h, totalRainMm: sumRain };

    const daily = days.slice(0, 3).map((d) => ({
      date: d.date,
      condition: String(d.hourly?.[4]?.weatherDesc?.[0]?.value || 'Thời tiết thay đổi'),
      tempMinC: Number(Number(d.mintempC ?? currentTemp).toFixed(1)),
      tempMaxC: Number(Number(d.maxtempC ?? currentTemp).toFixed(1)),
      rainSumMm: Number((Array.isArray(d.hourly) ? d.hourly.reduce((s, h) => s + (Number(h.precipMM) || 0), 0) : 0).toFixed(1)),
      rainProbMaxPct: Math.round(Array.isArray(d.hourly) ? Math.max(0, ...d.hourly.map((h) => Number(h.chanceofrain) || 0)) : 0),
      windMaxKmh: windKmh,
      gustMaxKmh: Number(maxGust.toFixed(1)),
      uvMax: Number(Number(d.uvIndex ?? uvIndex).toFixed(1)),
    }));

    return {
      provider: 'wttr.in',
      current: {
        observedAt: cur.localObsDateTime || null,
        tempC: currentTemp,
        apparentTempC: apparentTemp,
        humidityPct,
        rainMm,
        windKmh,
        gustKmh: Number(maxGust.toFixed(1)),
        uvIndex,
        isDay: true,
        weatherCode: Number(cur.weatherCode ?? 0),
        condition: String(cur.weatherDesc?.[0]?.value || 'Thời tiết thay đổi'),
      },
      next6h,
      next24h,
      daily,
      risks: buildRisks({ currentTemp, next6h, next24h }),
    };
  }

  const providerRegistry = {
    met_norway: { name: 'MET Norway', fn: fetchFromMetNorway },
    open_meteo: { name: 'Open-Meteo', fn: fetchFromOpenMeteo },
    wttr: { name: 'wttr.in', fn: fetchFromWttr },
  };

  async function fetchWeatherMultiProvider(target) {
    const order = Array.isArray(providerOrder) && providerOrder.length
      ? providerOrder
      : ['met_norway', 'wttr', 'open_meteo'];

    const errors = [];
    for (const key of order) {
      const p = providerRegistry[key];
      if (!p) continue;
      try {
        const summary = await p.fn(target);
        return { ok: true, summary, attemptedErrors: errors };
      } catch (err) {
        const msg = err?.name === 'AbortError' ? 'quá thời gian chờ' : (err?.message || 'lỗi mạng');
        errors.push(`${p.name}: ${msg}`);
      }
    }
    return { ok: false, error: errors.join(' | ') };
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
        target = { ...geocoded, source: geocoded.source || 'geocoded' };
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

    let promise = inflightWeather.get(cacheKey);
    if (!promise) {
      promise = fetchWeatherMultiProvider(target).finally(() => {
        inflightWeather.delete(cacheKey);
      });
      inflightWeather.set(cacheKey, promise);
    }

    const outcome = await promise;
    if (outcome.ok) {
      const result = {
        ok: true,
        unavailable: false,
        fetchedAtMs: Date.now(),
        cached: false,
        stale: false,
        location: target,
        ...outcome.summary,
      };
      weatherCache.set(cacheKey, { ts: result.fetchedAtMs, data: result });
      if (weatherCache.size > 60) {
        const firstKey = weatherCache.keys().next().value;
        weatherCache.delete(firstKey);
      }
      return result;
    }

    if (cached && now - cached.ts < WEATHER_STALE_MAX_MS) {
      return {
        ...cached.data,
        location: { ...cached.data.location, name: target.name, source: target.source },
        cached: true,
        stale: true,
      };
    }

    return {
      ok: false,
      unavailable: true,
      provider: 'MET Norway / wttr.in / Open-Meteo',
      location: target,
      error: `Không lấy được dữ liệu thời tiết (${outcome.error}).`,
    };
  }

  return {
    getWeatherForProfile,
    geocodeLocationName,
    getCooldownState: () => ({ openMeteoCooldownUntil }),
  };
}

const defaultWeatherService = createWeatherService();

module.exports = {
  createWeatherService,
  getDefaultLocation,
  getWeatherForProfile: defaultWeatherService.getWeatherForProfile,
  lookupBuiltinVnLocation,
  sanitizeClientWeather,
  describeWmoCode,
};
