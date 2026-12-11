'use strict';

const Homey = require('homey');
const createBluetoothStove = require('./HomeyBluetooth');

module.exports = class StoveConnectionDevice extends Homey.Device {
  async onInit() {
    this.log('Stove driver started');
    this.generation = 0;
    this.controlHandlers = new Map();
    await this.reconnect();
  }

  async reconnect(
    mode = this.getSetting('connection_mode') ?? 'cloud',
    verifiedStove,
  ) {
    this.log(`Starting stove connection (mode=${mode})`);
    this.connectionMode = mode;
    this.generation++;
    this.stove = verifiedStove;
    this.activeTransport = undefined;
    this.lastStatus = undefined;
    this.featureValues = new Map();
    this.triggerValues = new Map();
    this.controlsReported = false;
    await this.poll(this.generation, verifiedStove);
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

  async poll(generation, verifiedStove) {
    if (generation !== this.generation || this.pollingGeneration === generation)
      return;
    this.pollingGeneration = generation;
    const started = Date.now();
    let stage = 'stage_read';
    try {
      const {stove, transport} = verifiedStove
        ? {stove: verifiedStove, transport: 'bluetooth'}
        : await this.readStove(generation);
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
        `[${this.homey.__(stage)}] mode=${this.connectionMode}, elapsed=${Date.now() - started}ms: ${message}${cause ? ` (${cause})` : ''}`,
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

  async onSettings({newSettings, changedKeys}) {
    if (!changedKeys.includes('connection_mode')) return;
    const mode = newSettings.connection_mode;
    if (mode === 'cloud' || mode === 'auto') {
      this.reconnect(mode).catch(error =>
        this.error('Stove reconnect failed: ' + error.message),
      );
      return;
    }
    if (mode !== 'bluetooth') throw Error(this.homey.__('ble_unsupported'));
    this.log('Verifying Bluetooth connection before changing mode');
    let stove;
    try {
      stove = await this.findBluetoothStove();
      const readings = await stove.refresh();
      if (!Object.keys(readings).length)
        throw Error('Empty register map response');
    } catch (error) {
      this.error('Bluetooth verification failed: ' + error.message);
      throw Error(this.homey.__('ble_verify') + ' ' + error.message);
    }
    this.log('Bluetooth verification succeeded; applying readings');
    await this.reconnect(mode, stove);
  }

  async fetchBluetoothProfile() {
    try {
      const client = this.homey.app.getClient(this.getStoreValue('account'));
      const cloudStove = await this.findCloudStove();
      return await client.bluetoothProfile(cloudStove.info);
    } catch {
      throw Error(this.homey.__('ble_profile'));
    }
  }

  async readStove(generation) {
    const mode = this.connectionMode;
    if (mode !== 'cloud') {
      try {
        const stove =
          this.activeTransport === 'bluetooth' && this.stove
            ? this.stove
            : await this.findBluetoothStove();
        const readings = await stove.refresh();
        if (!Object.keys(readings).length)
          throw Error('Empty Bluetooth readings');
        return {stove, transport: 'bluetooth'};
      } catch (error) {
        if (mode !== 'auto') throw error;
        if (generation !== this.generation) return {};
        if (this.activeTransport !== 'cloud')
          this.log('Bluetooth unavailable; trying cloud: ' + error.message);
      }
    }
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

  async findBluetoothStove() {
    let profile = this.getStoreValue('bluetoothProfile');
    if (!profile || String(profile.info.id_device) !== this.getData().id) {
      profile = await this.fetchBluetoothProfile();
      await this.setStoreValue('bluetoothProfile', profile);
    }
    return createBluetoothStove(this.homey, profile);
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
