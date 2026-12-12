'use strict';
const Homey = require('homey');
const {AguaClient} = require('micronova-agua-iot');
const {createHash, randomUUID} = require('node:crypto');

module.exports = class AguaApp extends Homey.App {
  async onInit() {
    this.clients = new Map();
    for (const [card, key] of [
      ['set_power', 'stove_power'],
      ['set_fan', 'stove_fan'],
    ]) {
      this.homey.flow
        .getActionCard(card)
        .registerRunListener(({device, level}) =>
          device.writeControl(key, level),
        );
    }
    const flows = this.homey.flow;
    flows.getConditionCard('stove_is_burning')
      .registerRunListener(({device}) => Boolean(device.isBurning()));
    const write = flows.getActionCard('set_register');
    const equals = flows.getConditionCard('register_equals');
    const changed = flows.getDeviceTriggerCard('register_changed');
    for (const card of [write, equals, changed]) {
      card.registerArgumentAutocompleteListener('register', (query, {device}) =>
        device.registerChoices(query, card === write),
      );
    }
    write.registerRunListener(({device, register, value}) =>
      device.writeFeature(register.id, value),
    );
    equals.registerRunListener(({device, register, value}) =>
      device.featureEquals(register.id, value),
    );
    changed.registerRunListener(
      ({register}, state) => register.id === state.key,
    );
  }

  async signIn(username, password) {
    const email = username.trim().toLowerCase();
    const account = createHash('sha256').update(email).digest('hex');
    const previous = this.homey.settings.get('account:' + account);
    const credentials = {
      email,
      password,
      appId: previous?.appId ?? randomUUID(),
    };
    const client = new AguaClient(credentials);
    let devices;
    try {
      devices = await client.getDevices();
    } catch (error) {
      this.error(error);
      throw Error(this.homey.__('login_failed'));
    }
    return {
      account,
      devices,
      save: () => {
        this.homey.settings.set('account:' + account, credentials);
        this.clients.set(account, client);
      },
    };
  }

  getClient(account) {
    if (!this.clients.has(account)) {
      const credentials = this.homey.settings.get('account:' + account);
      if (!credentials) {
        this.log('Cloud client: no saved credentials found');
        throw Error(this.homey.__('repair_login'));
      }
      this.log('Cloud client: creating session from saved credentials');
      this.clients.set(account, new AguaClient(credentials));
    }
    return this.clients.get(account);
  }
};
