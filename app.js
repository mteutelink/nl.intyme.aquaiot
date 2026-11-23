'use strict';
const Homey = require('homey');
const {AguaClient} = require('micronova-agua-iot');
const {createHash,randomUUID} = require('node:crypto');

module.exports = class AguaApp extends Homey.App {
  async onInit() {
    this.clients = new Map();
    for (const [card,key] of [['set_power','power_set'],['set_fan','vent_front_set']]) {
      this.homey.flow.getActionCard(card).registerRunListener(({device,level}) => device.write(key,level));
    }
  }
  createClient(credentials) {
    return new AguaClient({...credentials,writeBudgetStore:{
      get:async id => this.homey.settings.get('budget:'+id) ?? undefined,
      set:async (id,budget) => {this.homey.settings.set('budget:'+id,budget);}
    }});
  }
  async signIn(username,password) {
    const email = username.trim().toLowerCase();
    const account = createHash('sha256').update(email).digest('hex');
    const previous = this.homey.settings.get('account:'+account);
    const credentials = {email,password,appId:previous?.appId ?? randomUUID()};
    const client = this.createClient(credentials);
    const devices = await client.getDevices();
    return {account,devices,save:() => {
      this.homey.settings.set('account:'+account,credentials);
      this.clients.set(account,client);
    }};
  }
  getClient(account) {
    if (!this.clients.has(account)) {
      const credentials = this.homey.settings.get('account:'+account);
      if (!credentials) throw Error('Log opnieuw in via Apparaat repareren.');
      this.clients.set(account,this.createClient(credentials));
    }
    return this.clients.get(account);
  }
};
