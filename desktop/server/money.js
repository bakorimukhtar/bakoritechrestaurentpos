'use strict';
const path = require('node:path');
// electron-builder places the shared frontend beside app.asar.
const root = __dirname.includes('app.asar' + path.sep) ? process.resourcesPath : path.resolve(__dirname, '../..');
module.exports = require(path.join(root, 'public_html/js/pos-money.js'));
