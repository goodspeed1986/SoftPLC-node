'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
    parseVariablesCsv,
    generateCRuntime,
    createMemoryBridge
} = require('../codegen');

function makeMeta(lines) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-state-'));
    const csvPath = path.join(dir, 'VARIABLES.csv');
    fs.writeFileSync(csvPath, `${lines.join('\n')}\n`, 'utf8');
    const meta = parseVariablesCsv(csvPath);
    return { dir, meta };
}

function makeBridge(meta, sab = null) {
    return createMemoryBridge(meta, {
        plc_shm_lock() {},
        plc_shm_unlock() {}
    }, sab);
}

test('new variables keep their IEC initializer while matching variables are restored', () => {
    const { meta } = makeMeta([
        '1;VAR;CONFIG0.RESOURCE0.PRG1.KEEP_VALUE;;REAL',
        '2;VAR;CONFIG0.RESOURCE0.PRG1.NEW_VALUE;;REAL'
    ]);
    const bridge = makeBridge(meta);
    const keep = meta.outputs.find(v => v.rawName === 'KEEP_VALUE');
    const added = meta.outputs.find(v => v.rawName === 'NEW_VALUE');

    const result = bridge.writeStateSnapshot({
        [keep.fullPath]: { iecType: 'REAL', value: 7.5 }
    });

    assert.equal(result.restored, 1);
    assert.equal(result.skipped, 1);
    assert.equal(new DataView(bridge.sab).getUint8(keep.restoreFlagOffset), 1);
    assert.equal(new DataView(bridge.sab).getUint8(added.restoreFlagOffset), 0);
    assert.equal(new DataView(bridge.sab).getFloat32(keep.offset, true), 7.5);
    assert.equal(new DataView(bridge.sab).getUint32(28, true) & 2, 2);
});

test('type-incompatible and missing snapshot entries never receive restore markers', () => {
    const { meta } = makeMeta([
        '1;VAR;CONFIG0.RESOURCE0.PRG1.VALUE;;REAL'
    ]);
    const bridge = makeBridge(meta);
    const field = meta.outputs[0];
    const view = new DataView(bridge.sab);

    view.setUint8(field.restoreFlagOffset, 1); // simulate stale marker in reused memory
    const result = bridge.writeStateSnapshot({
        [field.fullPath]: { iecType: 'LREAL', value: 99.0 }
    });

    assert.equal(result.restored, 0);
    assert.equal(result.skipped, 1);
    assert.equal(view.getUint8(field.restoreFlagOffset), 0);
    assert.equal(view.getUint32(28, true) & 2, 0);
});

test('generated C applies state per variable, not under one unconditional global restore', () => {
    const { dir, meta } = makeMeta([
        '1;VAR;CONFIG0.RESOURCE0.PRG1.KEEP_VALUE;;REAL',
        '2;VAR;CONFIG0.RESOURCE0.PRG1.NEW_VALUE;;BOOL'
    ]);
    const output = path.join(dir, 'plc_runtime.c');
    generateCRuntime(meta, output);
    const c = fs.readFileSync(output, 'utf8');

    for (const field of meta.outputs) {
        assert.match(c, new RegExp(`restore_${field.cField} = shm->${field.restoreFlagField} != 0`));
        assert.match(c, new RegExp(`if \\(restore_${field.cField}\\)`));
        assert.match(c, new RegExp(`shm->${field.restoreFlagField} = 0`));
    }
    assert.match(c, /restore = \(shm->cmd_flags & 2U\) != 0;/);
});
