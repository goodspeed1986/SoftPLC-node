'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const root = path.resolve(__dirname, '..');
const platform = process.argv[2] || `${process.platform}-${process.arch}`;
const out = path.join(root, 'dist', `SoftPLC-${platform}`);
const nodeBinary = process.env.NODE_BINARY;
if (!nodeBinary || !fs.existsSync(nodeBinary)) {
    console.error('Укажите NODE_BINARY — путь к Node.js executable целевой платформы.');
    process.exit(2);
}
const include = [
    'server.js', 'launcher.js', 'index.js', 'bundler.js', 'codegen.js', 'retain.js',
    'modbus.js', 'plugin-host.js', 'io-manager.js', 'telemetry-filter.js',
    'task-config-utils.js', 'platform-manager.js', 'storage-manager.js',
    'public', 'plugins', 'node_modules', 'toolchain', 'libraries/standard', 'licenses',
    'README.md', 'LICENSE', 'package.json'
];
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'runtime'), { recursive: true });
for (const item of include) {
    const src = path.join(root, item);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(out, item), { recursive: true });
}
const targetWindows = /^win32-/i.test(platform);
const nodeName = targetWindows ? 'node.exe' : 'node';
fs.copyFileSync(path.resolve(nodeBinary), path.join(out, 'runtime', nodeName));
if (process.platform !== 'win32') fs.chmodSync(path.join(out, 'runtime', nodeName), 0o755);
fs.copyFileSync(path.join(root, targetWindows ? 'start-softplc.bat' : 'start-softplc.sh'), path.join(out, targetWindows ? 'Start-SoftPLC.bat' : 'Start-SoftPLC.sh'));
if (!targetWindows) fs.chmodSync(path.join(out, 'Start-SoftPLC.sh'), 0o755);
console.log(`Runtime package created: ${out}`);
console.log('Note: toolchain binaries and native node_modules must match the target OS/architecture.');
