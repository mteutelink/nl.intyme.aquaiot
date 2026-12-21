'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

async function simulate(t, state, rain, tags = {}) {
  const clock = {getTimezone: () => 'Europe/Amsterdam'};
  const geolocation = {getLatitude: () => 52.2, getLongitude: () => 6.9};
  const api = {async get(path) {
    if (path === '/manager/weather/weather') {
      if (!state) throw Error('unavailable');
      return {current: {temperature: 5.4, state, isDay: false}};
    }
    if (path === "/manager/devices/device") return tags.devices;
    const name = decodeURIComponent(path.split('/').at(-2)).replace('homey:manager:', '');
    return tags[name];
  }};
  t.mock.method(global, 'fetch', async url => {
    if (rain === null) throw Error('offline');
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: clock.getTimezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date(Date.now() + (rain === 'future' ? 600000 : 0)));
    return {ok: true, text: async () => (rain === 'future' ? '120' : rain) + '|' + time};
  });
  delete require.cache[require.resolve('../lib/widget-conditions')];
  return require('../lib/widget-conditions').conditions({clock, geolocation, api});
}

for (const [state, rain, code] of [
  ['Partly Cloudy', '000', 2], ['Mist', '000', 45], ['Clear', '120', 61],
  ['Rain', '000', 3], ['Snow', '120', 71], ['Sneeuw', '000', 3],
  ['Light Rain', null, 61], ['Clear', 'future', 0], ['Fog', null, 45],
]) {
  test(state + ' with radar ' + rain, async t => {
    assert.deepEqual(await simulate(t, state, rain), {
      temperature: 5.4, code, isDay: false, radarUsed: rain !== null && rain !== 'future',
    });
  });
}

test('Homey tags retain zero degrees when the weather endpoint fails', async t => {
  const result = await simulate(t, null, null, {
    'weather:temperature': 0, 'weather:state': 'Overcast',
    'cron:sunrise': '07:30', 'cron:sunset': '17:00',
  });
  assert.equal(result.temperature, 0);
  assert.equal(result.code, 3);
  assert.equal(typeof result.isDay, 'boolean');
});

test('missing readings do not become zero', async t => {
  assert.deepEqual(await simulate(t, null, null), {
    temperature: null, code: null, isDay: null, radarUsed: false,
  });
});

test('real HTTP transport reads local Homey with SDK get unavailable', async t => {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer test-only' || req.headers['x-homey-id'] !== 'test') {
      res.writeHead(401);
      return res.end('{}');
    }
    const path = decodeURIComponent(req.url);
    if (path === '/api/manager/weather/weather')
      return res.end(JSON.stringify({result: {current: {temperature: {value: '5.4'}, weather: [{main: 'Partly Cloudy'}]}}}));
    res.end('null');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const homey = {
    api: {
      getOwnerApiToken: () => 'test-only',
      getLocalUrl: () => 'http://127.0.0.1:' + server.address().port,
    },
    cloud: {getHomeyId: () => 'test'},
  };
  const result = await require('../lib/widget-conditions').conditions(homey);
  assert.equal(result.temperature, 5.4);
  assert.equal(result.code, 2);
});

test('weather state supplies missing fields without replacing a valid zero', async () => {
  const homey = {api: {get: async path => {
    if (path === '/manager/weather/weather') return {temperature: 0};
    if (path === '/manager/weather/state') return {temperature: 7, state: 'Mist'};
    return null;
  }}};
  const result = await require('../lib/widget-conditions').conditions(homey);
  assert.equal(result.temperature, 0);
  assert.equal(result.code, 45);
});

test('an unavailable API leaves a diagnostic without leaking credentials', async () => {
  delete require.cache[require.resolve('../lib/widget-conditions')];
  const logs = [];
  const homey = {app: {log: m => logs.push(m)}, api: {get: async () => {throw Error('private');}}};
  await require('../lib/widget-conditions').conditions(homey);
  assert.match(logs[0], /temperature=missing/);
  assert.doesNotMatch(logs[0], /private/);
});

for (const [recap, sight, age, rain, expected] of [
  ['Mist', 375, 10, '000', 45], ['Bewolkt', 375, 10, null, 45],
  ['Mist', 375, 35, '000', 3], ['Bewolkt', 1000, 10, '000', 3],
  ['Mist', 375, 10, '120', 61], ['Regen', 350, 10, '000', 3],
]) {
  test('KNMI ' + [recap, sight, age, rain].join(' '), async t => {
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Amsterdam', dateStyle: 'short', timeStyle: 'medium',
    }).format(Date.now() - age * 60000).replaceAll('/', '-').replace(',', '');
    const devices = {station: {
      id: 'station', driverId: 'homey:app:nl.lrvdlinden.knmi-weerwaarschuwing:knmi',
      capabilitiesObj: {time: {value: time}, recap: {value: recap}, sight: {value: sight}},
    }};
    const result = await simulate(t, 'Overcast', rain, {devices});
    assert.equal(result.code, expected);
    assert.equal(result.temperature, 5.4);
  });
}
