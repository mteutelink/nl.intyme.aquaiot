'use strict';
const Homey = require('homey');
const bindings = {
  measure_temperature:['temp_air_get'],
  'measure_temperature.fumes':['temp_fumes_get','temp_gas_flue_get','temp_probe_k_get'],
  target_temperature:['temp_air_set'],
  stove_power:['power_set'],
  stove_fan:['vent_front_set']
};
const controls = new Set(['target_temperature','stove_power','stove_fan']);

module.exports = class StoveDevice extends Homey.Device {
  async onInit() {
    this.generation = 0;
    await this.reconnect();
  }
  async reconnect() {
    this.generation++;
    this.stove = undefined;
    this.lastStatus = undefined;
    await this.poll(this.generation);
  }
  schedule(generation,delay) {
    if (generation !== this.generation) return;
    if (this.timer) this.homey.clearTimeout(this.timer);
    this.timer = this.homey.setTimeout(() => this.poll(generation),delay);
  }
  async poll(generation) {
    if (generation !== this.generation) return;
    try {
      const stove = this.stove ?? await this.findStove();
      await stove.refresh();
      if (generation !== this.generation) return;
      await this.updateCapabilities(stove);
      this.stove = stove;
      await this.setAvailable();
    } catch {
      if (generation !== this.generation) return;
      this.stove = undefined;
      await this.setUnavailable('Kachel onbereikbaar. Controleer de wifi of herstel de koppeling.');
    } finally {
      this.schedule(generation,60000);
    }
  }
  async findStove() {
    const client = this.homey.app.getClient(this.getStoreValue('account'));
    const stove = (await client.getDevices()).find(({info}) => String(info.id_device)===this.getData().id);
    if (!stove) throw Error('Kachel niet gevonden.');
    return stove;
  }
  async ensure(cap,supported) {
    if (supported && !this.hasCapability(cap)) await this.addCapability(cap);
    if (!supported && this.hasCapability(cap)) await this.removeCapability(cap);
    return supported;
  }
  async updateCapabilities(stove) {
    for (const [cap,keys] of Object.entries(bindings)) {
      const key = keys.find(key => stove.supports(key) && stove.getValue(key)!==null) ??
        keys.find(key => stove.supports(key));
      const writable = controls.has(cap);
      if (!await this.ensure(cap,!!key && (!writable || stove.canWrite(key)))) continue;
      if (writable) {
        const {set_min:min,set_max:max,step} = stove.getRegister(key);
        if (Number.isFinite(min) && Number.isFinite(max) && min < max) {
          await this.setCapabilityOptions(cap,{min,max,step:step || 1});
        }
        this.registerCapabilityListener(cap,value => this.write(key,value));
      }
      if (cap.endsWith('.fumes')) {
        await this.setCapabilityOptions(cap,{title:{en:'Flue gas temperature',nl:'Rookgastemperatuur'}});
      }
      await this.setCapabilityValue(cap,stove.getEnabled(key)===true ? stove.getValue(key) : null);
    }
    const labels = stove.getOptions('status_managed_get').map(o => o.description.trim().toUpperCase());
    if (await this.ensure('onoff',stove.canWrite('status_managed_get') && labels.includes('ON') && labels.includes('OFF'))) {
      this.registerCapabilityListener('onoff',value => this.command(stove => stove.setOn(value)));
      await this.setCapabilityValue('onoff',stove.getOnState());
    }
    if (await this.ensure('alarm_generic',stove.supports('alarms_get'))) {
      const enabled = stove.getEnabled('alarms_get');
      const value = stove.getValue('alarms_get');
      await this.setCapabilityValue('alarm_generic',enabled===false ? false : enabled===null || value===null ? null : value!==0);
    }
    const status = stove.getDescription('status_get','NLD');
    await this.setCapabilityValue('stove_status',status);
    if (status !== null && this.lastStatus != null && status !== this.lastStatus) {
      await this.homey.flow.getDeviceTriggerCard('status_changed').trigger(this,{status});
    }
    this.lastStatus = status;
  }
  async command(action) {
    if (!this.stove) throw Error('Kachel niet verbonden.');
    const generation = this.generation;
    try {await action(this.stove);}
    finally {this.schedule(generation,2000);}
    return true;
  }
  write(key,value) {return this.command(stove => stove.setRegister(key,value));}
  stop() {
    this.generation++;
    if (this.timer) this.homey.clearTimeout(this.timer);
  }
  async onDeleted() {this.stop();}
  async onUninit() {this.stop();}
};
