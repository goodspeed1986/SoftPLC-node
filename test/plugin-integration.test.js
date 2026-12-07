'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PluginHost } = require('../plugin-host');
const { IoManager } = require('../io-manager');

test('PluginHost does not spawn a disabled plugin', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-plugin-'));
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ enabled: false, channels: [], mappings: [] }));
    const host = new PluginHost({ rootDir: dir, pluginDir: dir, configPath });
    const started = await host.start();
    assert.equal(started, false);
    assert.equal(host.child, null);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('IoManager maps plugin input data and scales IEC outputs', () => {
    const writes = [];
    const acts = [];
    const engine = {
        meta: {
            inputs: [{ name: 'IN_Temperature' }],
            outputs: [{ name: 'OUT_Valve' }]
        },
        forcedVars: new Map(),
        writeInputs: value => writes.push(value)
    };
    const pluginHost = { sendAct: (id, value) => { acts.push({ id, value }); return true; } };
    const io = new IoManager({ engine, pluginHost, mappings: [
        { channelId: '1', variable: 'IN_Temperature', direction: 'input', scale: 0.1, offset: -5 },
        { channelId: '2', variable: 'OUT_Valve', direction: 'output', scale: 10, offset: 2 }
    ] });

    io.handlePluginData([{ id: '1', value: 250, chstatus: 1 }]);
    assert.deepEqual(writes, [{ IN_Temperature: 20 }]);

    io.publishOutputs({ OUT_Valve: 12 });
    assert.deepEqual(acts, [{ id: '2', value: 1 }]);
    io.publishOutputs({ OUT_Valve: 12 });
    assert.equal(acts.length, 1, 'unchanged output is not resent');
});

test('PluginHost and ih-plugin-api shim exchange data and output actions over IPC', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-plugin-ipc-'));
    const configPath = path.join(dir, 'config.json');
    const entry = path.join(__dirname, 'fixtures', 'fake-plugin.js');
    fs.writeFileSync(configPath, JSON.stringify({
        enabled: true,
        entry,
        params: { port: 1502 },
        channels: [{ id: '1', chan: 'test', r: 1, vartype: 'int16', address: '0x0000', fcw: '6' }],
        mappings: []
    }));
    const host = new PluginHost({ rootDir: path.resolve(__dirname, '..'), pluginDir: dir, configPath });
    try {
        const initial = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('plugin IPC data timeout')), 3000);
            host.once('data', data => { clearTimeout(timer); resolve(data); });
        });
        assert.equal(await host.start(), true);
        assert.equal((await initial)[0].value, 7, 'params and channels from config.json reach the plugin API');

        const actionResult = new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('plugin action IPC timeout')), 3000);
            const listener = data => {
                if (data[0] && data[0].value === 42) {
                    clearTimeout(timer);
                    host.off('data', listener);
                    resolve(data);
                }
            };
            host.on('data', listener);
        });
        assert.equal(host.sendAct('1', 42), true);
        assert.equal((await actionResult)[0].value, 42);
    } finally {
        await host.stop();
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
