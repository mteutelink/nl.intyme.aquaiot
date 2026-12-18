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

const {conditions} = require('../../lib/widget-conditions');

module.exports = {
  async getWeather({homey}) {
    return conditions(homey).catch(() => null);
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
