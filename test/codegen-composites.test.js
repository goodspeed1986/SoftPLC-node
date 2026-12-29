const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseVariablesCsv, generateCRuntime } = require('../backend/codegen');
const { extractStructuredTypes, extractVariableDeclarations } = require('../backend/bundler');

const ST = `
TYPE T_INNER : STRUCT
    Enabled : BOOL;
    Value : REAL;
END_STRUCT;
END_TYPE
TYPE T_OUTER : STRUCT
    InnerData : T_INNER;
    Samples : ARRAY[1..2] OF REAL;
    Nodes : ARRAY[0..1] OF T_INNER;
END_STRUCT;
END_TYPE
FUNCTION_BLOCK FB_STRUCT
VAR
    Data : T_OUTER;
    Values : ARRAY[-1..1] OF T_INNER;
END_VAR
END_FUNCTION_BLOCK
PROGRAM MAIN
VAR
    Single : T_OUTER;
    Items : ARRAY[1..2] OF T_OUTER;
    Grid : ARRAY[0..1, 2..3] OF REAL;
    BoolItems : ARRAY[1..3] OF BOOL;
END_VAR
END_PROGRAM
CONFIGURATION STD_CONF
VAR_GLOBAL
    GvlStruct : T_OUTER;
    GvlItems : ARRAY[1..2] OF T_INNER;
    GvlFlags : ARRAY[0..2] OF BOOL;
END_VAR
RESOURCE STD_RESSOURCE ON PLC
    TASK MainTask(INTERVAL := T#10ms, PRIORITY := 1);
    PROGRAM MainInst WITH MainTask : MAIN;
END_RESOURCE
END_CONFIGURATION
`;

test('extracts nested STRUCT field declarations and array field types', () => {
    const types = extractStructuredTypes(ST);
    assert.deepEqual(types.T_INNER, [
        { name: 'ENABLED', type: 'BOOL' },
        { name: 'VALUE', type: 'REAL' }
    ]);
    assert.deepEqual(types.T_OUTER, [
        { name: 'INNERDATA', type: 'T_INNER' },
        { name: 'SAMPLES', type: 'ARRAY[1..2] OF REAL' },
        { name: 'NODES', type: 'ARRAY[0..1] OF T_INNER' }
    ]);
});

test('expands scalar STRUCT, arrays of STRUCT, arrays in STRUCT, multidimensional arrays and nested FB STRUCTs', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-composites-'));
    try {
        const csvPath = path.join(dir, 'VARIABLES.csv');
        fs.writeFileSync(csvPath, [
            '0;STD_CONF.STD_RESSOURCE.MAININST;MAIN;',
            '0;FB;STD_CONF.STD_RESSOURCE.MAININST;STD_CONF.STD_RESSOURCE.MAININST;MAIN;;0;',
            '1;FB;STD_CONF.STD_RESSOURCE.MAININST.TESTFB;STD_CONF.STD_RESSOURCE.MAININST.TESTFB;FB_STRUCT;;0;',
            ''
        ].join('\n'));
        const declarations = [
            { name: 'SINGLE', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'T_OUTER' },
            { name: 'ITEMS', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[1..2] OF T_OUTER' },
            { name: 'GRID', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[0..1, 2..3] OF REAL' },
            { name: 'BOOLITEMS', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[1..3] OF BOOL' },
            { name: 'DATA', pouName: 'FB_STRUCT', pouKind: 'FUNCTION_BLOCK', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'T_OUTER' },
            { name: 'VALUES', pouName: 'FB_STRUCT', pouKind: 'FUNCTION_BLOCK', declarationKind: 'VAR', scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[-1..1] OF T_INNER' },
            { name: 'GVLSTRUCT', pouName: null, configurationName: 'STD_CONF', declarationKind: 'VAR_GLOBAL', scopeKind: 'global', direction: 'global', iecType: 'T_OUTER' },
            { name: 'GVLITEMS', pouName: null, configurationName: 'STD_CONF', declarationKind: 'VAR_GLOBAL', scopeKind: 'global', direction: 'global', iecType: 'ARRAY[1..2] OF T_INNER' },
            { name: 'GVLFLAGS', pouName: null, configurationName: 'STD_CONF', declarationKind: 'VAR_GLOBAL', scopeKind: 'global', direction: 'global', iecType: 'ARRAY[0..2] OF BOOL' }
        ];
        const types = extractStructuredTypes(ST);
        const meta = parseVariablesCsv(csvPath, new Set(), declarations, types);
        const paths = new Set(meta.outputs.map(v => v.fullPath));
        const has = p => assert.ok(paths.has(p), `missing descriptor ${p}`);
        has('STD_CONF.STD_RESSOURCE.MAININST.SINGLE.INNERDATA.ENABLED');
        has('STD_CONF.STD_RESSOURCE.MAININST.SINGLE.SAMPLES[2]');
        has('STD_CONF.STD_RESSOURCE.MAININST.SINGLE.NODES[1].VALUE');
        has('STD_CONF.STD_RESSOURCE.MAININST.ITEMS[2].INNERDATA.VALUE');
        has('STD_CONF.STD_RESSOURCE.MAININST.ITEMS[1].NODES[0].ENABLED');
        has('STD_CONF.STD_RESSOURCE.MAININST.GRID[0][2]');
        has('STD_CONF.STD_RESSOURCE.MAININST.GRID[1][3]');
        has('STD_CONF.STD_RESSOURCE.MAININST.BOOLITEMS[3]');
        has('STD_CONF.STD_RESSOURCE.MAININST.TESTFB.DATA.INNERDATA.ENABLED');
        has('STD_CONF.STD_RESSOURCE.MAININST.TESTFB.VALUES[-1].VALUE');
        has('STD_CONF.GVLSTRUCT.INNERDATA.VALUE');
        has('STD_CONF.GVLITEMS[2].ENABLED');
        has('STD_CONF.GVLFLAGS[2]');

        const generatedDir = path.join(dir, 'generated');
        fs.mkdirSync(generatedDir);
        generateCRuntime(meta, path.join(generatedDir, 'plc_runtime.c'));
        const variablesC = fs.readFileSync(path.join(generatedDir, 'plc_variables.c'), 'utf8');
        assert.match(variablesC, /MAININST\.GRID\.value\.table\[\(0\) - \(0\)\]\[\(2\) - \(2\)\]/);
        assert.match(variablesC, /MAININST\.ITEMS\.value\.table\[\(2\) - \(1\)\]\.NODES\.value\.table\[\(0\) - \(0\)\]\.VALUE/);
        assert.match(variablesC, /\*__GET_GLOBAL_GVLSTRUCT\(\).*INNERDATA\.VALUE/);
        assert.match(variablesC, /__GET_GLOBAL_GVLFLAGS\(\).*table\[\(2\) - \(0\)\]\)\.value/);
        assert.equal(meta.unsupportedCompositeDeclarations.length, 0);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('nested ARRAY OF ARRAY is rejected with a diagnostic instead of guessed C addressing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-nested-array-'));
    try {
        const csvPath = path.join(dir, 'VARIABLES.csv');
        fs.writeFileSync(csvPath, '0;STD_CONF.STD_RESSOURCE.MAININST;MAIN;\n');
        const declarations = [{
            name: 'NESTED', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR',
            scopeKind: 'pou', direction: 'internal', iecType: 'ARRAY[1..2] OF ARRAY[1..3] OF REAL'
        }];
        const meta = parseVariablesCsv(csvPath, new Set(), declarations, {});
        assert.equal(meta.outputs.some(v => v.fullPath.includes('.NESTED[')), false);
        assert.equal(meta.unsupportedCompositeDeclarations[0].reason, 'nested-array-of-array-requires-matiec-layout');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
