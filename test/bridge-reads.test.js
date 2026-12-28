'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBridge } = require('../backend/codegen');
const { IoManager } = require('../backend/io-manager');

function setup() {
    const field = (name, offset) => ({ name, fullPath: 'MAIN.' + name, rawName: name, offset, iecType: 'DINT', read: 'getInt32', write: 'setInt32' });
    const meta = { totalSize: 128, generation: 1, inputs: [], outputs: [field('A', 64), field('B', 68)] };
    const state = { locked: false, locks: 0 };
    const fns = {
        plc_shm_lock() { state.locked = true; state.locks++; }, plc_shm_unlock() { state.locked = false; },
        plc_shm_get_abi_version: () => 2, plc_shm_get_header_size: () => 64, plc_shm_get_generation: () => 1,
        plc_shm_get_descriptor_count: () => 2, plc_shm_get_required_size: () => 128, plc_shm_validate: () => 1
    };
    const bridge = createMemoryBridge(meta, fns);
    bridge.sharedBuf.writeInt32LE(11, 64);
    bridge.sharedBuf.writeInt32LE(22, 68);
    return { meta, bridge, state };
}

test('values are decoded after the PLC mutex is released', t => {
    const { bridge, state } = setup();
    const original = DataView.prototype.getInt32;
    const lockedReads = [];
    t.mock.method(DataView.prototype, 'getInt32', function (...args) {
        lockedReads.push(state.locked);
        return original.apply(this, args);
    });
    assert.deepEqual(bridge.readOutputs(), { A: 11, B: 22 });
    assert.deepEqual(lockedReads, [false, false]);
});

test('readOutputs decodes only requested variables', () => {
    const { bridge, state } = setup();
    assert.deepEqual(bridge.readOutputs(['main.b']), { B: 22 });
    const before = state.locks;
    assert.deepEqual(bridge.readOutputs([]), {});
    assert.equal(state.locks, before);
});

test('publishCycle reads mapped outputs only and sends them to the plugin', () => {
    const { meta, bridge } = setup();
    meta.outputs.forEach(f => { f.direction = 'output'; });
    const sent = [], requested = [];
    const engine = { isRunning: true, meta, bridge, readOutputs: names => { requested.push(names); return bridge.readOutputs(names); } };
    const io = new IoManager({
        engine, pluginHost: { sendAct: (id, value) => { sent.push([id, value]); return true; } },
        channels: [{ id: 'ch1' }], mappings: [{ channelId: 'ch1', variable: 'MAIN.B', direction: 'output' }]
    });
    io.publishCycle();
    io.publishCycle();
    assert.deepEqual(requested[0], ['MAIN.B']);
    assert.deepEqual(sent, [['ch1', 22]]); // повторно неизменённое значение не отправляется
});
