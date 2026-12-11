'use strict';

const {randomUUID} = require('node:crypto');
const {BluetoothTransport, Stove} = require('micronova-agua-iot');

const compact = value =>
  String(value || '')
    .replace(/[:-]/g, '')
    .toUpperCase();

const serviceId = '6E400001B5A3F393E0A9E50E24DCCA9E';
const charId = '6E400002B5A3F393E0A9E50E24DCCA9E';

async function bluetoothStep(label, action) {
  try {
    return await action();
  } catch (error) {
    throw new Error(`Bluetooth ${label}: ${error.message ?? error}`, {
      cause: error,
    });
  }
}

async function openLink(homey, identity) {
  const advertisements = await bluetoothStep('scan', () =>
    homey.ble.discover(),
  );
  const suffix = identity.slice(-6);
  const named = advertisements.filter(ad =>
    ['T009_' + suffix, 'NAVEL_' + suffix].includes(ad.localName?.toUpperCase()),
  );
  const exact = advertisements.filter(ad => compact(ad.address) === identity);
  const base = Number.parseInt(identity, 16);
  const nearby = advertisements.filter(ad => {
    const address = compact(ad.address);
    if (!/^[0-9A-F]{12}$/.test(address)) return false;
    const delta = Number.parseInt(address, 16) - base;
    const navel =
      /^(T009|NAVEL)_/i.test(ad.localName ?? '') ||
      ad.serviceUuids?.some(uuid => compact(uuid) === serviceId);
    return navel && delta >= 1 && delta <= 3;
  });
  const matches = named.length ? named : exact.length ? exact : nearby;
  if (matches.length !== 1) {
    throw Error(
      `${homey.__('ble_not_found')} (scan: ${advertisements.length} devices, ${matches.length} matches)`,
    );
  }
  const [advertisement] = matches;
  const signal = Number.isFinite(advertisement.rssi)
    ? ` (${advertisement.rssi} dBm)`
    : '';
  const peripheral = await bluetoothStep('connect' + signal, () =>
    advertisement.connect(),
  );
  try {
    const services = await bluetoothStep('discover services', () =>
      peripheral.discoverServices(),
    );
    const service = services.find(item => compact(item.uuid) === serviceId);
    const chars = service
      ? await bluetoothStep('discover characteristics', () =>
          service.discoverCharacteristics(),
        )
      : [];
    const ch = chars.find(item => compact(item.uuid) === charId);
    if (!ch) throw Error(homey.__('ble_unsupported'));
    return {
      read: () => bluetoothStep('read', () => ch.read()),
      write: bytes =>
        bluetoothStep('write', () => ch.write(Buffer.from(bytes))),
      subscribe: listener =>
        bluetoothStep('subscribe', () => ch.subscribeToNotifications(listener)),
      close: () => peripheral.disconnect(),
    };
  } catch (error) {
    await peripheral.disconnect().catch(() => {});
    throw error;
  }
}

module.exports = function createBluetoothStove(homey, profile) {
  const transport = new BluetoothTransport(
    profile,
    () => openLink(homey, profile.identity),
    randomUUID().toUpperCase(),
  );
  return new Stove(transport, profile.info);
};
