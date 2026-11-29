'use strict';
const http = require('node:http');

// Model the two listen modes in Passenger's Node loader. Use a real ephemeral
// TCP listener in place of its public Unix socket so the test also runs on Windows.
const listen = http.Server.prototype.listen;
let autoInstall = true;
let installed = false;
globalThis.PhusionPassenger = {
  configure(options) { autoInstall = options.autoInstall; }
};
http.Server.prototype.listen = function (port, ...args) {
  if (autoInstall || port === 'passenger') {
    if (installed) throw new Error('http.Server.listen() was called more than once, which is not allowed because Phusion Passenger is in auto-install mode.');
    installed = true;
    this.once('listening', () => process.send({ publicPort: this.address().port }));
    const callback = args.at(-1);
    return listen.call(this, 0, '127.0.0.1', typeof callback === 'function' ? callback : undefined);
  }
  if (port !== 0 || args[0] !== '127.0.0.1') throw new Error('Expected a private ephemeral IPv4 listener');
  this.once('listening', () => process.send({ privatePort: this.address().port }));
  return listen.call(this, port, ...args);
};
