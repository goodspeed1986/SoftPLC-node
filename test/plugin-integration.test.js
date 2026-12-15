'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PluginHost } = require('../backend/plugin-host');

test('PluginHost loads and normalizes plugin configuration', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-plugin-'));
    try {
        const pluginDir = path.join(root, 'plugins', 'modbus');
        fs.mkdirSync(pluginDir, { recursive: true });
        const configPath = path.join(pluginDir, 'config.json');
        fs.writeFileSync(configPath, JSON.stringify({ enabled: true, channels: [{ id: 'coil-1' }] }));
        const host = new PluginHost({ rootDir: root, pluginDir, configPath });
        const config = host.loadConfig();
        assert.equal(config.enabled, true);
        assert.deepEqual(config.channels, [{ id: 'coil-1' }]);
        assert.deepEqual(config.mappings, []);
        assert.deepEqual(config.params, {});
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('PluginHost routes driver IPC messages to typed events', () => {
    const host = new PluginHost({ rootDir: process.cwd() });
    const received = [];
    host.on('data', data => received.push(['data', data]));
    host.on('status', status => received.push(['status', status]));
    host.on('log', log => received.push(['log', log]));
    host._onMessage({ type: 'softplc:data', data: [{ id: 'x', value: 1 }] });
    host._onMessage({ type: 'softplc:working' });
    host._onMessage({ type: 'softplc:log', level: 'warn', message: 'test' });
    assert.deepEqual(received, [
        ['data', [{ id: 'x', value: 1 }]],
        ['status', { state: 'working' }],
        ['log', { level: 'warn', message: 'test' }]
    ]);
});
