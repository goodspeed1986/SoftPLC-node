'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildStructuredTypeSource, normalizeFieldDeclarations, scanStructuredTypes } = require('../backend/structured-types');
const { parseAndTranspileSource } = require('../backend/bundler');

test('creates IEC STRUCT source with scalar, array and initializer fields', () => {
    const source = buildStructuredTypeSource('T_Motor', 'Enabled : BOOL := FALSE;\nSpeed : REAL := 0.0;\nSamples : ARRAY[0..3] OF INT;');
    assert.match(source, /^TYPE T_Motor : STRUCT/m);
    assert.match(source, /Enabled : BOOL := FALSE;/);
    assert.match(source, /Samples : ARRAY\[0\.\.3\] OF INT;/);
    assert.match(source, /END_STRUCT;\nEND_TYPE/);
});

test('rejects invalid and duplicate structure fields', () => {
    assert.throws(() => buildStructuredTypeSource('T_Bad', 'END_TYPE : BOOL;'), /Недопустимое содержимое/);
    assert.throws(() => normalizeFieldDeclarations('Value : REAL; value : INT;'), /объявлено повторно/);
    assert.throws(() => buildStructuredTypeSource('9Bad', 'Value : REAL;'), /IEC-идентификатор/);
});

test('detects structured type declarations in source files', () => {
    const found = scanStructuredTypes('// comment\nTYPE T_Point : STRUCT\n X : REAL;\n Y : REAL;\nEND_STRUCT\nEND_TYPE', 'TYPE_T_Point.st');
    assert.deepEqual(found, [{ name: 'T_Point', file: 'TYPE_T_Point.st' }]);
});

test('ST bundler keeps custom TYPE source intact', () => {
    const source = 'TYPE T_Point : STRUCT\n X : REAL;\nEND_STRUCT\nEND_TYPE\n';
    assert.equal(parseAndTranspileSource(source, 'TYPE_T_Point.st').stCode, source);
});

test('exports nested FB and STRUCT scalar members to the runtime registry', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { parseVariablesCsv } = require('../backend/codegen');
    const csvPath = path.join(os.tmpdir(), `softplc-vars-${process.pid}-${Date.now()}.csv`);
    try {
        fs.writeFileSync(csvPath, [
            '0;FB;CONFIGURATION.RESOURCE.MAININST;MAININST;PRG_MAIN',
            '1;VAR;CONFIGURATION.RESOURCE.MAININST.MOTOR.Speed;MOTOR_SPEED;REAL',
            '2;VAR;CONFIGURATION.RESOURCE.MAININST.MOTOR.Enabled;MOTOR_ENABLED;BOOL',
            '3;VAR;CONFIGURATION.RESOURCE.MAININST.TIMER.Q;TIMER_Q;BOOL',
            '4;VAR;CONFIGURATION.RESOURCE.MAININST.TIMER.ET;TIMER_ET;TIME',
            '5;VAR;CONFIGURATION.RESOURCE.MAININST.TIMER.STATE;TIMER_STATE;SINT'
        ].join('\n'));
        const meta = parseVariablesCsv(csvPath);
        const paths = meta.outputs.map(x => x.fullPath);
        assert.ok(paths.includes('CONFIGURATION.RESOURCE.MAININST.MOTOR.SPEED'));
        assert.ok(paths.includes('CONFIGURATION.RESOURCE.MAININST.MOTOR.ENABLED'));
        assert.ok(paths.includes('CONFIGURATION.RESOURCE.MAININST.TIMER.Q'));
        assert.ok(paths.includes('CONFIGURATION.RESOURCE.MAININST.TIMER.ET'));
        assert.ok(paths.includes('CONFIGURATION.RESOURCE.MAININST.TIMER.STATE'));
    } finally {
        fs.rmSync(csvPath, { force: true });
    }
});


test('exports user STRUCT scalar leaves when MatIEC omits them from VARIABLES.csv', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const { parseVariablesCsv } = require('../backend/codegen');
    const { extractStructuredTypes, extractVariableDeclarations } = require('../backend/bundler');
    const csvPath = path.join(os.tmpdir(), `softplc-struct-vars-${process.pid}-${Date.now()}.csv`);
    try {
        fs.writeFileSync(csvPath, [
            '0;FB;STD_CONF.STD_RESSOURCE.MAININST;STD_CONF.STD_RESSOURCE.MAININST;MAIN',
            '1;VAR;STD_CONF.STD_RESSOURCE.MAININST.CYCLECNT;CYCLECNT;DINT;DINT;0'
        ].join('\n'));
        const st = `TYPE Test : STRUCT\n Enabled : BOOL := FALSE;\n Value : REAL := 0.0;\nEND_STRUCT;\nEND_TYPE\nPROGRAM Main\nVAR\n Mytest : Test;\nEND_VAR\nMytest.Value := Mytest.Value + 0.1;\nEND_PROGRAM`;
        const types = extractStructuredTypes(st);
        const declarations = extractVariableDeclarations(st);
        const meta = parseVariablesCsv(csvPath, new Set(), declarations, types);
        const paths = meta.outputs.map(x => x.fullPath);
        assert.ok(paths.includes('STD_CONF.STD_RESSOURCE.MAININST.MYTEST.ENABLED'));
        assert.ok(paths.includes('STD_CONF.STD_RESSOURCE.MAININST.MYTEST.VALUE'));
        const value = meta.outputs.find(x => x.fullPath.endsWith('.MYTEST.VALUE'));
        assert.equal(value.iecType, 'REAL');
        assert.equal(value.cExpr, 'STD_RESSOURCE__MAININST.MYTEST.VALUE');
    } finally {
        fs.rmSync(csvPath, { force: true });
    }
});
