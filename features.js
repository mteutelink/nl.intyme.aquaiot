'use strict';

const readings = {
  stove_maintenance_threshold: [
    'Onderhoudsdrempel',
    'Maintenance threshold',
    ['ore_service_soglia_get'],
  ],
  stove_room_temperature_2: [
    'Temperatuur zone 2',
    'Zone 2 temperature',
    ['temp_air2_get'],
  ],
  stove_room_temperature_3: [
    'Temperatuur zone 3',
    'Zone 3 temperature',
    ['temp_air3_get'],
  ],
  stove_water_temperature: [
    'Watertemperatuur',
    'Water temperature',
    ['temp_water_get', 'temp_h2o_get'],
  ],
  stove_boiler_temperature: [
    'Boilertemperatuur',
    'Boiler temperature',
    ['temp_water_boiler_get', 'temp_h2o_boiler2_get'],
  ],
  stove_buffer_temperature: [
    'Buffertemperatuur',
    'Buffer temperature',
    ['temp_water_puffer_get', 'temp_h2o_puffer_h_get'],
  ],
  stove_external_thermostat: [
    'Extern thermostaatcontact',
    'External thermostat contact',
    ['thermostat_contact_get'],
  ],
  stove_reservoir_open: [
    'Reservoir open',
    'Hopper open',
    ['popup_pellet_open_get'],
  ],
  stove_pellets_empty: [
    'Pellets leeg',
    'Pellets empty',
    ['popup_pellet_empty_get'],
  ],
  stove_pump_status: ['Pompstatus', 'Pump status', ['pomp_h2o_get']],
  stove_actual_power: [
    'Actuele vermogensstand',
    'Actual power level',
    ['real_power_get'],
  ],
  stove_pellet_level: ['Pelletniveau', 'Pellet level', ['pellet_level_get']],
  stove_hours: [
    'Totale draaiuren',
    'Total operating hours',
    ['ore_lavoro_tot_get'],
  ],
  stove_partial_hours: [
    'Deeluren',
    'Partial operating hours',
    ['ore_lavoro_par_get'],
  ],
  stove_service_hours: ['Service-uren', 'Service hours', ['ore_service_get']],
  stove_extractor: [
    'Toerental rookgasventilator',
    'Exhaust fan speed',
    ['giri_estrattore_get'],
  ],
  stove_draft: ['Trekdruk', 'Draft pressure', ['pascal_get']],
  stove_water_pressure: ['Waterdruk', 'Water pressure', ['pres_h2o_get']],
};

const writable =
  /^(?:temp_(?:air\d*|water(?:_boiler|_puffer)?|h2o_(?:boiler|puffer))|power(?:_wood)?|vent_\w+|fan\d*_mode|sweetair_\d+(?:_\d+)?|multifire_\d+(?:_\d+)?|canalization_\w+|standby|eco_stop|sleep_mode|fun_auto|fun_pwf|natural_mode_manual|es_air_(?:start|stop)|chrono_\w+|clock_(?:hour|minute)|calendar_(?:day(?:_week)?|month|year)|allarm_reset)_set$/;

const canSet = (stove, key) =>
  (writable.test(key) || key === 'eco_temp_stop') && stove.canWrite(key);

const read = (stove, key) =>
  stove.getEnabled(key) === true ? stove.getValue(key) : null;

function choices(stove, query, write, language) {
  if (!stove) return [];
  return Object.keys(stove.getCapabilities())
    .filter(key => (write ? canSet(stove, key) : !key.endsWith('_enable')))
    .flatMap(key => {
      const capability = stove.getRegister(key);
      const options = write ? stove.getOptions(key, language) : [];
      const description = options.length
        ? options
            .map(({value, description}) => value + ' = ' + description)
            .join(', ')
        : write
          ? [capability.set_min, capability.set_max].join(' – ')
          : stove.getDescription(key, language);
      const fanLabel =
        key === 'canalization_1_set'
          ? language === 'NLD'
            ? 'Ventilatorstand'
            : 'Fan speed'
          : undefined;
      const name =
        fanLabel || capability.reg_name_app || capability.reg_name || key;
      return [
        {
          id: key,
          name: String(name),
          description: [fanLabel ? null : key, description]
            .filter(Boolean)
            .join(' · '),
        },
      ];
    })
    .filter(option =>
      (option.name + ' ' + option.description + ' ' + option.id)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
}

module.exports = {readings, canSet, read, choices};
