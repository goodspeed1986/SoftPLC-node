
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBridge } = require('../codegen');

function makeField(name, offset, {
    isBool = false,
    isRetain = false
} = {}) {
    return {
        name,
        offset,
        iecType: isBool ? 'BOOL' : 'DINT',
        cType: isBool ? 'uint8_t' : 'int32_t',
        size: isBool ? 1 : 4,
        align: isBool ? 1 : 4,
        read: isBool ? 'getUint8' : 'getInt32',
        write: isBool ? 'setUint8' : 'setInt32',
        isBool,
        isRetain,
    };
}

function makeMeta() {
    // Header: bytes 0..31.
    // Inputs and outputs have different offsets.
    const input = makeField('IN_START', 32, {
        isBool: true
    });

    const retain = makeField('COUNTER', 36, {
        isRetain: true
    });

    const output = makeField('OUT_MOTOR', 40, {
        isBool: true
    });

    return {
        totalSize: 64,

        inputs: [
            input,
            retain
        ],

        outputs: [
            { ...input, offset: 41 },
            { ...retain, offset: 44 },
            output,
        ],

        allVars: [
            { ...input, offset: 41 },
            { ...retain, offset: 44 },
            output,
        ],
    };
}

test(
    'writeInputs writes IN variables to input offsets, not output offsets',
    () => {
        const meta = makeMeta();
        const bridge = createMemoryBridge(meta);
        const view = new DataView(bridge.sab);

        bridge.writeInputs({
            IN_START: true
        });

        assert.equal(
            view.getUint8(32),
            1,
            'C Runtime input slot must receive the value'
        );

        assert.equal(
            view.getUint8(41),
            0,
            'output slot must not be modified by input write'
        );

        assert.equal(
            Atomics.load(bridge.ctrlView, 1),
            2,
            'input sequence must be committed as an even value'
        );
    }
);

test(
    'writeInputs restores RETAIN through the input mapping',
    () => {
        const meta = makeMeta();
        const bridge = createMemoryBridge(meta);
        const view = new DataView(bridge.sab);

        bridge.writeInputs({
            COUNTER: 1234
        });

        assert.equal(
            view.getInt32(36, true),
            1234
        );

        assert.equal(
            view.getInt32(44, true),
            0
        );
    }
);

test(
    'writeInputs ignores output-only and unknown variable names',
    () => {
        const meta = makeMeta();
        const bridge = createMemoryBridge(meta);

        bridge.writeInputs({
            OUT_MOTOR: true,
            NOT_DECLARED: 7
        });

        assert.equal(
            Atomics.load(bridge.ctrlView, 1),
            0,
            'no input transaction should be started'
        );

        assert.equal(
            new DataView(bridge.sab).getUint8(40),
            0
        );
    }
);
