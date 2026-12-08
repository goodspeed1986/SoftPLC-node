'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { IoManager } = require('../io-manager');

function fixture(options = {}) {
    const input = { name: 'IN_TEMP', rawName: 'IN_TEMP', fullPath: 'PLC_PRG.IN_TEMP', direction: 'input', iecType: 'REAL' };
    const output = { name: 'OUT_VALVE', rawName: 'OUT_VALVE', fullPath: 'PLC_PRG.OUT_VALVE', direction: 'output', iecType: 'INT' };
    const calls = [];
    const acts = [];
    const engine = {
        meta: {
            inputs: [input], outputs: [output],
            variableRegistry: [input, output],
        },
        forcedVars: new Set(),
        writeInputs(values) { calls.push(values); },
    };
    const pluginHost = {
        sendAct(channelId, value) { acts.push({ channelId, value }); return true; },
    };
    const mappings = options.mappings || [
        { channelId: '1', variable: 'PLC_PRG.IN_TEMP', direction: 'input', scale: 2, offset: 1,
          quality: { timeoutMs: 10000, onBad: 'HOLD' } },
    ];
    const io = new IoManager({ engine, pluginHost, channels: [{ id: '1', vartype: 'int16' }], mappings });
    return { io, engine, calls, acts, input, output };
}

test('batches all input channel updates into one writeInputs snapshot', () => {
    const { io, calls } = fixture({ mappings: [
        { channelId: '1', variable: 'PLC_PRG.IN_TEMP', direction: 'input', scale: 2, offset: 1,
          quality: { timeoutMs: 10000 } },
    ] });
    io.handlePluginData([{ id: '1', value: 10, chstatus: true }]);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], { 'PLC_PRG.IN_TEMP': 21 });
});

test('legacy short-name mapping resolves, applies transform and accepts legacy unspecified quality', () => {
    const { io, calls } = fixture({ mappings: [
        { channelId: '1', variable: 'IN_TEMP', direction: 'input', scale: 1, offset: 0,
          quality: { timeoutMs: 10000, strict: false } },
    ] });
    io.handlePluginData([{ id: '1', value: 12.5, chstatus: 0 }]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]['PLC_PRG.IN_TEMP'], 12.5);
});

test('bad quality HOLD does not overwrite the last accepted input', () => {
    const { io, calls } = fixture();
    io.handlePluginData([{ id: '1', value: 5, quality: 'GOOD' }]);
    io.handlePluginData([{ id: '1', value: 99, quality: 'BAD' }]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]['PLC_PRG.IN_TEMP'], 11);
});

test('SAFE_VALUE is applied once on bad quality and forced variables are not overwritten', () => {
    const { io, calls, engine } = fixture({ mappings: [
        { channelId: '1', variable: 'PLC_PRG.IN_TEMP', direction: 'input', scale: 3, offset: 10,
          quality: { timeoutMs: 10000, onBad: 'SAFE_VALUE', safeValue: 4 } },
    ] });
    io.handlePluginData([{ id: '1', value: 7, quality: 'BAD' }]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]['PLC_PRG.IN_TEMP'], 4);
    engine.forcedVars.add('IN_TEMP');
    io.handlePluginData([{ id: '1', value: 8, quality: 'GOOD' }]);
    assert.equal(calls.length, 1);
});

test('mapping direction mismatch is rejected and no input is written', () => {
    const { io, calls } = fixture({ mappings: [
        { channelId: '1', variable: 'PLC_PRG.OUT_VALVE', direction: 'input' },
    ] });
    io.handlePluginData([{ id: '1', value: 1, quality: 'GOOD' }]);
    assert.equal(calls.length, 0);
    assert.equal(io.getMappingStatus()[0].resolved, false);
});

test('output values are inverse-transformed and unchanged values are not resent', () => {
    const { io, acts } = fixture({ mappings: [
        { channelId: '1', variable: 'PLC_PRG.OUT_VALVE', direction: 'output', scale: 2, offset: 1 },
    ] });
    io.publishOutputs({ OUT_VALVE: 11 });
    io.publishOutputs({ OUT_VALVE: 11 });
    assert.deepEqual(acts, [{ channelId: '1', value: 5 }]);
});

test('output command is blocked when channel explicitly reports bad quality', () => {
    const { io, acts } = fixture({ mappings: [
        { channelId: '1', variable: 'PLC_PRG.OUT_VALVE', direction: 'output' },
    ] });
    io.handlePluginData([{ id: '1', value: 0, quality: 'BAD' }]);
    io.publishOutputs({ OUT_VALVE: 10 });
    assert.equal(acts.length, 0);
});

test('full-path registry is re-resolved after engine metadata changes', () => {
    const calls = [];
    const engine = { meta: null, forcedVars: new Set(), writeInputs(v) { calls.push(v); } };
    const io = new IoManager({ engine, channels: [{ id: '1', vartype: 'int16' }], mappings: [
        { channelId: '1', variable: 'STD_CONF.G_TEMP', direction: 'input' },
    ] });
    engine.meta = {
        inputs: [{ name: 'G_TEMP', rawName: 'G_TEMP', fullPath: 'STD_CONF.G_TEMP', direction: 'input', iecType: 'REAL' }],
        outputs: [],
        variableRegistry: [{ name: 'G_TEMP', rawName: 'G_TEMP', fullPath: 'STD_CONF.G_TEMP', direction: 'input', iecType: 'REAL' }],
    };
    io.handlePluginData([{ id: '1', value: 18.25, quality: 'GOOD' }]);
    assert.deepEqual(calls, [{ 'STD_CONF.G_TEMP': 18.25 }]);
});

test('strict unknown quality and out-of-range channel values are rejected', () => {
    const { io, calls } = fixture({ mappings: [
        { channelId: '1', variable: 'PLC_PRG.IN_TEMP', direction: 'input',
          quality: { strict: true, timeoutMs: 10000, onBad: 'HOLD' } },
    ] });
    io.handlePluginData([{ id: '1', value: 12, chstatus: 0 }]);
    assert.equal(calls.length, 0); // numeric chstatus is driver-specific without goodValues
    io.handlePluginData([{ id: '1', value: 40000, quality: 'GOOD' }]);
    assert.equal(calls.length, 0); // int16 source range exceeded
});

test('ambiguous short IEC variable names are rejected', () => {
    const inputA = { name: 'IN_SHARED', rawName: 'IN_SHARED', fullPath: 'PRG_A.IN_SHARED', direction: 'input', iecType: 'REAL' };
    const inputB = { name: 'IN_SHARED', rawName: 'IN_SHARED', fullPath: 'PRG_B.IN_SHARED', direction: 'input', iecType: 'REAL' };
    const engine = { meta: { inputs: [inputA, inputB], outputs: [], variableRegistry: [inputA, inputB] }, writeInputs() {} };
    const io = new IoManager({ engine, channels: [{ id: '1' }], mappings: [
        { channelId: '1', variable: 'IN_SHARED', direction: 'input' },
    ] });
    assert.equal(io.getMappingStatus()[0].resolved, false);
});
