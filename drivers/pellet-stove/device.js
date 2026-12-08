'use strict';
const Homey = require('homey');
const createBluetoothStove = require('../../lib/HomeyBluetooth');
const features = require('../../features');
const bindings = {
  measure_temperature:['temp_air_get'],
  'measure_temperature.fumes':['temp_fumes_get','temp_gas_flue_get','temp_probe_k_get'],
  target_temperature:['temp_air_set'],
  stove_power:['power_set'],
  stove_fan:['vent_front_set','vent_front2_set','fan_mode_set']
};
const controls = new Set(['target_temperature','stove_power','stove_fan']);

const registerTriggers = {
  fan_speed_changed: ["canalization_1_set","vent_front_set","vent_front2_set","fan_mode_set"],
  power_setting_changed: ["power_set"],
  actual_power_changed: features.readings['stove_actual_power'][2],
  room_temperature_changed: bindings['measure_temperature'],
  target_temperature_changed: bindings['target_temperature'],
  flue_temperature_changed: bindings['measure_temperature.fumes'],
  standby_changed: ["standby_set"],
  alarm_code_changed: ["alarms_get"],
  partial_hours_changed: features.readings['stove_partial_hours'][2],
};

module.exports = class StoveDevice extends Homey.Device {
  async onInit() {
    this.log('Stove driver started');
    this.generation = 0;
    this.controlHandlers = new Map();
    await this.reconnect();
  }
  async reconnect(mode = this.getSetting('connection_mode') ?? 'cloud', verifiedStove) {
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
  schedule(generation,delay) {
    if (generation !== this.generation) return;
    if (this.timer) this.homey.clearTimeout(this.timer);
    this.timer = this.homey.setTimeout(() => {
      this.timer = undefined;
      this.poll(generation).catch(error => this.error('Stove polling failed: ' + error.message));
    }, delay);
  }
  async poll(generation, verifiedStove) {
    if (generation !== this.generation || this.pollingGeneration === generation) return;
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
      if (transport !== this.activeTransport) this.log('Stove connection: ' + transport);
      this.activeTransport = transport;
      await this.updateCapabilities(stove);
      await this.setAvailable();
      if (this.pollFailed) this.log(`Stove polling recovered via ${transport} after automatic retry`);
      this.pollFailed = false;
      this.log(`Stove poll completed via ${transport} in ${Date.now() - started}ms (status=${stove.getValue('status_get') === null ? 'missing' : 'present'})`);
    } catch (error) {
      if (generation !== this.generation) return;
      if (stage !== 'stage_update') this.stove = undefined;
      this.pollFailed = true;
      const message = error instanceof Error ? error.message : 'Onbekende fout';
      const cause = error?.cause?.code;
      this.error(`[${this.homey.__(stage)}] mode=${this.connectionMode}, elapsed=${Date.now() - started}ms: ${message}${cause ? ` (${cause})` : ''}`);
      await this.setUnavailable(`${this.homey.__(stage)}: ${this.homey.__('poll_failed')}`);
    } finally {
      if (this.pollingGeneration === generation) this.pollingGeneration = undefined;
      const seconds = this.getSetting('poll_interval');
      const interval = Number.isInteger(seconds) && seconds >= 10 && seconds <= 3600 ? seconds : 10;
      this.schedule(generation, interval * 1000);
    }
  }
  async onSettings({newSettings, changedKeys}) {
    if (!changedKeys.includes('connection_mode')) return;
    const mode = newSettings.connection_mode;
    if (mode === 'cloud' || mode === 'auto') {
      this.reconnect(mode).catch(error => this.error('Stove reconnect failed: ' + error.message));
      return;
    }
    if (mode !== 'bluetooth') throw Error(this.homey.__('ble_unsupported'));
    this.log('Verifying Bluetooth connection before changing mode');
    let stove;
    try {
      stove = await this.findBluetoothStove();
      const readings = await stove.refresh();
      if (!Object.keys(readings).length) throw Error('Empty register map response');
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
        const stove = this.activeTransport === 'bluetooth' && this.stove
          ? this.stove : await this.findBluetoothStove();
        const readings = await stove.refresh();
        if (!Object.keys(readings).length) throw Error('Empty Bluetooth readings');
        return {stove, transport: 'bluetooth'};
      } catch (error) {
        if (mode !== 'auto') throw error;
        if (generation !== this.generation) return {};
        if (this.activeTransport !== 'cloud') this.log('Bluetooth unavailable; trying cloud: ' + error.message);
      }
    }
    const stove = this.activeTransport === 'cloud' && this.stove
      ? this.stove : await this.findCloudStove();
    try {
      const readings = await stove.refresh();
      if (!Object.keys(readings).length) throw Error('Empty cloud readings');
    } catch (error) {
      throw new Error('Cloud stove read failed: ' + error.message, {cause: error});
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
      throw new Error('Cloud device lookup failed: ' + error.message, {cause: error});
    }
    this.log(`Cloud device lookup returned ${devices.length} device(s)`);
    const stove = devices.find(({info}) => String(info.id_device)===this.getData().id);
    if (!stove) throw Error(this.homey.__('not_found'));
    return stove;
  }
  bindControl(capability, handler) {
    const registered = this.controlHandlers.has(capability);
    this.controlHandlers.set(capability, handler);
    if (!registered) {
      this.registerCapabilityListener(capability, value => this.controlHandlers.get(capability)(value));
    }
  }
  async ensure(cap,supported) {
    if (supported && !this.hasCapability(cap)) await this.addCapability(cap);
    if (!supported && this.hasCapability(cap)) await this.removeCapability(cap);
    return supported;
  }
  async updateCapabilities(stove) {
    for (const [cap,keys] of Object.entries(bindings)) {
      const writable = controls.has(cap);
      const candidates = keys.filter(key => writable ? stove.canWrite(key) : stove.supports(key));
      const key = candidates.find(key => stove.getValue(key) !== null) ?? candidates[0];
      if (!await this.ensure(cap, Boolean(key))) continue;
      if (writable) {
        const {set_min:min,set_max:max,step} = stove.getRegister(key);
        if (Number.isFinite(min) && Number.isFinite(max) && min < max) {
          await this.setCapabilityOptions(cap,{min,max,step:step || 1});
        }
        this.bindControl(cap,value => this.write(key,value));
      }
      if (cap.endsWith('.fumes')) {
        await this.setCapabilityOptions(cap,{title:{en:'Flue gas temperature',nl:'Rookgastemperatuur'}});
      }
      await this.setCapabilityValue(cap,stove.getEnabled(key)===true ? stove.getValue(key) : null);
    }
    const labels = stove.getOptions('status_managed_get').map(o => o.description.trim().toUpperCase());
    if (await this.ensure('onoff',stove.canWrite('status_managed_get') && labels.includes('ON') && labels.includes('OFF'))) {
      this.bindControl('onoff',value => this.command(stove => this.sendCommand(() => stove.setOn(value))));
      await this.setCapabilityValue('onoff',stove.getOnState());
    }
    if (await this.ensure('alarm_generic',stove.supports('alarms_get'))) {
      const enabled = stove.getEnabled('alarms_get');
      const value = stove.getValue('alarms_get');
      await this.setCapabilityValue('alarm_generic',enabled===false ? false : enabled===null || value===null ? null : value!==0);
    }
    await this.updateStandby(stove);
    await this.updateFanChannels(stove);
    const power = features.read(stove, 'power_set');
    if (await this.ensure('stove_power_display', stove.supports('power_set'))) {
      await this.setCapabilityValue('stove_power_display', power === null ? null : this.homey.__('power_level', {level: power}));
    }
    if (!this.controlsReported) {
      const names = Object.keys(stove.getCapabilities());
      for (const [cap, pattern] of Object.entries({stove_power:/power/,stove_fan:/vent|fan|canalization/,stove_standby_button:/stand.?by/})) {
        if (this.hasCapability(cap) || (cap === 'stove_fan' &&
          [1, 2].some(channel => this.hasCapability(`stove_fan_channel_${channel}`)))) continue;
        const candidates = names.filter(key => pattern.test(key)).map(key => {
          const reg = stove.getRegister(key);
          return key + ' (' + reg.reg_type + ', writable=' + stove.canWrite(key) + ')';
        });
        this.log(cap + ' niet beschikbaar. Registers: ' + (candidates.join(', ') || 'geen'));
      }
      this.controlsReported = true;
    }
    await this.updateFeatures(stove);
    const status = stove.getDescription('status_get', this.registerLanguage());
    await this.setCapabilityValue('stove_status',status);
    if (status !== null && this.lastStatus != null && status !== this.lastStatus) {
      await this.homey.flow.getDeviceTriggerCard('status_changed').trigger(this,{status});
    }
    this.lastStatus = status;
  }
  async updateFanChannels(stove) {
    for (const channel of [1, 2]) {
      const cap = `stove_fan_channel_${channel}`;
      const key = `canalization_${channel}_set`;
      const register = stove.getRegister(key);
      const min = register?.set_min;
      const max = register?.set_max;
      const supported = stove.canWrite(key) && stove.getEnabled(key) === true &&
        Number.isFinite(min) && Number.isFinite(max) && min < max;
      if (!await this.ensure(cap, supported)) continue;
      await this.setCapabilityOptions(cap, {min, max, step: register.step || 1});
      this.bindControl(cap, value => this.write(key, value));
      await this.setCapabilityValue(cap, stove.getValue(key));
    }
  }
  async updateStandby(stove) {
    const key = 'standby_set';
    const options = stove.getOptions(key, 'ENG');
    const binary = label => options.find(option => option.description.trim().toUpperCase() === label)?.value;
    const register = stove.getRegister(key);
    const plainBinary = options.length === 0 && register?.set_min === 0 && register?.set_max === 1;
    const on = binary('ON') ?? (plainBinary ? 1 : undefined);
    const off = binary('OFF') ?? (plainBinary ? 0 : undefined);
    const supported = stove.canWrite(key) && on !== undefined && off !== undefined && on !== off;
    await this.ensure('stove_standby', false);
    await this.ensure('stove_standby_mode', false);
    await this.ensure('stove_standby_display', supported);
    if (!await this.ensure('stove_standby_button', supported)) return;
    this.bindControl('stove_standby_button', () => this.command(async current => {
      await this.sendCommand(() => current.refresh());
      const value = features.read(current, key);
      if (value !== on && value !== off) throw Error(this.homey.__('standby_unknown'));
      await this.sendCommand(() => current.setRegister(key, value === on ? off : on));
    }));
    const value = features.read(stove, key);
    const label = value === on ? 'standby_auto_restart' : value === off ? 'standby_modulate' : null;
    await this.setCapabilityValue('stove_standby_display', label ? this.homey.__(label) : null);
  }
  writeControl(capability, value) {
    return this.command(stove => {
      const candidates = bindings[capability].filter(key => stove.canWrite(key));
      const key = candidates.find(key => stove.getValue(key) !== null) ?? candidates[0];
      if (!key) throw Error(this.homey.__('unsupported'));
      return this.sendCommand(() => stove.setRegister(key, value));
    });
  }
  registerLanguage() {
    return this.homey.i18n.getLanguage() === 'nl' ? 'NLD' : 'ENG';
  }
  registerChoices(query, write) {
    return features.choices(this.stove, query, write, this.registerLanguage());
  }
  featureEquals(key, input) {
    if (!this.stove || features.read(this.stove,key) === null) return false;
    const value = String(input).trim().toLowerCase();
    return [this.stove.getValue(key), this.stove.getDescription(key,'NLD'), this.stove.getDescription(key,'ENG')]
      .some(candidate => String(candidate).trim().toLowerCase() === value);
  }
  async writeFeature(key, input) {
    return this.command(stove => {
      if (!features.canSet(stove,key)) throw Error(this.homey.__('not_writable'));
      const text = String(input).trim();
      const options = [...stove.getOptions(key,'NLD'), ...stove.getOptions(key,'ENG')];
      const option = options.find(option => option.description.trim().toLowerCase() === text.toLowerCase());
      const value = option?.value ?? (text ? Number(text.replace(',','.')) : NaN);
      if (!Number.isFinite(value)) throw Error(this.homey.__('invalid_value'));
      if (key === 'allarm_reset_set' && !option) throw Error(this.homey.__('reset_option'));
      return this.sendCommand(() => stove.setRegister(key,value));
    });
  }
  async updateFeatures(stove) {
    for (const [cap, [, , keys]] of Object.entries(features.readings)) {
      const key = keys.find(key => stove.supports(key));
      if (await this.ensure(cap, Boolean(key))) await this.setCapabilityValue(cap,features.read(stove,key));
    }
    for (const [cap, keys] of Object.entries({
      stove_alarm_detail:['alarms_get'],
      stove_pellet_reserve:['ris_pellet_ris_get'],
      stove_fan_mode:[...bindings.stove_fan, 'vent_front_get', 'vent_front2_get'],
    })) {
      const candidates = keys.filter(key => stove.supports(key));
      const key = candidates.find(key => cap === 'stove_fan_mode' && stove.canWrite(key) && features.read(stove,key) !== null) ??
        candidates.find(key => features.read(stove,key) !== null) ?? candidates[0];
      if (!await this.ensure(cap, Boolean(key))) continue;
      const value = features.read(stove,key);
      let label = value === null ? null : stove.getDescription(key, this.registerLanguage());
      if (cap === 'stove_fan_mode' && value !== null && label === String(value)) {
        label = value === 0 && key !== 'fan_mode_set'
          ? this.homey.__('fan_off')
          : this.homey.__('fan_level', {level: value});
      }
      await this.setCapabilityValue(cap, label);
    }
    await this.triggerRegisterChanges(stove);
    const card = this.homey.flow.getDeviceTriggerCard('register_changed');
    const selected = new Set((await card.getArgumentValues(this)).map(({register}) => register?.id));
    const next = new Map();
    for (const key of selected) {
      if (!key || !stove.supports(key)) continue;
      const value = features.read(stove,key);
      const previous = this.featureValues.get(key);
      next.set(key,value);
      if (value !== null && previous != null && value !== previous) {
        await card.trigger(this,{value,label:stove.getDescription(key, this.registerLanguage())},{key});
      }
    }
    this.featureValues = next;
  }
  async triggerRegisterChanges(stove) {
    for (const [id, keys] of Object.entries(registerTriggers)) {
      const key = keys.find(candidate => features.read(stove, candidate) !== null);
      const value = key ? stove.getValue(key) : null;
      const previous = this.triggerValues.get(id);
      this.triggerValues.set(id, {key, value});
      if (value === null || previous?.key !== key || previous.value === value) continue;
      await this.homey.flow.getDeviceTriggerCard(id).trigger(this, {
        value,
        label: stove.getDescription(key, this.registerLanguage()),
      });
    }
  }
  async command(action) {
    if (!this.stove) throw Error(this.homey.__('disconnected'));
    const generation = this.generation;
    try {await action(this.stove);}
    finally {this.schedule(generation,2000);}
    return true;
  }
  write(key,value) {return this.command(stove => this.sendCommand(() => stove.setRegister(key,value)));}
  async sendCommand(action) {
    try { return await action(); }
    catch (error) {
      this.error(error);
      throw Error(this.homey.__('command_failed'));
    }
  }
  stop() {
    this.generation++;
    if (this.timer) this.homey.clearTimeout(this.timer);
  }
  async onDeleted() {this.stop();}
  async onUninit() {this.stop();}
};
