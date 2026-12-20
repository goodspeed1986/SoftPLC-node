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
    assert.match(source, /END_STRUCT\nEND_TYPE/);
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
