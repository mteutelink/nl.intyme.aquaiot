'use strict';

const { randomUUID } = require('node:crypto');
const { BluetoothTransport, Stove } = require('micronova-agua-iot');

const compact = value => String(value || '').replace(/[:-]/g, '').toUpperCase();
const serviceId = '6E400001B5A3F393E0A9E50E24DCCA9E';
const charId = '6E400002B5A3F393E0A9E50E24DCCA9E';

async function openLink(homey, identity) {
  const advertisements = await homey.ble.discover();
  const suffix = identity.slice(-6);
  const named = advertisements.filter(ad => ['T009_' + suffix, 'NAVEL_' + suffix].includes(ad.localName?.toUpperCase()));
  const matches = named.length ? named : advertisements.filter(ad => compact(ad.address) === identity);
  if (matches.length !== 1) throw Error(homey.__('ble_not_found'));
  const peripheral = await matches[0].connect();
  try {
    const services = await peripheral.discoverServices();
    const service = services.find(item => compact(item.uuid) === serviceId);
    const chars = service ? await service.discoverCharacteristics() : [];
    const ch = chars.find(item => compact(item.uuid) === charId);
    if (!ch) throw Error(homey.__('ble_unsupported'));
    return {
      read: () => ch.read(),
      write: bytes => ch.write(Buffer.from(bytes)),
      subscribe: listener => ch.subscribeToNotifications(listener),
      close: () => peripheral.disconnect(),
    };
  } catch (error) {
    await peripheral.disconnect().catch(() => {});
    throw error;
  }
}

module.exports = function createBluetoothStove(homey, profile) {
  const transport = new BluetoothTransport(profile, () => openLink(homey, profile.identity), randomUUID().toUpperCase());
  return new Stove(transport, profile.info);
};
