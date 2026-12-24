'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseVariablesCsv, generateCRuntime } = require('../backend/codegen');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-array-storage-'));
try {
  const csvPath = path.join(dir, 'VARIABLES.csv');
  const csv = [
    '// Programs',
    '0;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN;MAIN;',
    '// Variables',
    '0;FB;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN;MAIN;;0;',
    '1;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR.value.table[0];STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR.value.table[0];BOOL;BOOL;0;',
    '2;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR.value.table[1];STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR.value.table[1];BOOL;BOOL;0;',
    '3;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR.value.table[2];STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR.value.table[2];BOOL;BOOL;0;',
    '4;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.MYTEST.value.table[0].ENABLED;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.MYTEST.value.table[0].ENABLED;BOOL;BOOL;0;',
    '5;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.MYTEST.value.table[0].VALUE;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.MYTEST.value.table[0].VALUE;REAL;REAL;0;',
    '6;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOX.ARR.value.table[0];STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOX.ARR.value.table[0];BOOL;BOOL;0;',
    '7;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOX.ENABLED;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOX.ENABLED;BOOL;BOOL;0;',
    '8;VAR;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOX.VALUE;STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOX.VALUE;REAL;REAL;0;',
    ''
  ].join('\n');
  fs.writeFileSync(csvPath, csv);

  const declarations = [
    { name: 'BOOLARR', iecType: 'ARRAY[1..3] OF BOOL', scopeKind: 'pou', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', direction: 'internal' },
    { name: 'MYTEST', iecType: 'ARRAY[1..2] OF TEST', scopeKind: 'pou', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', direction: 'internal' },
    { name: 'BOX', iecType: 'TEST', scopeKind: 'pou', pouName: 'MAIN', pouKind: 'PROGRAM', declarationKind: 'VAR', direction: 'internal' }
  ];
  const structuredTypes = {
    TEST: [
      { name: 'ENABLED', type: 'BOOL' },
      { name: 'VALUE', type: 'REAL' },
      { name: 'ARR', type: 'ARRAY[1..2] OF BOOL' }
    ]
  };

  const meta = parseVariablesCsv(csvPath, new Set(), declarations, structuredTypes);
  const mainRows = meta.outputs.filter(v => v.fullPath.includes('INST_MAINTASK_MAIN.'));
  const badStorage = mainRows.filter(v => /\.value\.table\[/i.test(v.fullPath));
  assert.equal(badStorage.length, 0, 'MatIEC internal value.table rows must not become IEC descriptors');

  const boolArrayRows = mainRows.filter(v => /\.BOOLARR\[\d+\]$/i.test(v.fullPath));
  assert.deepEqual(boolArrayRows.map(v => v.fullPath).sort(), [
    'STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR[1]',
    'STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR[2]',
    'STD_CONF.STD_RESSOURCE.INST_MAINTASK_MAIN.BOOLARR[3]'
  ].sort());

  assert(mainRows.some(v => v.fullPath.endsWith('.MYTEST[1].ENABLED')));
  assert(mainRows.some(v => v.fullPath.endsWith('.MYTEST[2].VALUE')));
  assert(mainRows.some(v => v.fullPath.endsWith('.BOX.ENABLED')));
  assert(mainRows.some(v => v.fullPath.endsWith('.BOX.VALUE')));
  assert(mainRows.some(v => v.fullPath.endsWith('.BOX.ARR[1]')));
  assert(mainRows.some(v => v.fullPath.endsWith('.BOX.ARR[2]')));

  const runtimePath = path.join(dir, 'plc_runtime.c');
  generateCRuntime(meta, runtimePath, { generation: 2 });
  const variablesC = fs.readFileSync(path.join(dir, 'plc_variables.c'), 'utf8');
  assert.match(variablesC, /BOOLARR\.value\.table\[\(1\) - \(1\)\]\.value/);
  assert.match(variablesC, /BOOLARR\.value\.table\[\(3\) - \(1\)\]\.value/);
  const descriptorPaths = variablesC.split(/\r?\n/)
    .map(line => line.match(/^\s*\{\s*"([^"]+)"/))
    .filter(Boolean)
    .map(match => match[1]);
  assert.equal(descriptorPaths.some(p => /\.value\.table\[/i.test(p)), false);

  console.log(`ok - ${boolArrayRows.length} BOOL array descriptors; ${mainRows.length} total MAIN descriptors; no internal storage descriptors`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
