'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = path.resolve(__dirname, '..');
const target = process.argv[2];
const version = process.argv[3];
if (!['linux-x64', 'linux-arm64'].includes(target) || !version) {
  throw new Error('Usage: node scripts/package-linux-deb.js <linux-x64|linux-arm64> <version>');
}
const arch = target === 'linux-x64' ? 'amd64' : 'arm64';
const packageRoot = path.join(root, 'dist', `deb-${target}`);
const appSource = path.join(root, 'dist', `SoftPLC-${target}`);
const appTarget = path.join(packageRoot, 'opt', 'softplc');
fs.rmSync(packageRoot, { recursive: true, force: true });
fs.mkdirSync(path.join(packageRoot, 'DEBIAN'), { recursive: true });
fs.mkdirSync(path.join(packageRoot, 'usr', 'bin'), { recursive: true });
fs.cpSync(appSource, appTarget, { recursive: true });
const control = [
  'Package: softplc',
  `Version: ${version}`,
  `Architecture: ${arch}`,
  'Section: electronics',
  'Priority: optional',
  'Maintainer: SoftPLC',
  'Description: IEC 61131-3 Soft PLC runtime and Web IDE',
  ' A self-contained SoftPLC application with MatIEC, TinyCC and Web IDE.'
].join('\n') + '\n';
fs.writeFileSync(path.join(packageRoot, 'DEBIAN', 'control'), control);
const launcher = '#!/bin/sh\nexec /opt/softplc/Start-SoftPLC.sh "$@"\n';
fs.writeFileSync(path.join(packageRoot, 'usr', 'bin', 'softplc'), launcher, { mode: 0o755 });
const output = path.join(root, 'dist', `softplc_${version}_${arch}.deb`);
const result = cp.spawnSync('dpkg-deb', ['--build', '--root-owner-group', packageRoot, output], { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`dpkg-deb failed with exit code ${result.status}`);
console.log(`Created ${output}`);
