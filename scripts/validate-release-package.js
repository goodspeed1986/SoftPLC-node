'use strict';
const fs = require('fs');
const path = require('path');
const target = process.argv[2];
if (!target) throw new Error('Usage: node scripts/validate-release-package.js <target>');
const root = path.resolve(__dirname, '..', 'dist', `SoftPLC-${target}`);
const win = target.startsWith('win32-');
const executable = path.join(root, win ? 'SoftPLC.exe' : 'SoftPLC');
const required = [
  executable,
  path.join(root, 'runtime', win ? 'node.exe' : 'node'),
  path.join(root, 'public', 'index.html'),
  path.join(root, 'backend', 'intrascada-pluginapi', 'index.js'),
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
const stat = fs.statSync(executable);
if (!stat.isFile() || stat.size < 1024 * 1024) throw new Error('Embedded application executable is unexpectedly small.');
const sourceFiles = ['server.js', 'launcher.js'];
const leaked = sourceFiles.filter(file => fs.existsSync(path.join(root, file)));
if (leaked.length) throw new Error(`Unbundled application source files found in package: ${leaked.join(', ')}`);
const backendRuntime = path.join(root, 'backend');
if (fs.existsSync(backendRuntime)) {
  const unexpected = fs.readdirSync(backendRuntime).filter(name => name !== 'intrascada-pluginapi');
  if (unexpected.length) throw new Error(`Unbundled backend source files found in package: ${unexpected.join(', ')}`);
}
if (fs.existsSync(path.join(root, 'plugins'))) throw new Error('Plugin packages must not be bundled inside the SoftPLC application.');
console.log(`Standalone SEA package ${target} validated (${required.length} required entries; no bundled plugins).`);
