'use strict';

const devices = homey => homey.drivers.getDriver('pellet-stove').getDevices();

function describe(device) {
  const value = capability =>
    device.hasCapability(capability)
      ? device.getCapabilityValue(capability)
      : null;

  let power = null;
  if (device.hasCapability('stove_power')) {
    const current = value('stove_power');
    const {
      min,
      max,
      step = 1,
    } = device.getCapabilityOptions('stove_power') ?? {};
    if ([min, max, step].every(Number.isFinite) && min < max && step > 0) {
      power = {
        current,
        min,
        max,
        step,
        enabled: device.getAvailable() && Number.isFinite(current),
      };
    }
  }
  return {
    id: String(device.getData().id),
    name: device.getName(),
    available: device.getAvailable(),
    status: value('stove_status'),
    room: value('measure_temperature'),
    on: value('onoff'),
    power,
  };
}

let weatherCache = {expires: 0, request: null};

async function readWeather(homey) {
  const geo = homey.geolocation;
  const latitude = geo.getLatitude();
  const longitude = geo.getLongitude();
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 ||
    Math.abs(longitude) > 180
  )
    return null;
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    current: 'temperature_2m,weather_code,is_day',
  });
  const result = await fetch(url, {signal: AbortSignal.timeout(6000)});
  if (!result.ok) throw Error('Weather request failed');
  const {current} = await result.json();
  if (
    !current ||
    !Number.isFinite(current.temperature_2m) ||
    !Number.isInteger(current.weather_code) ||
    ![0, 1].includes(current.is_day)
  )
    return null;
  return {
    temperature: current.temperature_2m,
    code: current.weather_code,
    day: current.is_day === 1,
  };
}

module.exports = {
  async getWeather({homey}) {
    if (Date.now() >= weatherCache.expires) {
      weatherCache.expires = Date.now() + 15 * 60_000;
      weatherCache.request = readWeather(homey)
        .catch(() => null)
        .then(weather => {
          if (!weather) weatherCache.expires = Date.now() + 60_000;
          return weather;
        });
    }
    return weatherCache.request;
  },
  async getStoves({homey}) {
    return devices(homey).map(describe);
  },
  async adjust({homey, body}) {
    const device = devices(homey).find(
      stove => String(stove.getData().id) === body.id,
    );
    if (typeof body.on === 'boolean') {
      if (!device?.getAvailable() || !device.hasCapability('onoff')) {
        throw Error('Stove switch unavailable');
      }
      await device.command(stove =>
        device.sendCommand(() => stove.setOn(body.on)),
      );
      return {on: body.on};
    }
    const power = device && describe(device).power;
    const value = body.value;
    if (
      !power?.enabled ||
      !Number.isFinite(value) ||
      value < power.min ||
      value > power.max
    ) {
      throw Error('Power adjustment unavailable');
    }
    const position = (value - power.min) / power.step;
    if (Math.abs(position - Math.round(position)) > 1e-6)
      throw Error('Invalid power step');
    await device.writeControl('stove_power', value);
    return {value};
  },
};
