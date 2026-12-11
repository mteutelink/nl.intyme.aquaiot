'use strict';

const {randomUUID} = require('node:crypto');
const {BluetoothTransport} = require('micronova-agua-iot');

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

async function openLink(homey, identity, progress) {
  progress('scanning');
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
    progress('connected; discovering services');
    const services = await bluetoothStep('discover services', () =>
      peripheral.discoverServices(),
    );
    const service = services.find(item => compact(item.uuid) === serviceId);
    progress(service ? 'service found; discovering characteristics' : 'service missing');
    const chars = service
      ? await bluetoothStep('discover characteristics', () =>
          service.discoverCharacteristics(),
        )
      : [];
    const ch = chars.find(item => compact(item.uuid) === charId);
    if (!ch) throw Error(homey.__('ble_unsupported'));
    let request = 0;
    let reads = 0;
    let writes = 0;
    return {
      read: async () => {
        const label = `request ${request}, GATT read ${++reads}`;
        progress(`${label}: started`);
        const watchdog = setTimeout(() => progress(`${label}: still pending after 5s`), 5000);
        try {
          const value = await bluetoothStep(label, () => ch.read());
          progress(`${label}: returned ${value?.length ?? 0} bytes`);
          return value;
        } finally {
          clearTimeout(watchdog);
        }
      },
      write: async bytes => {
        const frame = Buffer.from(bytes);
        if (frame.length === 8 && frame.toString('ascii', 0, 4) === 'JSON') {
          request++;
          reads = 0;
          writes = 0;
          progress(`request ${request}: sending`);
        }
        const label = `request ${request}, GATT write ${++writes}`;
        progress(`${label}: started (${frame.length} bytes)`);
        const watchdog = setTimeout(
          () => progress(`${label}: still pending after 5s`),
          5000,
        );
        try {
          const result = await bluetoothStep(label, () => ch.write(frame));
          progress(`${label}: acknowledged`);
          return result;
        } finally {
          clearTimeout(watchdog);
        }
      },
      subscribe: async listener => {
        progress('subscribing to notifications');
        await bluetoothStep('subscribe', () => ch.subscribeToNotifications(bytes => {
          progress(`request ${request}: notification received (${bytes?.length ?? 0} bytes)`);
          listener(bytes);
        }));
        progress('subscribed to notifications');
      },
      close: async () => {
        try {
          progress('unsubscribing from notifications');
          await bluetoothStep('unsubscribe', () =>
            ch.unsubscribeFromNotifications(),
          );
          progress('unsubscribed from notifications');
        } catch (error) {
          progress(error.message);
        } finally {
          progress('disconnecting');
          await bluetoothStep('disconnect', () => peripheral.disconnect());
        }
      },
    };
  } catch (error) {
    await peripheral.disconnect().catch(() => {});
    throw error;
  }
}

module.exports = function createBluetoothTransport(homey, profile, progress = () => {}) {
  return new BluetoothTransport(
    profile,
    () => openLink(homey, profile.identity, progress),
    randomUUID().toUpperCase(),
  );
};
