'use strict';

const {read} = require('../features');

const phases = [
  ['alarm', /^(alarm|fault|fout|storing)\b/i],
  ['cleaning', /\b(clean(?:ing)?|reinig\w*|schoonmaak\w*|pulizia)\b/i],
  ['cooling', /\b(cool\w*|shut(?:ting)?[ -]?down|afkoel\w*|uitdo\w*|spegnimento)\b/i],
  ['standby', /\b(stand[ -]?by|st[ -]?by|eco[ -]?stop)\b/i],
  ['modulating', /\b(modulat\w*|moduleren)\b/i],
  ['ignition', /\b(ignit\w*|start\w*|ontste\w*|load(?:ing)? pellets?|wait(?:ing)? (?:for )?flame|wacht\w* op vlam|stabili\w*)\b/i],
  ['burning', /^(work(?:ing)?|burning|heating|branden|in werking|lavoro)$/i],
  ['off', /^(off|uit|spento)$/i],
];

function phase(stove) {
  if (read(stove, 'status_get') === null) return null;
  const labels = ['ENG', 'NLD'].map(language => stove.getDescription('status_get', language)?.trim() ?? '');
  return phases.find(([, pattern]) => labels.some(label => pattern.test(label)))?.[0] ?? null;
}

function signal(stove, key) {
  const value = read(stove, key);
  if (value === null) return null;
  const label = stove.getDescription(key, 'ENG')?.trim() ?? '';
  if (/^(on|yes|active|true)$/i.test(label)) return true;
  if (/^(off|no|inactive|false)$/i.test(label)) return false;
  return label === String(value) && (value === 0 || value === 1)
    ? value === 1
    : null;
}

function maintenanceRemaining(stove) {
  const hours = read(stove, 'ore_service_get');
  const threshold = read(stove, 'ore_service_soglia_get');
  if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(threshold) || threshold <= 0) return null;
  return Math.max(0, threshold - hours);
}

function alarmResetOption(stove) {
  const key = 'allarm_reset_set';
  if (!stove.canWrite(key)) return null;
  const options = ['ENG', 'NLD'].flatMap(language => stove.getOptions(key, language));
  const explicit = new Set(options
    .filter(({description}) => /^(?:(?:alarm|storing) )?reset(?: (?:alarm|storing))?$/i.test(description.trim()))
    .map(({value}) => value));
  return explicit.size === 1 ? [...explicit][0] : null;
}

module.exports = {phase, signal, maintenanceRemaining, alarmResetOption};
