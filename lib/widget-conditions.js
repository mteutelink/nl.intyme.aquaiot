'use strict';

const minute = 60_000;

function cachedFor(minutes, read) {
  let key, expires = 0, pending;
  return (lat, lon) => {
    const now = Date.now();
    const location = lat + ',' + lon;
    if (location !== key || now >= expires) {
      key = location;
      const interval = minutes * minute;
      expires = now - (now % interval) + interval;
      const request = read(lat, lon).catch(() => null);
      pending = request;
      request.then(value => {
        if (value === null && pending === request)
          expires = Math.min(expires, Date.now() + minute);
      });
    }
    return pending;
  };
}

// Ignore future periods and expired intervals, including across midnight.
function radarWet(text, now) {
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now);
  const [hour, min] = local.split(':').map(Number);
  for (const line of text.trim().split(/\r?\n/)) {
    const row = /^(\d{3})\|([01]\d|2[0-3]):([0-5]\d)$/.exec(line);
    if (!row || Number(row[1]) > 255) continue;
    const age = ((hour - Number(row[2])) * 60 + min - Number(row[3]) + 1440) % 1440;
    if (age < 5) return Number(row[1]) > 0;
  }
  return null;
}

const radar = cachedFor(5, async (lat, lon) => {
  const url = new URL('https://gpsgadget.buienradar.nl/data/raintext');
  url.search = new URLSearchParams({lat, lon});
  const result = await fetch(url, {signal: AbortSignal.timeout(3500)});
  if (!result.ok) return null;
  return radarWet(await result.text(), new Date());
});

async function localRain(homey) {
  const latitude = await homey.geolocation.getLatitude();
  const longitude = await homey.geolocation.getLongitude();
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < 50.7 || latitude > 53.6 || longitude < 3.3 || longitude > 7.3 ||
      homey.clock.getTimezone() !== 'Europe/Amsterdam') return null;
  return radar(latitude.toFixed(2), longitude.toFixed(2));
}

// Keep credentials scoped to a single refresh and to the local Homey API.
function reader(homey, errors) {
  let connection;
  async function local(path) {
    connection ??= Promise.all([
      homey.api.getLocalUrl(), homey.api.getOwnerApiToken(), homey.cloud.getHomeyId(),
    ]);
    const [base, token, id] = await connection;
    const response = await fetch(new URL('/api' + path, base), {
      headers: {Authorization: 'Bearer ' + token, 'X-Homey-ID': id},
      redirect: 'error',
      signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
  }

  return async path => {
    let timer;
    const read = async () => {
      if (typeof homey.api.getLocalUrl === 'function' &&
          typeof homey.api.getOwnerApiToken === 'function') {
        try {
          const value = await local(path);
          if (value != null) return value;
        } catch (error) {
          errors.add(/^HTTP [0-9]{3}$/.test(error.message) ? error.message : 'local request failed');
        }
      }
      return homey.api.get(path);
    };
    try {
      const result = await Promise.race([
        read(),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 2200); }),
      ]);
      return result?.result ?? result;
    } catch {
      errors.add('SDK request failed');
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}

function number(value) {
  const raw = value?.value ?? value;
  if (Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string' || !/^-?\d+(?:[.,]\d+)?$/.test(raw.trim())) return null;
  const parsed = Number(raw.trim().replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

async function tag(get, name) {
  const id = encodeURIComponent('homey:manager:' + name);
  const result = await get('/manager/flowtoken/flowtoken/' + id + '/value');
  return result?.value ?? result;
}

function weatherCode(state) {
  if (typeof state !== 'string') return null;
  const text = state.toLowerCase().replace(/[-_]/g, ' ');
  if (/snow|sleet|flurr|sneeuw|winterse/.test(text)) return 71;
  if (/rain|drizzle|shower|thunder|hail|regen|motregen|bui|onweer|hagel|ijzel/.test(text)) return 61;
  if (/fog|mist|haze|nevel/.test(text)) return 45;
  if (/partly|partially|half|gedeeltelijk|wisselend|opklaringen|scattered/.test(text)) return 2;
  if (/mostly clear|mostly sunny|few clouds|licht bewolkt|vrijwel onbewolkt/.test(text)) return 1;
  if (/clear|helder|onbewolkt|wolkenloos/.test(text)) return 0;
  if (/cloud|overcast|bewolkt|bedekt/.test(text)) return 3;
  if (/sunny|zonnig/.test(text)) return 0;
  return null;
}

function parseWeather(data) {
  const now = data?.current ?? data?.currently ?? data?.actual ?? data;
  const descriptions = [now?.state, now?.condition, now?.description, now?.weather,
    now?.summary, now?.icon, data?.state, now];
  let code = null;
  for (const entry of descriptions) {
    const item = Array.isArray(entry) ? entry[0] : entry;
    code = weatherCode(item?.description ?? item?.main ?? item?.title ?? item?.value ?? item);
    if (code !== null) break;
  }
  return {
    temperature: number(now?.temperature) ?? number(now?.temp) ?? number(data?.temperature),
    code,
    isDay: typeof now?.isDay === 'boolean' ? now.isDay : null,
  };
}

async function forecast(get, errors) {
  const [data, temperature, state] = await Promise.all([
    get('/manager/weather/weather'), tag(get, 'weather:temperature'), tag(get, 'weather:state'),
  ]);
  const weather = parseWeather(data);
  weather.temperature ??= number(temperature);
  weather.code ??= weatherCode(state);
  if (weather.temperature === null || weather.code === null) {
    const alternative = parseWeather(await get('/manager/weather/state'));
    weather.temperature ??= alternative.temperature;
    weather.code ??= alternative.code;
    weather.isDay ??= alternative.isDay;
    if (weather.temperature === null || weather.code === null) {
      const keys = Object.keys(data ?? {}).slice(0, 12).join(',');
      errors.add('weather fields: ' + (keys || 'none'));
    }
  }
  return weather;
}

function clockMinutes(time) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::\d\d)?$/.exec(String(time));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

async function daylight(homey, get) {
  const [rise, set] = await Promise.all(['cron:sunrise', 'cron:sunset'].map(key => tag(get, key)));
  const start = clockMinutes(rise), end = clockMinutes(set);
  if (start === null || end === null || start >= end) return null;
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: homey.clock.getTimezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date());
  const now = clockMinutes(local);
  return now >= start && now < end;
}

// Discover a single KNMI station on this Homey. Cache only the device ID.
let stationId, discoverAfter = 0;
async function localFog(get, now = Date.now()) {
  const path = '/manager/devices/device';
  let device;
  if (stationId && now < discoverAfter) {
    device = await get(path + '/' + encodeURIComponent(stationId));
    if (!device) discoverAfter = 0;
  } else if (now >= discoverAfter) {
    const devices = await get(path);
    const matches = Object.values(devices ?? {}).filter(d =>
      d?.driverId === 'homey:app:nl.lrvdlinden.knmi-weerwaarschuwing:knmi');
    device = matches.length === 1 ? matches[0] : null;
    stationId = device?.id;
    discoverAfter = now + (devices ? 15 : 1) * minute;
  }
  if (!device || device.available === false) return false;
  const caps = device.capabilitiesObj;
  const stamp = /^(\d\d)-(\d\d)-(\d{4}) (\d\d):(\d\d):(\d\d)$/.exec(caps?.time?.value);
  if (!stamp) return false;
  const [, d, m, y, hh, mm, ss] = stamp;
  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Amsterdam', dateStyle: 'short', timeStyle: 'medium',
  }).format(now);
  const age = Date.parse(local.replace(' ', 'T') + 'Z') -
    Date.parse(y + '-' + m + '-' + d + 'T' + hh + ':' + mm + ':' + ss + 'Z');
  if (!Number.isFinite(age) || age < -minute || age > 30 * minute) return false;
  const sight = number(caps.sight);
  const recap = caps.recap?.value ?? '';
  return /\b(?:mist|mistig|mistbanken|fog)\b/i.test(recap) ||
    (sight > 0 && sight < 1000 && ![61, 71].includes(weatherCode(recap)));
}

let nextWarning = 0;
async function conditions(homey) {
  const errors = new Set();
  const get = reader(homey, errors);
  const [weather, day, wet, fog] = await Promise.all([
    forecast(get, errors),
    daylight(homey, get).catch(() => null),
    localRain(homey).catch(() => null),
    localFog(get).catch(() => false),
  ]);
  if ((weather.temperature === null || weather.code === null) && Date.now() >= nextWarning) {
    nextWarning = Date.now() + 5 * minute;
    homey.app?.log?.('[Stove weather] temperature=' +
      (weather.temperature === null ? 'missing' : 'ok') + ', scene=' +
      (weather.code === null ? 'missing' : 'ok') + ', ' + [...errors].join('; '));
  }
  let {code} = weather;
  // Radar indicates precipitation, not its type. Only Homey can identify snow.
  if (wet === true) code = code === 71 ? 71 : 61;
  if (wet === false && (code === 61 || code === 71)) code = 3;
  if (fog && code !== 61 && code !== 71) code = 45;
  return {temperature: weather.temperature, code, isDay: weather.isDay ?? day, radarUsed: wet !== null};
}

module.exports = {conditions};
