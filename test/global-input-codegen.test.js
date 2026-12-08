'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseVariablesCsv, generateCRuntime, createMemoryBridge } = require('../codegen');
const { extractVariableDeclarations } = require('../bundler');

test('GVL %I scalar is exported as an IEC input with a separate SHM field', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-gvl-input-'));
    const csv = path.join(dir, 'VARIABLES.csv');
    const cfile = path.join(dir, 'runtime.c');
    fs.writeFileSync(csv, '', 'utf8');
    const declarations = extractVariableDeclarations(`
        CONFIGURATION STD_CONF
          VAR_GLOBAL
            G_TEMPERATURE AT %I0.0 : REAL;
          END_VAR
        END_CONFIGURATION
    `);
    assert.equal(declarations[0].configurationName, 'STD_CONF');
    assert.equal(declarations[0].location, '%I0.0');
    const meta = parseVariablesCsv(csv, new Set(), declarations);
    assert.equal(meta.inputs.length, 1);
    assert.equal(meta.inputs[0].fullPath, 'STD_CONF.G_TEMPERATURE');
    assert.equal(meta.inputs[0].direction, 'input');
    assert.equal(meta.inputs[0].cField.startsWith('var_in_global_'), true);
    assert.equal(meta.outputs[0].cField.startsWith('var_out_'), true);
    assert.notEqual(meta.inputs[0].cField, meta.outputs[0].cField);

    generateCRuntime(meta, cfile);
    const c = fs.readFileSync(cfile, 'utf8');
    assert.match(c, /\*\(__GET_GLOBAL_G_TEMPERATURE\(\)\) = tmp_var_in_global_/);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('memory bridge accepts a full IEC path and publishes one input sequence', () => {
    const meta = {
        totalSize: 128,
        inputs: [{ name: 'G_TEMPERATURE', rawName: 'G_TEMPERATURE', fullPath: 'STD_CONF.G_TEMPERATURE',
            offset: 32, read: 'getFloat32', write: 'setFloat32', cField: 'var_in_global_0' }],
        outputs: [],
    };
    const bridge = createMemoryBridge(meta, { plc_shm_lock() {}, plc_shm_unlock() {} });
    bridge.writeInputs({ 'STD_CONF.G_TEMPERATURE': 23.5 });
    const view = new DataView(bridge.sab);
    assert.equal(view.getFloat32(32, true), 23.5);
    assert.equal(view.getUint32(4, true), 2);
});
