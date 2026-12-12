'use strict';
const StoveConnectionDevice = require('../../lib/StoveConnectionDevice');
const features = require('../../features');
const telemetry = require('../../lib/stoveTelemetry');
const bindings = {
  measure_temperature: ['temp_air_get'],
  'measure_temperature.fumes': [
    'temp_fumes_get',
    'temp_gas_flue_get',
    'temp_probe_k_get',
  ],
  target_temperature: ['temp_air_set'],
  stove_power: ['power_set'],
  stove_fan: ['vent_front_set', 'vent_front2_set', 'fan_mode_set'],
};
const controls = new Set(['target_temperature', 'stove_power', 'stove_fan']);

const registerTriggers = {
  fan_speed_changed: [
    'canalization_1_set',
    'vent_front_set',
    'vent_front2_set',
    'fan_mode_set',
  ],
  power_setting_changed: ['power_set'],
  actual_power_changed: features.readings['stove_actual_power'][2],
  room_temperature_changed: bindings['measure_temperature'],
  target_temperature_changed: bindings['target_temperature'],
  flue_temperature_changed: bindings['measure_temperature.fumes'],
  standby_changed: ['standby_set'],
  alarm_code_changed: ['alarms_get'],
  partial_hours_changed: features.readings['stove_partial_hours'][2],
};

module.exports = class StoveDevice extends StoveConnectionDevice {
  bindExistingControls() {
    const capabilities = [
      ...controls,
      'stove_power_picker',
      'onoff',
      'stove_standby_mode',
      'stove_alarm_reset',
      'stove_fan_channel_1',
      'stove_fan_channel_2',
      'stove_fan_picker_1',
      'stove_fan_picker_2',
    ];
    for (const capability of capabilities) {
      if (this.hasCapability(capability)) {
        this.bindControl(capability, async () => {
          throw Error(this.homey.__('disconnected'));
        });
      }
    }
  }

  bindControl(capability, handler) {
    const registered = this.controlHandlers.has(capability);
    this.controlHandlers.set(capability, handler);
    if (!registered) {
      this.registerCapabilityListener(capability, value =>
        this.invokeControl(capability, value),
      );
    }
  }

  invokeControl(capability, value) {
    const handler = this.controlHandlers.get(capability);
    if (!this.hasCapability(capability) || !handler) {
      throw Error(this.homey.__('unsupported'));
    }
    return handler(value);
  }

  async ensure(cap, supported) {
    if (supported && !this.hasCapability(cap)) await this.addCapability(cap);
    if (!supported && this.hasCapability(cap)) await this.removeCapability(cap);
    return supported;
  }

  async updateCapabilities(stove) {
    for (const [cap, keys] of Object.entries(bindings)) {
      const writable = controls.has(cap);
      const candidates = keys.filter(key =>
        writable ? stove.canWrite(key) : stove.supports(key),
      );
      const key =
        candidates.find(key => stove.getValue(key) !== null) ?? candidates[0];
      if (!(await this.ensure(cap, Boolean(key)))) continue;
      if (writable) {
        const {set_min: min, set_max: max, step} = stove.getRegister(key);
        if (Number.isFinite(min) && Number.isFinite(max) && min < max) {
          await this.setCapabilityOptions(cap, {min, max, step: step || 1});
        }
        this.bindControl(cap, value => this.write(key, value));
      }
      if (cap.endsWith('.fumes')) {
        await this.setCapabilityOptions(cap, {
          title: {en: 'Flue gas temperature', nl: 'Rookgastemperatuur'},
          icon: '/assets/icons/fumes.svg',
        });
      }
      await this.setCapabilityValue(
        cap,
        stove.getEnabled(key) === true ? stove.getValue(key) : null,
      );
    }
    const labels = stove
      .getOptions('status_managed_get')
      .map(o => o.description.trim().toUpperCase());
    if (
      await this.ensure(
        'onoff',
        stove.canWrite('status_managed_get') &&
          labels.includes('ON') &&
          labels.includes('OFF'),
      )
    ) {
      this.bindControl('onoff', value =>
        this.command(stove => this.sendCommand(() => stove.setOn(value))),
      );
      await this.setCapabilityValue('onoff', stove.getOnState());
    }
    if (await this.ensure('alarm_generic', stove.supports('alarms_get'))) {
      const enabled = stove.getEnabled('alarms_get');
      const value = stove.getValue('alarms_get');
      await this.setCapabilityValue(
        'alarm_generic',
        enabled === false
          ? false
          : enabled === null || value === null
            ? null
            : value !== 0,
      );
    }
    await this.updateStandby(stove);
    await this.updatePowerPicker(stove);
    await this.updateFanChannels(stove);
    const power = features.read(stove, 'power_set');
    if (await this.ensure('stove_power_display', stove.supports('power_set'))) {
      await this.setCapabilityValue(
        'stove_power_display',
        power === null ? null : this.homey.__('power_level', {level: power}),
      );
    }
    if (!this.controlsReported) {
      const names = Object.keys(stove.getCapabilities());
      for (const [cap, pattern] of Object.entries({
        stove_power: /power/,
        stove_fan: /vent|fan|canalization/,
        stove_standby_mode: /stand.?by/,
      })) {
        if (
          this.hasCapability(cap) ||
          (cap === 'stove_fan' &&
            [1, 2].some(channel =>
              this.hasCapability(`stove_fan_channel_${channel}`) ||
              this.hasCapability(`stove_fan_picker_${channel}`),
            ))
        )
          continue;
        const candidates = names
          .filter(key => pattern.test(key))
          .map(key => {
            const reg = stove.getRegister(key);
            return (
              key +
              ' (' +
              reg.reg_type +
              ', writable=' +
              stove.canWrite(key) +
              ')'
            );
          });
        this.log(
          cap +
            ' niet beschikbaar. Registers: ' +
            (candidates.join(', ') || 'geen'),
        );
      }
      this.controlsReported = true;
    }
    await this.updateFeatures(stove);
    await this.updateTelemetry(stove);
    const status = stove.getDescription('status_get', this.registerLanguage());
    const phase = telemetry.phase(stove);
    await this.setCapabilityValue(
      'stove_status',
      phase ? this.homey.__(`phase_${phase}`) : status,
    );
    if (
      status !== null &&
      this.lastStatus != null &&
      status !== this.lastStatus
    ) {
      await this.homey.flow
        .getDeviceTriggerCard('status_changed')
        .trigger(this, {status});
    }
    this.lastStatus = status;
  }

  async updatePowerPicker(stove) {
    const cap = 'stove_power_picker';
    const key = 'power_set';
    const register = stove.getRegister(key);
    const min = register?.set_min ?? 1;
    const max = register?.set_max ?? 5;
    const step = register?.step || 1;
    const supported = stove.canWrite(key) &&
      Number.isInteger(min) && Number.isInteger(max) &&
      Number.isInteger(step) && step > 0 && min >= 0 && max <= 255 && min < max;
    if (!(await this.ensure(cap, supported))) {
      this.powerPickerRange = undefined;
      return;
    }

    const values = [];
    for (let level = min; level <= max; level += step) {
      values.push({
        id: String(level),
        title: {en: `Level ${level}`, nl: `Stand ${level}`},
      });
    }
    const ids = new Set(values.map(({id}) => id));
    const range = `${min}:${max}:${step}`;
    if (this.powerPickerRange !== range) {
      await this.setCapabilityOptions(cap, {values});
      this.powerPickerRange = range;
    }
    this.bindControl(cap, value => {
      if (!ids.has(value)) throw Error(this.homey.__('command_failed'));
      return this.writeControl('stove_power', Number(value));
    });
    const current = String(features.read(stove, key));
    await this.setCapabilityValue(cap, ids.has(current) ? current : null);
  }

  async updateFanChannels(stove) {
    for (const channel of [1, 2]) {
      const cap = `stove_fan_channel_${channel}`;
      const key = `canalization_${channel}_set`;
      const register = stove.getRegister(key);
      const min = register?.set_min;
      const max = register?.set_max;
      const supported =
        stove.canWrite(key) &&
        stove.getEnabled(key) === true &&
        Number.isFinite(min) &&
        Number.isFinite(max) &&
        min < max;
      const picker = `stove_fan_picker_${channel}`;
      const options = supported ? stove.getOptions(key) : [];
      const usePicker = supported && min === 0 && max === 6 &&
        (register.step || 1) === 1 &&
        options.some(({value, description}) => value === 0 && /^off$/i.test(description.trim())) &&
        options.some(({value, description}) => value === 6 && /^(a|auto|automatic)$/i.test(description.trim()));
      if (await this.ensure(picker, usePicker)) {
        this.bindControl(picker, value => this.write(key, Number(value)));
        const current = stove.getValue(key);
        await this.setCapabilityValue(picker, Number.isInteger(current) && current >= 0 && current <= 6 ? String(current) : null);
      }
      if (!(await this.ensure(cap, supported && !usePicker))) continue;
      await this.setCapabilityOptions(cap, {
        min,
        max,
        step: register.step || 1,
      });
      this.bindControl(cap, value => this.write(key, value));
      await this.setCapabilityValue(cap, stove.getValue(key));
    }
  }

  async updateStandby(stove) {
    const key = 'standby_set';
    const options = stove.getOptions(key, 'ENG');

    const binary = label =>
      options.find(option => option.description.trim().toUpperCase() === label)
        ?.value;

    const register = stove.getRegister(key);
    const plainBinary =
      options.length === 0 &&
      register?.set_min === 0 &&
      register?.set_max === 1;
    const on = binary('ON') ?? (plainBinary ? 1 : undefined);
    const off = binary('OFF') ?? (plainBinary ? 0 : undefined);
    const supported =
      stove.canWrite(key) &&
      on !== undefined &&
      off !== undefined &&
      on !== off;
    await this.ensure('stove_standby', false);
    await this.ensure('stove_standby_button', false);
    await this.ensure('stove_standby_display', supported);
    if (!(await this.ensure('stove_standby_mode', supported))) return;
    this.bindControl('stove_standby_mode', mode => {
      if (mode !== 'modulate' && mode !== 'auto_restart') {
        throw Error(this.homey.__('standby_invalid'));
      }
      return this.write(key, mode === 'auto_restart' ? on : off);
    });
    const value = features.read(stove, key);
    const mode = value === on ? 'auto_restart' : value === off ? 'modulate' : null;
    await this.setCapabilityValue('stove_standby_mode', mode);
    await this.setCapabilityValue(
      'stove_standby_display',
      mode ? this.homey.__(`standby_${mode}`) : null,
    );
  }

  writeControl(capability, value) {
    return this.command(stove => {
      const candidates = bindings[capability].filter(key =>
        stove.canWrite(key),
      );
      const key =
        candidates.find(key => stove.getValue(key) !== null) ?? candidates[0];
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
    if (!this.stove || features.read(this.stove, key) === null) return false;
    const value = String(input).trim().toLowerCase();
    return [
      this.stove.getValue(key),
      this.stove.getDescription(key, 'NLD'),
      this.stove.getDescription(key, 'ENG'),
    ].some(candidate => String(candidate).trim().toLowerCase() === value);
  }

  async writeFeature(key, input) {
    return this.command(stove => {
      if (!features.canSet(stove, key))
        throw Error(this.homey.__('not_writable'));
      const text = String(input).trim();
      const options = [
        ...stove.getOptions(key, 'NLD'),
        ...stove.getOptions(key, 'ENG'),
      ];
      const option = options.find(
        option =>
          option.description.trim().toLowerCase() === text.toLowerCase(),
      );
      const value =
        option?.value ?? (text ? Number(text.replace(',', '.')) : NaN);
      if (!Number.isFinite(value)) throw Error(this.homey.__('invalid_value'));
      if (key === 'allarm_reset_set' && !option)
        throw Error(this.homey.__('reset_option'));
      return this.sendCommand(() => stove.setRegister(key, value));
    });
  }

  async updateFeatures(stove) {
    for (const [cap, [, , keys]] of Object.entries(features.readings)) {
      const key = keys.find(key => stove.supports(key));
      if (await this.ensure(cap, Boolean(key)))
        await this.setCapabilityValue(cap, features.read(stove, key));
    }
    for (const [cap, keys] of Object.entries({
      stove_alarm_detail: ['alarms_get'],
      stove_pellet_reserve: ['ris_pellet_ris_get'],
      stove_fan_mode: [
        ...bindings.stove_fan,
        'vent_front_get',
        'vent_front2_get',
      ],
    })) {
      const candidates = keys.filter(key => stove.supports(key));
      const key =
        candidates.find(
          key =>
            cap === 'stove_fan_mode' &&
            stove.canWrite(key) &&
            features.read(stove, key) !== null,
        ) ??
        candidates.find(key => features.read(stove, key) !== null) ??
        candidates[0];
      if (!(await this.ensure(cap, Boolean(key)))) continue;
      const value = features.read(stove, key);
      let label =
        value === null
          ? null
          : stove.getDescription(key, this.registerLanguage());
      if (
        cap === 'stove_fan_mode' &&
        value !== null &&
        label === String(value)
      ) {
        label =
          value === 0 && key !== 'fan_mode_set'
            ? this.homey.__('fan_off')
            : this.homey.__('fan_level', {level: value});
      }
      await this.setCapabilityValue(cap, label);
    }
    await this.triggerRegisterChanges(stove);
    const card = this.homey.flow.getDeviceTriggerCard('register_changed');
    const selected = new Set(
      (await card.getArgumentValues(this)).map(({register}) => register?.id),
    );
    const next = new Map();
    for (const key of selected) {
      if (!key || !stove.supports(key)) continue;
      const value = features.read(stove, key);
      const previous = this.featureValues.get(key);
      next.set(key, value);
      if (value !== null && previous != null && value !== previous) {
        await card.trigger(
          this,
          {value, label: stove.getDescription(key, this.registerLanguage())},
          {key},
        );
      }
    }
    this.featureValues = next;
  }

  async updateTelemetry(stove) {
    const alarm = features.read(stove, 'alarms_get');
    const text = alarm === null
      ? ''
      : stove.getDescription('alarms_get', this.registerLanguage()) ?? String(alarm);
    await this.triggerTelemetry('alarm', alarm, previous => {
      if (alarm === 0 && previous !== 0) return ['alarm_cleared', {}];
      if (alarm !== 0) return ['alarm_started', {code: alarm, message: text}];
      return null;
    });
    if (await this.ensure('stove_alarm_reset', telemetry.alarmResetOption(stove) !== null)) {
      this.bindControl('stove_alarm_reset', () => this.command(async current => {
        await this.sendCommand(() => current.refresh());
        const code = features.read(current, 'alarms_get');
        const reset = telemetry.alarmResetOption(current);
        if (!Number.isFinite(code) || code === 0 || reset === null) {
          throw Error(this.homey.__('reset_unavailable'));
        }
        await this.sendCommand(() => current.setRegister('allarm_reset_set', reset));
      }));
    }

    const remaining = telemetry.maintenanceRemaining(stove);
    if (await this.ensure('stove_service_remaining',
      stove.supports('ore_service_get') && stove.supports('ore_service_soglia_get'),
    )) {
      await this.setCapabilityValue('stove_service_remaining', remaining);
    }

    const notices = [
      ['pellet_reserve_reached', telemetry.signal(stove, 'ris_pellet_ris_get'), {}],
      ['pellets_ran_out', telemetry.signal(stove, 'popup_pellet_empty_get'), {}],
      ['service_due_soon', remaining === null ? null : remaining <= 25, {hours: remaining}],
    ];
    for (const [id, active, tokens] of notices) {
      await this.triggerTelemetry(id, active, () => active ? [id, tokens] : null);
    }
  }

  async triggerTelemetry(key, value, transition) {
    if (value === null || value === undefined) return;
    const cacheKey = `telemetry:${key}`;
    const previous = this.triggerValues.get(cacheKey);
    this.triggerValues.set(cacheKey, value);
    if (previous === undefined || previous === value) return;
    const event = transition(previous);
    if (event) {
      const [id, tokens] = event;
      await this.homey.flow.getDeviceTriggerCard(id).trigger(this, tokens)
        .catch(error => this.error(error));
    }
  }

  isBurning() {
    return this.getAvailable() && Boolean(this.stove) &&
      ['burning', 'modulating'].includes(telemetry.phase(this.stove));
  }

  async triggerRegisterChanges(stove) {
    for (const [id, keys] of Object.entries(registerTriggers)) {
      const key = keys.find(
        candidate => features.read(stove, candidate) !== null,
      );
      const value = key ? stove.getValue(key) : null;
      const previous = this.triggerValues.get(id);
      this.triggerValues.set(id, {key, value});
      if (value === null || previous?.key !== key || previous.value === value)
        continue;
      await this.homey.flow.getDeviceTriggerCard(id).trigger(this, {
        value,
        label: stove.getDescription(key, this.registerLanguage()),
      });
    }
  }
};
