'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PluginManager } = require('../backend/plugin-manager');

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-intrascada-'));
    const pluginDir = path.join(root, 'plugins');
    const configDir = path.join(root, 'config', 'plugins');
    const dir = path.join(pluginDir, 'demo');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ module: 'index.js', single: 0, nochannels: 0, spawn: 0 }));
    fs.writeFileSync(path.join(dir, 'demo.ih'), JSON.stringify({ id: 'demo', description: 'Demo IntraSCADA driver', version: '5.6.10', cross: true }));
    fs.writeFileSync(path.join(dir, 'demo.json'), JSON.stringify({ name: 'Demo IntraSCADA', params: [{ name: 'host', val: '127.0.0.1' }], chdefault: { chan: 'CH1', r: 1, vartype: 'int16', address: '0x0000' } }));
    fs.writeFileSync(path.join(dir, 'index.js'), `
const opt = JSON.parse(process.argv[2]);
const plugin = require(opt.pluginapi + '/index.js')();
(async () => {
  const params = await plugin.params.get();
  const channels = await plugin.channels.get();
  plugin.log('READY:' + params.host + ':' + channels.length);
  plugin.onAct(message => plugin.log('ACT:' + message.data[0].value));
  plugin.sendData([{ id: channels[0].id, value: 123, ts: Date.now(), chstatus: 0 }]);
  plugin.sendWorkingState();
})();
`);
    return { root, pluginDir, configDir, manager: new PluginManager({ pluginDir, configDir, appRoot: root }) };
}
function waitFor(emitter, event, predicate = () => true, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { emitter.removeListener(event, listener); reject(new Error(`Timed out waiting for ${event}`)); }, timeoutMs);
        const listener = value => { if (!predicate(value)) return; clearTimeout(timer); emitter.removeListener(event, listener); resolve(value); };
        emitter.on(event, listener);
    });
}

test('discovers IntraSCADA manifest/.ih package and creates isolated instances', async () => {
    const f = fixture();
    try {
        const first = await f.manager.createInstance('demo');
        const second = await f.manager.createInstance('demo');
        assert.equal(first.id, 'demo1');
        assert.equal(second.id, 'demo2');
        assert.equal(first.apiType, 'intrascada');
        assert.equal(first.channels[0].id, 'demo1:CH1');
        assert.equal(f.manager.getPluginConfig('demo1').config.params.host, '127.0.0.1');
    } finally { await f.manager.stopAll(); fs.rmSync(f.root, { recursive: true, force: true }); }
});

test('runs IntraSCADA JavaScript plugin through pluginapi shim and routes data/act', async () => {
    const f = fixture();
    try {
        await f.manager.createInstance('demo');
        const logs = [];
        f.manager.on('log', item => logs.push(item.message));
        const dataPromise = waitFor(f.manager, 'data', packet => packet.items?.some(x => x.id === 'demo1:CH1'));
        await f.manager.setEnabled('demo1', true);
        const packet = await dataPromise;
        assert.equal(packet.items[0].value, 123);
        assert.equal(f.manager.list().find(x => x.id === 'demo1').apiType, 'intrascada');
        assert.equal(f.manager.sendAct('demo1:CH1', 42), true);
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && !logs.some(x => x.includes('ACT:42'))) await new Promise(resolve => setTimeout(resolve, 20));
        assert.ok(logs.some(x => x.includes('READY:127.0.0.1:1')));
        assert.ok(logs.some(x => x.includes('ACT:42')));
    } finally { await f.manager.stopAll(); fs.rmSync(f.root, { recursive: true, force: true }); }
});
