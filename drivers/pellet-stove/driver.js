'use strict';
const Homey = require('homey');
module.exports = class StoveDriver extends Homey.Driver {
  async onPair(session) {
    let login;
    session.setHandler('login',async ({username,password}) => {
      login = await this.homey.app.signIn(username,password);
      return true;
    });
    session.setHandler('list_devices',async () => {
      if (!login) throw Error('Log eerst in.');
      login.save();
      return login.devices.map(({info}) => ({name:info.name || 'Nordic Fire',
        data:{id:String(info.id_device)},store:{account:login.account}}));
    });
  }
  async onRepair(session,device) {
    session.setHandler('login',async ({username,password}) => {
      const login = await this.homey.app.signIn(username,password);
      if (!login.devices.some(({info}) => String(info.id_device)===device.getData().id)) {
        throw Error('Deze kachel staat niet in dit account.');
      }
      login.save();
      await device.setStoreValue('account',login.account);
      await device.reconnect();
      return true;
    });
  }
};
