'use strict';

const {signal} = require('../../lib/stoveTelemetry');

const devices = homey => homey.drivers.getDriver('pellet-stove').getDevices();

function describe(device) {
  const value = capability =>
    device.hasCapability(capability)
      ? device.getCapabilityValue(capability)
      : null;

  return {
    id: String(device.getData().id),
    name: device.getName(),
    available: device.getAvailable(),
    status: value('stove_status'),
    alarm: value('alarm_generic') === true ? value('stove_alarm_detail') : null,
    pelletReserve: device.stove ? signal(device.stove, 'ris_pellet_ris_get') : null,
    pelletsEmpty: device.stove ? signal(device.stove, 'popup_pellet_empty_get') : null,
    serviceRemaining: value('stove_service_remaining'),
    room: value('measure_temperature'),
    on: value('onoff'),
    power: numericControl(device, 'stove_power'),
    target: numericControl(device, 'target_temperature'),
    fan: fanControl(device),
    standby: device.hasCapability('stove_standby_mode')
      ? {current: value('stove_standby_mode'), enabled: device.getAvailable()}
      : null,
  };
}

function numericControl(device, capability) {
  if (!device.hasCapability(capability)) return null;
  const current = device.getCapabilityValue(capability);
  const {min, max, step = 1} = device.getCapabilityOptions(capability) ?? {};
  if (![min, max, step].every(Number.isFinite) || min >= max || step <= 0) {
    return null;
  }
  return {current, min, max, step, enabled: device.getAvailable() && Number.isFinite(current)};
}

function fanControl(device) {
  const picker = 'stove_fan_picker_1';
  if (device.hasCapability(picker)) {
    const value = device.getCapabilityValue(picker);
    const current = value === null ? null : Number(value);
    return {
      current,
      min: 0,
      max: 6,
      step: 1,
      automatic: true,
      enabled: device.getAvailable() && Number.isInteger(current),
    };
  }
  return numericControl(device, 'stove_fan_channel_1') ??
    numericControl(device, 'stove_fan');
}

function validateSetting(control, value) {
  if (
    !control?.enabled ||
    !Number.isFinite(value) ||
    value < control.min ||
    value > control.max
  ) {
    throw Error('Setting unavailable');
  }
  const position = (value - control.min) / control.step;
  if (Math.abs(position - Math.round(position)) > 1e-6)
    throw Error('Invalid setting step');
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
    current: 'temperature_2m,weather_code,is_day,precipitation',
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
    precipitation: current.precipitation,
    day: current.is_day === 1,
  };
}

module.exports = {
  async getWeather({homey}) {
    const now = Date.now();
    if (now >= weatherCache.expires) {
      // Refresh at the next model interval, regardless of when the widget opened.
      const interval = 15 * 60_000;
      weatherCache.expires = now - (now % interval) + interval;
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
    return {
      language: homey.i18n.getLanguage() === 'nl' ? 'nl' : 'en',
      stoves: devices(homey).map(describe),
    };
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
    if (body.control === 'standby') {
      if (!device?.getAvailable()) throw Error('Stove unavailable');
      await device.invokeControl('stove_standby_mode', body.value);
      return {value: body.value};
    }
    if (body.control === 'fan') {
      const fan = device && fanControl(device);
      validateSetting(fan, body.value);
      const capability = ['stove_fan_picker_1', 'stove_fan_channel_1', 'stove_fan']
        .find(id => device.hasCapability(id));
      await device.invokeControl(capability, fan.automatic ? String(body.value) : body.value);
      return {value: body.value};
    }
    const capability = body.control === 'target' ? 'target_temperature' : 'stove_power';
    const control = device && numericControl(device, capability);
    const value = body.value;
    validateSetting(control, value);
    await device.writeControl(capability, value);
    return {value};
  },
};
