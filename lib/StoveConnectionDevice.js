'use strict';

const Homey = require('homey');
const createBluetoothTransport = require('./HomeyBluetooth');

module.exports = class StoveConnectionDevice extends Homey.Device {
  async onInit() {
    this.log('Stove driver started');
    this.generation = 0;
    this.controlHandlers = new Map();
    this.bindExistingControls();
    if (Homey.env.BLE_READ_TEST_DEVICE) {
      await this.setUnavailable(this.homey.__('disconnected'));
      this.runBluetoothReadTest().catch(error =>
        this.error('BLE read test failed: ' + error.message),
      );
      return;
    }
    await this.reconnect();
  }

  async runBluetoothReadTest() {
    this.stove = undefined;
    const selection = String(Homey.env.BLE_READ_TEST_DEVICE);
    const reconnectTest = selection.endsWith(':reconnect');
    const choice = reconnectTest ? selection.slice(0, -':reconnect'.length) : selection;
    if (choice === 'single') {
      if (this.driver.getDevices().length !== 1) {
        throw Error('Select one stove by Agua device ID for this test');
      }
    } else if (String(this.getData().id) !== choice) {
      return;
    }

    const profile = this.getStoreValue('bluetoothProfile');
    if (
      !profile ||
      String(profile.info.id_device) !== String(this.getData().id)
    ) {
      throw Error(
        'No matching saved Bluetooth profile; test stopped before opening BLE',
      );
    }
    if (reconnectTest) {
      await this.runBluetoothReconnectTest(profile);
      return;
    }

    this.log(
      'BLE read test: 3 samples, 10 seconds apart, cloud polling disabled',
    );
    const transport = createBluetoothTransport(this.homey, profile, phase =>
      this.log('BLE read test: ' + phase),
    );
    const samples = await transport.readSamples(3, 10000);
    this.log(
      'BLE read test completed and disconnected: ' +
        samples.map(sample => sample.Items.length).join(', ') +
        ' registers per sample',
    );
  }

  async runBluetoothReconnectTest(profile) {
    const generation = this.generation;
    this.log('BLE reconnect test: 3 sessions, 3 samples per session, cloud polling disabled');

    for (let session = 1; session <= 3; session++) {
      if (session > 1) {
        this.log('BLE reconnect test: waiting 30s with Bluetooth disconnected');
        await new Promise(resolve => setTimeout(resolve, 30000));
      }
      if (generation !== this.generation) return;

      this.log(`BLE reconnect test: session ${session}/3 starting`);
      const transport = createBluetoothTransport(this.homey, profile, phase =>
        this.log(`BLE reconnect test: session ${session}/3: ${phase}`),
      );
      const samples = await transport.readSamples(3, 10000);
      const counts = samples.map(sample => sample.Items.length).join(', ');
      this.log(`BLE reconnect test: session ${session}/3 disconnected (${counts} registers per sample)`);
    }

    this.log('BLE reconnect test completed: 3 sessions, 9 samples');
  }

  async reconnect() {
    if (Homey.env.BLE_READ_TEST_DEVICE) return;

    this.log('Starting stove connection (mode=cloud)');
    this.generation++;
    this.stove = undefined;
    this.activeTransport = undefined;
    this.lastStatus = undefined;
    this.featureValues = new Map();
    this.triggerValues = new Map();
    this.controlsReported = false;
    await this.poll(this.generation);
  }

  schedule(generation, delay) {
    if (generation !== this.generation) return;
    if (this.timer) this.homey.clearTimeout(this.timer);
    this.timer = this.homey.setTimeout(() => {
      this.timer = undefined;
      this.poll(generation).catch(error =>
        this.error('Stove polling failed: ' + error.message),
      );
    }, delay);
  }

  async poll(generation) {
    if (generation !== this.generation || this.pollingGeneration === generation)
      return;
    this.pollingGeneration = generation;
    const started = Date.now();
    let stage = 'stage_read';
    try {
      const {stove, transport} = await this.readStove();
      if (!stove) return;
      if (generation !== this.generation) return;
      stage = 'stage_update';
      this.stove = stove;
      if (transport !== this.activeTransport)
        this.log('Stove connection: ' + transport);
      this.activeTransport = transport;
      await this.updateCapabilities(stove);
      await this.setAvailable();
      if (this.pollFailed)
        this.log(
          `Stove polling recovered via ${transport} after automatic retry`,
        );
      this.pollFailed = false;
      this.log(
        `Stove poll completed via ${transport} in ${Date.now() - started}ms (status=${stove.getValue('status_get') === null ? 'missing' : 'present'})`,
      );
    } catch (error) {
      if (generation !== this.generation) return;
      if (stage !== 'stage_update') this.stove = undefined;
      this.pollFailed = true;
      const message = error instanceof Error ? error.message : 'Onbekende fout';
      const cause = error?.cause?.code;
      this.error(
        `[${this.homey.__(stage)}] mode=cloud, elapsed=${Date.now() - started}ms: ${message}${cause ? ` (${cause})` : ''}`,
      );
      await this.setUnavailable(
        `${this.homey.__(stage)}: ${this.homey.__('poll_failed')}`,
      );
    } finally {
      if (this.pollingGeneration === generation)
        this.pollingGeneration = undefined;
      const seconds = this.getSetting('poll_interval');
      const interval =
        Number.isInteger(seconds) && seconds >= 10 && seconds <= 3600
          ? seconds
          : 10;
      this.schedule(generation, interval * 1000);
    }
  }

  async readStove() {
    const stove =
      this.activeTransport === 'cloud' && this.stove
        ? this.stove
        : await this.findCloudStove();
    try {
      const readings = await stove.refresh();
      if (!Object.keys(readings).length) throw Error('Empty cloud readings');
    } catch (error) {
      throw new Error('Cloud stove read failed: ' + error.message, {
        cause: error,
      });
    }
    return {stove, transport: 'cloud'};
  }

  async findCloudStove() {
    const client = this.homey.app.getClient(this.getStoreValue('account'));
    let devices;
    try {
      devices = await client.getDevices();
    } catch (error) {
      throw new Error('Cloud device lookup failed: ' + error.message, {
        cause: error,
      });
    }
    this.log(`Cloud device lookup returned ${devices.length} device(s)`);
    const stove = devices.find(
      ({info}) => String(info.id_device) === this.getData().id,
    );
    if (!stove) throw Error(this.homey.__('not_found'));
    return stove;
  }

  async command(action) {
    if (!this.stove) throw Error(this.homey.__('disconnected'));
    const generation = this.generation;
    try {
      await action(this.stove);
    } finally {
      this.schedule(generation, 2000);
    }
    return true;
  }

  write(key, value) {
    return this.command(stove =>
      this.sendCommand(() => stove.setRegister(key, value)),
    );
  }

  async sendCommand(action) {
    try {
      return await action();
    } catch (error) {
      this.error(error);
      throw Error(this.homey.__('command_failed'));
    }
  }

  stop() {
    this.generation++;
    if (this.timer) this.homey.clearTimeout(this.timer);
  }

  async onDeleted() {
    this.stop();
  }

  async onUninit() {
    this.stop();
  }
};
