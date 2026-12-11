'use strict';
const Homey = require('homey');
module.exports = class StoveDriver extends Homey.Driver {
  async onPair(session) {
    let login;
    session.setHandler('login', async ({username, password}) => {
      login = await this.homey.app.signIn(username, password);
      return true;
    });
    session.setHandler('list_devices', async () => {
      if (!login) throw Error(this.homey.__('login_first'));
      login.save();
      return login.devices.map(({info}) => ({
        name: info.name || 'Nordic Fire',
        data: {id: String(info.id_device)},
        store: {account: login.account},
      }));
    });
  }

  async onRepair(session, device) {
    session.setHandler('login', async ({username, password}) => {
      this.log('Stove repair: starting cloud sign-in');
      const login = await this.homey.app.signIn(username, password);
      this.log('Stove repair: cloud sign-in and device lookup succeeded');
      if (
        !login.devices.some(
          ({info}) => String(info.id_device) === device.getData().id,
        )
      ) {
        throw Error(this.homey.__('wrong_account'));
      }
      login.save();
      await device.setStoreValue('account', login.account);
      await device.reconnect();
      return true;
    });
  }
};
