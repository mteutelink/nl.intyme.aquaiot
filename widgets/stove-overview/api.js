'use strict';

const controls = {
  power: ['stove_power'],
  fan: ['stove_fan_channel_1', 'stove_fan'],
};
const devices = homey => homey.drivers.getDriver('pellet-stove').getDevices();

function describe(device) {
  const value = capability => device.hasCapability(capability) ? device.getCapabilityValue(capability) : null;
  const adjustments = Object.fromEntries(Object.entries(controls).map(([id, candidates]) => {
    const capability = candidates.find(candidate => device.hasCapability(candidate));
    if (!capability) return [id, null];
    const current = value(capability);
    const {min, max, step = 1} = device.getCapabilityOptions(capability);
    if (!device.getAvailable() || ![current, min, max].every(Number.isFinite)) return [id, {current}];
    return [id, {current, lower: current > min, higher: current < max, min, max, step, capability}];
  }));
  return {
    id: String(device.getData().id), name: device.getName(), available: device.getAvailable(),
    status: value('stove_status'), room: value('measure_temperature'), target: value('target_temperature'),
    adjustments,
  };
}

module.exports = {
  async getStoves({homey}) { return devices(homey).map(describe); },
  async adjust({homey, body}) {
    const device = devices(homey).find(stove => String(stove.getData().id) === body.id);
    if (!device || !Object.hasOwn(controls, body.control) || ![-1, 1].includes(body.direction)) throw Error('Invalid adjustment');
    const control = describe(device).adjustments[body.control];
    if (!control?.capability || !(body.direction === 1 ? control.higher : control.lower)) throw Error('Adjustment unavailable');
    const value = Math.max(control.min, Math.min(control.max, control.current + body.direction * control.step));
    await device.controlHandlers.get(control.capability)(value);
    return {value};
  },
};
