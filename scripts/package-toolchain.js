'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const target = process.argv[2];
const version = process.argv[3];
if (!target || !version) throw new Error('Usage: node scripts/package-toolchain.js <target> <version>');
const platformDir = path.join(root, 'toolchain', target);
const sharedLib = path.join(root, 'toolchain', 'matiec', 'lib');
const win = target.startsWith('win32-');
const binaries = [
  path.join(platformDir, win ? 'iec2c.exe' : 'iec2c'),
  path.join(platformDir, win ? 'tcc.exe' : 'tcc')
];
for (const file of [...binaries, sharedLib, path.join(platformDir, 'tcc_runtime', 'include'), path.join(platformDir, 'tcc_runtime', 'lib', 'tcc', 'libtcc1.a')]) {
  if (!fs.existsSync(file)) throw new Error(`Toolchain component is missing: ${file}`);
}
// MatIEC distributions use two valid layouts: lib/C/iec_std_lib.h (upstream
// source tree) or headers directly in lib/ (some prebuilt release archives).
// The previous check required lib/C unconditionally and rejected valid builds
// for every platform. Accept either canonical layout, but reject empty/wrong lib.
const headerCandidates = [
  path.join(sharedLib, 'iec_std_lib.h'),
  path.join(sharedLib, 'ieclib.h'),
  path.join(sharedLib, 'C', 'iec_std_lib.h'),
  path.join(sharedLib, 'C', 'ieclib.h')
];
const standardHeader = headerCandidates.find(file => fs.existsSync(file));
if (!standardHeader) {
  throw new Error(`MatIEC standard headers not found. Expected iec_std_lib.h or ieclib.h in ${sharedLib} or ${path.join(sharedLib, 'C')}. Contents: ${fs.readdirSync(sharedLib).join(', ')}`);
}
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const checksums = Object.fromEntries(binaries.map(file => [path.basename(file), sha256(file)]));
const manifest = {
  product: 'SoftPLC Toolchain', version, target,
  builtAt: new Date().toISOString(),
  components: { matiec: 'iec2c', tinycc: 'tcc', tinyccRuntime: 'tcc_runtime/lib/tcc/libtcc1.a' },
  matiecLibraryLayout: path.dirname(standardHeader) === sharedLib ? 'root' : 'C',
  sha256: checksums
};
const manifestText = JSON.stringify(manifest, null, 2) + '\n';
const checksumText = Object.entries(checksums).map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n';
const zip = new AdmZip();
zip.addLocalFolder(platformDir, `toolchain/${target}`);
zip.addLocalFolder(sharedLib, 'toolchain/matiec/lib');
const licenseDir = path.join(root, 'licenses');
if (fs.existsSync(licenseDir)) zip.addLocalFolder(licenseDir, 'licenses');
zip.addFile('toolchain/manifest.json', Buffer.from(manifestText));
zip.addFile('toolchain/checksums.sha256', Buffer.from(checksumText));
const output = path.join(root, 'dist', `softplc-toolchain-${target}.zip`);
fs.mkdirSync(path.dirname(output), { recursive: true });
zip.writeZip(output);
console.log(`Created ${output}`);
