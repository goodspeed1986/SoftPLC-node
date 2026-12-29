'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PluginManager, validateManifest, API_VERSION } = require('../backend/plugin-manager');

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-plugin-manager-'));
    const pluginDir = path.join(root, 'plugins');
    const configDir = path.join(root, 'config', 'plugins');
    fs.mkdirSync(path.join(pluginDir, 'demo'), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'demo', 'index.js'), 'process.on("message", m => { if (m.type === "softplc:shutdown") process.exit(0); });');
    fs.writeFileSync(path.join(pluginDir, 'demo', 'plugin.json'), JSON.stringify({ id: 'demo', name: 'Demo Driver', version: '1.0.0', apiVersion: API_VERSION, entry: 'index.js', channels: [{ id: 'input-1', title: 'Input 1' }] }));
    return { root, pluginDir, configDir, manager: new PluginManager({ pluginDir, configDir, appRoot: root }) };
}

test('PluginManager discovers manifests and exposes namespaced channels', () => {
    const f = fixture();
    try {
        assert.equal(f.manager.list().length, 1);
        assert.equal(f.manager.list()[0].id, 'demo');
        assert.deepEqual(f.manager.getChannels().map(c => c.id), ['demo:input-1']);
    } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('PluginManager rejects unsupported API and traversal entry paths', () => {
    const f = fixture();
    try {
        assert.throws(() => validateManifest({ id: 'demo', name: 'Demo', version: '1', apiVersion: 999, entry: 'index.js' }, path.join(f.pluginDir, 'demo')), /Unsupported Plugin API/);
        assert.throws(() => validateManifest({ id: 'demo', name: 'Demo', version: '1', apiVersion: API_VERSION, entry: '../outside.js' }, path.join(f.pluginDir, 'demo')), /outside package/);
    } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('PluginManager persists enable state independently from plugin package', async () => {
    const f = fixture();
    try {
        const result = await f.manager.setEnabled('demo', false);
        assert.equal(result.enabled, false);
        assert.equal(JSON.parse(fs.readFileSync(path.join(f.configDir, 'demo.json'), 'utf8')).enabled, false);
        assert.equal(fs.existsSync(path.join(f.pluginDir, 'demo', 'plugin.json')), true);
    } finally { await f.manager.stopAll(); fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('PluginManager starts a plugin as a child process and stops it over IPC', async () => {
    const f = fixture();
    try {
        await f.manager.setEnabled('demo', true);
        const running = f.manager.list().find(x => x.id === 'demo');
        assert.ok(running.pid > 0);
        assert.equal(running.state, 'starting');
        await f.manager.stopPlugin('demo');
        assert.equal(f.manager.list().find(x => x.id === 'demo').state, 'stopped');
    } finally { await f.manager.stopAll(); fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('PluginManager namespaces input channels and routes outputs to the owning plugin', () => {
    const { EventEmitter } = require('node:events');
    const f = fixture();
    try {
        const runtime = { id: 'demo', channels: [], child: new EventEmitter(), state: 'ready' };
        runtime.child.connected = true;
        const sent = [];
        runtime.child.send = message => sent.push(message);
        f.manager.plugins.set('demo', runtime);
        const received = [];
        f.manager.on('data', packet => received.push(packet));
        f.manager._onMessage(runtime, { type: 'io:input', items: [{ id: 'input-1', value: 42, quality: 'GOOD' }] });
        assert.equal(received[0].items[0].id, 'demo:input-1');
        assert.equal(f.manager.sendAct('demo:input-1', 17), true);
        assert.equal(sent[0].type, 'io:output');
        assert.equal(sent[0].items[0].id, 'input-1');
        assert.equal(sent[0].items[0].value, 17);
    } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});


test('preserves node_modules from an offline plugin archive without npm install', async t => {
    let AdmZip;
    try { AdmZip = require('adm-zip'); } catch (_) { t.skip('adm-zip dependency is not installed in this test environment'); return; }
    const f = fixture();
    try {
        await f.manager.stopAll();
        fs.rmSync(path.join(f.pluginDir, 'demo'), { recursive: true, force: true });
        const zip = new AdmZip();
        zip.addFile('offline-driver/plugin.json', Buffer.from(JSON.stringify({ id: 'offline-driver', name: 'Offline Driver', version: '1.0.0', apiVersion: API_VERSION, entry: 'index.js' })));
        zip.addFile('offline-driver/index.js', Buffer.from('module.exports = {};'));
        zip.addFile('offline-driver/node_modules/example/index.js', Buffer.from('module.exports = 123;'));
        const installed = await f.manager.installArchive(zip.toBuffer().toString('base64'));
        assert.equal(installed.id, 'offline-driver');
        assert.equal(fs.readFileSync(path.join(f.pluginDir, 'offline-driver', 'node_modules/example/index.js'), 'utf8'), 'module.exports = 123;');
    } finally { await f.manager.stopAll(); fs.rmSync(f.root, { recursive: true, force: true }); }
});
