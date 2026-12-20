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
