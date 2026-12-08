'use strict';

const devices = homey => homey.drivers.getDriver('pellet-stove').getDevices();

function describe(device) {
  const value = capability => device.hasCapability(capability) ? device.getCapabilityValue(capability) : null;
  let power = null;
  if (device.hasCapability('stove_power')) {
    const current = value('stove_power');
    const {min, max, step = 1} = device.getCapabilityOptions('stove_power') ?? {};
    if ([min, max, step].every(Number.isFinite) && min < max && step > 0) {
      power = {current, min, max, step, enabled: device.getAvailable() && Number.isFinite(current)};
    }
  }
  return {
    id: String(device.getData().id), name: device.getName(), available: device.getAvailable(),
    status: value('stove_status'), room: value('measure_temperature'), target: value('target_temperature'),
    power,
  };
}

module.exports = {
  async getStoves({homey}) { return devices(homey).map(describe); },
  async adjust({homey, body}) {
    const device = devices(homey).find(stove => String(stove.getData().id) === body.id);
    const power = device && describe(device).power;
    const value = body.value;
    if (!power?.enabled || !Number.isFinite(value) || value < power.min || value > power.max) {
      throw Error('Power adjustment unavailable');
    }
    const position = (value - power.min) / power.step;
    if (Math.abs(position - Math.round(position)) > 1e-6) throw Error('Invalid power step');
    await device.writeControl('stove_power', value);
    return {value};
  },
};
