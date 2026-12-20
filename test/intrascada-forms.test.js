'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readIntraPackage, PluginManager } = require('../backend/plugin-manager');

test('loads IntraSCADA v5 parameter/channel/folder UI schemas and locale', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-intra-ui-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ name: 'demo', module: 'index.js', single: 0 }));
  fs.writeFileSync(path.join(root, 'demo.ih'), JSON.stringify({ id: 'demo', version: '1.0.0' }));
  fs.writeFileSync(path.join(root, 'demo.json'), JSON.stringify({ name: 'Demo', params: [{ name: 'host', val: '127.0.0.1' }], chpattern: [{ name: 'address', type: 'STRING' }] }));
  fs.writeFileSync(path.join(root, 'index.js'), '');
  fs.mkdirSync(path.join(root, 'v5'));
  for (const file of ['formCommon.json', 'channelform.json', 'channelfolder.json']) fs.writeFileSync(path.join(root, 'v5', file), JSON.stringify({ grid: [], p1: [] }));
  fs.mkdirSync(path.join(root, 'locale'));
  fs.writeFileSync(path.join(root, 'locale', 'ru.json'), JSON.stringify({ host: 'IP' }));
  const pkg = readIntraPackage(root, 'demo');
  assert.deepEqual(Object.keys(pkg.forms).sort(), ['channelfolder', 'channelform', 'formPluginCommon']);
  assert.equal(pkg.locale.host, 'IP');
  assert.equal(pkg.single, false);
});

test('does not expose IntraSCADA folder/node records as process-image channels', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-intra-channels-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const manager = new PluginManager({ pluginDir: root, configDir: path.join(root, 'config') });
  const exposed = manager._exposeIntraChannels('modbus1', [
    { id: 'node1', chan: 'Node 1', foldertype: 'node' },
    { id: 'folder1', chan: 'Folder 1', foldertype: '', txt: 'folder note' },
    { id: 'ch1', chan: 'ch1', vartype: 'int16', r: 1 }
  ]);
  assert.equal(exposed.length, 1);
  assert.equal(exposed[0].id, 'modbus1:ch1');
});

test('exposes node shared fields to the instance configurator', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-intra-node-fields-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pluginDir = path.join(root, 'plugins');
  const configDir = path.join(root, 'config');
  const dir = path.join(pluginDir, 'modbus');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ name: 'modbus', module: 'index.js', single: 0, share_node_folder_fields: ['r', 'parentoffset', 'unitid'] }));
  fs.writeFileSync(path.join(dir, 'modbus.ih'), JSON.stringify({ id: 'modbus', version: '5.6.10' }));
  fs.writeFileSync(path.join(dir, 'modbus.json'), JSON.stringify({ name: 'Modbus', params: [] }));
  fs.writeFileSync(path.join(dir, 'index.js'), '');
  const manager = new PluginManager({ pluginDir, configDir });
  const instance = await manager.createInstance('modbus');
  const config = manager.getPluginConfig(instance.id);
  assert.equal(config.single, false);
  assert.deepEqual(config.sharedNodeFolderFields, ['r', 'parentoffset', 'unitid']);
  assert.ok(Array.isArray(config.toolData.comports));
});
