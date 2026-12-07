'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractVariableDeclarations } = require('../bundler');
const { parseVariablesCsv } = require('../codegen');

const st = `
(* fake declaration: VAR_INPUT Fake : BOOL; (* nested comment *) END_VAR *)
PROGRAM PRG_Conveyor
    VAR_INPUT
        IN_StartBtn : BOOL;
        IN_ModbusHolding0 : INT := 0;
    END_VAR
    VAR_OUTPUT
        OUT_Motor : BOOL;
    END_VAR
    VAR
        Running : BOOL := FALSE;
        IN_LocalDiagnostic : BOOL;
        TextValue : STRING := 'END_PROGRAM VAR_OUTPUT FakeString : BOOL';
    END_VAR
    VAR RETAIN
        RetainedCounter : DINT;
    END_VAR
END_PROGRAM
VAR_GLOBAL
    GlobalCounter : DINT;
END_VAR
PROGRAM PRG_IO
    VAR_INPUT
        StartPhysical AT %IX0.0 : BOOL;
    END_VAR
END_PROGRAM
`;

const declarations = extractVariableDeclarations(st);
const find = (name, kind) => declarations.find(d => d.name === name && d.declarationKind === kind);
assert.equal(find('IN_STARTBTN', 'VAR_INPUT').direction, 'input');
assert.equal(find('IN_MODBUSHOLDING0', 'VAR_INPUT').direction, 'input');
assert.equal(find('OUT_MOTOR', 'VAR_OUTPUT').direction, 'output');
assert.equal(find('RUNNING', 'VAR').direction, 'internal');
assert.equal(find('IN_LOCALDIAGNOSTIC', 'VAR').direction, 'internal', 'VAR declaration must override IN_ prefix');
assert.equal(find('RETAINEDCOUNTER', 'VAR').isRetain, true);
assert.equal(find('GLOBALCOUNTER', 'VAR_GLOBAL').scopeKind, 'global');
assert.equal(find('STARTPHYSICAL', 'VAR_INPUT').location, '%IX0.0');
assert.equal(declarations.some(d => d.name === 'FAKE' || d.name === 'FAKESTRING'), false, 'comments and string literals must not create declarations');

const csv = [
    '// Programs',
    '0;STD_CONF.STD_RESSOURCE.MAININST;PRG_CONVEYOR;',
    '// Variables',
    '1;VAR;STD_CONF.STD_RESSOURCE.MAININST.IN_STARTBTN;STD_CONF.STD_RESSOURCE.MAININST.IN_STARTBTN;BOOL;BOOL;',
    '2;VAR;STD_CONF.STD_RESSOURCE.MAININST.IN_MODBUSHOLDING0;STD_CONF.STD_RESSOURCE.MAININST.IN_MODBUSHOLDING0;INT;INT;',
    '3;VAR;STD_CONF.STD_RESSOURCE.MAININST.OUT_MOTOR;STD_CONF.STD_RESSOURCE.MAININST.OUT_MOTOR;BOOL;BOOL;',
    '4;VAR;STD_CONF.STD_RESSOURCE.MAININST.RUNNING;STD_CONF.STD_RESSOURCE.MAININST.RUNNING;BOOL;BOOL;',
    '5;VAR;STD_CONF.STD_RESSOURCE.MAININST.IN_LOCALDIAGNOSTIC;STD_CONF.STD_RESSOURCE.MAININST.IN_LOCALDIAGNOSTIC;BOOL;BOOL;',
    '0;FB;STD_CONF.STD_RESSOURCE.MAININST;STD_CONF.STD_RESSOURCE.MAININST;PRG_CONVEYOR;;',
    ''
].join('\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'softplc-meta-'));
const csvPath = path.join(tmp, 'VARIABLES.csv');
fs.writeFileSync(csvPath, csv);
try {
    const meta = parseVariablesCsv(csvPath, new Set(), declarations);
    const byName = Object.fromEntries(meta.variableRegistry.map(v => [v.rawName, v]));
    assert.equal(byName.IN_STARTBTN.declarationKind, 'VAR_INPUT');
    assert.equal(byName.IN_STARTBTN.isPhysicalIoCandidate, true);
    assert.equal(byName.OUT_MOTOR.direction, 'output');
    assert.equal(byName.RUNNING.direction, 'internal');
    assert.equal(byName.IN_LOCALDIAGNOSTIC.direction, 'internal');
    assert.deepEqual(meta.inputs.map(v => v.rawName).sort(), ['IN_MODBUSHOLDING0', 'IN_STARTBTN']);
    console.log('PASS variable metadata extraction and MatIEC CSV enrichment');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true });
}
