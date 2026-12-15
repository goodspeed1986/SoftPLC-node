'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detectPlatform, getPaths, ensureDirectories } = require('../backend/platform-manager');
const { StorageManager } = require('../backend/storage-manager');

test('detects supported OS and architecture identifiers', () => {
    assert.equal(detectPlatform('win32', 'x64').key, 'win32-x64');
    assert.equal(detectPlatform('darwin', 'arm64').key, 'macos-arm64');
    assert.equal(detectPlatform('linux', 'arm64').key, 'linux-arm64');
    assert.equal(detectPlatform('linux', 'arm').key, 'linux-arm');
});

test('uses standard per-user directories on Windows, macOS and Linux', () => {
    const root = path.join(os.tmpdir(), 'softplc-platform-test');
    const win = getPaths({ appRoot: root, home: 'C:/Users/test', platform: { os: 'windows', arch: 'x64', key: 'win32-x64' }, portable: false });
    const mac = getPaths({ appRoot: root, home: '/Users/test', platform: { os: 'macos', arch: 'arm64', key: 'macos-arm64' }, portable: false });
    const linux = getPaths({ appRoot: root, home: '/home/test', platform: { os: 'linux', arch: 'x64', key: 'linux-x64' }, portable: false });
    assert.match(win.settingsFile, /AppData[\\/]Local[\\/]SoftPLC/);
    assert.match(mac.settingsFile, /Library[\\/]Application Support[\\/]SoftPLC/);
    assert.match(linux.settingsFile, /\.config[\\/]softplc/);
});

test('portable mode stores all mutable data beside application', () => {
    const root = path.join(os.tmpdir(), 'softplc-portable-test');
    const paths = getPaths({ appRoot: root, home: '/home/test', platform: { os: 'linux', arch: 'x64', key: 'linux-x64' }, portable: true });
    assert.equal(paths.portable, true);
    assert.ok(paths.projects.startsWith(path.join(root, 'portable-data')));
    assert.ok(paths.settingsFile.startsWith(path.join(root, 'portable-data')));
});

test('creates directories and migrates legacy project data without overwriting target files', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-storage-'));
    const appRoot = path.join(temp, 'app');
    fs.mkdirSync(path.join(appRoot, 'projects', 'old_project'), { recursive: true });
    fs.writeFileSync(path.join(appRoot, 'projects', 'old_project', 'keep.st'), 'PROGRAM Keep END_PROGRAM');
    const paths = getPaths({ appRoot, home: path.join(temp, 'home'), platform: { os: 'linux', arch: 'x64', key: 'linux-x64' }, portable: false });
    ensureDirectories(paths);
    const storage = new StorageManager(paths, { legacyRoot: appRoot });
    storage.migrateLegacy();
    assert.equal(fs.readFileSync(path.join(paths.projects, 'old_project', 'keep.st'), 'utf8'), 'PROGRAM Keep END_PROGRAM');
    const file = path.join(paths.configRoot, 'test.json');
    storage.writeJson(file, { ok: true });
    assert.deepEqual(storage.readJson(file), { ok: true });
    fs.rmSync(temp, { recursive: true, force: true });
});
