const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parseVariablesCsv, generateCRuntime, createMemoryBridge } = require('../backend/codegen');

test('descriptor table addresses POU scalars, ARRAY OF STRUCT leaves and ARRAY OF elementary wrappers', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-descriptors-'));
    try {
        const csvPath = path.join(dir, 'VARIABLES.csv');
        fs.writeFileSync(csvPath, [
            '0;STD_CONF.STD_RESSOURCE.INST_MAIN;MAIN;',
            '0;FB;STD_CONF.STD_RESSOURCE.INST_MAIN;STD_CONF.STD_RESSOURCE.INST_MAIN;MAIN;;0;',
            '1;VAR;STD_CONF.STD_RESSOURCE.INST_MAIN.START;STD_CONF.STD_RESSOURCE.INST_MAIN.START;BOOL;BOOL;0;',
            '2;VAR;STD_CONF.STD_RESSOURCE.INST_MAIN.COUNT;STD_CONF.STD_RESSOURCE.INST_MAIN.COUNT;DINT;DINT;0;',
            ''
        ].join('\n'));

        const declarations = [
            { name: 'START', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR_INPUT', scopeKind: 'pou', direction: 'input', iecType: 'BOOL' },
            { name: 'COUNT', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'DINT' },
            { name: 'MYTEST', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[1..3] OF TEST' },
            { name: 'BOOLARR', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[1..2] OF BOOL' },
            { name: 'GSTART', pouName: null, pouKind: null, configurationName: 'STD_CONF', declarationKind: 'VAR_GLOBAL', scopeKind: 'global', direction: 'global', iecType: 'BOOL' }
        ];
        const structuredTypes = {
            TEST: [{ name: 'ENABLED', type: 'BOOL' }, { name: 'VALUE', type: 'REAL' }]
        };

        const meta = parseVariablesCsv(csvPath, new Set(), declarations, structuredTypes);
        const dirC = path.join(dir, 'build');
        fs.mkdirSync(dirC);
        generateCRuntime(meta, path.join(dirC, 'plc_runtime.c'));

        const variablesC = fs.readFileSync(path.join(dirC, 'plc_variables.c'), 'utf8');
        const runtimeC = fs.readFileSync(path.join(dirC, 'plc_runtime.c'), 'utf8');
        const shmC = fs.readFileSync(path.join(dirC, 'plc_shm.c'), 'utf8');

        assert.match(variablesC, /INST_MAIN\.START\.value/);
        assert.match(variablesC, /INST_MAIN\.MYTEST\.value\.table\[\(1\) - \(1\)\]\.ENABLED/);
        assert.match(variablesC, /INST_MAIN\.MYTEST\.value\.table\[\(1\) - \(1\)\]\.VALUE/);
        assert.match(variablesC, /INST_MAIN\.BOOLARR\.value\.table\[\(1\) - \(1\)\]\.value/);
        assert.match(variablesC, /INST_MAIN\.BOOLARR\.value\.table\[\(1\) - \(1\)\]\.flags/);
        assert.match(variablesC, /plc_variables_init/);
        assert.match(variablesC, /__GET_GLOBAL_GSTART\(\)/);
        assert.match(runtimeC, /plc_shm_before_cycle\(\)/);
        assert.match(runtimeC, /plc_shm_after_cycle\(\)/);
        assert.doesNotMatch(runtimeC, /tmp_var_in_|shm->var_out_/);
        assert.match(shmC, /for \(uint32_t i = 0; i < plc_variable_descriptor_count; i\+\+\)/);
        assert.equal(meta.variableRegistry.length, meta.outputs.length);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('Online Change preserves descriptor order and appends a new variable', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-descriptor-order-'));
    try {
        const csvPath = path.join(dir, 'VARIABLES.csv');
        const baseRows = [
            '0;STD_CONF.STD_RESSOURCE.INST_MAIN;MAIN;',
            '0;FB;STD_CONF.STD_RESSOURCE.INST_MAIN;STD_CONF.STD_RESSOURCE.INST_MAIN;MAIN;;0;',
            '1;VAR;STD_CONF.STD_RESSOURCE.INST_MAIN.A;STD_CONF.STD_RESSOURCE.INST_MAIN.A;BOOL;BOOL;0;',
            '2;VAR;STD_CONF.STD_RESSOURCE.INST_MAIN.B;STD_CONF.STD_RESSOURCE.INST_MAIN.B;DINT;DINT;0;'
        ];
        fs.writeFileSync(csvPath, baseRows.join('\n'));
        const decls = [
            { name: 'A', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'BOOL' },
            { name: 'B', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'DINT' }
        ];
        const oldMeta = parseVariablesCsv(csvPath, new Set(), decls, {});
        const newDecls = decls.concat([
            { name: 'NEWVAR', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'REAL' }
        ]);
        fs.writeFileSync(csvPath, [
            baseRows[0], baseRows[1],
            '3;VAR;STD_CONF.STD_RESSOURCE.INST_MAIN.NEWVAR;STD_CONF.STD_RESSOURCE.INST_MAIN.NEWVAR;REAL;REAL;0;',
            baseRows[2], baseRows[3]
        ].join('\n'));
        const newMeta = parseVariablesCsv(csvPath, new Set(), newDecls, {}, oldMeta);
        const oldKeys = oldMeta.variableRegistry.map(v => `${v.fullPath}|${v.iecType}`);
        const newKeys = newMeta.variableRegistry.map(v => `${v.fullPath}|${v.iecType}`);
        assert.deepEqual(newKeys.slice(0, oldKeys.length), oldKeys);
        assert.equal(newKeys.at(-1), 'STD_CONF.STD_RESSOURCE.INST_MAIN.NEWVAR|REAL');
        assert.equal(newMeta.variableRegistry.at(-1).descriptorIndex, newMeta.variableRegistry.length - 1);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('Shared-memory bridge rejects a mismatched native descriptor ABI', () => {
    const fakeMeta = {
        totalSize: 64,
        outputs: [],
        inputs: []
    };
    const fns = {
        plc_shm_lock() {},
        plc_shm_unlock() {},
        plc_shm_get_abi_version() { return 2; },
        plc_shm_get_header_size() { return 64; },
        plc_shm_get_generation() { return 1; },
        plc_shm_get_descriptor_count() { return 1; },
        plc_shm_get_required_size() { return 64; },
        plc_shm_validate() { return 1; }
    };
    assert.throws(() => createMemoryBridge(fakeMeta, fns), /descriptor ABI mismatch/);
});


test('multidimensional arrays generate row-major MatIEC table accessors', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-descriptor-multidim-'));
    try {
        const csvPath = path.join(dir, 'VARIABLES.csv');
        fs.writeFileSync(csvPath, [
            '0;STD_CONF.STD_RESSOURCE.INST_MAIN;MAIN;',
            '0;FB;STD_CONF.STD_RESSOURCE.INST_MAIN;STD_CONF.STD_RESSOURCE.INST_MAIN;MAIN;;0;',
            ''
        ].join('\n'));
        const declarations = [
            { name: 'GRID', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[1..2, -1..0] OF REAL' }
        ];
        const meta = parseVariablesCsv(csvPath, new Set(), declarations, {});
        assert.equal(meta.outputs.some(v => v.fullPath === 'STD_CONF.STD_RESSOURCE.INST_MAIN.GRID[1][-1]'), true);
        assert.equal(meta.outputs.some(v => v.fullPath === 'STD_CONF.STD_RESSOURCE.INST_MAIN.GRID[2][0]'), true);
        const out = path.join(dir, 'plc_runtime.c');
        generateCRuntime(meta, out);
        const vars = fs.readFileSync(path.join(dir, 'plc_variables.c'), 'utf8');
        assert.match(vars, /GRID\.value\.table\[\(1\) - \(1\)\]\[\(-1\) - \(-1\)\]\.value/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});


test('Shared-memory ABI v2 initializes and validates the fixed header', () => {
    const fakeMeta = { totalSize: 64, generation: 7, outputs: [], inputs: [] };
    const fns = {
        plc_shm_lock() {}, plc_shm_unlock() {},
        plc_shm_get_abi_version() { return 2; },
        plc_shm_get_header_size() { return 64; },
        plc_shm_get_generation() { return 7; },
        plc_shm_get_descriptor_count() { return 0; },
        plc_shm_get_required_size() { return 64; },
        plc_shm_validate(ptr, size) {
            assert.equal(ptr.readUInt32LE(0), 0x534F4654);
            assert.equal(ptr.readUInt32LE(4), 2);
            assert.equal(ptr.readUInt32LE(8), 64);
            assert.equal(ptr.readUInt32LE(12), 64);
            assert.equal(ptr.readUInt32LE(16), 0);
            assert.equal(ptr.readUInt32LE(20), 7);
            return ptr && size === 64 ? 1 : 0;
        }
    };
    const bridge = createMemoryBridge(fakeMeta, fns);
    const diag = bridge.readDiagnostics();
    assert.equal(diag.abiVersion, 2);
    assert.equal(diag.generation, 7);
    assert.equal(diag.runtimeState, 1);
    assert.equal(diag.outSeq, 0);
});


test('input sequence uses ABI v2 in_seq at byte offset 28', () => {
    const fakeMeta = {
        totalSize: 64, generation: 3, outputs: [],
        inputs: [{ name: 'START', fullPath: 'MAIN.START', rawName: 'MAIN.START', offset: 63, write: 'setUint8' }]
    };
    const fns = {
        plc_shm_lock() {}, plc_shm_unlock() {},
        plc_shm_get_abi_version() { return 2; },
        plc_shm_get_header_size() { return 64; },
        plc_shm_get_generation() { return 3; },
        plc_shm_get_descriptor_count() { return 0; },
        plc_shm_get_required_size() { return 64; },
        plc_shm_validate() { return 1; }
    };
    const bridge = createMemoryBridge(fakeMeta, fns);
    bridge.writeInputs({ START: true });
    assert.equal(bridge.readDiagnostics().inSeq, 2);
});


test('Shared-memory bridge rejects a native ABI version mismatch', () => {
    const fns = {
        plc_shm_lock() {}, plc_shm_unlock() {},
        plc_shm_get_abi_version() { return 1; },
        plc_shm_get_header_size() { return 32; },
        plc_shm_get_generation() { return 1; },
        plc_shm_get_descriptor_count() { return 0; },
        plc_shm_get_required_size() { return 64; },
        plc_shm_validate() { return 1; }
    };
    assert.throws(() => createMemoryBridge({ totalSize: 64, outputs: [], inputs: [] }, fns), /ABI version mismatch/);
});
