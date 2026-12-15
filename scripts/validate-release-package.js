'use strict';
const fs = require('fs');
const path = require('path');
const target = process.argv[2];
if (!target) throw new Error('Usage: node scripts/validate-release-package.js <target>');
const root = path.resolve(__dirname, '..', 'dist', `SoftPLC-${target}`);
const win = target.startsWith('win32-');
const required = [
  path.join(root, 'runtime', win ? 'node.exe' : 'node'),
  path.join(root, 'server.js'),
  path.join(root, 'launcher.js'),
  path.join(root, 'public', 'index.html'),
  path.join(root, 'node_modules', 'koffi'),
  path.join(root, 'toolchain', target, win ? 'iec2c.exe' : 'iec2c'),
  path.join(root, 'toolchain', target, win ? 'tcc.exe' : 'tcc'),
  path.join(root, 'toolchain', 'matiec', 'lib')
];
const missing = required.filter(p => !fs.existsSync(p));
if (missing.length) {
  console.error('Package validation failed. Missing:');
  for (const item of missing) console.error(` - ${item}`);
  process.exit(1);
}
const koffi = require(path.join(root, 'node_modules', 'koffi'));
if (!koffi) throw new Error('Koffi native module could not be loaded');
console.log(`Standalone package ${target} validated (${required.length} required entries).`);
