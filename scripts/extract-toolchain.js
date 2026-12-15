'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const archive = process.argv[2];
const expectedTarget = process.argv[3];
const expectedVersion = process.argv[4];
if (!archive || !expectedTarget || !expectedVersion) throw new Error('Usage: node scripts/extract-toolchain.js <archive.zip> <target> <version>');
const root = path.resolve(__dirname, '..');
new AdmZip(path.resolve(archive)).extractAllTo(root, true);
const manifestPath = path.join(root, 'toolchain', 'manifest.json');
if (!fs.existsSync(manifestPath)) throw new Error('Toolchain manifest is missing from archive.');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.target !== expectedTarget) throw new Error(`Toolchain target mismatch: expected ${expectedTarget}, got ${manifest.target}`);
if (manifest.version !== expectedVersion) throw new Error(`Toolchain version mismatch: expected ${expectedVersion}, got ${manifest.version}`);
const targetDir = path.join(root, 'toolchain', manifest.target);
for (const [name, expected] of Object.entries(manifest.sha256 || {})) {
  const file = path.join(targetDir, name);
  if (!fs.existsSync(file)) throw new Error(`Toolchain binary is missing after extraction: ${name}`);
  const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (actual !== expected) throw new Error(`SHA256 mismatch for toolchain component ${name}`);
}
console.log(`Extracted and verified ${manifest.product} ${manifest.version} (${manifest.target}).`);
