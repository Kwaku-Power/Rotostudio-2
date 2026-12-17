'use strict';

const fs = require('fs');
const path = require('path');

const source = path.resolve(__dirname, '..', 'app', 'src', 'main', 'assets');
const destination = path.resolve(__dirname, 'web');

if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
  console.error('Missing Android assets directory: ' + source);
  process.exit(1);
}

fs.rmSync(destination, { recursive: true, force: true });
fs.mkdirSync(destination, { recursive: true });
fs.cpSync(source, destination, { recursive: true, force: true });

console.log('Copied ' + source + ' -> ' + destination);
