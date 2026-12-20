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

async function get(homey, path) {
  let timer;
  try {
    return await Promise.race([
      homey.api.get(path),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), 1500); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function tag(homey, name) {
  const id = encodeURIComponent('homey:manager:' + name);
  const result = await get(homey, '/manager/flowtoken/flowtoken/' + id + '/value');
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

async function forecast(homey) {
  const data = await get(homey, '/manager/weather/weather');
  const now = data?.current ?? data;
  const value = now?.temperature ?? now?.temp;
  const description = now?.state ?? now?.condition ?? now?.description ?? now?.weather;
  const code = weatherCode(description?.description ?? description?.main ?? description);
  const [temperature, state] = await Promise.all([
    Number.isFinite(value) ? value : tag(homey, 'weather:temperature'),
    code === null ? tag(homey, 'weather:state') : null,
  ]);
  return {
    temperature: Number.isFinite(temperature) ? temperature : null,
    code: code ?? weatherCode(state),
    isDay: typeof now?.isDay === 'boolean' ? now.isDay : null,
  };
}

function clockMinutes(time) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::\d\d)?$/.exec(String(time));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

async function daylight(homey) {
  const [rise, set] = await Promise.all(['cron:sunrise', 'cron:sunset'].map(key => tag(homey, key)));
  const start = clockMinutes(rise), end = clockMinutes(set);
  if (start === null || end === null || start >= end) return null;
  const local = new Intl.DateTimeFormat('en-GB', {
    timeZone: homey.clock.getTimezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date());
  const now = clockMinutes(local);
  return now >= start && now < end;
}

async function conditions(homey) {
  const [weather, day, wet] = await Promise.all([
    forecast(homey),
    daylight(homey).catch(() => null),
    localRain(homey).catch(() => null),
  ]);
  let {code} = weather;
  // Radar indicates precipitation, not its type. Only Homey can identify snow.
  if (wet === true) code = code === 71 ? 71 : 61;
  if (wet === false && (code === 61 || code === 71)) code = 3;
  return {temperature: weather.temperature, code, isDay: weather.isDay ?? day, radarUsed: wet !== null};
}

module.exports = {conditions};
