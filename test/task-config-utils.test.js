'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeTaskInstanceName } = require('../backend/task-config-utils');

test('creates deterministic IEC instance name', () => {
    assert.equal(makeTaskInstanceName('MainTask', 'PRG_Pump'), 'Inst_MainTask_PRG_Pump');
});

test('creates unique instance names when same PROGRAM is called more than once', () => {
    const used = new Set(['inst_maintask_prg_pump']);
    assert.equal(makeTaskInstanceName('MainTask', 'PRG_Pump', used), 'Inst_MainTask_PRG_Pump_2');
    used.add('inst_maintask_prg_pump_2');
    assert.equal(makeTaskInstanceName('MainTask', 'PRG_Pump', used), 'Inst_MainTask_PRG_Pump_3');
});

test('normalizes invalid IEC identifier characters', () => {
    assert.equal(makeTaskInstanceName('Fast Task', 'PRG-Pump'), 'Inst_Fast_Task_PRG_Pump');
});

test('writes all PROGRAM calls into CONFIGURATION and keeps unrelated resource lines', () => {
    const { buildTaskResourceConfig } = require('../backend/task-config-utils');
    const source = `CONFIGURATION C\nRESOURCE R ON PLC\n  VAR_GLOBAL\n    gReady : BOOL;\n  END_VAR\n  TASK Fast(INTERVAL := T#10ms, PRIORITY := 1);\n  PROGRAM OldInst WITH Fast : PRG_Old;\nEND_RESOURCE\nEND_CONFIGURATION\n`;
    const result = buildTaskResourceConfig(source,
        [{name:'Fast', interval:'T#10ms', priority:1}],
        [{taskName:'Fast',programName:'PRG_A'},{taskName:'Fast',programName:'PRG_B'}]);
    assert.match(result.configText, /PROGRAM Inst_Fast_PRG_A WITH Fast : PRG_A;/);
    assert.match(result.configText, /PROGRAM Inst_Fast_PRG_B WITH Fast : PRG_B;/);
    assert.match(result.configText, /gReady : BOOL;/);
    assert.doesNotMatch(result.configText, /PRG_Old/);
    assert.equal(result.bindings.length, 2);
});

test('assigns distinct instance names to repeated calls of one PROGRAM', () => {
    const { buildTaskResourceConfig } = require('../backend/task-config-utils');
    const source = 'CONFIGURATION C\nRESOURCE R ON PLC\n  TASK Fast(INTERVAL := T#10ms, PRIORITY := 1);\nEND_RESOURCE\nEND_CONFIGURATION';
    const result = buildTaskResourceConfig(source,
        [{name:'Fast',interval:'T#10ms',priority:1}],
        [{taskName:'Fast',programName:'PRG_A'},{taskName:'Fast',programName:'PRG_A'}]);
    assert.deepEqual(result.bindings.map(x => x.instanceName), ['Inst_Fast_PRG_A','Inst_Fast_PRG_A_2']);
});

test('preserves existing tasks when the client submits only the selected task', () => {
    const { mergeTaskDefinitions } = require('../backend/task-config-utils');
    const merged = mergeTaskDefinitions(
        [{ name: 'MainTask', params: 'INTERVAL := T#10ms, PRIORITY := 1' }],
        [{ name: 'SlowTask', interval: 'T#100ms', priority: 2 }],
        [{ name: 'FastTask', interval: 'T#5ms', priority: 0 }]
    );
    assert.deepEqual(merged.map(x => x.name), ['MainTask', 'SlowTask', 'FastTask']);
});

test('submitted task settings update existing task without removing other tasks', () => {
    const { mergeTaskDefinitions } = require('../backend/task-config-utils');
    const merged = mergeTaskDefinitions(
        [{ name: 'MainTask', interval: 'T#10ms', priority: 1 }, { name: 'SlowTask', interval: 'T#100ms', priority: 2 }],
        [{ name: 'MainTask', interval: 'T#20ms', priority: 3 }]
    );
    assert.equal(merged.length, 2);
    assert.equal(merged[0].interval, 'T#20ms');
    assert.equal(merged[0].priority, 3);
    assert.equal(merged[1].interval, 'T#100ms');
});


test('explicit task replacement removes tasks omitted from submitted list', () => {
    const { resolveTaskDefinitions } = require('../backend/task-config-utils');
    const resolved = resolveTaskDefinitions(
        [{ name: 'MainTask' }, { name: 'SlowTask' }],
        [{ name: 'MainTask' }, { name: 'SlowTask' }],
        [{ name: 'MainTask', interval: 'T#10ms' }],
        true
    );
    assert.deepEqual(resolved.map(t => t.name), ['MainTask']);
});

test('partial saves still preserve tasks unless replacement is explicitly requested', () => {
    const { resolveTaskDefinitions } = require('../backend/task-config-utils');
    const resolved = resolveTaskDefinitions(
        [{ name: 'MainTask' }, { name: 'SlowTask' }],
        [],
        [{ name: 'MainTask', interval: 'T#20ms' }],
        false
    );
    assert.deepEqual(resolved.map(t => t.name), ['MainTask', 'SlowTask']);
});

test('removing a task removes its TASK declaration and PROGRAM instances from RESOURCE', () => {
    const { buildTaskResourceConfig } = require('../backend/task-config-utils');
    const source = `CONFIGURATION C\nRESOURCE R ON PLC\n  TASK Keep(INTERVAL := T#10ms, PRIORITY := 1);\n  TASK RemoveMe(INTERVAL := T#20ms, PRIORITY := 1);\n  PROGRAM KeepInst WITH Keep : PRG_Keep;\n  PROGRAM RemoveInst WITH RemoveMe : PRG_Remove;\nEND_RESOURCE\nEND_CONFIGURATION`;
    const result = buildTaskResourceConfig(source,
        [{ name: 'Keep', interval: 'T#10ms', priority: 1 }],
        [{ taskName: 'Keep', programName: 'PRG_Keep', instanceName: 'KeepInst' }]);
    assert.match(result.configText, /TASK Keep\(/);
    assert.doesNotMatch(result.configText, /TASK RemoveMe\(/);
    assert.match(result.configText, /PROGRAM KeepInst WITH Keep : PRG_Keep;/);
    assert.doesNotMatch(result.configText, /RemoveInst|PRG_Remove/);
});

test('removing a PROGRAM call from a task removes only that instance from CONFIGURATION', () => {
    const { buildTaskResourceConfig } = require('../backend/task-config-utils');
    const source = `CONFIGURATION C\nRESOURCE R ON PLC\n  TASK MainTask(INTERVAL := T#10ms, PRIORITY := 1);\n  PROGRAM PumpInst WITH MainTask : PRG_Pump;\n  PROGRAM ValveInst WITH MainTask : PRG_Valve;\nEND_RESOURCE\nEND_CONFIGURATION`;
    const result = buildTaskResourceConfig(source,
        [{ name: 'MainTask', interval: 'T#10ms', priority: 1 }],
        [{ taskName: 'MainTask', programName: 'PRG_Pump', instanceName: 'PumpInst' }]);
    assert.match(result.configText, /PROGRAM PumpInst WITH MainTask : PRG_Pump;/);
    assert.doesNotMatch(result.configText, /ValveInst|PRG_Valve/);
    assert.equal(result.bindings.length, 1);
});
